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
import { generateFakeTxSignature } from '#lib/market.ts';
import type {
	ExecutedTrade,
	Holding,
	OpenOrder,
	OrderSide,
	PriorityTier,
	SolanaToken,
	Timeframe
} from '#lib/types.ts';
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
const SWAP_FEE_RATE = 0.001;
const PRIORITY_FEE_SOL: Record<PriorityTier, number> = {
	normal: 0.00005,
	fast: 0.0005,
	turbo: 0.0025
};
const DEFAULT_SOL_PRICE = 184.62;
const DEFAULT_USDC_BALANCE = 10_000;
const DEFAULT_HOLDINGS: Record<string, Holding> = {
	SOL: { symbol: 'SOL', amount: 12.5, avgEntry: 176.4 },
	JUP: { symbol: 'JUP', amount: 850, avgEntry: 0.89 }
};
const DEFAULT_FAVORITES = ['SOL', 'JUP', 'WIF', 'BONK'];
const VALID_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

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

interface TradingState extends Record<string, unknown> {
	usdcBalance: number;
	holdings: Record<string, Holding>;
	openOrders: OpenOrder[];
	trades: ExecutedTrade[];
	favorites: string[];
	selectedSymbol: string;
	timeframe: Timeframe;
}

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
	// Belum pernah dijadwalkan: jadwalkan mulai kemunculan berikutnya (bukan langsung jalan).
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
	if (typeof merged.weeklyReviewDay !== 'string' || !merged.weeklyReviewDay.trim()) {
		merged.weeklyReviewDay = DEFAULT_AUTOMATION.weeklyReviewDay;
	}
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
		const base = ROUTING_PRESETS.seimbang[mod.id];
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

function normalizeTradingState(raw: Record<string, unknown> | null): TradingState {
	const source = raw ? structuredClone(raw) : {};
	const holdingsRaw = source.holdings;
	const holdings =
		holdingsRaw && typeof holdingsRaw === 'object' && !Array.isArray(holdingsRaw)
			? (holdingsRaw as Record<string, Holding>)
			: structuredClone(DEFAULT_HOLDINGS);
	const timeframeRaw = source.timeframe;
	const timeframe =
		typeof timeframeRaw === 'string' && VALID_TIMEFRAMES.includes(timeframeRaw as Timeframe)
			? (timeframeRaw as Timeframe)
			: '15m';
	const favoritesRaw = source.favorites;
	const favorites = Array.isArray(favoritesRaw)
		? favoritesRaw.filter((item): item is string => typeof item === 'string')
		: [...DEFAULT_FAVORITES];
	return {
		...source,
		usdcBalance:
			typeof source.usdcBalance === 'number' && Number.isFinite(source.usdcBalance)
				? source.usdcBalance
				: DEFAULT_USDC_BALANCE,
		holdings,
		openOrders: Array.isArray(source.openOrders) ? (source.openOrders as OpenOrder[]) : [],
		trades: Array.isArray(source.trades) ? (source.trades as ExecutedTrade[]) : [],
		favorites,
		selectedSymbol:
			typeof source.selectedSymbol === 'string' && source.selectedSymbol.trim()
				? source.selectedSymbol
				: 'SOL',
		timeframe
	};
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
	return Object.values(trading.holdings).filter(
		(holding) => holding && Number(holding.amount) > 1e-8
	).length;
}

function dailyLlmCostUsd(agent: AgentState, now: number): number {
	return (agent.debateRuns ?? [])
		.filter((run) => run.timestamp >= now - DAY_MS)
		.reduce((sum, run) => sum + (run.usage?.estimatedCostUsd || 0), 0);
}

function recordTrade(
	trading: TradingState,
	entry: Omit<ExecutedTrade, 'id' | 'timestamp' | 'txSignature'>
): void {
	const trade: ExecutedTrade = {
		...entry,
		id: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
		timestamp: Date.now(),
		txSignature: generateFakeTxSignature()
	};
	trading.trades = [trade, ...trading.trades].slice(0, 100);
}

