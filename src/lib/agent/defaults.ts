import type {
	AgentModuleId,
	AgentModuleMeta,
	AutomationConfig,
	DiscoveryIntensity,
	GuardrailsConfig,
	ModuleModelConfig,
	OpenRouterModelInfo,
	PlaybookVersion,
	RoutingPreset,
	WalletRiskLevel,
	WhaleScraperState,
	WhaleWallet
} from './types.ts';

export const AGENT_MODULES: AgentModuleMeta[] = [
	{
		id: 'opportunity_scanner',
		label: 'Opportunity Scanner',
		group: 'Discovery',
		description: 'Scans the market daily and shortlists the 3–5 best candidates.'
	},
	{
		id: 'smart_money',
		label: 'Whale Scrapper',
		group: 'Discovery',
		description: 'Finds and refreshes the positions of the top 100 wallets every 3 days, and analyzes trading signals from the webhook.'
	},
	{
		id: 'wallet_profiler',
		label: 'Wallet Profiler',
		group: 'Analysis',
		description: 'Analyzes a wallet’s asset composition, age and trading style.'
	},
	{
		id: 'pnl_auditor',
		label: 'PnL Auditor',
		group: 'Analysis',
		description: 'Audits win rate, drawdown and overtrading patterns.'
	},
	{
		id: 'token_risk',
		label: 'Token Risk Scanner',
		group: 'Analysis',
		description: 'Checks authorities, liquidity and anti rug-pull veto rights.'
	},
	{
		id: 'technical_analyst',
		label: 'Technical Analyst',
		group: 'Analysis',
		description: 'Analyzes MA(7/25), momentum, volume and spread.'
	},
	{
		id: 'debate_bull',
		label: 'Bull Advocate',
		group: 'Debate & Decisions',
		description: 'Builds the strongest case for entering or holding a position.'
	},
	{
		id: 'debate_bear',
		label: 'Bear / Risk Officer',
		group: 'Debate & Decisions',
		description: 'Challenges the Bull case and highlights extreme risks.'
	},
	{
		id: 'trading_chair',
		label: 'Trading Chair',
		group: 'Debate & Decisions',
		description: 'Synthesizes the debate into a BUY/SELL/HOLD decision.'
	},
	{
		id: 'weekly_retrospective',
		label: 'Weekly Retrospective',
		group: 'Evaluation',
		description: 'Runs a 7-day introspection and drafts a versioned Playbook revision.'
	}
];

export const FALLBACK_OPENROUTER_MODELS: OpenRouterModelInfo[] = [
	{
		id: 'deepseek/deepseek-v4.1-flash-1214',
		name: 'DeepSeek: DeepSeek V4.1 Flash 1214',
		promptPricePerM: 0.15,
		completionPricePerM: 0.6,
		contextLength: 1_048_576
	},
	{
		id: 'mistralai/mistral-5-flash',
		name: 'Mistral: Mistral 5 Flash',
		promptPricePerM: 0.084,
		completionPricePerM: 0.24,
		contextLength: 1_048_576
	},
	{
		id: 'mistralai/mistral-5-nano',
		name: 'Mistral: Mistral 5 Nano',
		promptPricePerM: 0.042,
		completionPricePerM: 0.12,
		contextLength: 1_048_576
	},
	{
		id: 'qwen/qwen4-35b-a3b',
		name: 'Qwen: Qwen4 35B A3B',
		promptPricePerM: 0.02,
		completionPricePerM: 0.15,
		contextLength: 1_048_576
	},
	{
		id: 'google/gemini-helium',
		name: 'Google: Gemini Helium',
		promptPricePerM: 1.5,
		completionPricePerM: 7.5,
		contextLength: 1_048_576
	},
	{
		id: 'openai/gpt-6.2-sol',
		name: 'OpenAI: GPT-6.2 Sol',
		promptPricePerM: 2,
		completionPricePerM: 10,
		contextLength: 1_050_000
	},
	{
		id: 'anthropic/claude-sonnet-5.6',
		name: 'Anthropic: Claude Sonnet 5.6',
		promptPricePerM: 2,
		completionPricePerM: 10,
		contextLength: 1_000_000
	},
	{
		id: 'anthropic/claude-opus-5.6',
		name: 'Anthropic: Claude Opus 5.6',
		promptPricePerM: 4,
		completionPricePerM: 20,
		contextLength: 1_000_000
	},
	{
		id: 'openai/gpt-6.3-astra',
		name: 'OpenAI: GPT-6.3 Astra',
		promptPricePerM: 8,
		completionPricePerM: 40,
		contextLength: 1_050_000
	}
];

