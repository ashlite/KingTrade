import {
	ALL_AGENT_IDS,
	DEFAULT_HUNTER_THRESHOLDS,
	DEFAULT_LLM_BUDGET,
	DEFAULT_MARKET_STATE,
	DEFAULT_SCHEDULES,
	DEFAULT_WHALE_SCRAPER_STATE,
	ROUTING_PRESETS,
	SCHEDULE_PRESETS,
	WHALE_SCRAPER_WALLET_LIMIT,
	buildRoutingPreset,
	createDefaultAgents,
	createDefaultAgentState,
	normalizeRoutingPreset
} from './defaults.ts';
import { createInitialPlaybook } from './initialPlaybook.ts';
import type {
	AgentDecision,
	AgentExecutionMode,
	AgentId,
	AgentPlaybookVersion,
	AgentSignal,
	AgentStateV2,
	DiscoveryIntensity,
	IntrospectionReport,
	LegacyArchivedPlaybook,
	ModuleModelConfig,
	PositionPlan,
	PositionReview,
	TradeProposal
} from './types.ts';

const MAX_SIGNALS = 100;
const MAX_PROPOSALS = 40;
const MAX_FILTER_LOG = 80;
const MAX_SPEND_LOG = 300;
const MAX_DECISIONS = 100;
const MAX_REVIEWS = 60;
const MAX_INTROSPECTIONS = 20;
const MAX_PLAYBOOKS = 20;
const MAX_WHALE_SIGNALS = 30;

export interface AgentMigrationSummary {
	fromVersion: 1 | 2 | null;
	migrated: boolean;
	inheritedConfigs: AgentId[];
	archivedPlaybooks: number;
	legacyReviews: number;
}

export interface AgentMigrationResult {
	state: AgentStateV2;
	summary: AgentMigrationSummary;
}

export function isAgentStateV2(raw: unknown): raw is AgentStateV2 {
	return (
		Boolean(raw) &&
		typeof raw === 'object' &&
		!Array.isArray(raw) &&
		(raw as { schemaVersion?: unknown }).schemaVersion === 2
	);
}

export function isLegacyAgentState(raw: unknown): boolean {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
	if (isAgentStateV2(raw)) return false;
	const source = raw as Record<string, unknown>;
	if (source.schemaVersion === 1) return true;
	return [
		'autoTraderEnabled',
		'moduleConfigs',
		'guardrails',
		'automation',
		'playbooks',
		'weeklyReviews',
		'opportunities',
		'debateRuns',
		'whales',
		'whaleSignals',
		'lastDiscoveryAt',
		'lastWeeklyReviewAt'
	].some((key) => key in source);
}

function numberOr(value: unknown, fallback: number): number {
	const num = Number(value);
	return Number.isFinite(num) ? num : fallback;
}

function validNumber(value: unknown, min: number, max: number, fallback: number): number {
	const num = Number(value);
	if (!Number.isFinite(num)) return fallback;
	return Math.max(min, Math.min(max, num));
}

function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

function normalizeConfig(base: ModuleModelConfig, raw: unknown): ModuleModelConfig {
	const source = raw && typeof raw === 'object' ? (raw as Partial<ModuleModelConfig>) : {};
	return {
		model: typeof source.model === 'string' && source.model ? source.model : base.model,
		fallback: typeof source.fallback === 'string' && source.fallback ? source.fallback : base.fallback,
		temperature: validNumber(source.temperature, 0, 2, base.temperature),
		maxTokens: Math.max(100, Math.round(numberOr(source.maxTokens, base.maxTokens)))
	};
}