function fillLimitOrder(trading: TradingState, order: OpenOrder, token: SolanaToken): void {
	const execPrice = order.triggerPrice;
	const grossUsdc = order.tokenAmount * execPrice;
	const feeUsdc = grossUsdc * SWAP_FEE_RATE;

	if (order.side === 'buy') {
		const netTokens = Math.max(0, (order.usdcValue - feeUsdc) / execPrice);
		const existing = trading.holdings[order.symbol];
		if (existing && existing.amount > 0) {
			const totalCost = existing.amount * existing.avgEntry + order.usdcValue;
			const totalQty = existing.amount + netTokens;
			trading.holdings[order.symbol] = {
				symbol: order.symbol,
				amount: totalQty,
				avgEntry: totalCost / totalQty
			};
		} else {
			trading.holdings[order.symbol] = {
				symbol: order.symbol,
				amount: netTokens,
				avgEntry: execPrice
			};
		}
		recordTrade(trading, {
			symbol: order.symbol,
			side: 'buy',
			orderType: 'limit',
			price: execPrice,
			tokenAmount: netTokens,
			usdcValue: order.usdcValue,
			feeUsdc
		});
	} else {
		const proceeds = grossUsdc - feeUsdc;
		trading.usdcBalance += proceeds;
		const existing = trading.holdings[order.symbol];
		const avgEntry = existing?.avgEntry ?? execPrice;
		const realizedPnl = proceeds - order.tokenAmount * avgEntry;
		recordTrade(trading, {
			symbol: order.symbol,
			side: 'sell',
			orderType: 'limit',
			price: execPrice,
			tokenAmount: order.tokenAmount,
			usdcValue: proceeds,
			feeUsdc,
			realizedPnl
		});
	}
	// token di sini dipakai untuk memastikan simbol valid sebelum fill (harga trigger tetap acuan).
	void token;
}

function checkLimitOrders(trading: TradingState, tokenMap: Map<string, SolanaToken>): boolean {
	if (trading.openOrders.length === 0 || tokenMap.size === 0) return false;
	const remaining: OpenOrder[] = [];
	let changed = false;
	for (const order of trading.openOrders) {
		const token = tokenMap.get(order.symbol);
		if (!token) {
			remaining.push(order);
			continue;
		}
		const hit =
			(order.side === 'buy' && token.price <= order.triggerPrice) ||
			(order.side === 'sell' && token.price >= order.triggerPrice);
		if (!hit) {
			remaining.push(order);
			continue;
		}
		fillLimitOrder(trading, order, token);
		changed = true;
	}
	if (changed) trading.openOrders = remaining;
	return changed;
}

function totalEquityUsdc(trading: TradingState, tokenMap: Map<string, SolanaToken>): number {
	let total = trading.usdcBalance;
	for (const order of trading.openOrders) {
		if (order.side === 'buy') total += Number(order.usdcValue) || 0;
	}
	for (const holding of Object.values(trading.holdings)) {
		if (!holding || Number(holding.amount) <= 1e-8) continue;
		const price = tokenMap.get(holding.symbol)?.price ?? holding.avgEntry ?? 0;
		total += Number(holding.amount) * Number(price);
	}
	return total;
}

interface PaperOrderParams {
	symbol: string;
	side: OrderSide;
	inputAmount: number;
	slippagePct: number;
	priority: PriorityTier;
	price: number;
	solPrice: number;
}

