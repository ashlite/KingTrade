import { FALLBACK_OPENROUTER_MODELS } from '#lib/agent/defaults.ts';
import type { AgentId, LlmBudget, ModuleModelConfig } from '#lib/agent/types.ts';
import { callOpenRouterChat, extractJsonObject, hasOpenRouterKey, type ChatCompletionResult } from '../openrouter.ts';
import { buildSystemPrompt } from './roles.ts';
import type { ValidationResult } from './schemas.ts';

export interface AgentRunUsage {
	calls: number;
	costUsd: number;
}

export interface AgentModelCaller {
	(cfg: ModuleModelConfig, systemPrompt: string, userPrompt: string): Promise<ChatCompletionResult>;
}

export interface AgentRunOptions<T> {
	agent: AgentId;
	cfg: ModuleModelConfig;
	rules?: string[];
	userPrompt: string;
	validate: (raw: unknown) => ValidationResult<T>;
	simulate: () => T;
	budget?: LlmBudget;
	spentTodayUsd?: number;
	llm?: AgentModelCaller;
	forceSimulation?: boolean;
	hasQuota?: () => boolean;
	onUsage?: (usage: AgentRunUsage) => void | Promise<void>;
	now?: number;
}

export interface AgentRunResult<T> {
	ok: boolean;
	data?: T;
	source: 'live' | 'simulated';
	model: string;
	calls: number;
	costUsd: number;
	error?: string;
	code?: 'BUDGET' | 'QUOTA' | 'NO_RESULT' | 'LLM_ERROR';
}

function estimateTokens(textValue: string): number {
	return Math.max(1, Math.ceil(textValue.length / 4));
}

/** Worst-case estimated cost of one call for the per-call LLM budget check. */
export function estimateCallCostUsd(cfg: ModuleModelConfig, systemPrompt: string, userPrompt: string): number {
	const meta =
		FALLBACK_OPENROUTER_MODELS.find((model) => model.id === cfg.model) ??
		FALLBACK_OPENROUTER_MODELS.find((model) => model.id === cfg.fallback) ??
		FALLBACK_OPENROUTER_MODELS[0];
	const promptTokens = estimateTokens(systemPrompt) + estimateTokens(userPrompt);
	const completionTokens = Math.max(1, cfg.maxTokens || 500);
	return (
		(promptTokens / 1_000_000) * (meta?.promptPricePerM ?? 0.5) +
		(completionTokens / 1_000_000) * (meta?.completionPricePerM ?? 2)
	);
}

/**
 * Runs one agent call: live OpenRouter with strict JSON validation and one retry, or the
 * deterministic simulation when no API key is configured (or in tests).
 * A malformed live answer is retried once and then treated as no result — never guessed.
 */