/** Normalizes a schema v2 agent state (caps collections, fills missing fields). */
export function normalizeAgentStateV2(raw: unknown, now: number = Date.now()): AgentStateV2 {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return createDefaultAgentState(now);
	}
	const source = clone(raw) as Partial<AgentStateV2>;
	const defaults = createDefaultAgentState(now);
	const preset = normalizeRoutingPreset(source.routingPreset) ?? 'balanced';
	const presetConfigs = preset === 'custom' ? ROUTING_PRESETS.balanced : ROUTING_PRESETS[preset];
	const moduleConfigs = {} as Record<AgentId, ModuleModelConfig>;
	for (const agentId of ALL_AGENT_IDS) {
		moduleConfigs[agentId] = normalizeConfig(
			presetConfigs[agentId] ?? defaults.moduleConfigs[agentId],
			source.moduleConfigs?.[agentId]
		);
	}
	const agents = createDefaultAgents();
	for (const agentId of ALL_AGENT_IDS) {
		const stored = source.agents?.[agentId];
		if (stored && typeof stored === 'object') {
			agents[agentId] = { enabled: stored.enabled !== false };
		}
	}
	const schedules = {
		intensity: (['low', 'medium', 'high', 'custom'].includes(String(source.schedules?.intensity))
			? source.schedules?.intensity
			: DEFAULT_SCHEDULES.intensity) as DiscoveryIntensity,
		hunterMinutes: Math.round(validNumber(source.schedules?.hunterMinutes, 5, 1440, DEFAULT_SCHEDULES.hunterMinutes)),
		researcherTrendMinutes: Math.round(
			validNumber(source.schedules?.researcherTrendMinutes, 5, 1440, DEFAULT_SCHEDULES.researcherTrendMinutes)
		),
		researcherNewsMinutes: Math.round(
			validNumber(source.schedules?.researcherNewsMinutes, 5, 1440, DEFAULT_SCHEDULES.researcherNewsMinutes)
		),
		analystMinutes: Math.round(validNumber(source.schedules?.analystMinutes, 5, 1440, DEFAULT_SCHEDULES.analystMinutes)),
		supervisorMarketMinutes: Math.round(
			validNumber(source.schedules?.supervisorMarketMinutes, 5, 1440, DEFAULT_SCHEDULES.supervisorMarketMinutes)
		)
	};
	const hunterThresholds = {
		minLiquidityUsd: Math.max(0, numberOr(source.hunterThresholds?.minLiquidityUsd, DEFAULT_HUNTER_THRESHOLDS.minLiquidityUsd)),
		maxTop10HoldersPct: validNumber(source.hunterThresholds?.maxTop10HoldersPct, 1, 100, DEFAULT_HUNTER_THRESHOLDS.maxTop10HoldersPct),
		maxDevWalletPct: validNumber(source.hunterThresholds?.maxDevWalletPct, 1, 100, DEFAULT_HUNTER_THRESHOLDS.maxDevWalletPct),
		allowUnverified: source.hunterThresholds?.allowUnverified === true,
		minWhaleTxUsd: Math.max(0, numberOr(source.hunterThresholds?.minWhaleTxUsd, DEFAULT_HUNTER_THRESHOLDS.minWhaleTxUsd)),
		maxCandidatesPerScan: Math.round(
			validNumber(source.hunterThresholds?.maxCandidatesPerScan, 1, 20, DEFAULT_HUNTER_THRESHOLDS.maxCandidatesPerScan)
		)
	};
	const playbooks = (Array.isArray(source.playbooks) ? source.playbooks : defaults.playbooks)
		.filter(
			(playbook): playbook is AgentPlaybookVersion =>
				Boolean(playbook) &&
				typeof playbook === 'object' &&
				Number.isFinite(Number((playbook as AgentPlaybookVersion).version)) &&
				Array.isArray((playbook as AgentPlaybookVersion).rules)
		)
		.slice(0, MAX_PLAYBOOKS);
	const safePlaybooks = playbooks.length > 0 ? playbooks : defaults.playbooks;
	const activeVersion = source.activePlaybookVersion;
	const activePlaybookVersion = safePlaybooks.some((playbook) => playbook.version === activeVersion)
		? Number(activeVersion)
		: safePlaybooks[0].version;

	const state: AgentStateV2 = {
		schemaVersion: 2,
		teamEnabled: source.teamEnabled === true,
		executionMode:
			source.executionMode === 'advisory' ||
			source.executionMode === 'semi-auto' ||
			source.executionMode === 'auto-paper'
				? source.executionMode
				: defaults.executionMode,
		agents,
		moduleConfigs,
		routingPreset: preset,
		schedules,
		hunterThresholds,
		hunterUseWhaleSignals: source.hunterUseWhaleSignals === true,
		llmBudget: {
			maxCostPerCallUsd: Math.max(
				0,
				numberOr(source.llmBudget?.maxCostPerCallUsd, DEFAULT_LLM_BUDGET.maxCostPerCallUsd)
			),
			maxDailyCostUsd: Math.max(0, numberOr(source.llmBudget?.maxDailyCostUsd, DEFAULT_LLM_BUDGET.maxDailyCostUsd))
		},
		introspectionApplyMode: source.introspectionApplyMode === 'auto-apply' ? 'auto-apply' : 'review-and-approve',
		market: {
			regime:
				source.market?.regime === 'risk-on' || source.market?.regime === 'risk-off' || source.market?.regime === 'neutral'
					? source.market.regime
					: DEFAULT_MARKET_STATE.regime,
			activeCapitalPct: validNumber(source.market?.activeCapitalPct, 0, 100, DEFAULT_MARKET_STATE.activeCapitalPct),
			checkedAt: typeof source.market?.checkedAt === 'number' ? source.market.checkedAt : null,
			summary: typeof source.market?.summary === 'string' ? source.market.summary : DEFAULT_MARKET_STATE.summary
		},
		overrides:
			source.overrides && typeof source.overrides === 'object' && !Array.isArray(source.overrides)
				? source.overrides
				: {},
		tradingPausedUntil: typeof source.tradingPausedUntil === 'number' ? source.tradingPausedUntil : null,
		pauseReason: typeof source.pauseReason === 'string' ? source.pauseReason : null,
		lossStreak: Math.max(0, Math.round(numberOr(source.lossStreak, 0))),
		signals: (Array.isArray(source.signals) ? source.signals : []).filter(Boolean).slice(0, MAX_SIGNALS) as AgentSignal[],
		proposals: (Array.isArray(source.proposals) ? source.proposals : []).filter(Boolean).slice(0, MAX_PROPOSALS) as TradeProposal[],
		filterLog: (Array.isArray(source.filterLog) ? source.filterLog : []).filter(Boolean).slice(0, MAX_FILTER_LOG),
		spendLog: (Array.isArray(source.spendLog) ? source.spendLog : []).filter(Boolean).slice(0, MAX_SPEND_LOG),
		decisions: (Array.isArray(source.decisions) ? source.decisions : []).filter(Boolean).slice(0, MAX_DECISIONS) as AgentDecision[],
		positionPlans: (Array.isArray(source.positionPlans) ? source.positionPlans : []).filter(Boolean) as PositionPlan[],
		reviews: (Array.isArray(source.reviews) ? source.reviews : []).filter(Boolean).slice(0, MAX_REVIEWS) as PositionReview[],
		introspections: (Array.isArray(source.introspections) ? source.introspections : [])
			.filter(Boolean)
			.slice(0, MAX_INTROSPECTIONS) as IntrospectionReport[],
		lastIntrospectionAt: typeof source.lastIntrospectionAt === 'number' ? source.lastIntrospectionAt : null,
		playbooks: safePlaybooks,
		activePlaybookVersion,
		whales: (Array.isArray(source.whales) ? source.whales : defaults.whales).slice(0, WHALE_SCRAPER_WALLET_LIMIT),
		whaleSignals: (Array.isArray(source.whaleSignals) ? source.whaleSignals : []).slice(0, MAX_WHALE_SIGNALS),
		scraperState: { ...DEFAULT_WHALE_SCRAPER_STATE, ...(source.scraperState ?? {}) },
		serverAutomation:
			source.serverAutomation && typeof source.serverAutomation === 'object' ? source.serverAutomation : {},
		lastHunterScanAt: typeof source.lastHunterScanAt === 'number' ? source.lastHunterScanAt : null,
		lastResearcherTrendAt: typeof source.lastResearcherTrendAt === 'number' ? source.lastResearcherTrendAt : null,
		lastResearcherNewsAt: typeof source.lastResearcherNewsAt === 'number' ? source.lastResearcherNewsAt : null,
		lastAnalystScanAt: typeof source.lastAnalystScanAt === 'number' ? source.lastAnalystScanAt : null,
		lastSupervisorMarketAt: typeof source.lastSupervisorMarketAt === 'number' ? source.lastSupervisorMarketAt : null
	};
	if (Array.isArray(source.legacyPlaybooks) && source.legacyPlaybooks.length > 0) {
		state.legacyPlaybooks = source.legacyPlaybooks.slice(0, MAX_PLAYBOOKS);
	}
	return state;
}

