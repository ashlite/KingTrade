import {
	AGENT_MODULES,
	DEFAULT_AUTOMATION,
	DEFAULT_GUARDRAILS,
	DEFAULT_WHALES,
	DEFAULT_WHALE_SCRAPER_STATE,
	INITIAL_PLAYBOOK,
	ROUTING_PRESETS,
	WHALE_SCRAPER_INTERVAL_MS,
	WHALE_SCRAPER_WALLET_LIMIT,
	normalizeReviewDay,
	resolveDiscoveryIntervalMinutes
} from '#lib/agent/defaults.ts';
import type {
	AgentModuleId,
	AutomationConfig,
	DebateRun,
	GuardrailsConfig,
	ModuleModelConfig,
	OpportunityCandidate,
	PlaybookVersion,
	ServerAutomationState,
	WeeklyReviewReport,
	WhaleScraperState,
	WhaleSignal,
	WhaleWallet
} from '#lib/agent/types.ts';
import type { AuthContext, UserProfile } from '#lib/auth/types.ts';
import { WIB_OFFSET_MS, normalizeUsage, todayWib } from '#lib/auth/types.ts';
import { INITIAL_TOKENS } from '#lib/tokens.ts';
import type { SolanaToken } from '#lib/types.ts';
import {
	DEFAULT_SOL_PRICE,
	availableTokenAmount,
	derivedTrades,
	executeMarketOrder,
	fillTriggeredLimitOrders,
	findOpenPositionByMint,
	getOpenPositions
} from '#lib/trading/engine.ts';
import { debateRunToPositionDecision } from '#lib/trading/legacy.ts';
import { isLegacyTradingState, migrateTradingState } from '#lib/trading/migrate.ts';
import { computeEquityUsdc } from '#lib/trading/metrics.ts';
import type { PriceMap, TradingStateV2 } from '#lib/trading/types.ts';
import {
	runDebateTradeTask,
	runOpportunityScanTask,
	runWeeklyReviewTask,
	runWhaleAnalyzeTask,
	type TaskUsage
} from './agentTasks.ts';
import { checkAiQuota, listAllUsers } from './auth.ts';
import { getFirestoreDocument, updateFirestoreDocument } from './firebase.ts';
import { getSolanaMarkets } from './markets.ts';
import { getUserState, saveUserState } from './state.ts';
import { scrapeTopWhales, syncHeliusWebhook } from './whaleScraper.ts';

const DAY_MS = 86_400_000;
const LEGACY_SYMBOL_BY_SYMBOL = new Map(
	INITIAL_TOKENS.map((token) => [token.symbol.toUpperCase(), token.mint])
);

const WEEKDAY_INDEX: Record<string, number> = {
	minggu: 0,
	sunday: 0,
	senin: 1,
	monday: 1,
	selasa: 2,
	tuesday: 2,
	rabu: 3,
	wednesday: 3,
	kamis: 4,
	thursday: 4,
	jumat: 5,
	friday: 5,
	sabtu: 6,
	saturday: 6
};

interface AgentState extends Record<string, unknown> {
	autoTraderEnabled?: boolean;
	moduleConfigs?: Partial<Record<AgentModuleId, ModuleModelConfig>>;
	automation?: Partial<AutomationConfig>;
	guardrails?: Partial<GuardrailsConfig>;
	whales?: WhaleWallet[];
	whaleSignals?: WhaleSignal[];
	opportunities?: OpportunityCandidate[];
	debateRuns?: DebateRun[];
	playbooks?: PlaybookVersion[];
	activePlaybookVersion?: number;
	weeklyReviews?: WeeklyReviewReport[];
	lastDiscoveryAt?: number | null;
	lastDiscoverySummary?: string | null;
	nextDiscoveryAt?: number | null;
	discoveryPausedUntil?: number | null;
	lastWeeklyReviewAt?: number | null;
	nextWeeklyReviewAt?: number | null;
	scraperState?: Partial<WhaleScraperState>;
	serverAutomation?: ServerAutomationState;
}

type TradingState = TradingStateV2;

interface WhaleInboxDoc {
	signals?: WhaleSignal[];
	updatedAt?: number;
}

export interface UserAutomationSummary {
	uid: string;
	email: string;
	actions: string[];
	errors: string[];
}

export interface AutomationCycleSummary {
	trigger: string;
	startedAt: number;
	finishedAt: number;
	durationMs: number;
	usersChecked: number;
	usersProcessed: number;
	actions: string[];
	results: UserAutomationSummary[];
	skipped: boolean;
	error?: string;
}

export interface AutomationRunOptions {
	trigger?: string;
	uid?: string;
	now?: number;
	fetchFn?: typeof fetch;
}

function inboxDocPath(uid: string): string {
	return `users/${encodeURIComponent(uid)}/agentInbox/whaleWebhook`;
}

function nextWibMidnight(now: number = Date.now()): number {
	const startOfDayWib = Math.floor((now + WIB_OFFSET_MS) / DAY_MS) * DAY_MS - WIB_OFFSET_MS;
	return startOfDayWib + DAY_MS;
}

function startOfWibDay(now: number): number {
	return Math.floor((now + WIB_OFFSET_MS) / DAY_MS) * DAY_MS - WIB_OFFSET_MS;
}

function normalizeWeekday(day: unknown): number {
	if (typeof day === 'string') {
		const found = WEEKDAY_INDEX[day.trim().toLowerCase()];
		if (found !== undefined) return found;
	}
	return 0;
}

function nextWeeklyOccurrence(fromMs: number, dayName: unknown, hourWibInput: unknown): number {
	const targetDay = normalizeWeekday(dayName);
	const hourRaw = Number(hourWibInput);
	const hour = Number.isFinite(hourRaw) ? Math.max(0, Math.min(23, Math.round(hourRaw))) : 21;
	const currentDay = new Date(fromMs + WIB_OFFSET_MS).getUTCDay();
	const daysAhead = (targetDay - currentDay + 7) % 7;
	let candidate = startOfWibDay(fromMs) + daysAhead * DAY_MS + hour * 3_600_000;
	if (candidate <= fromMs) candidate += 7 * DAY_MS;
	return candidate;
}