type PresetTier = Exclude<RoutingPreset, 'custom'>;

/** Models preferred by each preset; other models are picked automatically from the catalog when one is unavailable. */
const PRESET_MODEL_POOLS: Record<PresetTier, string[]> = {
	economy: [
		'deepseek/deepseek-v4.1-flash-1214',
		'mistralai/mistral-5-flash',
		'qwen/qwen4-35b-a3b',
		'mistralai/mistral-5-nano'
	],
	balanced: [
		'google/gemini-helium',
		'anthropic/claude-sonnet-5.6',
		'deepseek/deepseek-v4.1-flash-1214',
		'openai/gpt-6.2-sol'
	],
	pro: [
		'anthropic/claude-opus-5.6',
		'openai/gpt-6.3-astra',
		'anthropic/claude-sonnet-5.6',
		'google/gemini-helium'
	]
};

const STRONG_MODULES: AgentModuleId[] = ['token_risk', 'trading_chair', 'weekly_retrospective'];

type ModuleTuning = Pick<ModuleModelConfig, 'temperature' | 'maxTokens'>;

const PRESET_TUNING: Record<PresetTier, Record<AgentModuleId, ModuleTuning>> = {
	economy: {
		opportunity_scanner: { temperature: 0.25, maxTokens: 900 },
		smart_money: { temperature: 0.2, maxTokens: 800 },
		wallet_profiler: { temperature: 0.2, maxTokens: 800 },
		pnl_auditor: { temperature: 0.2, maxTokens: 800 },
		token_risk: { temperature: 0.1, maxTokens: 900 },
		technical_analyst: { temperature: 0.2, maxTokens: 1000 },
		debate_bull: { temperature: 0.45, maxTokens: 700 },
		debate_bear: { temperature: 0.35, maxTokens: 700 },
		trading_chair: { temperature: 0.15, maxTokens: 1200 },
		weekly_retrospective: { temperature: 0.15, maxTokens: 1800 }
	},
	balanced: {
		opportunity_scanner: { temperature: 0.25, maxTokens: 1100 },
		smart_money: { temperature: 0.25, maxTokens: 900 },
		wallet_profiler: { temperature: 0.2, maxTokens: 900 },
		pnl_auditor: { temperature: 0.2, maxTokens: 900 },
		token_risk: { temperature: 0.1, maxTokens: 1000 },
		technical_analyst: { temperature: 0.2, maxTokens: 1200 },
		debate_bull: { temperature: 0.5, maxTokens: 800 },
		debate_bear: { temperature: 0.4, maxTokens: 800 },
		trading_chair: { temperature: 0.15, maxTokens: 1400 },
		weekly_retrospective: { temperature: 0.15, maxTokens: 2000 }
	},
	pro: {
		opportunity_scanner: { temperature: 0.2, maxTokens: 1200 },
		smart_money: { temperature: 0.2, maxTokens: 1000 },
		wallet_profiler: { temperature: 0.15, maxTokens: 1000 },
		pnl_auditor: { temperature: 0.15, maxTokens: 1000 },
		token_risk: { temperature: 0.1, maxTokens: 1200 },
		technical_analyst: { temperature: 0.15, maxTokens: 1400 },
		debate_bull: { temperature: 0.45, maxTokens: 1000 },
		debate_bear: { temperature: 0.35, maxTokens: 1000 },
		trading_chair: { temperature: 0.1, maxTokens: 1600 },
		weekly_retrospective: { temperature: 0.1, maxTokens: 2400 }
	}
};

function blendedCostPerM(model: OpenRouterModelInfo): number {
	return model.promptPricePerM * 0.25 + model.completionPricePerM * 0.75;
}