function mapLegacyModule(moduleId: unknown): AgentId {
	switch (moduleId) {
		case 'trading_chair':
		case 'token_risk':
			return 'supervisor';
		case 'opportunity_scanner':
		case 'smart_money':
			return 'hunter';
		case 'wallet_profiler':
		case 'pnl_auditor':
			return 'researcher';
		case 'technical_analyst':
			return 'analyst';
		case 'debate_bull':
		case 'debate_bear':
			return 'advocate';
		case 'weekly_retrospective':
			return 'coach';
		default:
			return 'coach';
	}
}

/**
 * Migrates the legacy 10-module agent state (v1) to the six-agent team state (v2).
 * The team is switched off, the active playbook becomes the initial playbook with the
 * user's previous risk values, old playbooks are archived and legacy reviews become
 * read-only introspection history. Idempotent for v2 state.
 */
export function migrateAgentState(raw: unknown, now: number = Date.now()): AgentMigrationResult {
	if (isAgentStateV2(raw)) {
		return {
			state: normalizeAgentStateV2(raw, now),
			summary: { fromVersion: 2, migrated: false, inheritedConfigs: [], archivedPlaybooks: 0, legacyReviews: 0 }
		};
	}
	if (!isLegacyAgentState(raw)) {
		return {
			state: createDefaultAgentState(now),
			summary: { fromVersion: null, migrated: false, inheritedConfigs: [], archivedPlaybooks: 0, legacyReviews: 0 }
		};
	}

	const source = raw as Record<string, unknown>;
	const preset = normalizeRoutingPreset(source.routingPreset) ?? 'balanced';
	const presetConfigs: Record<AgentId, ModuleModelConfig> =
		ROUTING_PRESETS[preset === 'custom' ? 'balanced' : preset];
	const oldConfigs =
		source.moduleConfigs && typeof source.moduleConfigs === 'object'
			? (source.moduleConfigs as Record<string, unknown>)
			: {};
	const inheritedConfigs: AgentId[] = [];
	const moduleConfigs = {} as Record<AgentId, ModuleModelConfig>;
	for (const agentId of ALL_AGENT_IDS) {
		moduleConfigs[agentId] = normalizeConfig(presetConfigs[agentId], undefined);
	}
	const inherit = (agentId: AgentId, oldModule: string) => {
		if (oldConfigs[oldModule] && typeof oldConfigs[oldModule] === 'object') {
			moduleConfigs[agentId] = normalizeConfig(presetConfigs[agentId], oldConfigs[oldModule]);
			inheritedConfigs.push(agentId);
		}
	};
	inherit('supervisor', 'trading_chair');
	inherit('analyst', 'technical_analyst');
	inherit('coach', 'weekly_retrospective');

	const oldGuardrails =
		source.guardrails && typeof source.guardrails === 'object'
			? (source.guardrails as Record<string, unknown>)
			: {};
	const minConfidence = validNumber(oldGuardrails.minConfidence, 0, 100, 70);
	const maxPositionPct = validNumber(oldGuardrails.maxPositionPct, 0, 100, 10);
	const maxConcurrentPositions = Math.round(validNumber(oldGuardrails.maxConcurrentPositions, 1, 50, 5));
	const maxDailyLossPct = validNumber(oldGuardrails.maxDailyLossPct, 0, 100, 5);
	const maxSlippagePct = validNumber(oldGuardrails.maxSlippagePct, 0, 100, 1);
	const initialPlaybook = createInitialPlaybook({
		createdAt: now,
		minConfidence,
		maxPositionPct,
		maxConcurrentPositions,
		maxDailyLossPct,
		maxSlippagePct
	});

	const oldAutomation =
		source.automation && typeof source.automation === 'object'
			? (source.automation as Record<string, unknown>)
			: {};
	const intensityRaw = String(oldAutomation.discoveryIntensity ?? 'medium');
	const intensity: DiscoveryIntensity =
		intensityRaw === 'low' || intensityRaw === 'high' || intensityRaw === 'custom' ? intensityRaw : 'medium';
	const scheduleBase = intensity === 'custom' ? SCHEDULE_PRESETS.medium : SCHEDULE_PRESETS[intensity];
	const oldInterval = Math.round(Number(oldAutomation.scanIntervalMinutes));
	const hunterMinutes = Number.isFinite(oldInterval) && oldInterval > 0
		? Math.max(5, Math.min(1440, oldInterval))
		: scheduleBase.hunterMinutes;
	const schedules = {
		intensity,
		...scheduleBase,
		hunterMinutes
	};

	const weeklyApplyMode = oldAutomation.weeklyApplyMode;
	const introspectionApplyMode = weeklyApplyMode === 'auto-apply-bounded' ? 'auto-apply' : 'review-and-approve';
	const lastIntrospectionAt =
		typeof source.lastWeeklyReviewAt === 'number' ? source.lastWeeklyReviewAt : null;

	const legacyReviewsRaw = Array.isArray(source.weeklyReviews) ? source.weeklyReviews : [];
	const introspections: IntrospectionReport[] = legacyReviewsRaw
		.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
		.map((review, index) => {
			const createdAt = numberOr(review.createdAt, now);
			const summary =
				review.summary && typeof review.summary === 'object'
					? (review.summary as Record<string, unknown>)
					: {};
			const calibration = Array.isArray(review.agentCalibration)
				? (review.agentCalibration as Array<Record<string, unknown>>)
				: [];
			const updates = Array.isArray(review.playbookUpdates)
				? (review.playbookUpdates as Array<Record<string, unknown>>)
				: [];
			const status =
				review.status === 'approved'
					? 'approved'
					: review.status === 'rejected'
						? 'rejected'
						: 'pending_approval';
			return {
				id: typeof review.reviewId === 'string' && review.reviewId ? review.reviewId : `legacy-review-${index}`,
				createdAt,
				from: 0,
				to: createdAt,
				summary: {
					positionsReviewed: 0,
					ratedPositions: 0,
					averageRating: null,
					realizedPnlUsd: numberOr(summary.realizedPnlUsd, 0),
					winRatePct: numberOr(summary.winRatePct, 0)
				},
				byOrigin: [],
				agentCalibration: calibration.map((item) => ({
					agent: mapLegacyModule(item.module),
					label: String(item.label ?? 'Legacy module'),
					note: String(item.note ?? '')
				})),
				ratingInsights: [],
				playbookUpdates: updates.map((item) => ({
					targetAgent: mapLegacyModule(item.targetModule),
					rule: String(item.rule ?? '')
				})),
				proposedPlaybookVersion: numberOr(review.proposedPlaybookVersion, 1),
				status,
				model: String(review.modelUsed ?? ''),
				source: review.source === 'live' ? 'live' : 'simulated',
				legacy: true
			} satisfies IntrospectionReport;
		})
		.slice(0, MAX_INTROSPECTIONS);

	const legacyPlaybooksRaw = Array.isArray(source.playbooks) ? source.playbooks : [];
	const legacyPlaybooks: LegacyArchivedPlaybook[] = legacyPlaybooksRaw
		.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
		.map((playbook, index) => ({
			version: numberOr(playbook.version, index + 1),
			createdAt: numberOr(playbook.createdAt, now),
			note: String(playbook.note ?? ''),
			rules: Array.isArray(playbook.rules)
				? (playbook.rules as Array<Record<string, unknown>>).map((rule) => ({
						targetModule: typeof rule.targetModule === 'string' ? rule.targetModule : undefined,
						rule: String(rule.rule ?? '')
					}))
				: []
		}))
		.slice(0, MAX_PLAYBOOKS);

	const base = createDefaultAgentState(now);
	const state: AgentStateV2 = {
		...base,
		teamEnabled: false,
		executionMode:
			oldAutomation.executionMode === 'advisory' ||
			oldAutomation.executionMode === 'semi-auto' ||
			oldAutomation.executionMode === 'auto-paper'
				? (oldAutomation.executionMode as AgentExecutionMode)
				: base.executionMode,
		moduleConfigs,
		routingPreset: preset,
		schedules,
		llmBudget: {
			maxCostPerCallUsd: Math.max(0, numberOr(oldGuardrails.maxCostPerRunUsd, DEFAULT_LLM_BUDGET.maxCostPerCallUsd)),
			maxDailyCostUsd: Math.max(0, numberOr(oldGuardrails.maxDailyCostUsd, DEFAULT_LLM_BUDGET.maxDailyCostUsd))
		},
		introspectionApplyMode,
		playbooks: [initialPlaybook],
		activePlaybookVersion: 1,
		introspections,
		lastIntrospectionAt,
		whales: Array.isArray(source.whales) && source.whales.length > 0
			? (source.whales as AgentStateV2['whales']).slice(0, WHALE_SCRAPER_WALLET_LIMIT)
			: base.whales,
		whaleSignals: Array.isArray(source.whaleSignals)
			? (source.whaleSignals as AgentStateV2['whaleSignals']).slice(0, MAX_WHALE_SIGNALS)
			: [],
		scraperState: {
			...DEFAULT_WHALE_SCRAPER_STATE,
			...(source.scraperState && typeof source.scraperState === 'object'
				? (source.scraperState as Partial<AgentStateV2['scraperState']>)
				: {})
		},
		serverAutomation:
			source.serverAutomation && typeof source.serverAutomation === 'object'
				? (source.serverAutomation as AgentStateV2['serverAutomation'])
				: {},
		lastHunterScanAt: typeof source.lastDiscoveryAt === 'number' ? source.lastDiscoveryAt : null,
		hunterThresholds: {
			...DEFAULT_HUNTER_THRESHOLDS,
			minWhaleTxUsd: Math.max(
				0,
				numberOr(oldAutomation.minWhaleTxUsd, DEFAULT_HUNTER_THRESHOLDS.minWhaleTxUsd)
			)
		}
	};
	if (legacyPlaybooks.length > 0) state.legacyPlaybooks = clone(legacyPlaybooks);
	return {
		state,
		summary: {
			fromVersion: 1,
			migrated: true,
			inheritedConfigs,
			archivedPlaybooks: legacyPlaybooks.length,
			legacyReviews: introspections.length
		}
	};
}