function computeWeeklyDueAt(
	agent: AgentState,
	automation: AutomationConfig,
	now: number
): number | null {
	const latestReviewAt = (agent.weeklyReviews ?? []).reduce(
		(max, review) => Math.max(max, Number(review.createdAt) || 0),
		0
	);
	const lastWeekly =
		typeof agent.lastWeeklyReviewAt === 'number'
			? agent.lastWeeklyReviewAt
			: latestReviewAt > 0
				? latestReviewAt
				: null;
	const storedNext = typeof agent.nextWeeklyReviewAt === 'number' ? agent.nextWeeklyReviewAt : null;
	if (lastWeekly !== null) {
		const computed = nextWeeklyOccurrence(
			lastWeekly,
			automation.weeklyReviewDay,
			automation.weeklyReviewHourWib
		);
		return storedNext !== null ? Math.max(computed, storedNext) : computed;
	}
	if (storedNext !== null) return storedNext;
	// Never scheduled before: schedule the next occurrence (do not run immediately).
	return nextWeeklyOccurrence(now, automation.weeklyReviewDay, automation.weeklyReviewHourWib);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
	const num = Number(value);
	if (!Number.isFinite(num)) return fallback;
	return Math.max(min, Math.min(max, num));
}

function normalizeAutomation(raw: unknown): AutomationConfig {
	const stored = raw && typeof raw === 'object' ? (raw as Partial<AutomationConfig>) : {};
	const merged = { ...DEFAULT_AUTOMATION, ...stored };
	if (!['low', 'medium', 'high', 'custom'].includes(String(merged.discoveryIntensity))) {
		merged.discoveryIntensity = DEFAULT_AUTOMATION.discoveryIntensity;
	}
	merged.scanIntervalMinutes = resolveDiscoveryIntervalMinutes(merged);
	merged.minOpportunityScore = clampNumber(
		merged.minOpportunityScore,
		0,
		100,
		DEFAULT_AUTOMATION.minOpportunityScore
	);
	merged.minWhaleTxUsd = Math.max(0, Number(merged.minWhaleTxUsd) || DEFAULT_AUTOMATION.minWhaleTxUsd);
	merged.weeklyReviewHourWib = Math.round(
		clampNumber(merged.weeklyReviewHourWib, 0, 23, DEFAULT_AUTOMATION.weeklyReviewHourWib)
	);
	merged.weeklyReviewDay =
		normalizeReviewDay(merged.weeklyReviewDay) ?? DEFAULT_AUTOMATION.weeklyReviewDay;
	if (merged.executionMode !== 'advisory' && merged.executionMode !== 'semi-auto' && merged.executionMode !== 'auto-paper') {
		merged.executionMode = DEFAULT_AUTOMATION.executionMode;
	}
	if (merged.weeklyApplyMode !== 'review-and-approve' && merged.weeklyApplyMode !== 'auto-apply-bounded') {
		merged.weeklyApplyMode = DEFAULT_AUTOMATION.weeklyApplyMode;
	}
	merged.dailyScanEnabled = merged.dailyScanEnabled !== false;
	merged.autoDebateScanner = merged.autoDebateScanner !== false;
	merged.autoTradeWhaleSignals = merged.autoTradeWhaleSignals === true;
	merged.whaleScraperEnabled = merged.whaleScraperEnabled !== false;
	merged.weeklyReviewEnabled = merged.weeklyReviewEnabled !== false;
	return merged;
}

function normalizeGuardrails(raw: unknown): GuardrailsConfig {
	const stored = raw && typeof raw === 'object' ? (raw as Partial<GuardrailsConfig>) : {};
	const merged = { ...DEFAULT_GUARDRAILS, ...stored };
	merged.minConfidence = clampNumber(merged.minConfidence, 0, 100, DEFAULT_GUARDRAILS.minConfidence);
	merged.maxPositionPct = clampNumber(merged.maxPositionPct, 0, 100, DEFAULT_GUARDRAILS.maxPositionPct);
	merged.maxConcurrentPositions = Math.round(
		clampNumber(merged.maxConcurrentPositions, 1, 50, DEFAULT_GUARDRAILS.maxConcurrentPositions)
	);
	merged.maxDailyLossPct = clampNumber(merged.maxDailyLossPct, 0, 100, DEFAULT_GUARDRAILS.maxDailyLossPct);
	merged.whaleAntiChasePct = clampNumber(merged.whaleAntiChasePct, 0, 100, DEFAULT_GUARDRAILS.whaleAntiChasePct);
	merged.maxSlippagePct = clampNumber(merged.maxSlippagePct, 0, 100, DEFAULT_GUARDRAILS.maxSlippagePct);
	merged.cooldownSeconds = Math.max(0, Number(merged.cooldownSeconds) || DEFAULT_GUARDRAILS.cooldownSeconds);
	merged.maxCostPerRunUsd = Math.max(0, Number(merged.maxCostPerRunUsd) || DEFAULT_GUARDRAILS.maxCostPerRunUsd);
	merged.maxDailyCostUsd = Math.max(0, Number(merged.maxDailyCostUsd) || DEFAULT_GUARDRAILS.maxDailyCostUsd);
	return merged;
}

function normalizeModuleConfigs(raw: unknown): Record<AgentModuleId, ModuleModelConfig> {
	const stored = raw && typeof raw === 'object' ? (raw as Partial<Record<AgentModuleId, ModuleModelConfig>>) : {};
	const result = {} as Record<AgentModuleId, ModuleModelConfig>;
	for (const mod of AGENT_MODULES) {
		const base = ROUTING_PRESETS.balanced[mod.id];
		const custom = stored[mod.id];
		result[mod.id] = {
			model: typeof custom?.model === 'string' && custom.model ? custom.model : base.model,
			fallback: typeof custom?.fallback === 'string' && custom.fallback ? custom.fallback : base.fallback,
			temperature: clampNumber(custom?.temperature, 0, 2, base.temperature),
			maxTokens: Math.max(100, Math.round(Number(custom?.maxTokens) || base.maxTokens))
		};
	}
	return result;
}

function normalizeScraperState(raw: unknown): WhaleScraperState {
	const stored = raw && typeof raw === 'object' ? (raw as Partial<WhaleScraperState>) : {};
	return { ...DEFAULT_WHALE_SCRAPER_STATE, ...stored };
}