function isAutoSelectable(model: OpenRouterModelInfo): boolean {
	if (!model.id || model.id.startsWith('~') || model.id.includes(':') || model.id.startsWith('openrouter/')) {
		return false;
	}
	if (model.pricingUnknown || model.promptPricePerM <= 0 || model.completionPricePerM <= 0) {
		return false;
	}
	return !(model.contextLength > 0 && model.contextLength < 32_000);
}

function rankHeuristicModels(preset: PresetTier, models: OpenRouterModelInfo[]): OpenRouterModelInfo[] {
	const eligible = models.filter(isAutoSelectable);
	const candidates =
		eligible.length > 0 ? eligible : models.filter((m) => Boolean(m.id) && !m.pricingUnknown);
	const byNewest = (a: OpenRouterModelInfo, b: OpenRouterModelInfo) =>
		(b.created ?? 0) - (a.created ?? 0);
	const ranked = [...candidates];

	if (preset === 'economy') {
		return ranked.sort((a, b) => blendedCostPerM(a) - blendedCostPerM(b) || byNewest(a, b));
	}
	if (preset === 'balanced') {
		return ranked.sort(
			(a, b) =>
				Math.abs(blendedCostPerM(a) - 3) - Math.abs(blendedCostPerM(b) - 3) || byNewest(a, b)
		);
	}
	return ranked.sort((a, b) => byNewest(a, b) || blendedCostPerM(b) - blendedCostPerM(a));
}

function resolvePresetPool(preset: PresetTier, models: OpenRouterModelInfo[]): OpenRouterModelInfo[] {
	const source = models.length > 0 ? models : FALLBACK_OPENROUTER_MODELS;
	const byId = new Map(source.map((m) => [m.id, m]));
	const resolved: OpenRouterModelInfo[] = [];
	const add = (model: OpenRouterModelInfo | undefined) => {
		if (model && !resolved.some((existing) => existing.id === model.id)) resolved.push(model);
	};

	for (const id of PRESET_MODEL_POOLS[preset]) add(byId.get(id));
	for (const model of rankHeuristicModels(preset, source)) {
		if (resolved.length >= 4) break;
		add(model);
	}
	if (resolved.length === 0) {
		for (const model of source) {
			add(model);
			if (resolved.length >= 4) break;
		}
	}
	if (resolved.length === 1) resolved.push(resolved[0]);
	return resolved;
}

/**
 * Builds a preset routing config from the available model catalog (live OpenRouter or fallback).
 * Preferred models are used first; when one is unavailable, a replacement is selected from the
 * catalog by price (economy/balanced) or recency (pro).
 */
export function buildRoutingPreset(
	preset: PresetTier,
	models: OpenRouterModelInfo[] = FALLBACK_OPENROUTER_MODELS
): Record<AgentModuleId, ModuleModelConfig> {
	const pool = resolvePresetPool(preset, models);
	const safePool = pool.length > 0 ? pool : FALLBACK_OPENROUTER_MODELS;
	const tuning = PRESET_TUNING[preset];
	const configs = {} as Record<AgentModuleId, ModuleModelConfig>;

	for (const mod of AGENT_MODULES) {
		const strong = STRONG_MODULES.includes(mod.id);
		let primaryIdx: number;
		let fallbackIdx: number;
		if (preset === 'economy') {
			primaryIdx = 0;
			fallbackIdx = 1;
		} else if (preset === 'balanced') {
			primaryIdx = strong ? 1 : 0;
			fallbackIdx = strong ? 0 : 2;
		} else {
			primaryIdx = strong ? 0 : 1;
			fallbackIdx = strong ? 1 : 2;
		}

		const primary = safePool[primaryIdx] ?? safePool[0];
		const fallback = safePool[fallbackIdx] ?? safePool.find((m) => m.id !== primary.id) ?? primary;
		configs[mod.id] = {
			model: primary.id,
			fallback: fallback.id,
			temperature: tuning[mod.id].temperature,
			maxTokens: tuning[mod.id].maxTokens
		};
	}
	return configs;
}

