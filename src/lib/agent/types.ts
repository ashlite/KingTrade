/** Legacy Bull/Bear/Chair shapes kept only for the Phase 2 decision bridge and its tests. */
export interface DebateMessage {
	module: string;
	label: string;
	model?: string;
	stance: 'BULLISH' | 'BEARISH' | 'CAUTIOUS' | 'NEUTRAL' | 'BUY' | 'SELL' | 'HOLD';
	round: number;
	summary: string;
	keyPoints: string[];
}

export interface DebateRun {
	runId: string;
	symbol: string;
	priceAtRun: number;
	timestamp: number;
	playbookVersion: number;
	trigger: { source: string; detail: string; whaleEntryPrice?: number; whaleBuyUsd?: number };
	executionMode: 'advisory' | 'semi-auto' | 'auto-paper';
	decision: {
		action: 'BUY' | 'SELL' | 'HOLD';
		confidence: number;
		allocationPct: number;
		slippagePct: number;
		stopLossPct: number;
		takeProfitPct: number;
		reasoning: string;
		riskVeto: boolean;
	};
	guardrails: {
		passed: boolean;
		blockedReasons: string[];
		checks: Array<{ label: string; ok: boolean; detail: string }>;
	};
	transcript: DebateMessage[];
	usage: { totalTokens: number; estimatedCostUsd: number };
	executionStatus: string;
	source: 'live' | 'simulated';
	positionId?: string;
}

export type AgentId = 'supervisor' | 'hunter' | 'researcher' | 'analyst' | 'advocate' | 'coach';
export type AgentExecutionMode = 'advisory' | 'semi-auto' | 'auto-paper';
export type RoutingPreset = 'economy' | 'balanced' | 'pro' | 'custom';
export type DiscoveryIntensity = 'low' | 'medium' | 'high' | 'custom';
export type IntrospectionApplyMode = 'review-and-approve' | 'auto-apply';
export type MarketRegime = 'risk-on' | 'neutral' | 'risk-off';
export type AgentSource = 'live' | 'simulated';

export interface OpenRouterModelInfo {
	id: string;
	name: string;
	promptPricePerM: number;
	completionPricePerM: number;
	contextLength: number;
	/** Unix timestamp (seconds) when the model was added on OpenRouter. */
	created?: number;
	/** True when OpenRouter gives no fixed price (e.g. auto routers). */
	pricingUnknown?: boolean;
}

export interface ModuleModelConfig {
	model: string;
	fallback: string;
	temperature: number;
	maxTokens: number;
}

export interface AgentOverride {
	paused: boolean;
	reason: string;
	until: number | null;
	decidedAt: number;
}

export interface TeamSchedules {
	intensity: DiscoveryIntensity;
	hunterMinutes: number;
	researcherTrendMinutes: number;
	researcherNewsMinutes: number;
	analystMinutes: number;
	supervisorMarketMinutes: number;
}

export interface HunterThresholds {
	minLiquidityUsd: number;
	maxTop10HoldersPct: number;
	maxDevWalletPct: number;
	allowUnverified: boolean;
	minWhaleTxUsd: number;
	maxCandidatesPerScan: number;
}

export interface LlmBudget {
	maxCostPerCallUsd: number;
	maxDailyCostUsd: number;
}

