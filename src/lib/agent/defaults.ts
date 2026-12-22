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
	WhaleScraperState,
	WhaleWallet
} from './types.ts';

export const AGENT_MODULES: AgentModuleMeta[] = [
	{
		id: 'opportunity_scanner',
		label: 'Opportunity Scanner',
		group: 'Discovery',
		description: 'Memindai pasar harian & menyaring 3–5 kandidat terbaik.'
	},
	{
		id: 'smart_money',
		label: 'Whale Scrapper',
		group: 'Discovery',
		description: 'Mencari & memperbarui posisi 100 wallet top tiap 3 hari, serta menganalisa sinyal trading dari webhook.'
	},
	{
		id: 'wallet_profiler',
		label: 'Wallet Profiler',
		group: 'Analis',
		description: 'Menganalisa komposisi aset, usia, dan gaya trading wallet.'
	},
	{
		id: 'pnl_auditor',
		label: 'PnL Auditor',
		group: 'Analis',
		description: 'Mengaudit win rate, drawdown, dan pola overtrading.'
	},
	{
		id: 'token_risk',
		label: 'Token Risk Scanner',
		group: 'Analis',
		description: 'Mengecek authority, likuiditas, dan hak VETO anti rug-pull.'
	},
	{
		id: 'technical_analyst',
		label: 'Technical Analyst',
		group: 'Analis',
		description: 'Menganalisa MA(7/25), momentum, volume, dan spread.'
	},
	{
		id: 'debate_bull',
		label: 'Bull Advocate',
		group: 'Debat & Keputusan',
		description: 'Menyusun tesis terbaik untuk peluang masuk/tahan posisi.'
	},
	{
		id: 'debate_bear',
		label: 'Bear / Risk Officer',
		group: 'Debat & Keputusan',
		description: 'Membantah tesis Bull dan menyoroti risiko ekstrem.'
	},
	{
		id: 'trading_chair',
		label: 'Trading Chair',
		group: 'Debat & Keputusan',
		description: 'Menyintesis debat menjadi keputusan BUY/SELL/HOLD.'
	},
	{
		id: 'weekly_retrospective',
		label: 'Weekly Retrospective',
		group: 'Evaluasi',
		description: 'Introspeksi 7 hari & menyusun revisi Playbook berversi.'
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

type PresetTier = Exclude<RoutingPreset, 'kustom'>;

/** Model yang dipreferensikan tiap preset; model lain dipilih otomatis dari katalog jika ada yang tidak tersedia. */
const PRESET_MODEL_POOLS: Record<PresetTier, string[]> = {
	hemat: [
		'deepseek/deepseek-v4.1-flash-1214',
		'mistralai/mistral-5-flash',
		'qwen/qwen4-35b-a3b',
		'mistralai/mistral-5-nano'
	],
	seimbang: [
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
	hemat: {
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
	seimbang: {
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

	if (preset === 'hemat') {
		return ranked.sort((a, b) => blendedCostPerM(a) - blendedCostPerM(b) || byNewest(a, b));
	}
	if (preset === 'seimbang') {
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
 * Menyusun routing preset dari katalog model yang tersedia (live OpenRouter atau fallback).
 * Model preferensi dipakai lebih dulu; jika tidak tersedia, dipilih pengganti dari katalog
 * berdasarkan harga (hemat/seimbang) atau kebaruan (pro).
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
		if (preset === 'hemat') {
			primaryIdx = 0;
			fallbackIdx = 1;
		} else if (preset === 'seimbang') {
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
	hemat: buildRoutingPreset('hemat'),
	seimbang: buildRoutingPreset('seimbang'),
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
	{ value: 'low', label: 'Rendah — tiap 4 jam', shortLabel: 'Rendah (4 jam)' },
	{ value: 'medium', label: 'Sedang — tiap 1 jam', shortLabel: 'Sedang (1 jam)' },
	{ value: 'high', label: 'Tinggi — tiap 15 menit', shortLabel: 'Tinggi (15 menit)' },
	{ value: 'custom', label: 'Kustom — atur interval manual', shortLabel: 'Kustom' }
];

/** Menghitung interval discovery efektif (menit) berdasarkan intensitas yang dipilih. */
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
	return found ? found.shortLabel : 'Sedang (1 jam)';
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
	weeklyReviewDay: 'Minggu',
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
	note: 'Playbook dasar v1 — disiplin risiko & seleksi likuiditas Solana.',
	rules: [
		{
			targetModule: 'opportunity_scanner',
			rule: 'Prioritaskan token dengan likuiditas sehat (>= $250K) dan rasio volume 24j terhadap likuiditas wajar.'
		},
		{
			targetModule: 'token_risk',
			rule: 'Veto langsung token dengan risiko likuiditas tipis atau anomali mint/freeze authority.'
		},
		{
			targetModule: 'debate_bull',
			rule: 'Gunakan argumen berbasis data volume dan struktur harga, hindari FOMO sesaat.'
		},
		{
			targetModule: 'trading_chair',
			rule: 'Tetapkan HOLD jika sinyal teknikal dan sinyal whale saling bertentangan kuat.'
		}
	]
};

export const SAMPLE_WALLETS = [
	{ label: 'Solana DeFi Smart #1', address: '7xKp9mQ2vR4tB8nW1cD6hJ3sA5eF9uG2kT8vM4zL' },
	{ label: 'Jupiter Treasury Ref', address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
	{ label: 'Whale SOL Accumulator', address: '9mQv3bT7kL2wP5xR8nC1jF4hD6sA9eG3uY2vK7pM' }
];