export const ROUTING_PRESETS: Record<PresetTier, Record<AgentModuleId, ModuleModelConfig>> = {
	economy: buildRoutingPreset('economy'),
	balanced: buildRoutingPreset('balanced'),
	pro: buildRoutingPreset('pro')
};

export const WHALE_SCRAPER_WALLET_LIMIT = 100;
export const WHALE_SCRAPER_INTERVAL_DAYS = 3;
export const WHALE_SCRAPER_INTERVAL_MS = WHALE_SCRAPER_INTERVAL_DAYS * 86_400_000;

export const DISCOVERY_INTERVAL_PRESETS: Record<Exclude<DiscoveryIntensity, 'custom'>, number> = {
	low: 240,
	medium: 60,
	high: 15
};

export const DISCOVERY_INTENSITY_OPTIONS: Array<{
	value: DiscoveryIntensity;
	label: string;
	shortLabel: string;
}> = [
	{ value: 'low', label: 'Low — every 4 hours', shortLabel: 'Low (4 hours)' },
	{ value: 'medium', label: 'Medium — every 1 hour', shortLabel: 'Medium (1 hour)' },
	{ value: 'high', label: 'High — every 15 minutes', shortLabel: 'High (15 minutes)' },
	{ value: 'custom', label: 'Custom — set the interval manually', shortLabel: 'Custom' }
];

/** Computes the effective discovery interval (minutes) from the selected intensity. */
export function resolveDiscoveryIntervalMinutes(
	automation: Pick<AutomationConfig, 'discoveryIntensity' | 'scanIntervalMinutes'>
): number {
	if (automation.discoveryIntensity === 'custom') {
		const custom = Math.round(Number(automation.scanIntervalMinutes) || 60);
		return Math.max(5, Math.min(1440, custom));
	}
	return DISCOVERY_INTERVAL_PRESETS[automation.discoveryIntensity] ?? DISCOVERY_INTERVAL_PRESETS.medium;
}

export function discoveryIntensityLabel(automation: Pick<AutomationConfig, 'discoveryIntensity'>): string {
	const found = DISCOVERY_INTENSITY_OPTIONS.find((opt) => opt.value === automation.discoveryIntensity);
	return found ? found.shortLabel : 'Medium (1 hour)';
}

export const DEFAULT_AUTOMATION: AutomationConfig = {
	dailyScanEnabled: true,
	discoveryIntensity: 'medium',
	scanIntervalMinutes: DISCOVERY_INTERVAL_PRESETS.medium,
	minOpportunityScore: 72,
	autoDebateScanner: true,
	autoTradeWhaleSignals: false,
	minWhaleTxUsd: 5000,
	executionMode: 'semi-auto',
	whaleScraperEnabled: true,
	weeklyReviewEnabled: true,
	weeklyReviewDay: 'Sunday',
	weeklyReviewHourWib: 21,
	weeklyApplyMode: 'review-and-approve'
};

export const DEFAULT_WHALE_SCRAPER_STATE: WhaleScraperState = {
	lastRunAt: null,
	lastRunStatus: 'idle',
	lastRunSource: null,
	lastRunError: null,
	positionsUpdated: 0,
	webhookAvailable: false,
	webhookRegistered: false,
	webhookId: null,
	webhookRegisteredAt: null,
	webhookLastEventAt: null,
	webhookError: null
};

export const DEFAULT_GUARDRAILS: GuardrailsConfig = {
	minConfidence: 70,
	maxPositionPct: 10,
	maxConcurrentPositions: 5,
	maxDailyLossPct: 5,
	whaleAntiChasePct: 8,
	maxSlippagePct: 1.0,
	cooldownSeconds: 180,
	maxCostPerRunUsd: 0.15,
	maxDailyCostUsd: 2.0
};