export interface TeamMarketState {
	regime: MarketRegime;
	activeCapitalPct: number;
	checkedAt: number | null;
	summary: string;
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
	mint?: string;
	side: 'buy' | 'sell';
	usdValue: number;
	entryPrice: number;
	timestamp: number;
	status: 'new' | 'debated' | 'executed' | 'blocked';
	source?: 'simulated' | 'webhook' | 'manual';
	txSignature?: string;
	analysis?: string;
	analysisStance?: string;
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

export interface ServerAutomationState {
	lastRunAt?: number | null;
	lastAction?: string | null;
	lastError?: string | null;
	lastScrapeAttemptAt?: number | null;
	lastWeeklyAttemptAt?: number | null;
}

export interface HunterSignalPayload {
	mint: string;
	symbol: string;
	name: string;
	price: number;
	liquidityUsd: number;
	marketCapUsd: number;
	volume24hUsd: number;
	top10HoldersPct: number | null;
	devWalletPct: number | null;
	devWalletLocked: boolean | null;
	holdersVerified: boolean;
	liquidityVerified: boolean;
	source: string;
	creator?: string;
	socials?: { twitter?: string; telegram?: string; website?: string };
	ageMinutes?: number;
}

/** One agent's output. */
export interface AgentSignal {
	id: string;
	agent: AgentId;
	symbol: string;
	mint?: string;
	kind: 'hunter' | 'research' | 'analyst' | 'advocate' | 'alert' | 'pause-request';
	summary: string;
	/** Agent-specific verdict, e.g. legit/suspicious, buy/wait/avoid, object/no_objection. */
	verdict: string;
	payload: Record<string, unknown>;
	score?: number;
	model: string;
	source: AgentSource;
	createdAt: number;
}

export interface ProposalStageRecord {
	stage: 'hunter' | 'researcher' | 'analyst' | 'advocate' | 'supervisor';
	status: 'completed' | 'skipped' | 'rejected' | 'wait';
	reason?: string;
	signalId?: string;
	at: number;
}

export interface TradeProposal {
	id: string;
	mint: string;
	symbol: string;
	name: string;
	origin: 'hunter' | 'whale' | 'researcher' | 'analyst';
	stage: 'hunter' | 'researcher' | 'analyst' | 'advocate' | 'supervisor' | 'approval' | 'done';
	status: 'pending' | 'accepted' | 'rejected' | 'dropped' | 'expired';
	signalIds: string[];
	/** Recorded stages, including skipped ones, in order. */
	stages?: ProposalStageRecord[];
	/** Candidate data collected at discovery, kept so a pending proposal can resume. */
	candidateContext?: Record<string, unknown>;
	decisionId?: string;
	reason?: string;
	createdAt: number;
	updatedAt: number;
}

export interface FilterLogEntry {
	id: string;
	mint: string;
	symbol: string;
	source: string;
	reasons: string[];
	createdAt: number;
}

export interface SpendLogEntry {
	at: number;
	agent: AgentId;
	costUsd: number;
	calls: number;
}

export interface DecisionPlan {
	takeProfitSteps: Array<{ price: number; closePct: number }>;
	stopLossPrice?: number;
}

export interface AgentDecision {
	id: string;
	mint?: string;
	symbol: string;
	positionId?: string;
	kind: 'entry' | 'take-profit' | 'stop-loss' | 'emergency-exit' | 'pause' | 'market-regime' | 'agent-toggle';
	action: 'BUY' | 'SELL' | 'PARTIAL_CLOSE' | 'HOLD' | 'REJECT' | 'PAUSE' | 'SET_REGIME' | 'TOGGLE_AGENT';
	confidence: number;
	allocationPct?: number;
	closePct?: number;
	reasoning: string;
	inputs: Array<{ agent: AgentId; signalId: string; summary: string }>;
	validation: { ok: boolean; reasons: string[] };
	plan?: DecisionPlan;
	approval: 'not-needed' | 'pending' | 'approved' | 'rejected' | 'expired';
	executionStatus: 'executed' | 'blocked' | 'pending' | 'dismissed' | 'hold';
	playbookVersion: number;
	usage: { calls: number; estimatedCostUsd: number };
	source: AgentSource;
	createdAt: number;
	expiresAt?: number;
	decidedAt?: number;
}

export interface PositionPlan {
	positionId: string;
	mint?: string;
	symbol: string;
	origin: 'team' | 'opt-in';
	takeProfitSteps: Array<{
		id: string;
		price: number;
		closePct: number;
		status: 'pending' | 'triggered' | 'taken' | 'cancelled';
		triggeredAt?: number;
	}>;
	stopLoss: {
		price: number;
		status: 'pending' | 'triggered' | 'moved' | 'cancelled';
		triggeredAt?: number;
	} | null;
	updatedAt: number;
}

export interface PositionReview {
	id: string;
	positionId: string;
	mint?: string;
	symbol: string;
	trigger: 'take-profit' | 'stop-loss' | 'bad-news' | 'manual-close';
	/** The take-profit step that triggered this review, when applicable. */
	stepId?: string;
	/** Optional source context, e.g. the bad-news headline. */
	note?: string;
	participants: Array<{ agent: AgentId; signalId: string; summary: string }>;
	decisionId?: string;
	createdAt: number;
}

export interface IntrospectionReport {
	id: string;
	createdAt: number;
	from: number;
	to: number;
	/** Coach's narrative summary (optional for legacy reports). */
	narrative?: string;
	summary: {
		positionsReviewed: number;
		ratedPositions: number;
		averageRating: number | null;
		realizedPnlUsd: number;
		winRatePct: number;
	};
	byOrigin: Array<{ origin: string; positions: number; winRatePct: number; realizedPnlUsd: number }>;
	agentCalibration: Array<{ agent: AgentId; label: string; note: string }>;
	ratingInsights: Array<{ positionId: string; stars: number; comment: string; note: string }>;
	playbookUpdates: Array<{ targetAgent: AgentId; rule: string }>;
	proposedPlaybookVersion: number;
	status: 'pending_approval' | 'approved' | 'rejected';
	model: string;
	source: AgentSource;
	legacy?: boolean;
}

export interface AgentPlaybookRule {
	targetAgent: AgentId;
	rule: string;
}

export interface AgentPlaybookVersion {
	version: number;
	createdAt: number;
	note: string;
	rules: AgentPlaybookRule[];
}

export interface LegacyArchivedPlaybook {
	version: number;
	createdAt: number;
	note: string;
	rules: Array<{ targetModule?: string; rule: string }>;
}

export interface TeamAgentConfig {
	enabled: boolean;
}

/** Schema v2 persisted agent/team state. */
export interface AgentStateV2 {
	schemaVersion: 2;
	teamEnabled: boolean;
	executionMode: AgentExecutionMode;
	agents: Record<AgentId, TeamAgentConfig>;
	moduleConfigs: Record<AgentId, ModuleModelConfig>;
	routingPreset: RoutingPreset;
	schedules: TeamSchedules;
	hunterThresholds: HunterThresholds;
	hunterUseWhaleSignals: boolean;
	llmBudget: LlmBudget;
	introspectionApplyMode: IntrospectionApplyMode;
	market: TeamMarketState;
	overrides: Partial<Record<AgentId, AgentOverride>>;
	tradingPausedUntil: number | null;
	pauseReason: string | null;
	lossStreak: number;
	signals: AgentSignal[];
	proposals: TradeProposal[];
	filterLog: FilterLogEntry[];
	spendLog: SpendLogEntry[];
	decisions: AgentDecision[];
	positionPlans: PositionPlan[];
	reviews: PositionReview[];
	introspections: IntrospectionReport[];
	lastIntrospectionAt: number | null;
	playbooks: AgentPlaybookVersion[];
	activePlaybookVersion: number;
	legacyPlaybooks?: LegacyArchivedPlaybook[];
	whales: WhaleWallet[];
	whaleSignals: WhaleSignal[];
	scraperState: WhaleScraperState;
	serverAutomation: ServerAutomationState;
	lastHunterScanAt: number | null;
	lastResearcherTrendAt: number | null;
	lastResearcherNewsAt: number | null;
	lastAnalystScanAt: number | null;
	lastSupervisorMarketAt: number | null;
}
