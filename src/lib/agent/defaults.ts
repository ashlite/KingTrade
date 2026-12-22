import type {
	AgentModuleId,
	AgentModuleMeta,
	AutomationConfig,
	GuardrailsConfig,
	ModuleModelConfig,
	OpenRouterModelInfo,
	PlaybookVersion,
	RoutingPreset,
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
		label: 'Whale Tracker',
		group: 'Discovery',
		description: 'Menilai sinyal akumulasi/distribusi dari wallet smart money.'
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
		id: 'google/gemini-2.5-flash',
		name: 'Gemini 2.5 Flash',
		promptPricePerM: 0.15,
		completionPricePerM: 0.6,
		contextLength: 1_000_000
	},
	{
		id: 'google/gemini-2.5-pro',
		name: 'Gemini 2.5 Pro',
		promptPricePerM: 1.25,
		completionPricePerM: 10,
		contextLength: 1_000_000
	},
	{
		id: 'openai/gpt-4o-mini',
		name: 'GPT-4o mini',
		promptPricePerM: 0.15,
		completionPricePerM: 0.6,
		contextLength: 128_000
	},
	{
		id: 'openai/gpt-4o',
		name: 'GPT-4o',
		promptPricePerM: 2.5,
		completionPricePerM: 10,
		contextLength: 128_000
	},
	{
		id: 'openai/o3-mini',
		name: 'OpenAI o3-mini',
		promptPricePerM: 1.1,
		completionPricePerM: 4.4,
		contextLength: 200_000
	},
	{
		id: 'anthropic/claude-3.5-sonnet',
		name: 'Claude 3.5 Sonnet',
		promptPricePerM: 3,
		completionPricePerM: 15,
		contextLength: 200_000
	},
	{
		id: 'anthropic/claude-3.7-sonnet',
		name: 'Claude 3.7 Sonnet',
		promptPricePerM: 3,
		completionPricePerM: 15,
		contextLength: 200_000
	},
	{
		id: 'deepseek/deepseek-chat',
		name: 'DeepSeek V3 Chat',
		promptPricePerM: 0.27,
		completionPricePerM: 1.1,
		contextLength: 64_000
	},
	{
		id: 'deepseek/deepseek-r1',
		name: 'DeepSeek R1',
		promptPricePerM: 0.55,
		completionPricePerM: 2.19,
		contextLength: 64_000
	}
];

export const ROUTING_PRESETS: Record<
	Exclude<RoutingPreset, 'kustom'>,
	Record<AgentModuleId, ModuleModelConfig>