function authFromProfile(profile: UserProfile, now: number): AuthContext {
	const today = todayWib(now);
	return {
		uid: profile.uid,
		email: profile.email,
		profile,
		usage: normalizeUsage(profile.usage, today),
		today
	};
}

function addInMemoryUsage(auth: AuthContext, usage: TaskUsage): void {
	if (usage.runs <= 0) return;
	const today = todayWib();
	const current = normalizeUsage(auth.usage, today);
	auth.usage = {
		date: today,
		aiRuns: current.aiRuns + usage.runs,
		aiCostUsd: Number((current.aiCostUsd + usage.estimatedCostUsd).toFixed(5))
	};
}

function isQuotaCode(code: string): boolean {
	return code === 'AI_RUN_LIMIT' || code === 'AI_COST_LIMIT';
}

function openPositionsCount(trading: TradingState): number {
	return getOpenPositions(trading).length;
}

function dailyLlmCostUsd(agent: AgentState, now: number): number {
	return (agent.debateRuns ?? [])
		.filter((run) => run.timestamp >= now - DAY_MS)
		.reduce((sum, run) => sum + (run.usage?.estimatedCostUsd || 0), 0);
}

function priceMapFor(tokenMap: Map<string, SolanaToken>): PriceMap {
	const prices = new Map<string, number>();
	for (const [mint, token] of tokenMap) {
		if (token && Number.isFinite(token.price) && token.price > 0) prices.set(mint, token.price);
	}
	return prices;
}

function tokenForSymbol(tokens: SolanaToken[], symbol: string): SolanaToken | undefined {
	const target = String(symbol ?? '').trim().toUpperCase();
	if (!target) return undefined;
	const matches = tokens.filter((token) => token.symbol.toUpperCase() === target);
	if (matches.length === 0) return undefined;
	const legacyMint = LEGACY_SYMBOL_BY_SYMBOL.get(target);
	if (legacyMint) {
		const legacy = matches.find((token) => token.mint === legacyMint);
		if (legacy) return legacy;
	}
	return matches[0];
}

function maybeExecuteDebateRun(
	agent: AgentState,
	trading: TradingState,
	run: DebateRun,
	tokens: SolanaToken[],
	tokenMap: Map<string, SolanaToken>,
	automation: AutomationConfig,
	now: number
): { trading: TradingState; changed: boolean } {
	if (!agent.autoTraderEnabled || automation.executionMode !== 'auto-paper') {
		return { trading, changed: false };
	}
	if (!run.guardrails.passed || run.decision.action === 'HOLD') {
		return { trading, changed: false };
	}
	const token = tokenForSymbol(tokens, run.symbol);
	if (!token) return { trading, changed: false };
	const prices = priceMapFor(tokenMap);
	const solPrice = tokenMap.get(INITIAL_TOKENS.find((item) => item.symbol === 'SOL')?.mint ?? '')?.price ?? DEFAULT_SOL_PRICE;

	if (run.decision.action === 'BUY') {
		const equity = computeEquityUsdc(trading, prices);
		const usdcSize = Math.min(
			trading.usdcBalance,
			Math.max(25, (equity * run.decision.allocationPct) / 100)
		);
		const amount = Number(usdcSize.toFixed(2));
		const decision = debateRunToPositionDecision(run, 'entry', now);
		const result = executeMarketOrder(trading, {
			mint: token.mint,
			symbol: token.symbol,
			side: 'buy',
			inputAmount: amount,
			price: token.price > 0 ? token.price : run.priceAtRun,
			slippagePct: run.decision.slippagePct,
			priority: 'fast',
			solPrice,
			decision,
			actor: 'agent',
			prices,
			now
		});
		if (!result.ok) return { trading, changed: false };
		run.executionStatus = 'executed';
		run.executedUsdc = amount;
		run.positionId = result.positionId;
		return { trading: result.state, changed: true };
	}

	const position = findOpenPositionByMint(trading, token.mint);
	const qty = availableTokenAmount(trading, token.mint);
	if (!position || qty <= 0) return { trading, changed: false };
	const decision = debateRunToPositionDecision(run, 'exit', now);
	const result = executeMarketOrder(trading, {
		mint: token.mint,
		symbol: token.symbol,
		side: 'sell',
		inputAmount: qty,
		price: token.price > 0 ? token.price : run.priceAtRun,
		slippagePct: run.decision.slippagePct,
		priority: 'fast',
		solPrice,
		decision,
		actor: 'agent',
		prices,
		now
	});
	if (!result.ok) return { trading, changed: false };
	run.executionStatus = 'executed';
	run.executedUsdc = 0;
	run.positionId = result.positionId;
	return { trading: result.state, changed: true };
}

function applyWeeklyReviewApproval(agent: AgentState, guardrails: GuardrailsConfig, reviewId: string): void {
	const weeklyReviews = agent.weeklyReviews ?? [];
	const rev = weeklyReviews.find((item) => item.reviewId === reviewId);
	if (!rev || rev.status !== 'pending_approval') return;

	const playbooks = agent.playbooks ?? [];
	const activeVersion = agent.activePlaybookVersion ?? playbooks[0]?.version ?? 1;
	const activePlaybook = playbooks.find((p) => p.version === activeVersion) ?? playbooks[0];
	const baseRules = activePlaybook?.rules ?? [];
	const nextVer = Math.max(...playbooks.map((p) => p.version), 0) + 1;
	const mergedRules = [...baseRules, ...rev.playbookUpdates].slice(-12);
	const newPlaybook: PlaybookVersion = {
		version: nextVer,
		createdAt: Date.now(),
		note: `Automatic revision from the ${rev.periodLabel} introspection`,
		rules: mergedRules
	};

	for (const p of rev.proposedParameterChanges) {
		if (p.key === 'minConfidence') {
			guardrails.minConfidence = Math.max(60, Math.min(90, p.to));
		} else if (p.key === 'whaleAntiChasePct') {
			guardrails.whaleAntiChasePct = Math.max(2, Math.min(12, p.to));
		} else if (p.key === 'maxSlippagePct') {
			guardrails.maxSlippagePct = Math.max(0.1, Math.min(2, p.to));
		}
	}

	agent.guardrails = guardrails;
	agent.playbooks = [newPlaybook, ...playbooks].slice(0, 20);
	agent.activePlaybookVersion = nextVer;
	agent.weeklyReviews = weeklyReviews.map((item) =>
		item.reviewId === reviewId ? { ...item, status: 'approved' } : item
	);
}

