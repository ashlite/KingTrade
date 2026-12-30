import { createInitialPlaybook } from './initialPlaybook.ts';
import type {
	AgentId,
	AgentPlaybookVersion,
	AgentStateV2,
	DiscoveryIntensity,
	HunterThresholds,
	LlmBudget,
	ModuleModelConfig,
	OpenRouterModelInfo,
	RoutingPreset,
	TeamMarketState,
	TeamSchedules,
	WhaleScraperState,
	WhaleWallet
} from './types.ts';

export const ALL_AGENT_IDS: AgentId[] = [
	'supervisor',
	'hunter',
	'researcher',
	'analyst',
	'advocate',
	'coach'
];

export const AGENT_LABELS: Record<AgentId, string> = {
	supervisor: 'Supervisor',
	hunter: 'Hunter',
	researcher: 'Researcher',
	analyst: 'Analyst',
	advocate: 'Advocate',
	coach: 'Coach'
};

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

const STRONG_AGENTS: AgentId[] = ['supervisor', 'advocate', 'coach'];

type AgentTuning = Pick<ModuleModelConfig, 'temperature' | 'maxTokens'>;

const PRESET_TUNING: Record<PresetTier, Record<AgentId, AgentTuning>> = {
	economy: {
		supervisor: { temperature: 0.1, maxTokens: 1200 },
		hunter: { temperature: 0.3, maxTokens: 900 },
		researcher: { temperature: 0.4, maxTokens: 1000 },
		analyst: { temperature: 0.2, maxTokens: 1200 },
		advocate: { temperature: 0.2, maxTokens: 900 },
		coach: { temperature: 0.15, maxTokens: 2000 }
	},
	balanced: {
		supervisor: { temperature: 0.1, maxTokens: 1400 },
		hunter: { temperature: 0.3, maxTokens: 1000 },
		researcher: { temperature: 0.4, maxTokens: 1200 },
		analyst: { temperature: 0.2, maxTokens: 1400 },
		advocate: { temperature: 0.2, maxTokens: 1000 },
		coach: { temperature: 0.15, maxTokens: 2400 }
	},
	pro: {
		supervisor: { temperature: 0.1, maxTokens: 1600 },
		hunter: { temperature: 0.25, maxTokens: 1200 },
		researcher: { temperature: 0.35, maxTokens: 1400 },
		analyst: { temperature: 0.15, maxTokens: 1600 },
		advocate: { temperature: 0.2, maxTokens: 1200 },
		coach: { temperature: 0.1, maxTokens: 3000 }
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
		eligible.length > 0 ? eligible : models.filter((model) => Boolean(model.id) && !model.pricingUnknown);
	const byNewest = (a: OpenRouterModelInfo, b: OpenRouterModelInfo) =>
		(b.created ?? 0) - (a.created ?? 0);
	const ranked = [...candidates];
	if (preset === 'economy') {
		return ranked.sort((a, b) => blendedCostPerM(a) - blendedCostPerM(b) || byNewest(a, b));
	}
	if (preset === 'balanced') {
		return ranked.sort(
			(a, b) => Math.abs(blendedCostPerM(a) - 3) - Math.abs(blendedCostPerM(b) - 3) || byNewest(a, b)
		);
	}
	return ranked.sort((a, b) => byNewest(a, b) || blendedCostPerM(b) - blendedCostPerM(a));
}

function resolvePresetPool(preset: PresetTier, models: OpenRouterModelInfo[]): OpenRouterModelInfo[] {
	const source = models.length > 0 ? models : FALLBACK_OPENROUTER_MODELS;
	const byId = new Map(source.map((model) => [model.id, model]));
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

export function buildRoutingPreset(
	preset: PresetTier,
	models: OpenRouterModelInfo[] = FALLBACK_OPENROUTER_MODELS
): Record<AgentId, ModuleModelConfig> {
	const pool = resolvePresetPool(preset, models);
	const safePool = pool.length > 0 ? pool : FALLBACK_OPENROUTER_MODELS;
	const tuning = PRESET_TUNING[preset];
	const configs = {} as Record<AgentId, ModuleModelConfig>;
	for (const agentId of ALL_AGENT_IDS) {
		const strong = STRONG_AGENTS.includes(agentId);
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
		const fallback = safePool[fallbackIdx] ?? safePool.find((model) => model.id !== primary.id) ?? primary;
		configs[agentId] = {
			model: primary.id,
			fallback: fallback.id,
			temperature: tuning[agentId].temperature,
			maxTokens: tuning[agentId].maxTokens
		};
	}
	return configs;
}

export const ROUTING_PRESETS: Record<PresetTier, Record<AgentId, ModuleModelConfig>> = {
	economy: buildRoutingPreset('economy'),
	balanced: buildRoutingPreset('balanced'),
	pro: buildRoutingPreset('pro')
};

export function normalizeRoutingPreset(value: unknown): RoutingPreset | null {
	if (typeof value !== 'string') return null;
	switch (value.trim().toLowerCase()) {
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

export const WHALE_SCRAPER_WALLET_LIMIT = 100;
export const WHALE_SCRAPER_INTERVAL_DAYS = 3;
export const WHALE_SCRAPER_INTERVAL_MS = WHALE_SCRAPER_INTERVAL_DAYS * 86_400_000;

export const DISCOVERY_INTERVAL_PRESETS: Record<Exclude<DiscoveryIntensity, 'custom'>, number> = {
	low: 240,
	medium: 30,
	high: 10
};

export const DEFAULT_SCHEDULES: TeamSchedules = {
	intensity: 'medium',
	hunterMinutes: 30,
	researcherTrendMinutes: 120,
	researcherNewsMinutes: 30,
	analystMinutes: 60,
	supervisorMarketMinutes: 240
};

export const SCHEDULE_PRESETS: Record<
	Exclude<DiscoveryIntensity, 'custom'>,
	Pick<TeamSchedules, 'hunterMinutes' | 'researcherTrendMinutes' | 'researcherNewsMinutes' | 'analystMinutes' | 'supervisorMarketMinutes'>
> = {
	low: {
		hunterMinutes: 240,
		researcherTrendMinutes: 720,
		researcherNewsMinutes: 240,
		analystMinutes: 480,
		supervisorMarketMinutes: 720
	},
	medium: {
		hunterMinutes: 30,
		researcherTrendMinutes: 120,
		researcherNewsMinutes: 30,
		analystMinutes: 60,
		supervisorMarketMinutes: 240
	},
	high: {
		hunterMinutes: 10,
		researcherTrendMinutes: 60,
		researcherNewsMinutes: 10,
		analystMinutes: 15,
		supervisorMarketMinutes: 60
	}
};

export const DEFAULT_HUNTER_THRESHOLDS: HunterThresholds = {
	minLiquidityUsd: 20_000,
	maxTop10HoldersPct: 40,
	maxDevWalletPct: 10,
	allowUnverified: false,
	minWhaleTxUsd: 5_000,
	maxCandidatesPerScan: 5
};

export const DEFAULT_LLM_BUDGET: LlmBudget = {
	maxCostPerCallUsd: 0.15,
	maxDailyCostUsd: 2
};

export const DEFAULT_MARKET_STATE: TeamMarketState = {
	regime: 'neutral',
	activeCapitalPct: 60,
	checkedAt: null,
	summary: 'No market check has run yet; the team starts from a neutral regime.'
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
	}
];

export function createDefaultAgents(): Record<AgentId, { enabled: boolean }> {
	return {
		supervisor: { enabled: true },
		hunter: { enabled: true },
		researcher: { enabled: true },
		analyst: { enabled: true },
		advocate: { enabled: true },
		coach: { enabled: true }
	};
}

/** A brand-new AI Trading Team state: team switched off, initial playbook version 1, whale input off. */
export function createDefaultAgentState(now: number = Date.now()): AgentStateV2 {
	return {
		schemaVersion: 2,
		teamEnabled: false,
		executionMode: 'semi-auto',
		agents: createDefaultAgents(),
		moduleConfigs: structuredClone(ROUTING_PRESETS.balanced),
		routingPreset: 'balanced',
		schedules: { ...DEFAULT_SCHEDULES },
		hunterThresholds: { ...DEFAULT_HUNTER_THRESHOLDS },
		hunterUseWhaleSignals: false,
		llmBudget: { ...DEFAULT_LLM_BUDGET },
		introspectionApplyMode: 'review-and-approve',
		market: { ...DEFAULT_MARKET_STATE },
		overrides: {},
		tradingPausedUntil: null,
		pauseReason: null,
		lossStreak: 0,
		signals: [],
		proposals: [],
		filterLog: [],
		spendLog: [],
		decisions: [],
		positionPlans: [],
		reviews: [],
		introspections: [],
		lastIntrospectionAt: null,
		playbooks: [createInitialPlaybook({ createdAt: now })],
		activePlaybookVersion: 1,
		whales: structuredClone(DEFAULT_WHALES),
		whaleSignals: [],
		scraperState: { ...DEFAULT_WHALE_SCRAPER_STATE },
		serverAutomation: {},
		lastHunterScanAt: null,
		lastResearcherTrendAt: null,
		lastResearcherNewsAt: null,
		lastAnalystScanAt: null,
		lastSupervisorMarketAt: null
	};
}

export function getActivePlaybook(state: AgentStateV2): AgentPlaybookVersion {
	return (
		state.playbooks.find((playbook) => playbook.version === state.activePlaybookVersion) ??
		state.playbooks[0] ??
		createInitialPlaybook()
	);
}

/** Whether the user's switch allows an agent to run (Supervisor follows the team switch). */
export function isAgentEnabledByUser(state: AgentStateV2, agentId: AgentId): boolean {
	if (!state.teamEnabled) return false;
	if (agentId === 'supervisor') return true;
	return state.agents[agentId]?.enabled !== false;
}