function executePaperMarketOrder(trading: TradingState, params: PaperOrderParams): boolean {
	const { symbol, side, inputAmount, slippagePct, priority, price, solPrice } = params;
	if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(inputAmount) || inputAmount <= 0) {
		return false;
	}

	const slippageFactor = (Math.min(slippagePct, 5) * 0.12) / 100;
	const execPrice = side === 'buy' ? price * (1 + slippageFactor) : price * (1 - slippageFactor);
	const priorityFeeUsdc = PRIORITY_FEE_SOL[priority] * solPrice;

	if (side === 'buy') {
		const usdcSpend = inputAmount;
		if (usdcSpend > trading.usdcBalance + 1e-6) return false;
		const swapFee = usdcSpend * SWAP_FEE_RATE;
		const totalFee = swapFee + priorityFeeUsdc;
		const netForTokens = Math.max(0, usdcSpend - totalFee);
		const receivedQty = netForTokens / execPrice;

		trading.usdcBalance = Math.max(0, trading.usdcBalance - usdcSpend);
		const existing = trading.holdings[symbol];
		if (existing && existing.amount > 0) {
			const totalCost = existing.amount * existing.avgEntry + usdcSpend;
			const totalQty = existing.amount + receivedQty;
			trading.holdings[symbol] = {
				symbol,
				amount: totalQty,
				avgEntry: totalCost / totalQty
			};
		} else {
			trading.holdings[symbol] = {
				symbol,
				amount: receivedQty,
				avgEntry: execPrice
			};
		}
		recordTrade(trading, {
			symbol,
			side: 'buy',
			orderType: 'market',
			price: execPrice,
			tokenAmount: receivedQty,
			usdcValue: usdcSpend,
			feeUsdc: totalFee
		});
		return true;
	}

	const sellQty = inputAmount;
	const existing = trading.holdings[symbol];
	if (!existing || sellQty > existing.amount + 1e-8) return false;
	const actualSellQty = Math.min(sellQty, existing.amount);
	const grossUsdc = actualSellQty * execPrice;
	const totalFee = grossUsdc * SWAP_FEE_RATE + priorityFeeUsdc;
	const netUsdc = Math.max(0, grossUsdc - totalFee);
	const realizedPnl = netUsdc - actualSellQty * existing.avgEntry;

	const remainingQty = existing.amount - actualSellQty;
	if (remainingQty <= 1e-8) {
		delete trading.holdings[symbol];
	} else {
		trading.holdings[symbol] = { ...existing, amount: remainingQty };
	}
	trading.usdcBalance += netUsdc;
	recordTrade(trading, {
		symbol,
		side: 'sell',
		orderType: 'market',
		price: execPrice,
		tokenAmount: actualSellQty,
		usdcValue: netUsdc,
		feeUsdc: totalFee,
		realizedPnl
	});
	return true;
}

