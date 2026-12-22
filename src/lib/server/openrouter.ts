import { FALLBACK_OPENROUTER_MODELS } from '#lib/agent/defaults.ts';
import type { ModuleModelConfig, OpenRouterModelInfo } from '#lib/agent/types.ts';

interface ModelCache {
	timestamp: number;
	source: 'live' | 'fallback';
	models: OpenRouterModelInfo[];
}

let modelsCache: ModelCache | null = null;
const MODELS_TTL_MS = 60 * 60 * 1000;

export function hasOpenRouterKey(): boolean {
	const key = process.env.OPENROUTER_API_KEY?.trim();
	return Boolean(key && key.length > 10);
}

export async function getOpenRouterModels(fetchFn: typeof fetch): Promise<ModelCache> {
	const now = Date.now();
	if (modelsCache && now - modelsCache.timestamp < MODELS_TTL_MS) {
		return modelsCache;
	}

	try {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 5000);
		const res = await fetchFn('https://openrouter.ai/api/v1/models', {
			signal: controller.signal,
			headers: { accept: 'application/json' }
		});
		clearTimeout(timeout);

		if (!res.ok) throw new Error(`OpenRouter models returned ${res.status}`);

		const body = (await res.json()) as {
			data?: Array<{
				id: string;
				name?: string;
				context_length?: number;
				pricing?: { prompt?: string; completion?: string };
			}>;
		};

		const list = (body.data ?? [])
			.filter((m) => m.id && m.name)
			.slice(0, 80)
			.map((m) => ({
				id: m.id,
				name: m.name ?? m.id,
				promptPricePerM: Number(m.pricing?.prompt ?? 0) * 1_000_000,
				completionPricePerM: Number(m.pricing?.completion ?? 0) * 1_000_000,
				contextLength: m.context_length ?? 0
			}));

		if (list.length === 0) throw new Error('Empty model list');

		modelsCache = { timestamp: now, source: 'live', models: list };
		return modelsCache;
	} catch {
		return {
			timestamp: now,
			source: 'fallback',
			models: FALLBACK_OPENROUTER_MODELS
		};
	}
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
			const pPrice = meta?.promptPricePerM ?? 0.5;
			const cPrice = meta?.completionPricePerM ?? 2.0;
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
