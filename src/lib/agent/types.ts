export type AgentModuleId =
	| 'opportunity_scanner'
	| 'smart_money'
	| 'wallet_profiler'
	| 'pnl_auditor'
	| 'token_risk'
	| 'technical_analyst'
	| 'debate_bull'
	| 'debate_bear'
	| 'trading_chair'
	| 'weekly_retrospective';

export type AgentExecutionMode = 'advisory' | 'semi-auto' | 'auto-paper';
export type WeeklyApplyMode = 'review-and-approve' | 'auto-apply-bounded';
export type AgentStance = 'BULLISH' | 'BEARISH' | 'CAUTIOUS' | 'NEUTRAL' | 'BUY' | 'SELL' | 'HOLD';
export type RoutingPreset = 'hemat' | 'seimbang' | 'pro' | 'kustom';
export type DiscoveryIntensity = 'low' | 'medium' | 'high' | 'custom';

export interface OpenRouterModelInfo {
	id: string;
	name: string;
	promptPricePerM: number;
	completionPricePerM: number;
	contextLength: number;
	/** Unix timestamp (detik) waktu model ditambahkan di OpenRouter. */
	created?: number;
	/** True jika OpenRouter tidak memberi harga tetap (mis. router otomatis). */
	pricingUnknown?: boolean;
}

export interface ModuleModelConfig {
	model: string;
	fallback: string;
	temperature: number;
	maxTokens: number;
}

export interface AgentModuleMeta {
	id: AgentModuleId;
	label: string;
	group: 'Discovery' | 'Analis' | 'Debat & Keputusan' | 'Evaluasi';
	description: string;
}

export interface AutomationConfig {
	dailyScanEnabled: boolean;
	/** Intensitas pencarian peluang otomatis saat Auto-Trader aktif. */
	discoveryIntensity: DiscoveryIntensity;
	/** Interval efektif (menit); dipakai langsung saat discoveryIntensity = 'custom'. */
	scanIntervalMinutes: number;
	minOpportunityScore: number;
	autoDebateScanner: boolean;
	autoTradeWhaleSignals: boolean;
	minWhaleTxUsd: number;
	executionMode: AgentExecutionMode;
	/** Whale Scrapper mencari & memperbarui posisi 100 wallet top setiap 3 hari. */
	whaleScraperEnabled: boolean;
	weeklyReviewEnabled: boolean;
	weeklyReviewDay: string;
	weeklyReviewHourWib: number;
	weeklyApplyMode: WeeklyApplyMode;
}

export interface GuardrailsConfig {
	minConfidence: number;
	maxPositionPct: number;
	maxConcurrentPositions: number;
	maxDailyLossPct: number;
	whaleAntiChasePct: number;
	maxSlippagePct: number;
	cooldownSeconds: number;
	maxCostPerRunUsd: number;
	maxDailyCostUsd: number;
}

export interface WhalePosition {
	symbol: string;
	mint?: string;
	amount: number;
	valueUsd: number;
	sharePct: number;
	entryPrice?: number;
	pnlPct?: number;
	updatedAt: number;
}

export interface WhaleWallet {
	address: string;
	label: string;
	winRatePct: number;
	avgTradeUsd: number;
	active: boolean;
	addedAt: number;
	/** Peringkat 1–100 hasil Whale Scrapper. */
	rank?: number;
	source?: 'manual' | 'scrapper';
	lastScrapedAt?: number;
	positions?: WhalePosition[];
}

export interface WhaleSignal {
	id: string;
	walletAddress: string;
	walletLabel: string;
	walletWinRatePct: number;
	symbol: string;
	side: 'buy' | 'sell';
	usdValue: number;
	entryPrice: number;
	timestamp: number;
	status: 'new' | 'debated' | 'executed' | 'blocked';
	/** Asal sinyal: simulasi lokal atau webhook trading wallet (Helius). */
	source?: 'simulated' | 'webhook' | 'manual';
	txSignature?: string;
	/** Hasil analisa modul smart_money (Whale Scrapper) atas sinyal trading. */
	analysis?: string;
	analysisStance?: AgentStance;
	analysisKeyPoints?: string[];
	analysisModel?: string;
	analyzedAt?: number;
}

