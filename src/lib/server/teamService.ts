import { createDefaultAgentState, getActivePlaybook } from '#lib/agent/defaults.ts';
import { isAgentStateV2, migrateAgentState, normalizeAgentStateV2 } from '#lib/agent/migrate.ts';
import type { AgentStateV2 } from '#lib/agent/types.ts';
import type { AuthContext } from '#lib/auth/types.ts';
import { normalizeUsage } from '#lib/auth/types.ts';
import { DEFAULT_SOL_PRICE, getOpenPositions, priceForMint } from '#lib/trading/engine.ts';
import { isLegacyTradingState, isTradingStateV2, migrateTradingState, normalizeTradingStateV2 } from '#lib/trading/migrate.ts';
import type { PriceMap, TradingStateV2 } from '#lib/trading/types.ts';
import type { SolanaToken } from '#lib/types.ts';
import { checkAiQuota, recordAiUsage } from './auth.ts';
import { getSolanaMarkets } from './markets.ts';
import { getUserState, saveUserState } from './state.ts';
import { resolveTokens } from './tokenInfo.ts';
import type { AgentRunUsage } from './agents/runner.ts';

export interface TeamTokenSet {
	tokens: SolanaToken[];
	tokenMap: Map<string, SolanaToken>;
	prices: PriceMap;
	solPrice: number;
}

function mintsFromState(agent: AgentStateV2, trading: TradingStateV2): string[] {
	const mints = new Set<string>();
	for (const position of trading.positions) mints.add(position.mint);
	for (const order of trading.openOrders) mints.add(order.mint);
	for (const mint of trading.favorites) mints.add(mint);
	if (trading.selectedMint) mints.add(trading.selectedMint);
	for (const proposal of agent.proposals) {
		if (proposal.status === 'pending' && proposal.mint) mints.add(proposal.mint);
	}
	for (const plan of agent.positionPlans) {
		if (plan.mint) mints.add(plan.mint);
	}
	for (const signal of agent.signals.slice(0, 30)) {
		if (signal.mint) mints.add(signal.mint);
	}
	return [...mints].filter(Boolean);
}

/** Market catalog plus token records resolved by mint for positions, orders, watchlist and proposals. */
export async function loadTeamTokens(
	fetchFn: typeof fetch,
	agent: AgentStateV2,
	trading: TradingStateV2,
	options: { forceRefresh?: boolean } = {}
): Promise<TeamTokenSet> {
	const markets = await getSolanaMarkets(fetchFn, { forceRefresh: options.forceRefresh });
	const map = new Map(markets.tokens.map((token) => [token.mint, token]));
	const missing = mintsFromState(agent, trading).filter((mint) => !map.has(mint));
	if (missing.length > 0) {
		const resolved = await resolveTokens(fetchFn, missing, { forceRefresh: options.forceRefresh });
		for (const token of resolved) map.set(token.mint, token);
	}
	const tokens = [...map.values()];
	const prices: PriceMap = new Map<string, number>();
	for (const [mint, token] of map) {
		if (token && Number.isFinite(token.price) && token.price > 0) prices.set(mint, token.price);
	}
	const solPrice = priceForMint(prices, 'So11111111111111111111111111111111111111112', DEFAULT_SOL_PRICE) || DEFAULT_SOL_PRICE;
	return { tokens, tokenMap: map, prices, solPrice };
}

export interface LoadedTeamUser {
	exists: boolean;
	hasTradingDoc: boolean;
	agent: AgentStateV2;
	trading: TradingStateV2;
	agentDirty: boolean;
	tradingDirty: boolean;
	tokens: TeamTokenSet;
}