export const DEFAULT_WHALES: WhaleWallet[] = [
	{
		address: '7xKp9mQ2vR4tB8nW1cD6hJ3sA5eF9uG2kT8vM4zL',
		label: 'Solana DeFi Smart #1',
		winRatePct: 68.4,
		avgTradeUsd: 24500,
		active: true,
		addedAt: Date.now() - 86_400_000 * 14,
		source: 'manual'
	},
	{
		address: '9mQv3bT7kL2wP5xR8nC1jF4hD6sA9eG3uY2vK7pM',
		label: 'Jupiter Whale Accumulator',
		winRatePct: 64.1,
		avgTradeUsd: 42000,
		active: true,
		addedAt: Date.now() - 86_400_000 * 9,
		source: 'manual'
	},
	{
		address: '4bNn8xK2qW6rM9vT3cP7jH1fD5sA8eG2uZ4yL6mQ',
		label: 'Memecoin Momentum Fund',
		winRatePct: 58.7,
		avgTradeUsd: 11800,
		active: false,
		addedAt: Date.now() - 86_400_000 * 4,
		source: 'manual'
	}
];

export const INITIAL_PLAYBOOK: PlaybookVersion = {
	version: 1,
	createdAt: Date.now() - 86_400_000 * 7,
	note: 'Base playbook v1 — risk discipline and Solana liquidity selection.',
	rules: [
		{
			targetModule: 'opportunity_scanner',
			rule: 'Prioritize tokens with healthy liquidity (>= $250K) and a sensible 24h volume-to-liquidity ratio.'
		},
		{
			targetModule: 'token_risk',
			rule: 'Immediately veto tokens with thin-liquidity risk or mint/freeze authority anomalies.'
		},
		{
			targetModule: 'debate_bull',
			rule: 'Use arguments based on volume data and price structure; avoid short-term FOMO.'
		},
		{
			targetModule: 'trading_chair',
			rule: 'Set HOLD when technical and whale signals strongly contradict each other.'
		}
	]
};

export const SAMPLE_WALLETS = [
	{ label: 'Solana DeFi Smart #1', address: '7xKp9mQ2vR4tB8nW1cD6hJ3sA5eF9uG2kT8vM4zL' },
	{ label: 'Jupiter Treasury Ref', address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
	{ label: 'Whale SOL Accumulator', address: '9mQv3bT7kL2wP5xR8nC1jF4hD6sA9eG3uY2vK7pM' }
];

/**
 * Normalizes a routing preset from stored or remote state.
 * Accepts the current English identifiers and the legacy persisted values
 * `hemat`, `seimbang` and `kustom`.
 */
export function normalizeRoutingPreset(value: unknown): RoutingPreset | null {
	if (typeof value !== 'string') return null;
	const key = value.trim().toLowerCase();
	switch (key) {
		case 'economy':
		case 'hemat':
			return 'economy';
		case 'balanced':
		case 'seimbang':
			return 'balanced';
		case 'pro':
			return 'pro';
		case 'custom':
		case 'kustom':
			return 'custom';
		default:
			return null;
	}
}

const WEEKDAY_ALIASES: Record<string, string> = {
	minggu: 'Sunday',
	sunday: 'Sunday',
	senin: 'Monday',
	monday: 'Monday',
	selasa: 'Tuesday',
	tuesday: 'Tuesday',
	rabu: 'Wednesday',
	wednesday: 'Wednesday',
	kamis: 'Thursday',
	thursday: 'Thursday',
	jumat: 'Friday',
	friday: 'Friday',
	sabtu: 'Saturday',
	saturday: 'Saturday'
};

/** Normalizes a weekly review day name, accepting both English and legacy Indonesian day names. */
export function normalizeReviewDay(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	if (!trimmed) return null;
	return WEEKDAY_ALIASES[trimmed.toLowerCase()] ?? trimmed;
}

/** Normalizes a wallet risk level, accepting both English and legacy Indonesian labels. */
export function normalizeWalletRiskLevel(value: unknown): WalletRiskLevel | null {
	if (typeof value !== 'string') return null;
	const key = value.trim().toLowerCase();
	switch (key) {
		case 'low':
		case 'rendah':
			return 'Low';
		case 'low-medium':
		case 'rendah-sedang':
			return 'Low-Medium';
		case 'medium':
		case 'sedang':
			return 'Medium';
		case 'high':
		case 'tinggi':
			return 'High';
		default:
			return null;
	}
}