function maybeExecuteDebateRun(
	agent: AgentState,
	trading: TradingState,
	run: DebateRun,
	tokenMap: Map<string, SolanaToken>,
	automation: AutomationConfig
): boolean {
	if (!agent.autoTraderEnabled || automation.executionMode !== 'auto-paper') return false;
	if (!run.guardrails.passed || run.decision.action === 'HOLD') return false;

	const price = tokenMap.get(run.symbol)?.price ?? run.priceAtRun;
	const solPrice = tokenMap.get('SOL')?.price ?? DEFAULT_SOL_PRICE;

	if (run.decision.action === 'BUY') {
		const equity = totalEquityUsdc(trading, tokenMap);
		const usdcSize = Math.min(
			trading.usdcBalance,
			Math.max(25, (equity * run.decision.allocationPct) / 100)
		);
		const amount = Number(usdcSize.toFixed(2));
		const ok = executePaperMarketOrder(trading, {
			symbol: run.symbol,
			side: 'buy',
			inputAmount: amount,
			slippagePct: run.decision.slippagePct,
			priority: 'fast',
			price,
			solPrice
		});
		if (!ok) return false;
		run.executionStatus = 'executed';
		run.executedUsdc = amount;
		return true;
	}

	const qty = trading.holdings[run.symbol]?.amount ?? 0;
	if (qty <= 0) return false;
	const ok = executePaperMarketOrder(trading, {
		symbol: run.symbol,
		side: 'sell',
		inputAmount: qty,
		slippagePct: run.decision.slippagePct,
		priority: 'fast',
		price,
		solPrice
	});
	if (!ok) return false;
	run.executionStatus = 'executed';
	run.executedUsdc = 0;
	return true;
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
		note: `Revisi otomatis dari introspeksi ${rev.periodLabel}`,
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
	const trading = normalizeTradingState(tradingDoc.exists ? tradingDoc.data : null);

	let agentDirty = false;
	let tradingDirty = false;

	// Hydrate/normalize konfigurasi agen di memori. Perubahan hanya ditulis bila ada aksi otomasi.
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

	const getTokenMap = async (): Promise<Map<string, SolanaToken>> => {
		const tokens = await ctx.getTokens();
		return new Map(tokens.map((token) => [token.symbol, token]));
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

	// Buka kembali pause kuota yang sudah lewat 00:00 WIB.
	if (agent && typeof agent.discoveryPausedUntil === 'number' && now >= agent.discoveryPausedUntil) {
		agent.discoveryPausedUntil = null;
		agentDirty = true;
	}

	// ---------------------------------------------------------------------
	// 1) Order limit paper trading diproses di server (tanpa LLM).
	// ---------------------------------------------------------------------
	if (trading.openOrders.length > 0) {
		const tokenMap = await getTokenMap();
		if (checkLimitOrders(trading, tokenMap)) {
			tradingDirty = true;
			actions.push('limit-orders');
			if (agent) {
				markServerState(agent, { lastRunAt: now, lastAction: 'limit-orders' });
				agentDirty = true;
			}
		}
	}

	if (!agent) {
		if (tradingDirty) await saveUserState(uid, 'trading', trading);
		return;
	}

	// ---------------------------------------------------------------------
	// 2) Whale Scrapper otomatis tiap 3 hari (tanpa LLM).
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
					error instanceof Error ? error.message : 'Whale Scrapper gagal dijalankan.';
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
	// 3) Inbox webhook whale: analisa smart_money + opsional debat/auto-paper.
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
			const tokenMap = await getTokenMap();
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

				const token = tokenMap.get(signal.symbol);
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
						// Batalkan ingestion agar sinyal dicoba lagi setelah kuota reset.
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

				// Auto-debate / auto-paper untuk sinyal whale.
				if (
					agent.autoTraderEnabled &&
					automation.autoTradeWhaleSignals &&
					!isQuotaPaused()
				) {
					const preDebateQuota = checkAiQuota(auth);
					if (!preDebateQuota.ok) {
						if (isQuotaCode(preDebateQuota.code)) pauseForQuota();
					} else {
						const sideLabel = signal.side === 'buy' ? 'beli' : 'jual';
						const debateResult = await runDebateTradeTask(
							auth,
							{
								symbol: signal.symbol,
								price: token?.price ?? signal.entryPrice ?? 1,
								change24h: token?.change24h ?? 0,
								volume24h: token?.volume24h ?? 1_000_000,
								liquidity: token?.liquidity ?? 500_000,
								category: token?.category ?? 'Lainnya',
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
							if (
								maybeExecuteDebateRun(agent, trading, run, tokenMap, automation)
							) {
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
		// Lewati tugas berbasis LLM lain sampai kuota reset.
	} else {
		// Prioritaskan introspeksi mingguan bila sedang jatuh tempo agar tidak kehabisan kuota
		// harian karena discovery; discovery digeser ke tick berikutnya.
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
					const tokens = await ctx.getTokens();
					const tokenMap = new Map(tokens.map((token) => [token.symbol, token]));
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
								if ((trading.holdings[candidate.symbol]?.amount ?? 0) > 0) continue;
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

								const token = tokenMap.get(candidate.symbol);
								const debateResult = await runDebateTradeTask(
									auth,
									{
										symbol: candidate.symbol,
										price: token?.price ?? candidate.price,
										change24h: token?.change24h ?? candidate.change24h,
										volume24h: token?.volume24h ?? candidate.volume24h,
										liquidity: token?.liquidity ?? candidate.liquidity,
										category: token?.category ?? 'Lainnya',
										executionMode: automation.executionMode,
										trigger: {
											source: 'daily-scan',
											detail: `Auto Discovery skor ${candidate.score}/100 — ${candidate.catalyst}`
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
								if (maybeExecuteDebateRun(agent, trading, run, tokenMap, automation)) {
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

						const summaryParts = [`${scanResult.data.candidates.length} kandidat`];
						if (debated > 0) summaryParts.push(`${debated} debat`);
						if (executed > 0) summaryParts.push(`${executed} eksekusi`);
						if (stoppedBySlot) summaryParts.push('slot posisi penuh');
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
		// 5) Introspeksi mingguan terjadwal (minggu, jam WIB).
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
				// Simpan jadwal pertama agar cron tahu kapan review mingguan harus dijalankan.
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
				// Sinkronkan jadwal berikutnya (mis. setelah review manual / ubah jadwal) agar tampil di UI.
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
							trades: trading.trades.map((trade) => ({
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

	// Simpan hanya bila ada perubahan nyata agar tidak menimpa state yang sedang diedit di browser.
	if (tradingDirty) {
		try {
			await saveUserState(uid, 'trading', trading);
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
 * Menjalankan satu siklus otomasi server untuk seluruh pengguna approved.
 * Dipanggil oleh scheduler internal (init hook), endpoint cron eksternal,
 * atau skrip CLI `bun run automation:tick`.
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