> = {
	hemat: {
		opportunity_scanner: { model: 'google/gemini-2.5-flash', fallback: 'openai/gpt-4o-mini', temperature: 0.25, maxTokens: 900 },
		smart_money: { model: 'google/gemini-2.5-flash', fallback: 'deepseek/deepseek-chat', temperature: 0.2, maxTokens: 800 },
		wallet_profiler: { model: 'openai/gpt-4o-mini', fallback: 'google/gemini-2.5-flash', temperature: 0.2, maxTokens: 800 },
		pnl_auditor: { model: 'openai/gpt-4o-mini', fallback: 'google/gemini-2.5-flash', temperature: 0.2, maxTokens: 800 },
		token_risk: { model: 'deepseek/deepseek-chat', fallback: 'google/gemini-2.5-flash', temperature: 0.1, maxTokens: 900 },
		technical_analyst: { model: 'deepseek/deepseek-chat', fallback: 'google/gemini-2.5-flash', temperature: 0.2, maxTokens: 1000 },
		debate_bull: { model: 'google/gemini-2.5-flash', fallback: 'openai/gpt-4o-mini', temperature: 0.45, maxTokens: 700 },
		debate_bear: { model: 'deepseek/deepseek-chat', fallback: 'openai/gpt-4o-mini', temperature: 0.35, maxTokens: 700 },
		trading_chair: { model: 'google/gemini-2.5-pro', fallback: 'deepseek/deepseek-r1', temperature: 0.15, maxTokens: 1200 },
		weekly_retrospective: { model: 'google/gemini-2.5-pro', fallback: 'deepseek/deepseek-r1', temperature: 0.15, maxTokens: 1800 }
	},
	seimbang: {
		opportunity_scanner: { model: 'google/gemini-2.5-flash', fallback: 'openai/gpt-4o-mini', temperature: 0.25, maxTokens: 1100 },
		smart_money: { model: 'deepseek/deepseek-chat', fallback: 'google/gemini-2.5-flash', temperature: 0.25, maxTokens: 900 },
		wallet_profiler: { model: 'google/gemini-2.5-flash', fallback: 'openai/gpt-4o-mini', temperature: 0.2, maxTokens: 900 },
		pnl_auditor: { model: 'openai/gpt-4o-mini', fallback: 'google/gemini-2.5-flash', temperature: 0.2, maxTokens: 900 },
		token_risk: { model: 'anthropic/claude-3.5-sonnet', fallback: 'google/gemini-2.5-pro', temperature: 0.1, maxTokens: 1000 },
		technical_analyst: { model: 'deepseek/deepseek-r1', fallback: 'openai/gpt-4o', temperature: 0.2, maxTokens: 1200 },
		debate_bull: { model: 'openai/gpt-4o', fallback: 'anthropic/claude-3.5-sonnet', temperature: 0.5, maxTokens: 800 },
		debate_bear: { model: 'anthropic/claude-3.5-sonnet', fallback: 'deepseek/deepseek-r1', temperature: 0.4, maxTokens: 800 },
		trading_chair: { model: 'anthropic/claude-3.7-sonnet', fallback: 'openai/o3-mini', temperature: 0.15, maxTokens: 1400 },
		weekly_retrospective: { model: 'anthropic/claude-3.7-sonnet', fallback: 'google/gemini-2.5-pro', temperature: 0.15, maxTokens: 2000 }
	},
	pro: {
		opportunity_scanner: { model: 'google/gemini-2.5-pro', fallback: 'openai/gpt-4o', temperature: 0.2, maxTokens: 1200 },
		smart_money: { model: 'openai/gpt-4o', fallback: 'anthropic/claude-3.5-sonnet', temperature: 0.2, maxTokens: 1000 },
		wallet_profiler: { model: 'anthropic/claude-3.5-sonnet', fallback: 'google/gemini-2.5-pro', temperature: 0.15, maxTokens: 1000 },
		pnl_auditor: { model: 'openai/o3-mini', fallback: 'anthropic/claude-3.5-sonnet', temperature: 0.15, maxTokens: 1000 },
		token_risk: { model: 'anthropic/claude-3.7-sonnet', fallback: 'google/gemini-2.5-pro', temperature: 0.1, maxTokens: 1200 },
		technical_analyst: { model: 'deepseek/deepseek-r1', fallback: 'openai/o3-mini', temperature: 0.15, maxTokens: 1400 },
		debate_bull: { model: 'openai/gpt-4o', fallback: 'anthropic/claude-3.7-sonnet', temperature: 0.45, maxTokens: 1000 },
		debate_bear: { model: 'anthropic/claude-3.7-sonnet', fallback: 'deepseek/deepseek-r1', temperature: 0.35, maxTokens: 1000 },
		trading_chair: { model: 'anthropic/claude-3.7-sonnet', fallback: 'openai/o3-mini', temperature: 0.1, maxTokens: 1600 },
		weekly_retrospective: { model: 'anthropic/claude-3.7-sonnet', fallback: 'openai/o3-mini', temperature: 0.1, maxTokens: 2400 }
	}
};

export const DEFAULT_AUTOMATION: AutomationConfig = {
	dailyScanEnabled: true,
	scanIntervalMinutes: 240,
	minOpportunityScore: 72,
	autoDebateScanner: true,
	autoTradeWhaleSignals: false,
	minWhaleTxUsd: 5000,
	executionMode: 'semi-auto',
	weeklyReviewEnabled: true,
	weeklyReviewDay: 'Minggu',
	weeklyReviewHourWib: 21,
	weeklyApplyMode: 'review-and-approve'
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
		addedAt: Date.now() - 86_400_000 * 14
	},
	{
		address: '9mQv3bT7kL2wP5xR8nC1jF4hD6sA9eG3uY2vK7pM',
		label: 'Jupiter Whale Accumulator',
		winRatePct: 64.1,
		avgTradeUsd: 42000,
		active: true,
		addedAt: Date.now() - 86_400_000 * 9
	},
	{
		address: '4bNn8xK2qW6rM9vT3cP7jH1fD5sA8eG2uZ4yL6mQ',
		label: 'Memecoin Momentum Fund',
		winRatePct: 58.7,
		avgTradeUsd: 11800,
		active: false,
		addedAt: Date.now() - 86_400_000 * 4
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