/**
 * Account reset: stops the team, restores the initial playbook (version 1) and clears every
 * playbook version, introspection report and piece of team activity. Settings (agents, models,
 * schedules, LLM budget, introspective apply mode, execution mode) and the whale lists are kept.
 */
export function resetAgentStateForAccountReset(raw: AgentStateV2, now: number = Date.now()): AgentStateV2 {
	const state = normalizeAgentStateV2(raw, now);
	const reset = createDefaultAgentState(now);
	return {
		...state,
		schemaVersion: 2,
		teamEnabled: false,
		market: { ...DEFAULT_MARKET_STATE },
		overrides: {},
		tradingPausedUntil: null,
		pauseReason: null,
		lossStreak: 0,
		signals: [],
		proposals: [],
		filterLog: [],
		decisions: [],
		positionPlans: [],
		reviews: [],
		introspections: [],
		lastIntrospectionAt: null,
		playbooks: [createInitialPlaybook({ createdAt: now })],
		activePlaybookVersion: 1,
		legacyPlaybooks: undefined,
		whaleSignals: [],
		lastHunterScanAt: null,
		lastResearcherTrendAt: null,
		lastResearcherNewsAt: null,
		lastAnalystScanAt: null,
		lastSupervisorMarketAt: null,
		serverAutomation: {},
		whales: state.whales.length > 0 ? state.whales : reset.whales,
		scraperState: { ...state.scraperState },
		spendLog: state.spendLog
	};
}

// Keep buildRoutingPreset imported for callers that re-export defaults; also avoids unused import removal drift.
export { buildRoutingPreset };