/** Loads, migrates and normalizes both state documents for a user. */
export async function loadTeamUser(
	uid: string,
	fetchFn: typeof fetch,
	now: number = Date.now(),
	options: { forceRefresh?: boolean; allowEmpty?: boolean } = {}
): Promise<LoadedTeamUser> {
	const [agentDoc, tradingDoc] = await Promise.all([
		getUserState(uid, 'agent'),
		getUserState(uid, 'trading')
	]);
	const hasAgentDoc = Boolean(agentDoc.exists && agentDoc.data);
	const hasTradingDoc = Boolean(tradingDoc.exists && tradingDoc.data);
	if (!hasAgentDoc && !hasTradingDoc && !options.allowEmpty) {
		// Return harmless defaults; callers decide whether to save.
		const agent = createDefaultAgentState(now);
		const markets = await getSolanaMarkets(fetchFn, {});
		const map = new Map(markets.tokens.map((token) => [token.mint, token]));
		const prices = new Map<string, number>();
		for (const [mint, token] of map) if (token.price > 0) prices.set(mint, token.price);
		return {
			exists: false,
			hasTradingDoc: false,
			agent,
			trading: migrateTradingState(null, { tokens: markets.tokens, now }).state,
			agentDirty: false,
			tradingDirty: false,
			tokens: {
				tokens: markets.tokens,
				tokenMap: map,
				prices,
				solPrice: markets.tokens.find((token) => token.symbol === 'SOL')?.price ?? DEFAULT_SOL_PRICE
			}
		};
	}

	let agent: AgentStateV2;
	let agentDirty = false;
	if (isAgentStateV2(agentDoc.data)) {
		agent = normalizeAgentStateV2(agentDoc.data, now);
	} else {
		const migrated = migrateAgentState(agentDoc.exists ? agentDoc.data : null, now);
		agent = migrated.state;
		agentDirty = migrated.summary.migrated;
	}

	let trading: TradingStateV2;
	let tradingDirty = false;
	if (isTradingStateV2(tradingDoc.data)) {
		trading = normalizeTradingStateV2(tradingDoc.data);
	} else if (isLegacyTradingState(tradingDoc.data)) {
		const markets = await getSolanaMarkets(fetchFn, {});
		const migrated = migrateTradingState(tradingDoc.data, { tokens: markets.tokens, now });
		trading = migrated.state;
		tradingDirty = migrated.summary.migrated;
	} else {
		const migrated = migrateTradingState(tradingDoc.exists ? tradingDoc.data : null, { now });
		trading = migrated.state;
		tradingDirty = migrated.summary.migrated || !tradingDoc.exists;
	}

	const tokens = await loadTeamTokens(fetchFn, agent, trading, { forceRefresh: options.forceRefresh });
	return {
		exists: hasAgentDoc || hasTradingDoc,
		hasTradingDoc,
		agent,
		trading,
		agentDirty,
		tradingDirty,
		tokens
	};
}

export async function saveTeamUser(
	uid: string,
	loaded: Pick<LoadedTeamUser, 'agent' | 'trading'> & { agentDirty?: boolean; tradingDirty?: boolean },
	options: { saveAgent?: boolean; saveTrading?: boolean } = {}
): Promise<void> {
	const saveAgent = options.saveAgent ?? loaded.agentDirty ?? false;
	const saveTrading = options.saveTrading ?? loaded.tradingDirty ?? false;
	if (saveAgent) await saveUserState(uid, 'agent', loaded.agent as unknown as Record<string, unknown>);
	if (saveTrading) await saveUserState(uid, 'trading', loaded.trading as unknown as Record<string, unknown>);
}

export interface QuotaController {
	hasQuota: () => boolean;
	onUsage: (usage: AgentRunUsage) => Promise<void>;
}

/** Per-request daily quota tracker: counts one action per live agent call and records cost. */
export function createQuotaController(auth: AuthContext): QuotaController {
	const usage = normalizeUsage(auth.usage, auth.today);
	const limits = auth.profile.limits;
	const isMaster = auth.profile.isMaster;
	const initialCheck = checkAiQuota(auth);
	let currentRuns = usage.aiRuns;
	let currentCost = usage.aiCostUsd;
	return {
		hasQuota: () => {
			if (isMaster) return true;
			if (!initialCheck.ok) return false;
			if (currentRuns >= limits.dailyAiRuns) return false;
			if (currentCost >= limits.dailyAiCostUsd) return false;
			return true;
		},
		onUsage: async (agentUsage) => {
			currentRuns += Math.max(0, Math.round(agentUsage.calls));
			currentCost += Math.max(0, agentUsage.costUsd);
			await recordAiUsage(auth.uid, agentUsage.costUsd, agentUsage.calls);
		}
	};
}

export function markServerAutomation(
	agent: AgentStateV2,
	patch: {
		lastRunAt?: number | null;
		lastAction?: string | null;
		lastError?: string | null;
		lastScrapeAttemptAt?: number | null;
		lastWeeklyAttemptAt?: number | null;
	}
): void {
	agent.serverAutomation = { ...(agent.serverAutomation ?? {}), ...patch };
}

export function currentPlaybook(state: AgentStateV2) {
	return getActivePlaybook(state);
}

export function openPositionsCount(trading: TradingStateV2): number {
	return getOpenPositions(trading).length;
}

export function resolveTokenByParam(tokens: SolanaToken[], param: string | undefined): SolanaToken | undefined {
	const target = (param ?? '').trim();
	if (!target) return undefined;
	const exact = tokens.find((token) => token.mint === target);
	if (exact) return exact;
	const upper = target.toUpperCase();
	const matches = tokens.filter((token) => token.symbol.toUpperCase() === upper);
	return matches.length === 1 ? matches[0] : undefined;
}

/** Resolves a symbol or mint from the request, falling back to /api/tokens-style resolution. */
export async function resolveTokenForAction(
	set: TeamTokenSet,
	fetchFn: typeof fetch,
	param: string | undefined
): Promise<SolanaToken | undefined> {
	const existing = resolveTokenByParam(set.tokens, param);
	if (existing) return existing;
	const target = (param ?? '').trim();
	if (!target || target.length < 32) return undefined;
	const resolved = await resolveTokens(fetchFn, [target]);
	const token = resolved[0];
	if (!token) return undefined;
	set.tokens.push(token);
	set.tokenMap.set(token.mint, token);
	if (token.price > 0 && set.prices instanceof Map) set.prices.set(token.mint, token.price);
	return token;
}