async function ackWhaleInbox(uid: string, ids: string[]): Promise<void> {
	if (ids.length === 0) return;
	const ackSet = new Set(ids);
	const path = inboxDocPath(uid);
	const doc = await getFirestoreDocument<WhaleInboxDoc>(path);
	const current = Array.isArray(doc?.data.signals) ? doc.data.signals : [];
	const remaining = current.filter((signal) => !ackSet.has(signal.id));
	if (remaining.length !== current.length) {
		await updateFirestoreDocument(path, { signals: remaining, updatedAt: Date.now() }, [
			'signals',
			'updatedAt'
		]);
	}
}

function markServerState(
	agent: AgentState,
	patch: Partial<ServerAutomationState>
): void {
	agent.serverAutomation = { ...(agent.serverAutomation ?? {}), ...patch };
}

interface UserProcessContext {
	user: UserProfile;
	now: number;
	fetchFn: typeof fetch;
	getTokens: () => Promise<SolanaToken[]>;
	actions: string[];
	errors: string[];
}

async function processUserAutomation(ctx: UserProcessContext): Promise<void> {
	const { user, now, fetchFn, actions, errors } = ctx;
	const auth = authFromProfile(user, now);
	const uid = user.uid;

	const [agentDoc, tradingDoc] = await Promise.all([
		getUserState(uid, 'agent'),
		getUserState(uid, 'trading')
	]);

	const hasAgentState = Boolean(agentDoc.exists && agentDoc.data);
	const hasTradingState = Boolean(tradingDoc.exists && tradingDoc.data);
	if (!hasAgentState && !hasTradingState) return;

	const agent = hasAgentState ? (structuredClone(agentDoc.data) as AgentState) : null;
	let trading: TradingState;
	let tradingDirty = false;
	if (isLegacyTradingState(tradingDoc.data)) {
		// Legacy v1 documents need the market catalog to resolve symbols to mints.
		const tokens = await ctx.getTokens();
		const migrated = migrateTradingState(tradingDoc.data, { tokens, now });
		trading = migrated.state;
		tradingDirty = migrated.summary.migrated;
	} else {
		const migrated = migrateTradingState(tradingDoc.exists ? tradingDoc.data : null, { now });
		trading = migrated.state;
	}

	let agentDirty = false;

	// Hydrate/normalize the agent configuration in memory. Changes are only written when automation acts.
	let automation: AutomationConfig = normalizeAutomation(agent?.automation);
	let guardrails: GuardrailsConfig = normalizeGuardrails(agent?.guardrails);
	let moduleConfigs = normalizeModuleConfigs(agent?.moduleConfigs);
	if (agent) {
		agent.automation = automation;
		agent.guardrails = guardrails;
		agent.moduleConfigs = moduleConfigs;
		if (!Array.isArray(agent.whales)) agent.whales = structuredClone(DEFAULT_WHALES);
		if (!Array.isArray(agent.whaleSignals)) agent.whaleSignals = [];
		if (!Array.isArray(agent.opportunities)) agent.opportunities = [];
		if (!Array.isArray(agent.debateRuns)) agent.debateRuns = [];
		if (!Array.isArray(agent.playbooks) || agent.playbooks.length === 0) {
			agent.playbooks = [structuredClone(INITIAL_PLAYBOOK)];
		}
		if (!Array.isArray(agent.weeklyReviews)) agent.weeklyReviews = [];
		if (typeof agent.activePlaybookVersion !== 'number') {
			agent.activePlaybookVersion = agent.playbooks[0]?.version ?? 1;
		}
		agent.scraperState = normalizeScraperState(agent.scraperState);
	}

	const refreshDerived = () => {
		if (!agent) return;
		automation = normalizeAutomation(agent.automation);
		guardrails = normalizeGuardrails(agent.guardrails);
		moduleConfigs = normalizeModuleConfigs(agent.moduleConfigs);
	};

	const getActivePlaybook = (): PlaybookVersion => {
		if (!agent) return structuredClone(INITIAL_PLAYBOOK);
		const playbooks = agent.playbooks ?? [];
		const active = playbooks.find((p) => p.version === agent.activePlaybookVersion) ?? playbooks[0];
		return active ?? structuredClone(INITIAL_PLAYBOOK);
	};

	const getTokenMaps = async (): Promise<{
		tokens: SolanaToken[];
		tokenMap: Map<string, SolanaToken>;
		prices: PriceMap;
	}> => {
		const tokens = await ctx.getTokens();
		const tokenMap = new Map(tokens.map((token) => [token.mint, token]));
		return { tokens, tokenMap, prices: priceMapFor(tokenMap) };
	};

	const pauseForQuota = (): void => {
		if (!agent) return;
		const until = nextWibMidnight(now);
		agent.discoveryPausedUntil = until;
		if (agent.autoTraderEnabled && automation.dailyScanEnabled) {
			agent.nextDiscoveryAt = until;
		}
		agentDirty = true;
	};

	// Lift the quota pause once 00:00 WIB has passed.
	if (agent && typeof agent.discoveryPausedUntil === 'number' && now >= agent.discoveryPausedUntil) {
		agent.discoveryPausedUntil = null;
		agentDirty = true;
	}

	// ---------------------------------------------------------------------
	// 1) Paper trading limit orders are processed on the server (no LLM).
	// ---------------------------------------------------------------------
	if (trading.openOrders.length > 0) {
		const { prices } = await getTokenMaps();
		const filled = fillTriggeredLimitOrders(trading, prices, { now });
		trading = filled.state;
		if (filled.filled.length > 0) {
			tradingDirty = true;
			actions.push('limit-orders');
			if (agent) {
				markServerState(agent, { lastRunAt: now, lastAction: 'limit-orders' });
				agentDirty = true;
			}
		}
		for (const error of filled.errors) {
			errors.push(`limit-orders: ${error.code}`);
		}
	}

	if (!agent) {
		if (tradingDirty) {
			await saveUserState(uid, 'trading', trading as unknown as Record<string, unknown>);
		}
		return;
	}

	// ---------------------------------------------------------------------
	// 2) Automatic Whale Scrapper every 3 days (no LLM).
	// ---------------------------------------------------------------------
	const scraperState = normalizeScraperState(agent.scraperState);
	if (automation.whaleScraperEnabled) {
		const lastScrape = scraperState.lastRunAt;
		const lastAttempt = agent.serverAutomation?.lastScrapeAttemptAt ?? null;
		const dueByInterval = lastScrape === null || now - lastScrape >= WHALE_SCRAPER_INTERVAL_MS;
		const throttled = lastAttempt !== null && now - lastAttempt < 5 * 60_000;
		if (dueByInterval && !throttled) {
			scraperState.lastRunStatus = 'running';
			scraperState.lastRunError = null;
			agent.scraperState = scraperState;
			try {
				const existingWhales = (agent.whales ?? []).map((wallet) => ({
					address: wallet.address,
					label: wallet.label,
					winRatePct: wallet.winRatePct,
					avgTradeUsd: wallet.avgTradeUsd,
					active: wallet.active,
					addedAt: wallet.addedAt,
					source: wallet.source ?? 'manual'
				}));
				const scraped = await scrapeTopWhales(fetchFn, {
					existingWhales,
					limit: WHALE_SCRAPER_WALLET_LIMIT,
					now
				});
				const requestOrigin =
					process.env.PUBLIC_APP_URL?.trim() ||
					process.env.ORIGIN?.trim() ||
					`http://127.0.0.1:${process.env.PORT || 3000}`;
				const webhook = await syncHeliusWebhook(fetchFn, {
					uid,
					addresses: scraped.whales.map((wallet) => wallet.address),
					existingWebhookId: scraperState.webhookId,
					requestOrigin
				});
				const finishedAt = scraped.updatedAt || Date.now();
				agent.whales = scraped.whales;
				agent.scraperState = {
					...scraperState,
					lastRunAt: finishedAt,
					lastRunStatus: 'success',
					lastRunSource: scraped.source,
					lastRunError: null,
					positionsUpdated: scraped.positionsUpdated,
					webhookAvailable: Boolean(webhook.available),
					webhookRegistered: Boolean(webhook.registered),
					webhookId: webhook.webhookId ?? scraperState.webhookId,
					webhookRegisteredAt: webhook.registered
						? (scraperState.webhookRegisteredAt ?? finishedAt)
						: scraperState.webhookRegisteredAt,
					webhookError: webhook.error ?? null
				};
				markServerState(agent, {
					lastRunAt: finishedAt,
					lastAction: `whale-scraper:${scraped.positionsUpdated}`,
					lastError: null,
					lastScrapeAttemptAt: finishedAt
				});
				agentDirty = true;
				actions.push(`whale-scraper:${scraped.positionsUpdated}`);
			} catch (error) {
				const message =
					error instanceof Error ? error.message : 'The Whale Scrapper failed to run.';
				agent.scraperState = {
					...scraperState,
					lastRunStatus: 'error',
					lastRunError: message
				};
				markServerState(agent, {
					lastError: message,
					lastScrapeAttemptAt: now
				});
				agentDirty = true;
				errors.push(`whale-scraper: ${message}`);
			}
		}
	}

	// ---------------------------------------------------------------------
	// 3) Whale webhook inbox: smart_money analysis + optional debate/auto-paper.
	// ---------------------------------------------------------------------
	const isQuotaPaused = () =>
		typeof agent.discoveryPausedUntil === 'number' && agent.discoveryPausedUntil > Date.now();

	try {
		const inboxDoc = await getFirestoreDocument<WhaleInboxDoc>(inboxDocPath(uid));
		const inbox = Array.isArray(inboxDoc?.data.signals) ? inboxDoc.data.signals : [];
		const knownIds = new Set((agent.whaleSignals ?? []).map((signal) => signal.id));
		const incoming = inbox
			.filter((signal) => signal && typeof signal.id === 'string' && !knownIds.has(signal.id))
			.slice(0, 10);

		if (incoming.length > 0) {
			const processedIds: string[] = [];
			const { tokens, tokenMap } = await getTokenMaps();
			const activePlaybook = getActivePlaybook();

			for (const rawSignal of incoming) {
				if (isQuotaPaused()) break;
				const quota = checkAiQuota(auth);
				if (!quota.ok) {
					if (isQuotaCode(quota.code)) pauseForQuota();
					break;
				}

				const signal: WhaleSignal = { ...rawSignal, source: rawSignal.source ?? 'webhook' };
				agent.whaleSignals = [signal, ...(agent.whaleSignals ?? [])].slice(0, 30);
				agent.scraperState = {
					...(agent.scraperState ?? scraperState),
					webhookLastEventAt: Math.max(
						Number(agent.scraperState?.webhookLastEventAt) || 0,
						Number(signal.timestamp) || now
					)
				};
				agentDirty = true;

				const token = tokenForSymbol(tokens, signal.symbol);
				const analyzeResult = await runWhaleAnalyzeTask(
					auth,
					{
						signal: {
							id: signal.id,
							walletAddress: signal.walletAddress,
							walletLabel: signal.walletLabel,
							walletWinRatePct: signal.walletWinRatePct,
							symbol: signal.symbol,
							side: signal.side,
							usdValue: signal.usdValue,
							entryPrice: signal.entryPrice,
							timestamp: signal.timestamp,
							source: signal.source ?? 'simulated'
						},
						moduleConfig: moduleConfigs.smart_money,
						playbookRules: activePlaybook.rules,
						marketContext: token
							? {
									price: token.price,
									change24h: token.change24h,
									volume24h: token.volume24h,
									liquidity: token.liquidity,
									category: token.category
								}
							: undefined
					},
					fetchFn
				);

				if (!analyzeResult.ok) {
					if (isQuotaCode(analyzeResult.code)) {
						// Undo ingestion so the signal is retried after the quota reset.
						agent.whaleSignals = (agent.whaleSignals ?? []).filter(
							(item) => item.id !== signal.id
						);
						pauseForQuota();
						break;
					}
					errors.push(`whale-analyze ${signal.symbol}: ${analyzeResult.error}`);
				} else {
					addInMemoryUsage(auth, analyzeResult.usage);
					const data = analyzeResult.data;
					agent.whaleSignals = (agent.whaleSignals ?? []).map((item) =>
						item.id === signal.id
							? {
									...item,
									analysis: data.analysis,
									analysisStance: data.stance,
									analysisKeyPoints: Array.isArray(data.keyPoints) ? data.keyPoints : [],
									analysisModel: data.modelUsed,
									analyzedAt: data.analyzedAt
								}
							: item
					);
				}
				actions.push(`whale-analyze:${signal.symbol}`);

				// Auto-debate / auto-paper for whale signals.
				if (
					agent.autoTraderEnabled &&
					automation.autoTradeWhaleSignals &&
					!isQuotaPaused()
				) {
					const preDebateQuota = checkAiQuota(auth);
					if (!preDebateQuota.ok) {
						if (isQuotaCode(preDebateQuota.code)) pauseForQuota();
					} else {
						const sideLabel = signal.side === 'buy' ? 'buy' : 'sell';
						const debateResult = await runDebateTradeTask(
							auth,
							{
								symbol: signal.symbol,
								price: token?.price ?? signal.entryPrice ?? 1,
								change24h: token?.change24h ?? 0,
								volume24h: token?.volume24h ?? 1_000_000,
								liquidity: token?.liquidity ?? 500_000,
								category: token?.category ?? 'Other',
								executionMode: automation.executionMode,
								trigger: {
									source: 'whale-signal',
									detail: `${signal.walletLabel} (WR ${signal.walletWinRatePct}%) ${sideLabel} $${Number(signal.usdValue).toLocaleString('en-US')}`,
									whaleEntryPrice: signal.entryPrice,
									whaleBuyUsd: signal.usdValue
								},
								moduleConfigs,
								guardrails,
								playbookVersion: activePlaybook.version,
								playbookRules: activePlaybook.rules,
								openPositionsCount: openPositionsCount(trading)
							},
							fetchFn
						);
						if (!debateResult.ok) {
							if (isQuotaCode(debateResult.code)) pauseForQuota();
							errors.push(`whale-debate ${signal.symbol}: ${debateResult.error}`);
						} else {
							addInMemoryUsage(auth, debateResult.usage);
							const run = debateResult.data;
							const execution = maybeExecuteDebateRun(
								agent,
								trading,
								run,
								tokens,
								tokenMap,
								automation,
								now
							);
							trading = execution.trading;
							if (execution.changed) {
								tradingDirty = true;
								actions.push(`auto-trade:${run.symbol}:${run.decision.action}`);
							}
							agent.debateRuns = [run, ...(agent.debateRuns ?? [])].slice(0, 40);
							agent.whaleSignals = (agent.whaleSignals ?? []).map((item) =>
								item.id === signal.id
									? {
											...item,
											status:
												run.executionStatus === 'executed'
													? 'executed'
													: run.executionStatus === 'blocked'
														? 'blocked'
														: 'debated'
										}
									: item
							);
							agentDirty = true;
							actions.push(`whale-debate:${signal.symbol}`);
						}
					}
				}

				processedIds.push(signal.id);
				agentDirty = true;
			}

			if (processedIds.length > 0) {
				try {
					await ackWhaleInbox(uid, processedIds);
				} catch (error) {
					errors.push(
						`whale-inbox-ack: ${error instanceof Error ? error.message : 'unknown'}`
					);
				}
			}
		}
	} catch (error) {
		errors.push(`whale-inbox: ${error instanceof Error ? error.message : 'unknown'}`);
	}

	if (isQuotaPaused()) {
		// Skip other LLM-based tasks until the quota resets.
	} else {
		// Prioritize the weekly introspection when it is due so the daily quota is not exhausted
		// by discovery; discovery moves to the next tick.
		const weeklyDueNow =
			automation.weeklyReviewEnabled &&
			!isQuotaPaused() &&
			(() => {
				const dueAt = computeWeeklyDueAt(agent, automation, now);
				return dueAt !== null && dueAt <= now;
			})();

		// ---------------------------------------------------------------------
		// 4) Auto-discovery & auto-debate / auto-paper.
		// ---------------------------------------------------------------------
		if (!weeklyDueNow && agent.autoTraderEnabled && automation.dailyScanEnabled) {
			const intervalMs = resolveDiscoveryIntervalMinutes(automation) * 60_000;
			let nextAt =
				typeof agent.nextDiscoveryAt === 'number'
					? agent.nextDiscoveryAt
					: typeof agent.lastDiscoveryAt === 'number'
						? agent.lastDiscoveryAt + intervalMs
						: now;

			if (nextAt <= now) {
				const quota = checkAiQuota(auth);
				let blocked = false;
				if (!quota.ok) {
					if (isQuotaCode(quota.code)) pauseForQuota();
					blocked = true;
				} else if (
					guardrails.maxDailyCostUsd > 0 &&
					dailyLlmCostUsd(agent, now) >= guardrails.maxDailyCostUsd
				) {
					blocked = true;
				} else if (
					openPositionsCount(trading) >= guardrails.maxConcurrentPositions
				) {
					blocked = true;
				}

				if (!blocked) {
					const { tokens, tokenMap } = await getTokenMaps();
					const scanTokens = [...tokens]
						.sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0))
						.slice(0, 250)
						.map((t) => ({
							symbol: t.symbol,
							price: t.price,
							change24h: t.change24h,
							volume24h: t.volume24h,
							liquidity: t.liquidity,
							category: t.category
						}));
					const activePlaybook = getActivePlaybook();
					const scanResult = await runOpportunityScanTask(
						auth,
						{
							tokens: scanTokens,
							moduleConfig: moduleConfigs.opportunity_scanner,
							playbookRules: activePlaybook.rules,
							minOpportunityScore: automation.minOpportunityScore
						},
						fetchFn
					);

					if (!scanResult.ok) {
						if (isQuotaCode(scanResult.code)) pauseForQuota();
						errors.push(`discovery: ${scanResult.error}`);
						markServerState(agent, { lastError: scanResult.error });
						agent.nextDiscoveryAt = isQuotaPaused()
							? agent.discoveryPausedUntil ?? nextWibMidnight(now)
							: now + intervalMs;
						agentDirty = true;
					} else {
						addInMemoryUsage(auth, scanResult.usage);
						agent.opportunities = scanResult.data.candidates;
						let debated = 0;
						let executed = 0;
						let stoppedBySlot = false;
						const nowCycle = Date.now();

						if (agent.autoTraderEnabled && automation.autoDebateScanner) {
							const candidates = [...scanResult.data.candidates].sort(
								(a, b) => b.score - a.score
							);
							const qualifies = candidates.filter(
								(candidate) => candidate.score >= automation.minOpportunityScore
							);
							const isAutoPaper = automation.executionMode === 'auto-paper';
							const maxDebates = isAutoPaper
								? Math.max(1, guardrails.maxConcurrentPositions - openPositionsCount(trading))
								: 1;
							const cooldownMs = Math.max(60, guardrails.cooldownSeconds) * 1000;

							for (const candidate of qualifies) {
								if (debated >= maxDebates) break;
								if (isQuotaPaused()) break;
								if (openPositionsCount(trading) >= guardrails.maxConcurrentPositions) {
									stoppedBySlot = true;
									break;
								}
								const loopQuota = checkAiQuota(auth);
								if (!loopQuota.ok) {
									if (isQuotaCode(loopQuota.code)) pauseForQuota();
									break;
								}
								if (
									guardrails.maxDailyCostUsd > 0 &&
									dailyLlmCostUsd(agent, nowCycle) >= guardrails.maxDailyCostUsd
								) {
									break;
								}
								const token = tokenForSymbol(tokens, candidate.symbol);
								if (token && findOpenPositionByMint(trading, token.mint)) continue;
								if (
									(agent.debateRuns ?? []).some(
										(run) =>
											run.symbol === candidate.symbol &&
											run.executionStatus === 'pending' &&
											nowCycle - run.timestamp < DAY_MS
									)
								) {
									continue;
								}
								if (
									(agent.debateRuns ?? []).some(
										(run) =>
											run.symbol === candidate.symbol &&
											run.trigger.source === 'daily-scan' &&
											nowCycle - run.timestamp < cooldownMs
									)
								) {
									continue;
								}

								const debateResult = await runDebateTradeTask(
									auth,
									{
										symbol: candidate.symbol,
										price: token?.price ?? candidate.price,
										change24h: token?.change24h ?? candidate.change24h,
										volume24h: token?.volume24h ?? candidate.volume24h,
										liquidity: token?.liquidity ?? candidate.liquidity,
										category: token?.category ?? 'Other',
										executionMode: automation.executionMode,
										trigger: {
											source: 'daily-scan',
											detail: `Auto Discovery score ${candidate.score}/100 — ${candidate.catalyst}`
										},
										moduleConfigs,
										guardrails,
										playbookVersion: activePlaybook.version,
										playbookRules: activePlaybook.rules,
										openPositionsCount: openPositionsCount(trading)
									},
									fetchFn
								);
								if (!debateResult.ok) {
									if (isQuotaCode(debateResult.code)) pauseForQuota();
									errors.push(`discovery-debate ${candidate.symbol}: ${debateResult.error}`);
									break;
								}
								addInMemoryUsage(auth, debateResult.usage);
								const run = debateResult.data;
								const execution = maybeExecuteDebateRun(
									agent,
									trading,
									run,
									tokens,
									tokenMap,
									automation,
									nowCycle
								);
								trading = execution.trading;
								if (execution.changed) {
									tradingDirty = true;
									executed += 1;
									actions.push(`auto-trade:${run.symbol}:${run.decision.action}`);
								}
								agent.debateRuns = [run, ...(agent.debateRuns ?? [])].slice(0, 40);
								debated += 1;

								agent.opportunities = (agent.opportunities ?? []).map((opp) =>
									opp.id === candidate.id
										? {
												...opp,
												status:
													run.executionStatus === 'executed'
														? 'executed'
														: run.executionStatus === 'dismissed'
															? 'dismissed'
															: 'debated'
											}
										: opp
								);
								if (!isAutoPaper) break;
							}
						}

						const summaryParts = [`${scanResult.data.candidates.length} candidates`];
						if (debated > 0) summaryParts.push(`${debated} debates`);
						if (executed > 0) summaryParts.push(`${executed} executions`);
						if (stoppedBySlot) summaryParts.push('position slots full');
						const summary = summaryParts.join(' · ');
						const finishedAt = Date.now();
						agent.lastDiscoveryAt = finishedAt;
						agent.lastDiscoverySummary = summary;
						agent.nextDiscoveryAt = isQuotaPaused()
							? agent.discoveryPausedUntil ?? nextWibMidnight(finishedAt)
							: finishedAt + intervalMs;
						markServerState(agent, {
							lastRunAt: finishedAt,
							lastAction: `discovery:${summary}`,
							lastError: null
						});
						agentDirty = true;
						actions.push(`discovery:${scanResult.data.candidates.length}`);
					}
				}
			}
		}

		// ---------------------------------------------------------------------
		// 5) Scheduled weekly introspection (day, WIB hour).
		// ---------------------------------------------------------------------
		if (!isQuotaPaused() && automation.weeklyReviewEnabled) {
			const latestReviewAt = (agent.weeklyReviews ?? []).reduce(
				(max, review) => Math.max(max, Number(review.createdAt) || 0),
				0
			);
			const lastWeekly =
				typeof agent.lastWeeklyReviewAt === 'number'
					? agent.lastWeeklyReviewAt
					: latestReviewAt > 0
						? latestReviewAt
						: null;
			let storedNext =
				typeof agent.nextWeeklyReviewAt === 'number' ? agent.nextWeeklyReviewAt : null;
			if (lastWeekly === null && storedNext === null) {
				// Store the first schedule so the cron knows when the weekly review should run.
				storedNext = nextWeeklyOccurrence(
					now,
					automation.weeklyReviewDay,
					automation.weeklyReviewHourWib
				);
				agent.nextWeeklyReviewAt = storedNext;
				agentDirty = true;
			}
			const computedNext =
				lastWeekly !== null
					? nextWeeklyOccurrence(
							lastWeekly,
							automation.weeklyReviewDay,
							automation.weeklyReviewHourWib
						)
					: storedNext ?? nextWeeklyOccurrence(
							now,
							automation.weeklyReviewDay,
							automation.weeklyReviewHourWib
						);
			if (lastWeekly !== null && storedNext === null) {
				// Sync the next schedule (e.g. after a manual review / schedule change) so the UI shows it.
				agent.nextWeeklyReviewAt = computedNext;
				agentDirty = true;
			}
			const dueAt =
				lastWeekly !== null && storedNext !== null
					? Math.max(computedNext, storedNext)
					: computedNext;

			if (dueAt <= now) {
				const quota = checkAiQuota(auth);
				if (!quota.ok) {
					if (isQuotaCode(quota.code)) pauseForQuota();
					agent.nextWeeklyReviewAt = nextWibMidnight(now);
					agentDirty = true;
				} else {
					const activePlaybook = getActivePlaybook();
					const reviewResult = await runWeeklyReviewTask(
						auth,
						{
							trades: derivedTrades(trading).map((trade) => ({
								symbol: trade.symbol,
								side: trade.side,
								realizedPnl: trade.realizedPnl,
								timestamp: trade.timestamp
							})),
							debates: (agent.debateRuns ?? []).map((debate) => ({
								symbol: debate.symbol,
								triggerSource: debate.trigger.source,
								action: debate.decision.action,
								confidence: debate.decision.confidence,
								executionStatus: debate.executionStatus,
								llmCostUsd: debate.usage.estimatedCostUsd,
								timestamp: debate.timestamp
							})),
							currentPlaybookVersion: activePlaybook.version,
							guardrails,
							moduleConfig: moduleConfigs.weekly_retrospective
						},
						fetchFn
					);
					if (!reviewResult.ok) {
						if (isQuotaCode(reviewResult.code)) pauseForQuota();
						errors.push(`weekly-review: ${reviewResult.error}`);
						agent.nextWeeklyReviewAt = isQuotaPaused()
							? nextWibMidnight(now)
							: now + 3_600_000;
						markServerState(agent, { lastError: reviewResult.error });
						agentDirty = true;
					} else {
						addInMemoryUsage(auth, reviewResult.usage);
						const report = reviewResult.data;
						agent.weeklyReviews = [report, ...(agent.weeklyReviews ?? [])].slice(0, 12);
						if (automation.weeklyApplyMode === 'auto-apply-bounded') {
							applyWeeklyReviewApproval(agent, guardrails, report.reviewId);
						}
						agent.lastWeeklyReviewAt = Date.now();
						agent.nextWeeklyReviewAt = nextWeeklyOccurrence(
							agent.lastWeeklyReviewAt,
							automation.weeklyReviewDay,
							automation.weeklyReviewHourWib
						);
						markServerState(agent, {
							lastRunAt: agent.lastWeeklyReviewAt,
							lastAction: `weekly-review:${report.reviewId}`,
							lastError: null
						});
						agentDirty = true;
						actions.push(`weekly-review:${report.reviewId}`);
					}
				}
			}
		}
	}

	refreshDerived();

	// Save only when something actually changed so state being edited in the browser is not overwritten.
	if (tradingDirty) {
		try {
			await saveUserState(uid, 'trading', trading as unknown as Record<string, unknown>);
		} catch (error) {
			errors.push(`save-trading: ${error instanceof Error ? error.message : 'unknown'}`);
		}
	}
	if (agentDirty) {
		try {
			await saveUserState(uid, 'agent', agent);
		} catch (error) {
			errors.push(`save-agent: ${error instanceof Error ? error.message : 'unknown'}`);
		}
	}
}