export async function runAgentTask<T>(options: AgentRunOptions<T>): Promise<AgentRunResult<T>> {
	const now = options.now ?? Date.now();
	const budget = options.budget ?? { maxCostPerCallUsd: 0.15, maxDailyCostUsd: 2 };
	const spentToday = Math.max(0, options.spentTodayUsd ?? 0);
	const runnerMode: 'live' | 'simulated' =
		options.forceSimulation || (!options.llm && !hasOpenRouterKey()) ? 'simulated' : 'live';

	if (runnerMode === 'simulated') {
		return {
			ok: true,
			data: options.simulate(),
			source: 'simulated',
			model: 'simulation',
			calls: 0,
			costUsd: 0
		};
	}

	const systemPrompt = buildSystemPrompt(options.agent, options.rules ?? []);
	const caller: AgentModelCaller = options.llm ?? ((cfg, system, user) => callOpenRouterChat(fetch, cfg, system, user));

	if (budget.maxDailyCostUsd > 0 && spentToday >= budget.maxDailyCostUsd) {
		return {
			ok: false,
			source: 'live',
			model: options.cfg.model,
			calls: 0,
			costUsd: 0,
			code: 'BUDGET',
			error: `Daily LLM budget reached ($${spentToday.toFixed(4)} of $${budget.maxDailyCostUsd.toFixed(2)}).`
		};
	}
	if (budget.maxCostPerCallUsd > 0) {
		const estimated = estimateCallCostUsd(options.cfg, systemPrompt, options.userPrompt);
		if (estimated > budget.maxCostPerCallUsd) {
			return {
				ok: false,
				source: 'live',
				model: options.cfg.model,
				calls: 0,
				costUsd: 0,
				code: 'BUDGET',
				error: `Estimated call cost $${estimated.toFixed(4)} exceeds the per-call limit of $${budget.maxCostPerCallUsd.toFixed(2)}.`
			};
		}
	}

	let calls = 0;
	let totalCost = 0;
	let lastError = '';
	let lastRaw: unknown = null;
	let lastValidationErrors: string[] = [];

	for (let attempt = 0; attempt < 2; attempt++) {
		if (options.hasQuota && !options.hasQuota()) {
			return {
				ok: false,
				source: 'live',
				model: options.cfg.model,
				calls,
				costUsd: totalCost,
				code: 'QUOTA',
				error: lastError || 'The daily AI quota is exhausted.'
			};
		}
		const userPrompt =
			attempt === 0
				? options.userPrompt
				: `${options.userPrompt}\n\nYour previous answer was invalid JSON for the required schema (${lastValidationErrors.slice(0, 3).join('; ')}). Return one corrected JSON object only, with no markdown and no extra text.`;
		let response: ChatCompletionResult;
		try {
			response = await caller(options.cfg, systemPrompt, userPrompt);
		} catch (error) {
			lastError = error instanceof Error ? error.message : 'The model call failed.';
			break;
		}
		if (!response.ok) {
			lastError = 'The OpenRouter request failed or returned an empty answer.';
			break;
		}
		calls += 1;
		totalCost += Math.max(0, response.estimatedCostUsd);
		if (options.onUsage) {
			await options.onUsage({ calls: 1, costUsd: Math.max(0, response.estimatedCostUsd) });
		}
		if (budget.maxDailyCostUsd > 0 && spentToday + totalCost >= budget.maxDailyCostUsd && attempt === 0) {
			// Let the current answer be validated, but do not retry if the budget is now exhausted.
		}
		const parsed = extractJsonObject<unknown>(response.content);
		if (parsed === null) {
			lastValidationErrors = ['the answer was not valid JSON'];
			lastRaw = null;
			lastError = 'The model answer was not valid JSON.';
			continue;
		}
		const validation = options.validate(parsed);
		if (validation.ok) {
			return {
				ok: true,
				data: validation.value,
				source: 'live',
				model: response.modelUsed,
				calls,
				costUsd: totalCost
			};
		}
		lastValidationErrors = validation.errors;
		lastRaw = parsed;
		lastError = `The model answer did not match the schema: ${validation.errors.slice(0, 3).join('; ')}`;
		if (budget.maxDailyCostUsd > 0 && spentToday + totalCost >= budget.maxDailyCostUsd) break;
	}

	return {
		ok: false,
		source: 'live',
		model: options.cfg.model,
		calls,
		costUsd: totalCost,
		code: lastRaw === null && calls === 0 ? 'LLM_ERROR' : 'NO_RESULT',
		error: lastError || `No valid answer from ${options.agent} at ${new Date(now).toISOString()}`
	};
}

/** Sums today's LLM cost from the agent spend log (00:00 WIB day boundary). */
export function spentTodayUsd(
	spendLog: Array<{ at: number; costUsd: number }> | undefined,
	now: number = Date.now()
): number {
	const WIB_OFFSET = 7 * 3_600_000;
	const start = Math.floor((now + WIB_OFFSET) / 86_400_000) * 86_400_000 - WIB_OFFSET;
	return (spendLog ?? [])
		.filter((entry) => entry.at >= start && entry.at <= now)
		.reduce((sum, entry) => sum + Math.max(0, Number(entry.costUsd) || 0), 0);
}
