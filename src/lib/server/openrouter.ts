import { FALLBACK_OPENROUTER_MODELS } from '#lib/agent/defaults.ts';
import type { ModuleModelConfig, OpenRouterModelInfo } from '#lib/agent/types.ts';

interface ModelCacheEntry {
	timestamp: number;
	fetchedAt: number;
	source: 'live' | 'fallback';
	models: OpenRouterModelInfo[];
}

export interface OpenRouterModelsResult extends ModelCacheEntry {
	cached: boolean;
	stale: boolean;
}

let modelsCache: ModelCacheEntry | null = null;
let inflight: Promise<OpenRouterModelsResult> | null = null;
let lastFailureAt = 0;

/** Cache katalog model dibersihkan berkala (30 menit) agar model terbaru OpenRouter ikut tampil. */
const MODELS_TTL_MS = 30 * 60 * 1000;
const MODELS_FAILURE_RETRY_MS = 60 * 1000;
const MODELS_FETCH_TIMEOUT_MS = 8000;

export function hasOpenRouterKey(): boolean {
	const key = process.env.OPENROUTER_API_KEY?.trim();
	return Boolean(key && key.length > 10);
}

function fallbackModelsResult(timestamp: number): OpenRouterModelsResult {
	return {
		timestamp,
		fetchedAt: timestamp,
		source: 'fallback',
		cached: false,
		stale: false,
		models: FALLBACK_OPENROUTER_MODELS
	};
}

async function fetchOpenRouterCatalog(
	fetchFn: typeof fetch,
	requestedAt: number
): Promise<OpenRouterModelsResult> {
	try {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), MODELS_FETCH_TIMEOUT_MS);
		let res: Response;
		try {
			res = await fetchFn('https://openrouter.ai/api/v1/models', {
				signal: controller.signal,
				headers: { accept: 'application/json' }
			});
		} finally {
			clearTimeout(timeout);
		}

		if (!res.ok) throw new Error(`OpenRouter models returned ${res.status}`);

		const body = (await res.json()) as {
			data?: Array<{
				id: string;
				name?: string;
				created?: number;
				context_length?: number;
				pricing?: { prompt?: string; completion?: string };
			}>;
		};

		const list: OpenRouterModelInfo[] = (body.data ?? [])
			.filter((m) => Boolean(m.id && m.name))
			.map((m) => {
				const rawPrompt = Number(m.pricing?.prompt ?? 0);
				const rawCompletion = Number(m.pricing?.completion ?? 0);
				const pricingUnknown =
					!Number.isFinite(rawPrompt) ||
					rawPrompt < 0 ||
					!Number.isFinite(rawCompletion) ||
					rawCompletion < 0;
				return {
					id: m.id,
					name: m.name ?? m.id,
					created: typeof m.created === 'number' ? m.created : 0,
					promptPricePerM: pricingUnknown ? 0 : rawPrompt * 1_000_000,
					completionPricePerM: pricingUnknown ? 0 : rawCompletion * 1_000_000,
					contextLength: m.context_length ?? 0,
					pricingUnknown
				};
			})
			.sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id));

		if (list.length === 0) throw new Error('Empty model list');

		const fetchedAt = Date.now();
		lastFailureAt = 0;
		modelsCache = { timestamp: fetchedAt, fetchedAt, source: 'live', models: list };
		return { ...modelsCache, cached: false, stale: false };
	} catch {
		lastFailureAt = Date.now();
		if (modelsCache) {
			// Tetap sajikan katalog live terakhir agar UI tidak jatuh ke daftar fallback ketinggalan.
			return { ...modelsCache, cached: true, stale: true };
		}
		return fallbackModelsResult(requestedAt);
	}
}

export async function getOpenRouterModels(
	fetchFn: typeof fetch,
	options: { forceRefresh?: boolean } = {}
): Promise<OpenRouterModelsResult> {
	const now = Date.now();

	if (!options.forceRefresh) {
		if (modelsCache && now - modelsCache.timestamp < MODELS_TTL_MS) {
			return { ...modelsCache, cached: true, stale: false };
		}
		if (lastFailureAt > 0 && now - lastFailureAt < MODELS_FAILURE_RETRY_MS) {
			return modelsCache
				? { ...modelsCache, cached: true, stale: true }
				: fallbackModelsResult(now);
		}
	}

	if (inflight) return inflight;
	inflight = fetchOpenRouterCatalog(fetchFn, now).finally(() => {
		inflight = null;
	});
	return inflight;
}

export interface ChatCompletionResult {
	ok: boolean;
	content: string;
	modelUsed: string;
	tokens: number;
	estimatedCostUsd: number;
}

export async function callOpenRouterChat(
	fetchFn: typeof fetch,
	cfg: ModuleModelConfig,
	systemPrompt: string,
	userPrompt: string
): Promise<ChatCompletionResult> {
	const apiKey = process.env.OPENROUTER_API_KEY?.trim();
	if (!apiKey) {
		return {
			ok: false,
			content: '',
			modelUsed: cfg.model,
			tokens: 0,
			estimatedCostUsd: 0
		};
	}

	const modelsToTry = [cfg.model, cfg.fallback].filter(Boolean);

	for (const model of modelsToTry) {
		try {
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), 18_000);
			const res = await fetchFn('https://openrouter.ai/api/v1/chat/completions', {
				method: 'POST',
				signal: controller.signal,
				headers: {
					Authorization: `Bearer ${apiKey}`,
					'Content-Type': 'application/json',
					'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
					'X-Title': process.env.OPENROUTER_APP_NAME || 'King Trade'
				},
				body: JSON.stringify({
					model,
					temperature: cfg.temperature,
					max_tokens: cfg.maxTokens,
					messages: [
						{ role: 'system', content: systemPrompt },
						{ role: 'user', content: userPrompt }
					]
				})
			});
			clearTimeout(timeout);

			if (!res.ok) continue;

			const data = (await res.json()) as {
				choices?: Array<{ message?: { content?: string } }>;
				usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
			};
			const content = data.choices?.[0]?.message?.content?.trim() ?? '';
			if (!content) continue;

			const promptTokens = data.usage?.prompt_tokens ?? 320;
			const completionTokens = data.usage?.completion_tokens ?? 200;
			const totalTokens = data.usage?.total_tokens ?? promptTokens + completionTokens;

			const meta =
				modelsCache?.models.find((m) => m.id === model) ??
				FALLBACK_OPENROUTER_MODELS.find((m) => m.id === model);
			const pricingKnown = Boolean(meta && !meta.pricingUnknown);
			const pPrice = pricingKnown ? (meta?.promptPricePerM ?? 0.5) : 0.5;
			const cPrice = pricingKnown ? (meta?.completionPricePerM ?? 2.0) : 2.0;
			const estimatedCostUsd =
				(promptTokens / 1_000_000) * pPrice + (completionTokens / 1_000_000) * cPrice;

			return {
				ok: true,
				content,
				modelUsed: model,
				tokens: totalTokens,
				estimatedCostUsd
			};
		} catch {
			// Try fallback model
		}
	}

	return {
		ok: false,
		content: '',
		modelUsed: cfg.model,
		tokens: 0,
		estimatedCostUsd: 0
	};
}

export function extractJsonObject<T>(raw: string): T | null {
	try {
		return JSON.parse(raw) as T;
	} catch {
		const start = raw.indexOf('{');
		const end = raw.lastIndexOf('}');
		if (start >= 0 && end > start) {
			try {
				return JSON.parse(raw.slice(start, end + 1)) as T;
			} catch {
				return null;
			}
		}
		return null;
	}
}