let activeCycle: Promise<AutomationCycleSummary> | null = null;

export function isAutomationCycleRunning(): boolean {
	return activeCycle !== null;
}

/**
 * Runs one server automation cycle for all approved users.
 * Called by the internal scheduler (init hook), the external cron endpoint,
 * or the CLI script `bun run automation:tick`.
 */
export function runAutomationCycle(
	options: AutomationRunOptions = {}
): Promise<AutomationCycleSummary> {
	if (activeCycle) {
		const now = Date.now();
		return Promise.resolve({
			trigger: options.trigger ?? 'scheduler',
			startedAt: now,
			finishedAt: now,
			durationMs: 0,
			usersChecked: 0,
			usersProcessed: 0,
			actions: [],
			results: [],
			skipped: true
		});
	}
	activeCycle = executeAutomationCycle(options).finally(() => {
		activeCycle = null;
	});
	return activeCycle;
}

async function executeAutomationCycle(options: AutomationRunOptions): Promise<AutomationCycleSummary> {
	const startedAt = Date.now();
	const now = options.now ?? startedAt;
	const fetchFn = options.fetchFn ?? fetch;
	const trigger = options.trigger ?? 'scheduler';
	const { users } = await listAllUsers();
	let targets = users.filter((user) => user.status === 'approved');
	if (options.uid) targets = targets.filter((user) => user.uid === options.uid);

	let tokensPromise: Promise<SolanaToken[]> | null = null;
	const getTokens = (): Promise<SolanaToken[]> => {
		if (!tokensPromise) {
			tokensPromise = getSolanaMarkets(fetchFn, {})
				.then((result) => result.tokens)
				.catch(() => []);
		}
		return tokensPromise;
	};

	const results: UserAutomationSummary[] = [];
	const allActions: string[] = [];
	let usersProcessed = 0;

	for (const user of targets) {
		const actions: string[] = [];
		const errors: string[] = [];
		try {
			await processUserAutomation({
				user,
				now,
				fetchFn,
				getTokens,
				actions,
				errors
			});
			if (actions.length > 0) usersProcessed += 1;
		} catch (error) {
			errors.push(error instanceof Error ? error.message : 'unknown');
		}
		allActions.push(...actions.map((action) => `${user.uid}:${action}`));
		if (actions.length > 0 || errors.length > 0) {
			results.push({ uid: user.uid, email: user.email, actions, errors });
		}
	}

	const finishedAt = Date.now();
	return {
		trigger,
		startedAt,
		finishedAt,
		durationMs: finishedAt - startedAt,
		usersChecked: targets.length,
		usersProcessed,
		actions: allActions,
		results,
		skipped: false
	};
}