export interface WhaleScraperState {
	lastRunAt: number | null;
	lastRunStatus: 'idle' | 'running' | 'success' | 'error';
	lastRunSource: 'live' | 'simulated' | null;
	lastRunError: string | null;
	positionsUpdated: number;
	webhookAvailable: boolean;
	webhookRegistered: boolean;
	webhookId: string | null;
	webhookRegisteredAt: number | null;
	webhookLastEventAt: number | null;
	webhookError: string | null;
}

export interface OpportunityCandidate {
	id: string;
	symbol: string;
	score: number;
	price: number;
	change24h: number;
	volume24h: number;
	liquidity: number;
	catalyst: string;
	riskNote: string;
	source: 'daily-scan' | 'whale-signal';
	createdAt: number;
	status: 'queued' | 'debated' | 'executed' | 'dismissed';
}

export interface WalletAnalysisReport {
	address: string;
	classification: string;
	riskScore: number;
	riskLevel: 'Rendah' | 'Rendah-Sedang' | 'Sedang' | 'Tinggi';
	summary: string;
	metrics: {
		estimatedEquityUsd: number;
		winRatePct: number;
		realizedPnlUsd: number;
		txCount30d: number;
		avgHoldHours: number;
		topProtocols: string[];
	};
	holdings: Array<{ symbol: string; valueUsd: number; sharePct: number }>;
	warnings: string[];
	recommendations: string[];
	source: 'live' | 'simulated';
	modelUsed: string;
	analyzedAt: number;
}

export interface DebateMessage {
	module: AgentModuleId;
	label: string;
	model: string;
	stance: AgentStance;
	round: 1 | 2 | 3;
	summary: string;
	keyPoints: string[];
}

export interface DebateDecision {
	action: 'BUY' | 'SELL' | 'HOLD';
	confidence: number;
	allocationPct: number;
	slippagePct: number;
	stopLossPct: number;
	takeProfitPct: number;
	reasoning: string;
	riskVeto: boolean;
}

export interface DebateRun {
	runId: string;
	symbol: string;
	priceAtRun: number;
	timestamp: number;
	playbookVersion: number;
	trigger: {
		source: 'manual' | 'daily-scan' | 'whale-signal';
		detail: string;
		whaleEntryPrice?: number;
		whaleBuyUsd?: number;
	};
	executionMode: AgentExecutionMode;
	decision: DebateDecision;
	guardrails: {
		passed: boolean;
		blockedReasons: string[];
		checks: Array<{ label: string; ok: boolean; detail: string }>;
	};
	transcript: DebateMessage[];
	usage: {
		totalTokens: number;
		estimatedCostUsd: number;
	};
	executionStatus: 'pending' | 'executed' | 'blocked' | 'dismissed' | 'hold';
	executedUsdc?: number;
	source: 'live' | 'simulated';
}

export interface PlaybookRule {
	targetModule: AgentModuleId;
	rule: string;
}

export interface PlaybookVersion {
	version: number;
	createdAt: number;
	note: string;
	rules: PlaybookRule[];
}

export interface ParameterProposal {
	key: keyof Pick<GuardrailsConfig, 'minConfidence' | 'whaleAntiChasePct' | 'maxSlippagePct'>;
	label: string;
	from: number;
	to: number;
	reason: string;
}

/** Status eksekusi otomasi yang dijalankan scheduler/cron di server. */
export interface ServerAutomationState {
	lastRunAt?: number | null;
	lastAction?: string | null;
	lastError?: string | null;
	lastScrapeAttemptAt?: number | null;
	lastWeeklyAttemptAt?: number | null;
}

export interface WeeklyReviewReport {
	reviewId: string;
	createdAt: number;
	periodLabel: string;
	summary: {
		totalTrades: number;
		totalDebates: number;
		winRatePct: number;
		realizedPnlUsd: number;
		bestSource: string;
		worstToken: string;
		llmCostUsd: number;
	};
	agentCalibration: Array<{
		module: AgentModuleId;
		label: string;
		note: string;
	}>;
	proposedPlaybookVersion: number;
	playbookUpdates: PlaybookRule[];
	proposedParameterChanges: ParameterProposal[];
	status: 'pending_approval' | 'approved' | 'rejected';
	modelUsed: string;
	source: 'live' | 'simulated';
}
