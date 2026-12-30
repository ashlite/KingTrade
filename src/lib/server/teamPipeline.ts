import { getActivePlaybook, isAgentEnabledByUser } from '#lib/agent/defaults.ts';
import type {
	AgentDecision,
	AgentExecutionMode,
	AgentId,
	AgentSignal,
	AgentStateV2,
	PositionReview,
	TradeProposal
} from '#lib/agent/types.ts';
import {
	computeEquityUsdc,
	DEFAULT_SOL_PRICE,
	getOpenPositions,
	lossStreak,
	priceForMint
} from '#lib/trading/engine.ts';
import { calculateIndicators } from '#lib/trading/indicators.ts';
import type { PriceMap, TradingStateV2 } from '#lib/trading/types.ts';
import type { SolanaToken, Timeframe } from '#lib/types.ts';
import {
	findBadNews,
	getCryptoNews,
	getMarketContext,
	webSearch,
	type MarketContextResult,
	type NewsItem,
	type WebSearchResponse
} from './marketContext.ts';
import { type FilteredTokenCandidate, type NewTokenCandidate } from './newTokens.ts';
import { getOhlcv, hasRealCandles, type OhlcvResult } from './ohlcv.ts';
import { runAgentTask, spentTodayUsd, type AgentModelCaller, type AgentRunUsage } from './agents/runner.ts';
import {
	validateAdvocateOutput,
	validateAnalystOutput,
	validateAnalystPlanOutput,
	validateCloseComment,
	validateHunterOutput,
	validateResearchOutput,
	validateStopPlanOutput,
	validateSupervisorEntry,
	validateSupervisorMarket,
	validateSupervisorPause,
	validateSupervisorReview,
	type AdvocateOutput,
	type AnalystOutput,
	type ResearchOutput
} from './agents/schemas.ts';
import {
	parsePlaybookNumbers,
	simulateAdvocate,
	simulateAnalyst,
	simulateAnalystPlan,
	simulateHunter,
	simulateResearcher,
	simulateSupervisorEntry,
	simulateSupervisorMarket,
	simulateSupervisorPause,
	simulateSupervisorReview
} from './agents/simulate.ts';
import { sanitizeUntrustedText, wrapUntrusted } from './agents/roles.ts';
import {
	applyDecisionExecution,
	addAgentDecision,
	expirePendingApprovals,
	linkProposalToDecision,
	resolvePendingDecision,
	validateSupervisorDecision
} from './supervisor.ts';
import {
	applyReviewDecisionToPlan,
	buildPlan,
	createOptInPlanFromAgents,
	planForPosition,
	recentClosedForToken,
	removePlanForPosition,
	upsertPlan,
	watchPositionTriggers
} from './positionPlans.ts';
import type { Position } from '#lib/trading/types.ts';

const MAX_SIGNALS = 100;
const MAX_PROPOSALS = 40;
const TOKEN_COOLDOWN_MS = 60 * 60_000;
const MAX_REVIEWS = 60;

function suffix(): string {
	return Math.random().toString(36).slice(2, 7);
}

function round(value: number, digits = 2): number {
	const factor = 10 ** digits;
	return Math.round(value * factor) / factor;
}

function num(value: unknown, fallback = 0): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : fallback;
}

export interface TeamServices {
	getOhlcv(mint: string, timeframe: Timeframe): Promise<OhlcvResult>;
	webSearch(query: string): Promise<WebSearchResponse>;
	getNews(): Promise<{ items: NewsItem[] }>;
	getMarketContext(): Promise<MarketContextResult>;
}

export function createDefaultTeamServices(fetchFn: typeof fetch, tokens: SolanaToken[]): TeamServices {
	return {
		getOhlcv: (mint, timeframe) => getOhlcv(fetchFn, mint, timeframe, { limit: 120 }),
		webSearch: (query) => webSearch(fetchFn, query),
		getNews: async () => {
			const result = await getCryptoNews(fetchFn);
			return { items: result.items };
		},
		getMarketContext: () => getMarketContext(fetchFn, { tokens })
	};
}

export interface TeamPipelineDeps {
	now: number;
	fetchFn: typeof fetch;
	tokens: SolanaToken[];
	prices: PriceMap;
	solPrice?: number;
	services?: TeamServices;
	forceSimulation?: boolean;
	llm?: AgentModelCaller;
	hasQuota?: () => boolean;
	onUsage?: (usage: AgentRunUsage) => void | Promise<void>;
	timeBudgetMs?: number;
	maxStagesPerCycle?: number;
	onCheckpoint?: () => Promise<void> | void;
}

export interface PipelineContext {
	state: AgentStateV2;
	trading: TradingStateV2;
	deps: TeamPipelineDeps;
	services: TeamServices;
	actions: string[];
	errors: string[];
	stopped: boolean;
	stopReason?: string;
	stagesRun: number;
	startedReal: number;
}

export function createPipelineContext(params: {
	state: AgentStateV2;
	trading: TradingStateV2;
	deps: TeamPipelineDeps;
	actions?: string[];
	errors?: string[];
}): PipelineContext {
	const services = params.deps.services ?? createDefaultTeamServices(params.deps.fetchFn, params.deps.tokens);
	return {
		state: params.state,
		trading: params.trading,
		deps: params.deps,
		services,
		actions: params.actions ?? [],
		errors: params.errors ?? [],
		stopped: false,
		stagesRun: 0,
		startedReal: Date.now()
	};
}

export function effectiveAgentEnabled(state: AgentStateV2, agentId: AgentId, now: number): boolean {
	if (!state.teamEnabled) return false;
	if (agentId === 'supervisor') return true;
	if (!isAgentEnabledByUser(state, agentId)) return false;
	const override = state.overrides[agentId];
	if (override && override.paused) {
		if (override.until === null || override.until > now) return false;
	}
	return true;
}

/** Whether a scheduled Hunter scan is allowed: team + Hunter on, not Supervisor-paused, regime not risk-off. */
export function shouldRunHunter(state: AgentStateV2, now: number): boolean {
	return (
		effectiveAgentEnabled(state, 'hunter', now) &&
		state.teamEnabled &&
		state.market.regime !== 'risk-off'
	);
}

export function agentRules(state: AgentStateV2, agentId: AgentId): string[] {
	return getActivePlaybook(state)
		.rules.filter((rule) => rule.targetAgent === agentId)
		.map((rule) => rule.rule)
		.slice(0, 8);
}

function allRuleTexts(state: AgentStateV2): string[] {
	return getActivePlaybook(state).rules.map((rule) => rule.rule);
}

function pushSignal(state: AgentStateV2, signal: AgentSignal): void {
	state.signals = [signal, ...state.signals.filter((item) => item.id !== signal.id)].slice(0, MAX_SIGNALS);
}

function pushReview(state: AgentStateV2, review: PositionReview): void {
	state.reviews = [review, ...state.reviews.filter((item) => item.id !== review.id)].slice(0, MAX_REVIEWS);
}

function recordStage(
	proposal: TradeProposal,
	stage: NonNullable<TradeProposal['stages']>[number]['stage'],
	status: NonNullable<TradeProposal['stages']>[number]['status'],
	now: number,
	reason?: string,
	signalId?: string
): void {
	const stages = proposal.stages ?? [];
	stages.push({ stage, status, ...(reason ? { reason } : {}), ...(signalId ? { signalId } : {}), at: now });
	proposal.stages = stages.slice(-12);
	proposal.updatedAt = now;
}

function withinBudget(ctx: PipelineContext): boolean {
	const maxStages = ctx.deps.maxStagesPerCycle;
	if (typeof maxStages === 'number' && maxStages > 0 && ctx.stagesRun >= maxStages) return false;
	const budget = ctx.deps.timeBudgetMs ?? 25_000;
	if (budget > 0 && Date.now() - ctx.startedReal >= budget) return false;
	return true;
}

function setStopped(ctx: PipelineContext, agent: AgentId, code: string, error: string): void {
	ctx.stopped = true;
	ctx.stopReason = `${agent}: ${error}`;
	ctx.errors.push(`${agent}: ${code}${error ? ` — ${error}` : ''}`);
}

async function invokeAgent<T>(
	ctx: PipelineContext,
	agent: AgentId,
	options: {
		userPrompt: string;
		validate: (raw: unknown) => { ok: true; value: T } | { ok: false; errors: string[] };
		simulate: () => T;
	}
): Promise<{ stopped: boolean; error?: string; result?: { data?: T; source: 'live' | 'simulated'; model: string; calls: number; costUsd: number } }> {
	const now = ctx.deps.now;
	const run = await runAgentTask<T>({
		agent,
		cfg: ctx.state.moduleConfigs[agent],
		rules: agentRules(ctx.state, agent),
		userPrompt: options.userPrompt,
		validate: options.validate,
		simulate: options.simulate,
		budget: ctx.state.llmBudget,
		spentTodayUsd: spentTodayUsd(ctx.state.spendLog, now),
		forceSimulation: ctx.deps.forceSimulation,
		llm: ctx.deps.llm,
		hasQuota: ctx.deps.hasQuota,
		onUsage: async (usage) => {
			ctx.state.spendLog = [
				{ at: now, agent, costUsd: usage.costUsd, calls: usage.calls },
				...ctx.state.spendLog
			].slice(0, 300);
			if (ctx.deps.onUsage) await ctx.deps.onUsage(usage);
		}
	});
	if (!run.ok) {
		if (run.code === 'QUOTA' || run.code === 'BUDGET') {
			setStopped(ctx, agent, run.code, run.error ?? '');
			return { stopped: true, error: run.error };
		}
		return { stopped: false, error: run.error ?? `${agent} returned no valid result.` };
	}
	return {
		stopped: false,
		result: {
			data: run.data,
			source: run.source,
			model: run.model,
			calls: run.calls,
			costUsd: run.costUsd
		}
	};
}

function candidateFromContext(proposal: TradeProposal): FilteredTokenCandidate {
	const raw = (proposal.candidateContext ?? {}) as Partial<FilteredTokenCandidate>;
	return {
		mint: proposal.mint,
		symbol: proposal.symbol,
		name: proposal.name || proposal.symbol,
		source: raw.source ?? 'jupiter',
		price: num(raw.price),
		liquidityUsd: num(raw.liquidityUsd),
		marketCapUsd: num(raw.marketCapUsd),
		volume24hUsd: num(raw.volume24hUsd),
		creator: raw.creator,
		socials: raw.socials,
		description: raw.description,
		createdAt: raw.createdAt,
		ageMinutes: raw.ageMinutes,
		poolAddress: raw.poolAddress,
		bondingCurveAddress: raw.bondingCurveAddress,
		bondingCurve: raw.bondingCurve,
		graduated: raw.graduated,
		whale: raw.whale,
		checks: raw.checks ?? {
			available: false,
			source: 'none',
			top10HoldersPct: null,
			devWalletPct: null,
			devWalletLocked: null,
			holdersVerified: false,
			liquidityLocked: null,
			excludedAccounts: [],
			error: 'Checks were not stored on the proposal.'
		},
		filterResults: raw.filterResults ?? []
	};
}

function compactSignal(signal: AgentSignal) {
	const payload = signal.payload as Record<string, unknown>;
	return {
		agent: signal.agent,
		kind: signal.kind,
		verdict: signal.verdict,
		score: signal.score,
		summary: sanitizeUntrustedText(signal.summary, 600),
		...(typeof payload.reason === 'string' ? { skippedReason: payload.reason } : {}),
		...(Array.isArray(payload.keyPoints) ? { keyPoints: payload.keyPoints.slice(0, 6).map((item) => sanitizeUntrustedText(item, 240)) } : {}),
		...(Array.isArray(payload.positives) ? { positives: payload.positives.slice(0, 5).map((item) => sanitizeUntrustedText(item, 200)) } : {}),
		...(Array.isArray(payload.redFlags) ? { redFlags: payload.redFlags.slice(0, 5).map((item) => sanitizeUntrustedText(item, 200)) } : {}),
		...(Array.isArray(payload.takeProfitSteps) ? { takeProfitSteps: payload.takeProfitSteps } : {}),
		...(payload.entryZone ? { entryZone: payload.entryZone } : {}),
		...(payload.stopLossPct !== undefined ? { stopLossPct: payload.stopLossPct } : {}),
		...(Array.isArray(payload.objections) ? { objections: payload.objections } : {}),
		...(payload.costEstimate ? { costEstimate: payload.costEstimate } : {}),
		...(payload.historyPattern ? { historyPattern: sanitizeUntrustedText(payload.historyPattern, 300) } : {}),
		...(payload.catalyst ? { catalyst: sanitizeUntrustedText(payload.catalyst, 300) } : {}),
		...(payload.riskNote ? { riskNote: sanitizeUntrustedText(payload.riskNote, 300) } : {})
	};
}

function dailyPnlPct(trading: TradingStateV2, prices: PriceMap, now: number): number {
	const start = Math.floor((now + 7 * 3_600_000) / 86_400_000) * 86_400_000 - 7 * 3_600_000;
	let pnl = 0;
	for (const position of trading.positions) {
		for (const fill of position.fills) {
			if (fill.side === 'sell' && fill.timestamp >= start && fill.timestamp <= now) {
				pnl += fill.realizedPnl ?? 0;
			}
		}
	}
	const equity = computeEquityUsdc(trading, prices);
	return equity > 0 ? (pnl / equity) * 100 : 0;
}

/** Creates a pending proposal unless the token already has an active proposal or is in cooldown. */
export function queueProposal(
	ctx: PipelineContext,
	candidate: NewTokenCandidate | FilteredTokenCandidate,
	origin: TradeProposal['origin']
): TradeProposal | null {
	const now = ctx.deps.now;
	const active = ctx.state.proposals.find(
		(proposal) => proposal.mint === candidate.mint && proposal.status === 'pending'
	);
	if (active) return null;
	const recent = ctx.state.proposals.find(
		(proposal) =>
			proposal.mint === candidate.mint && now - proposal.updatedAt < TOKEN_COOLDOWN_MS
	);
	if (recent) return null;
	const isNew = origin === 'hunter' || origin === 'whale';
	const proposal: TradeProposal = {
		id: `prop-${now}-${suffix()}`,
		mint: candidate.mint,
		symbol: candidate.symbol,
		name: candidate.name,
		origin,
		stage: isNew ? 'hunter' : 'analyst',
		status: 'pending',
		signalIds: [],
		stages: [],
		candidateContext: JSON.parse(JSON.stringify(candidate)) as Record<string, unknown>,
		createdAt: now,
		updatedAt: now
	};
	if (origin === 'researcher') {
		const signal: AgentSignal = {
			id: `sig-${now}-researcher-${suffix()}`,
			agent: 'researcher',
			symbol: candidate.symbol,
			mint: candidate.mint,
			kind: 'research',
			verdict: 'legit',
			summary: `Researcher trend scan picked ${candidate.symbol} from trending lists for a technical check.`,
			payload: {
				verdict: 'legit',
				doxxed: false,
				narrativeFit: 'fits',
				summary: `Trending Solana token selected by the Researcher's narrative scan.`,
				positives: ['Appears in trending lists'],
				redFlags: [],
				sources: ['trending lists'],
				checksUnavailable: ['social profile check runs on the Hunter path only']
			},
			model: 'code',
			source: 'simulated',
			createdAt: now
		};
		pushSignal(ctx.state, signal);
		proposal.signalIds.push(signal.id);
		recordStage(proposal, 'researcher', 'completed', now, 'Trend scan handed the token to the Analyst.', signal.id);
	}
	ctx.state.proposals = [proposal, ...ctx.state.proposals].slice(0, MAX_PROPOSALS);
	return proposal;
}

export function addProposalsFromCandidates(
	ctx: PipelineContext,
	candidates: FilteredTokenCandidate[],
	originOverride?: TradeProposal['origin']
): TradeProposal[] {
	const created: TradeProposal[] = [];
	for (const candidate of candidates) {
		if (ctx.stopped) break;
		const origin = originOverride ?? (candidate.source === 'whale' ? 'whale' : 'hunter');
		if (candidate.price > 0) {
			if (ctx.deps.prices instanceof Map) ctx.deps.prices.set(candidate.mint, candidate.price);
		}
		const proposal = queueProposal(ctx, candidate, origin);
		if (proposal) {
			created.push(proposal);
			ctx.actions.push(`proposal:${origin}:${proposal.symbol}`);
		}
	}
	return created;
}

export function candidateFromToken(
	token: SolanaToken,
	source: NewTokenCandidate['source'] = 'jupiter'
): NewTokenCandidate {
	return {
		mint: token.mint,
		symbol: token.symbol,
		name: token.name,
		source,
		price: token.price,
		liquidityUsd: token.liquidity,
		marketCapUsd: token.marketCap,
		volume24hUsd: token.volume24h
	};
}

function dropProposal(
	ctx: PipelineContext,
	proposal: TradeProposal,
	reason: string,
	status: 'dropped' | 'rejected' = 'dropped'
): void {
	proposal.status = status;
	proposal.stage = 'done';
	proposal.reason = reason;
	proposal.updatedAt = ctx.deps.now;
	ctx.actions.push(`proposal-${status}:${proposal.symbol}`);
}

function addSkippedSignal(
	ctx: PipelineContext,
	proposal: TradeProposal,
	agent: AgentId,
	kind: AgentSignal['kind'],
	reason: string,
	now: number
): AgentSignal {
	const signal: AgentSignal = {
		id: `sig-${now}-${agent}-${suffix()}`,
		agent,
		symbol: proposal.symbol,
		mint: proposal.mint,
		kind,
		summary: `Skipped: ${reason}`,
		verdict: 'skipped',
		payload: { skipped: true, reason },
		model: 'code',
		source: 'simulated',
		createdAt: now
	};
	pushSignal(ctx.state, signal);
	proposal.signalIds.push(signal.id);
	recordStage(proposal, kind === 'analyst' ? 'analyst' : kind === 'advocate' ? 'advocate' : kind === 'hunter' ? 'hunter' : 'researcher', 'skipped', now, reason, signal.id);
	return signal;
}

function findProposalSignal(
	state: AgentStateV2,
	proposal: TradeProposal,
	agentId: AgentId,
	kind: AgentSignal['kind']
): AgentSignal | undefined {
	const map = new Map(state.signals.map((signal) => [signal.id, signal]));
	for (const id of [...proposal.signalIds].reverse()) {
		const signal = map.get(id);
		if (signal && signal.agent === agentId && signal.kind === kind) return signal;
	}
	return undefined;
}

async function runHunterStage(ctx: PipelineContext, proposal: TradeProposal): Promise<'continue' | 'done' | 'stop'> {
	const now = ctx.deps.now;
	if (!effectiveAgentEnabled(ctx.state, 'hunter', now)) {
		recordStage(proposal, 'hunter', 'rejected', now, 'The Hunter is off.');
		dropProposal(ctx, proposal, 'The Hunter is off.');
		return 'done';
	}
	if (ctx.state.market.regime === 'risk-off' && (proposal.origin === 'hunter' || proposal.origin === 'whale')) {
		recordStage(proposal, 'hunter', 'rejected', now, 'Market regime is risk-off: no new tokens.');
		dropProposal(ctx, proposal, 'Market regime is risk-off: no new tokens.');
		return 'done';
	}
	const candidate = candidateFromContext(proposal);
	const numbers = parsePlaybookNumbers(allRuleTexts(ctx.state));
	const userPrompt = [
		`Score this new-token candidate that already passed the three hard filters in code. Return JSON with the exact shape {"signals":[{"mint":"...","symbol":"...","score":0-100,"summary":"...","catalyst":"...","riskNote":"..."}]}. Send at most ${numbers.maxConcurrentPositions > 0 ? 1 : 1} signal for this candidate, or an empty signals list if it should not be sent.`,
		wrapUntrusted('candidate', {
			mint: candidate.mint,
			symbol: candidate.symbol,
			name: candidate.name,
			source: candidate.source,
			price: candidate.price,
			liquidityUsd: candidate.liquidityUsd,
			marketCapUsd: candidate.marketCapUsd,
			volume24hUsd: candidate.volume24hUsd,
			ageMinutes: candidate.ageMinutes,
			creator: candidate.creator,
			socials: candidate.socials,
			description: candidate.description,
			whale: candidate.whale
		}),
		wrapUntrusted('filter_results', candidate.filterResults),
		wrapUntrusted('onchain_checks', candidate.checks)
	].join('\n');
	const outcome = await invokeAgent(ctx, 'hunter', {
		userPrompt,
		validate: (raw) => {
			const validation = validateHunterOutput(raw);
			if (!validation.ok) return validation;
			const matching = validation.value.signals.filter((signal) => signal.mint === proposal.mint);
			return { ok: true, value: { signals: matching } };
		},
		simulate: () => {
			const simulated = simulateHunter({ candidates: [candidate], maxSignals: 5 });
			return { signals: simulated.signals.filter((signal) => signal.mint === proposal.mint) };
		}
	});
	if (outcome.stopped) return 'stop';
	if (!outcome.result?.data || outcome.result.data.signals.length === 0) {
		recordStage(proposal, 'hunter', 'rejected', now, outcome.error ?? 'The Hunter did not signal this token.');
		dropProposal(ctx, proposal, outcome.error ?? 'The Hunter did not signal this token.');
		return 'done';
	}
	const best = outcome.result.data.signals[0];
	const signal: AgentSignal = {
		id: `sig-${now}-hunter-${suffix()}`,
		agent: 'hunter',
		symbol: proposal.symbol,
		mint: proposal.mint,
		kind: 'hunter',
		summary: best.summary,
		verdict: 'signal',
		score: best.score,
		payload: {
			mint: best.mint,
			symbol: best.symbol,
			score: best.score,
			summary: best.summary,
			catalyst: best.catalyst,
			riskNote: best.riskNote,
			source: candidate.source,
			candidate: {
				mint: candidate.mint,
				symbol: candidate.symbol,
				name: candidate.name,
				source: candidate.source,
				liquidityUsd: candidate.liquidityUsd,
				marketCapUsd: candidate.marketCapUsd,
				volume24hUsd: candidate.volume24hUsd,
				creator: candidate.creator,
				socials: candidate.socials,
				description: candidate.description,
				ageMinutes: candidate.ageMinutes,
				poolAddress: candidate.poolAddress,
				bondingCurve: candidate.bondingCurve,
				graduated: candidate.graduated,
				whale: candidate.whale
			},
			filterResults: candidate.filterResults,
			checks: candidate.checks
		},
		model: outcome.result.model,
		source: outcome.result.source,
		createdAt: now
	};
	pushSignal(ctx.state, signal);
	proposal.signalIds.push(signal.id);
	recordStage(proposal, 'hunter', 'completed', now, `Score ${best.score}/100.`, signal.id);
	proposal.stage = 'researcher';
	ctx.stagesRun += 1;
	return 'continue';
}

async function runResearcherStage(ctx: PipelineContext, proposal: TradeProposal): Promise<'continue' | 'done' | 'stop'> {
	const now = ctx.deps.now;
	if (!effectiveAgentEnabled(ctx.state, 'researcher', now)) {
		recordStage(proposal, 'researcher', 'rejected', now, 'Researcher is off.');
		dropProposal(ctx, proposal, 'Researcher is off.');
		return 'done';
	}
	const candidate = candidateFromContext(proposal);
	let news: NewsItem[] = [];
	try {
		news = (await ctx.services.getNews()).items;
	} catch {
		news = [];
	}
	let search: WebSearchResponse;
	try {
		search = await ctx.services.webSearch(`${candidate.name} ${candidate.symbol} Solana token`);
	} catch {
		search = { available: false, provider: null, results: [], reason: 'Web search is unavailable.' };
	}
	const badNews = findBadNews(news, proposal.symbol, candidate.name);
	const userPrompt = [
		`Research whether ${proposal.symbol} (${proposal.name}) is legitimate. Output JSON with the exact shape {"verdict":"legit|suspicious|unknown|danger","doxxed":true|false,"narrativeFit":"fits|neutral|unrelated","summary":"...","positives":["..."],"redFlags":["..."],"sources":["..."],"checksUnavailable":["..."]}. Unknown means there is no social presence and no news; it is not good enough for a new token. If a source is unavailable, say so in checksUnavailable instead of inventing a verdict.`,
		wrapUntrusted('token_profile', {
			mint: candidate.mint,
			symbol: candidate.symbol,
			name: candidate.name,
			creator: candidate.creator,
			socials: candidate.socials,
			description: candidate.description,
			source: candidate.source,
			ageMinutes: candidate.ageMinutes,
			liquidityUsd: candidate.liquidityUsd,
			marketCapUsd: candidate.marketCapUsd,
			whale: candidate.whale
		}),
		wrapUntrusted('news_feed', news.slice(0, 12).map((item) => ({ title: item.title, source: item.source, summary: item.summary, publishedAt: item.publishedAt }))),
		wrapUntrusted('web_search', {
			available: search.available,
			provider: search.provider,
			reason: search.reason ?? null,
			results: search.results
		})
	].join('\n');
	const outcome = await invokeAgent(ctx, 'researcher', {
		userPrompt,
		validate: validateResearchOutput,
		simulate: () =>
			simulateResearcher({
				candidate: {
					mint: candidate.mint,
					symbol: candidate.symbol,
					name: candidate.name,
					creator: candidate.creator,
					socials: candidate.socials,
					description: candidate.description
				},
				search,
				news,
				badNews
			})
	});
	if (outcome.stopped) return 'stop';
	if (!outcome.result?.data) {
		recordStage(proposal, 'researcher', 'rejected', now, outcome.error ?? 'The Researcher returned no valid report.');
		dropProposal(ctx, proposal, outcome.error ?? 'The Researcher returned no valid report.');
		return 'done';
	}
	const output: ResearchOutput = outcome.result.data;
	const signal: AgentSignal = {
		id: `sig-${now}-researcher-${suffix()}`,
		agent: 'researcher',
		symbol: proposal.symbol,
		mint: proposal.mint,
		kind: 'research',
		summary: output.summary,
		verdict: output.verdict,
		score: output.verdict === 'legit' ? 75 : output.verdict === 'suspicious' ? 35 : output.verdict === 'danger' ? 0 : 45,
		payload: {
			...output,
			badNewsFound: badNews.map((item) => ({ title: item.title, link: item.link, source: item.source }))
		},
		model: outcome.result.model,
		source: outcome.result.source,
		createdAt: now
	};
	pushSignal(ctx.state, signal);
	proposal.signalIds.push(signal.id);
	if (output.verdict !== 'legit') {
		recordStage(proposal, 'researcher', 'rejected', now, `Verdict: ${output.verdict}.`, signal.id);
		dropProposal(ctx, proposal, `Research verdict: ${output.verdict} — ${output.summary}`);
		return 'done';
	}
	recordStage(proposal, 'researcher', 'completed', now, 'Research verdict: legit.', signal.id);
	ctx.stagesRun += 1;
	if (effectiveAgentEnabled(ctx.state, 'analyst', now)) {
		proposal.stage = 'analyst';
	} else {
		addSkippedSignal(ctx, proposal, 'analyst', 'analyst', 'Analyst is off.', now);
		proposal.stage = 'advocate';
		ctx.stagesRun += 1;
	}
	return 'continue';
}

async function loadRealIndicators(
	ctx: PipelineContext,
	mint: string,
	price: number
): Promise<Array<{ timeframe: Timeframe; indicators: ReturnType<typeof calculateIndicators> }>> {
	const timeframes: Timeframe[] = ['5m', '15m', '1h'];
	const settled = await Promise.all(
		timeframes.map(async (timeframe) => {
			try {
				const result = await ctx.services.getOhlcv(mint, timeframe);
				if (!result || !hasRealCandles(result)) return null;
				const indicators = calculateIndicators(result.candles);
				return { timeframe, indicators };
			} catch {
				return null;
			}
		})
	);
	return settled.filter((item): item is { timeframe: Timeframe; indicators: ReturnType<typeof calculateIndicators> } => Boolean(item));
}

function indicatorView(indicators: ReturnType<typeof calculateIndicators>) {
	return {
		candles: indicators.candles,
		latestClose: indicators.latestClose,
		changePct: round(indicators.changePct, 2),
		sma7: indicators.sma7,
		sma25: indicators.sma25,
		sma99: indicators.sma99,
		rsi14: indicators.rsi14,
		vwap: indicators.vwap,
		volume: indicators.volume,
		volumeProfile: indicators.volumeProfile,
		orderFlow: indicators.orderFlow,
		high: indicators.high,
		low: indicators.low
	};
}

async function runAnalystStage(ctx: PipelineContext, proposal: TradeProposal): Promise<'continue' | 'done' | 'stop'> {
	const now = ctx.deps.now;
	const isNewToken = proposal.origin === 'hunter' || proposal.origin === 'whale';
	if (!effectiveAgentEnabled(ctx.state, 'analyst', now)) {
		if (isNewToken) {
			addSkippedSignal(ctx, proposal, 'analyst', 'analyst', 'Analyst is off.', now);
			proposal.stage = 'advocate';
			ctx.stagesRun += 1;
			return 'continue';
		}
		recordStage(proposal, 'analyst', 'rejected', now, 'Analyst is off: established-token proposals need a technical setup.');
		dropProposal(ctx, proposal, 'Analyst is off: established-token proposals need a technical setup.');
		return 'done';
	}
	const candidate = candidateFromContext(proposal);
	const real = await loadRealIndicators(ctx, proposal.mint, candidate.price);
	if (real.length === 0) {
		if (isNewToken) {
			addSkippedSignal(ctx, proposal, 'analyst', 'analyst', 'no real candles for this token.', now);
			proposal.stage = 'advocate';
			ctx.stagesRun += 1;
			return 'continue';
		}
		recordStage(proposal, 'analyst', 'skipped', now, 'no real candles for this token.');
		dropProposal(ctx, proposal, 'No real candles: the Analyst found no technical setup.');
		return 'done';
	}
	const primary =
		real.find((item) => item.timeframe === '15m') ??
		real.find((item) => item.timeframe === '1h') ??
		real[0];
	const price = priceForMint(ctx.deps.prices, proposal.mint, primary.indicators.latestClose) || primary.indicators.latestClose;
	const userPrompt = [
		`Analyze ${proposal.symbol} for a possible entry. The indicators below were computed by code from REAL candles only (${real.length} timeframes: ${real.map((item) => item.timeframe).join(', ')}). Output JSON with the exact shape {"verdict":"buy|wait|avoid","confidence":0-100,"summary":"...","timeframes":[{"timeframe":"5m","note":"..."}],"entryZone":{"low":number,"high":number}|null,"invalidationPrice":number|null,"stopLossPct":number|null,"takeProfitSteps":[{"price":number,"closePct":number}],"keyPoints":["..."]}. Confirm a setup on at least two timeframes; a token without a clear setup is wait.`,
		wrapUntrusted('token', { mint: proposal.mint, symbol: proposal.symbol, name: proposal.name, source: candidate.source, liquidityUsd: candidate.liquidityUsd, marketCapUsd: candidate.marketCapUsd }),
		wrapUntrusted('indicator_data', {
			price,
			timeframes: real.map((item) => ({ timeframe: item.timeframe, indicators: indicatorView(item.indicators) }))
		})
	].join('\n');
	const outcome = await invokeAgent(ctx, 'analyst', {
		userPrompt,
		validate: validateAnalystOutput,
		simulate: () =>
			simulateAnalyst({
				symbol: proposal.symbol,
				price,
				timeframes: real.map((item) => ({ timeframe: item.timeframe, indicators: item.indicators }))
			})
	});
	if (outcome.stopped) return 'stop';
	if (!outcome.result?.data) {
		recordStage(proposal, 'analyst', 'rejected', now, outcome.error ?? 'The Analyst returned no valid report.');
		dropProposal(ctx, proposal, outcome.error ?? 'The Analyst returned no valid report.');
		return 'done';
	}
	const output: AnalystOutput = outcome.result.data;
	const signal: AgentSignal = {
		id: `sig-${now}-analyst-${suffix()}`,
		agent: 'analyst',
		symbol: proposal.symbol,
		mint: proposal.mint,
		kind: 'analyst',
		summary: output.summary,
		verdict: output.verdict,
		score: output.confidence,
		payload: {
			...output,
			price,
			timeframesUsed: real.map((item) => item.timeframe)
		},
		model: outcome.result.model,
		source: outcome.result.source,
		createdAt: now
	};
	pushSignal(ctx.state, signal);
	proposal.signalIds.push(signal.id);
	if (output.verdict !== 'buy') {
		recordStage(proposal, 'analyst', output.verdict === 'wait' ? 'wait' : 'rejected', now, `Verdict: ${output.verdict}.`, signal.id);
		dropProposal(ctx, proposal, `Analyst verdict: ${output.verdict} — ${output.summary}`);
		return 'done';
	}
	recordStage(proposal, 'analyst', 'completed', now, `Verdict: buy (${output.confidence}/100).`, signal.id);
	proposal.stage = 'advocate';
	ctx.stagesRun += 1;
	return 'continue';
}

async function runAdvocateStage(ctx: PipelineContext, proposal: TradeProposal): Promise<'continue' | 'done' | 'stop'> {
	const now = ctx.deps.now;
	if (!effectiveAgentEnabled(ctx.state, 'advocate', now)) {
		addSkippedSignal(ctx, proposal, 'advocate', 'advocate', 'Advocate is off.', now);
		proposal.stage = 'supervisor';
		ctx.stagesRun += 1;
		return 'continue';
	}
	const candidate = candidateFromContext(proposal);
	const primaryPrice =
		priceForMint(ctx.deps.prices, proposal.mint, candidate.price) ||
		candidate.price ||
		(num(findProposalSignal(ctx.state, proposal, 'analyst', 'analyst')?.payload?.price, 0) || 0);
	const numbers = parsePlaybookNumbers(allRuleTexts(ctx.state));
	const equity = computeEquityUsdc(ctx.trading, ctx.deps.prices);
	const isNew = proposal.origin === 'hunter' || proposal.origin === 'whale';
	const allocation = isNew ? numbers.newTokenPct : numbers.maxPositionPct;
	const orderSizeUsd = Math.max(0, Math.min(ctx.trading.usdcBalance, (equity * allocation) / 100));
	const openPosition = getOpenPositions(ctx.trading).find((position) => position.mint === proposal.mint);
	const recentClosed = recentClosedForToken(ctx.trading, proposal.mint, now);
	const streak = lossStreak(ctx.trading);
	const reports = proposal.signalIds
		.map((id) => ctx.state.signals.find((signal) => signal.id === id))
		.filter((signal): signal is AgentSignal => Boolean(signal))
		.map(compactSignal);
	const accountFacts = {
		usdcBalance: round(ctx.trading.usdcBalance, 2),
		equityUsdc: round(equity, 2),
		plannedOrderUsd: round(orderSizeUsd, 2),
		openPosition: openPosition
			? {
					symbol: openPosition.symbol,
					remainingAmount: openPosition.remainingAmount,
					avgEntry: openPosition.avgEntry,
					costBasis: openPosition.costBasis
				}
			: null,
		recentlyClosedSameToken: recentClosed,
		openPositions: getOpenPositions(ctx.trading).map((position) => ({
			symbol: position.symbol,
			mint: position.mint,
			openedAt: position.openedAt
		})),
		lossStreak: streak,
		price: primaryPrice
	};
	const userPrompt = [
		`Search for reasons NOT to take this trade. Output JSON with the exact shape {"verdict":"object|no_objection|strong_objection","summary":"...","objections":[{"severity":"low|medium|high","point":"..."}],"costEstimate":{"slippagePct":number,"feeUsd":number,"mevRisk":"..."},"averagingDown":true|false,"historyPattern":"...","stopLossPct":number,"pauseRequested":true|false,"keyPoints":["..."]}. Facts (open positions, recently closed positions, loss streak) are provided by code.`,
		wrapUntrusted('token', {
			mint: proposal.mint,
			symbol: proposal.symbol,
			name: proposal.name,
			source: candidate.source,
			liquidityUsd: candidate.liquidityUsd,
			marketCapUsd: candidate.marketCapUsd,
			volume24hUsd: candidate.volume24hUsd,
			bondingCurve: candidate.bondingCurve,
			whale: candidate.whale
		}),
		wrapUntrusted('reports', reports),
		wrapUntrusted('account_facts', accountFacts)
	].join('\n');
	const outcome = await invokeAgent(ctx, 'advocate', {
		userPrompt,
		validate: validateAdvocateOutput,
		simulate: () =>
			simulateAdvocate({
				symbol: proposal.symbol,
				mint: proposal.mint,
				price: primaryPrice,
				liquidityUsd: candidate.liquidityUsd,
				orderSizeUsd,
				openPosition: openPosition
					? {
							avgEntry: openPosition.avgEntry,
							realizedPnlUsd: openPosition.realizedPnlUsd,
							status: openPosition.status
						}
					: undefined,
				recentClosedSameToken: recentClosed,
				lossStreak: streak,
				now,
				maxSlippagePct: numbers.maxSlippagePct
			})
	});
	if (outcome.stopped) return 'stop';
	if (!outcome.result?.data) {
		recordStage(proposal, 'advocate', 'rejected', now, outcome.error ?? 'The Advocate returned no valid report.');
		dropProposal(ctx, proposal, outcome.error ?? 'The Advocate returned no valid report.');
		return 'done';
	}
	const output: AdvocateOutput = outcome.result.data;
	const signal: AgentSignal = {
		id: `sig-${now}-advocate-${suffix()}`,
		agent: 'advocate',
		symbol: proposal.symbol,
		mint: proposal.mint,
		kind: 'advocate',
		summary: output.summary,
		verdict: output.verdict,
		payload: { ...output, price: primaryPrice },
		model: outcome.result.model,
		source: outcome.result.source,
		createdAt: now
	};
	pushSignal(ctx.state, signal);
	proposal.signalIds.push(signal.id);
	recordStage(proposal, 'advocate', 'completed', now, `Verdict: ${output.verdict}.`, signal.id);
	proposal.stage = 'supervisor';
	ctx.stagesRun += 1;
	return 'continue';
}

async function runSupervisorStage(ctx: PipelineContext, proposal: TradeProposal): Promise<'continue' | 'done' | 'stop'> {
	const now = ctx.deps.now;
	if (ctx.state.tradingPausedUntil && ctx.state.tradingPausedUntil > now) {
		const reason = `Entries are paused until ${new Date(ctx.state.tradingPausedUntil).toISOString()}${ctx.state.pauseReason ? ` (${ctx.state.pauseReason})` : ''}.`;
		recordStage(proposal, 'supervisor', 'rejected', now, reason);
		dropProposal(ctx, proposal, reason);
		return 'done';
	}
	const candidate = candidateFromContext(proposal);
	const price = priceForMint(ctx.deps.prices, proposal.mint, candidate.price) || candidate.price;
	if (!(price > 0)) {
		recordStage(proposal, 'supervisor', 'rejected', now, 'No current price is available for this token.');
		dropProposal(ctx, proposal, 'No current price is available for this token.');
		return 'done';
	}
	const hunterSignal = findProposalSignal(ctx.state, proposal, 'hunter', 'hunter');
	const researcherSignal = findProposalSignal(ctx.state, proposal, 'researcher', 'research');
	const analystSignal = findProposalSignal(ctx.state, proposal, 'analyst', 'analyst');
	const advocateSignal = findProposalSignal(ctx.state, proposal, 'advocate', 'advocate');
	const technicalReview = Boolean(analystSignal && analystSignal.verdict === 'buy');
	const signals = proposal.signalIds
		.map((id) => ctx.state.signals.find((signal) => signal.id === id))
		.filter((signal): signal is AgentSignal => Boolean(signal));
	const inputs = signals.map((signal) => ({
		agent: signal.agent,
		signalId: signal.id,
		summary: signal.summary
	}));
	const equity = computeEquityUsdc(ctx.trading, ctx.deps.prices);
	const openPositions = getOpenPositions(ctx.trading);
	const rules = agentRules(ctx.state, 'supervisor');
	const reports = signals.map(compactSignal);
	const accountFacts = {
		usdcBalance: round(ctx.trading.usdcBalance, 2),
		equityUsdc: round(equity, 2),
		openPositions: openPositions.map((position) => ({
			symbol: position.symbol,
			mint: position.mint,
			remainingAmount: position.remainingAmount,
			avgEntry: position.avgEntry,
			openedAt: position.openedAt
		})),
		openPositionsCount: openPositions.length,
		dailyPnlPct: round(dailyPnlPct(ctx.trading, ctx.deps.prices, now), 2),
		marketRegime: ctx.state.market.regime,
		activeCapitalPct: ctx.state.market.activeCapitalPct,
		pausedAgents: Object.entries(ctx.state.overrides)
			.filter(([, override]) => override?.paused)
			.map(([agent]) => agent),
		lossStreak: lossStreak(ctx.trading),
		origin: proposal.origin,
		originLabel: proposal.origin === 'hunter' || proposal.origin === 'whale' ? 'new token' : 'established token',
		technicalReview,
		price
	};
	const userPrompt = [
		`Decide whether to BUY or REJECT this entry proposal for ${proposal.symbol} (${proposal.name}). Only your decision can become a paper-trading order. Output JSON with the exact shape {"action":"BUY|REJECT","confidence":0-100,"allocationPct":number,"reasoning":"...","takeProfitSteps":[{"price":number,"closePct":number}],"stopLossPrice":number|null}. A new token from the Hunter must get a smaller position than an established token; a new token without a technical review gets the smallest position of all. Reject when paused, when the playbook's limits are not met, or when in doubt.`,
		wrapUntrusted('reports', reports),
		wrapUntrusted('account_snapshot', accountFacts)
	].join('\n');
	const outcome = await invokeAgent(ctx, 'supervisor', {
		userPrompt,
		validate: validateSupervisorEntry,
		simulate: () => {
			const analystPayload = technicalReview && analystSignal ? (analystSignal.payload as unknown as AnalystOutput) : null;
			const advocatePayload =
				advocateSignal && advocateSignal.verdict !== 'skipped'
					? (advocateSignal.payload as unknown as AdvocateOutput)
					: null;
			return simulateSupervisorEntry({
				origin: proposal.origin,
				hunterScore: hunterSignal?.score,
				researchVerdict: researcherSignal?.verdict,
				analystVerdict: analystSignal?.verdict,
				analyst: analystPayload,
				advocate: advocatePayload,
				technicalReview,
				price,
				openPositions: openPositions.length,
				dailyPnlPct: dailyPnlPct(ctx.trading, ctx.deps.prices, now),
				rules
			});
		}
	});
	if (outcome.stopped) return 'stop';
	if (!outcome.result?.data) {
		recordStage(proposal, 'supervisor', 'rejected', now, outcome.error ?? 'The Supervisor returned no valid decision.');
		dropProposal(ctx, proposal, outcome.error ?? 'The Supervisor returned no valid decision.');
		return 'done';
	}
	const output = outcome.result.data;
	const active = getActivePlaybook(ctx.state);
	const decision: AgentDecision = {
		id: `dec-${now}-${suffix()}`,
		mint: proposal.mint,
		symbol: proposal.symbol,
		kind: 'entry',
		action: output.action,
		confidence: output.confidence,
		...(output.allocationPct !== undefined ? { allocationPct: output.allocationPct } : {}),
		reasoning: output.reasoning,
		inputs,
		validation: { ok: true, reasons: [] },
		...(output.action === 'BUY'
			? {
					plan: {
						takeProfitSteps: output.takeProfitSteps,
						...(output.stopLossPrice !== null ? { stopLossPrice: output.stopLossPrice } : {})
					}
				}
			: {}),
		approval: 'not-needed',
		executionStatus: 'pending',
		playbookVersion: active.version,
		usage: { calls: outcome.result.calls, estimatedCostUsd: round(outcome.result.costUsd, 6) },
		source: outcome.result.source,
		createdAt: now
	};
	const applied = applyDecisionExecution({
		state: ctx.state,
		trading: ctx.trading,
		decision,
		mode: ctx.state.executionMode,
		now,
		prices: ctx.deps.prices,
		price,
		solPrice: ctx.deps.solPrice ?? DEFAULT_SOL_PRICE,
		signals: ctx.state.signals,
		origin: proposal.origin
	});
	ctx.trading = applied.trading;
	const rejected = output.action === 'REJECT';
	const blocked = decision.executionStatus === 'blocked';
	const executed = decision.executionStatus === 'executed';
	const advisory =
		output.action === 'BUY' &&
		decision.validation.ok &&
		decision.executionStatus === 'dismissed' &&
		decision.approval === 'not-needed';
	const reason = rejected
		? decision.reasoning
		: blocked
			? decision.validation.reasons[0] ?? 'Refused by mechanical validation.'
			: advisory
				? 'Advisory mode: report only, no order was placed.'
				: applied.awaitingApproval
					? 'Waiting for the user\'s approval (semi-auto mode).'
					: 'Executed in paper trading.';
	linkProposalToDecision(
		ctx.state,
		proposal,
		decision,
		{
			awaitingApproval: applied.awaitingApproval,
			executed,
			blocked,
			rejected,
			reason
		},
		now
	);
	recordStage(
		proposal,
		'supervisor',
		rejected || blocked ? 'rejected' : 'completed',
		now,
		reason
	);
	ctx.actions.push(`decision:${decision.action}:${proposal.symbol}:${decision.executionStatus}`);
	if (decision.positionId) ctx.actions.push(`position:${proposal.symbol}:${decision.positionId}`);
	ctx.stagesRun += 1;
	return 'done';
}

export async function processPendingProposals(ctx: PipelineContext): Promise<void> {
	expirePendingApprovals(ctx.state, ctx.deps.now);
	if (!effectiveAgentEnabled(ctx.state, 'supervisor', ctx.deps.now)) return;
	const ids = [...ctx.state.proposals]
		.filter((proposal) => proposal.status === 'pending')
		.sort((a, b) => a.createdAt - b.createdAt)
		.map((proposal) => proposal.id);
	for (const id of ids) {
		if (ctx.stopped) break;
		if (!withinBudget(ctx)) break;
		const proposal = ctx.state.proposals.find((item) => item.id === id);
		if (!proposal || proposal.status !== 'pending') continue;
		if (proposal.stage !== 'approval' && ctx.state.tradingPausedUntil && ctx.state.tradingPausedUntil > ctx.deps.now) {
			const reason = `Entries are paused until ${new Date(ctx.state.tradingPausedUntil).toISOString()}${ctx.state.pauseReason ? ` (${ctx.state.pauseReason})` : ''}.`;
			recordStage(proposal, 'supervisor', 'rejected', ctx.deps.now, reason);
			dropProposal(ctx, proposal, reason);
			continue;
		}
		let guard = 0;
		while (
			proposal.status === 'pending' &&
			proposal.stage !== 'done' &&
			proposal.stage !== 'approval' &&
			!ctx.stopped
		) {
			if (guard++ > 8) break;
			if (!withinBudget(ctx)) break;
			let outcome: 'continue' | 'done' | 'stop';
			if (proposal.stage === 'hunter') outcome = await runHunterStage(ctx, proposal);
			else if (proposal.stage === 'researcher') outcome = await runResearcherStage(ctx, proposal);
			else if (proposal.stage === 'analyst') outcome = await runAnalystStage(ctx, proposal);
			else if (proposal.stage === 'advocate') outcome = await runAdvocateStage(ctx, proposal);
			else if (proposal.stage === 'supervisor') outcome = await runSupervisorStage(ctx, proposal);
			else break;
			if (ctx.deps.onCheckpoint) await ctx.deps.onCheckpoint();
			if (outcome === 'stop' || outcome === 'done' || ctx.stopped) break;
			if (!withinBudget(ctx)) break;
		}
	}
}

function participantSignal(
	ctx: PipelineContext,
	review: PositionReview,
	agent: AgentId
): { participant?: PositionReview['participants'][number]; signal?: AgentSignal } {
	const participant = review.participants.find((item) => item.agent === agent);
	if (!participant) return {};
	const signal = ctx.state.signals.find((item) => item.id === participant.signalId);
	return { participant, signal };
}

async function runPendingReviewsInternal(ctx: PipelineContext): Promise<void> {
	for (const review of [...ctx.state.reviews].sort((a, b) => a.createdAt - b.createdAt)) {
		if (ctx.stopped) break;
		if (review.decisionId) continue;
		if (!withinBudget(ctx)) break;
		const position = ctx.trading.positions.find(
			(item) => item.id === review.positionId && item.status === 'open'
		);
		if (!position) continue;
		const now = ctx.deps.now;
		const token = ctx.deps.tokens.find((item) => item.mint === position.mint);
		const price = priceForMint(ctx.deps.prices, position.mint, position.avgEntry) || position.avgEntry;
		if (!(price > 0)) continue;
		const plan = planForPosition(ctx.state, position.id);
		const step = plan?.takeProfitSteps.find((item) => item.id === review.stepId);

		// Analyst participant (when on): trend still supports holding?
		if (effectiveAgentEnabled(ctx.state, 'analyst', now) && !participantSignal(ctx, review, 'analyst').participant) {
			const real = await loadRealIndicators(ctx, position.mint, price);
			if (real.length === 0) {
				const skipped = addReviewSkippedSignal(ctx, review, position, 'analyst', 'analyst', 'no real candles for this token.');
				review.participants.push({ agent: 'analyst', signalId: skipped.id, summary: skipped.summary });
			} else {
				const userPrompt = [
					`Review the open ${position.symbol} position after a ${review.trigger} trigger. Decide whether the trend still supports holding: verdict buy means the trend supports holding, wait/avoid means it has weakened. Output JSON with the exact shape {"verdict":"buy|wait|avoid","confidence":0-100,"summary":"...","timeframes":[{"timeframe":"5m","note":"..."}],"entryZone":null,"invalidationPrice":number|null,"stopLossPct":number|null,"takeProfitSteps":[],"keyPoints":["..."]}.`,
					wrapUntrusted('position', {
						id: position.id,
						symbol: position.symbol,
						mint: position.mint,
						avgEntry: position.avgEntry,
						remainingAmount: position.remainingAmount,
						currentPrice: price,
						unrealizedPnlPct: position.costBasis > 0 ? ((price * position.remainingAmount - position.costBasis) / position.costBasis) * 100 : 0,
						trigger: review.trigger,
						note: sanitizeUntrustedText(review.note, 300)
					}),
					wrapUntrusted('indicator_data', {
						timeframes: real.map((item) => ({ timeframe: item.timeframe, indicators: indicatorView(item.indicators) }))
					})
				].join('\n');
				const outcome = await invokeAgent(ctx, 'analyst', {
					userPrompt,
					validate: validateAnalystOutput,
					simulate: () =>
						simulateAnalyst({
							symbol: position.symbol,
							price,
							timeframes: real.map((item) => ({ timeframe: item.timeframe, indicators: item.indicators }))
						})
				});
				if (outcome.stopped) return;
				if (outcome.result?.data) {
					const output = outcome.result.data;
					const signal: AgentSignal = {
						id: `sig-${now}-analyst-${suffix()}`,
						agent: 'analyst',
						symbol: position.symbol,
						mint: position.mint,
						kind: 'analyst',
						summary: `Review: ${output.summary}`,
						verdict: output.verdict,
						score: output.confidence,
						payload: { ...output, price, reviewId: review.id },
						model: outcome.result.model,
						source: outcome.result.source,
						createdAt: now
					};
					pushSignal(ctx.state, signal);
					review.participants.push({ agent: 'analyst', signalId: signal.id, summary: signal.summary });
				} else {
					const skipped = addReviewSkippedSignal(ctx, review, position, 'analyst', 'analyst', 'the Analyst returned no valid report.');
					review.participants.push({ agent: 'analyst', signalId: skipped.id, summary: skipped.summary });
				}
			}
		}

		// Researcher participant (when on): any bad news?
		let hasBadNews = review.trigger === 'bad-news';
		const existingResearcher = participantSignal(ctx, review, 'researcher');
		if (existingResearcher.signal && existingResearcher.signal.verdict === 'danger') hasBadNews = true;
		if (effectiveAgentEnabled(ctx.state, 'researcher', now) && !existingResearcher.participant) {
			let news: NewsItem[] = [];
			try {
				news = (await ctx.services.getNews()).items;
			} catch {
				news = [];
			}
			let search: WebSearchResponse;
			try {
				search = await ctx.services.webSearch(`${token?.name ?? position.symbol} ${position.symbol} Solana news`);
			} catch {
				search = { available: false, provider: null, results: [], reason: 'Web search is unavailable.' };
			}
			const badNews = findBadNews(news, position.symbol, token?.name);
			if (badNews.length > 0) hasBadNews = true;
			const userPrompt = [
				`Review the open ${position.symbol} position after a ${review.trigger} trigger. Check for bad news (hack, rug, exploit, delisting) and whether the token is still legitimate. Output JSON with the exact shape {"verdict":"legit|suspicious|unknown|danger","doxxed":true|false,"narrativeFit":"fits|neutral|unrelated","summary":"...","positives":["..."],"redFlags":["..."],"sources":["..."],"checksUnavailable":["..."]}.`,
				wrapUntrusted('position', {
					id: position.id,
					symbol: position.symbol,
					name: token?.name ?? position.symbol,
					mint: position.mint,
					trigger: review.trigger,
					note: sanitizeUntrustedText(review.note, 300)
				}),
				wrapUntrusted('news_feed', news.slice(0, 12).map((item) => ({ title: item.title, source: item.source, summary: item.summary, publishedAt: item.publishedAt }))),
				wrapUntrusted('web_search', { available: search.available, provider: search.provider, reason: search.reason ?? null, results: search.results })
			].join('\n');
			const outcome = await invokeAgent(ctx, 'researcher', {
				userPrompt,
				validate: validateResearchOutput,
				simulate: () =>
					simulateResearcher({
						candidate: {
							mint: position.mint,
							symbol: position.symbol,
							name: token?.name ?? position.symbol,
							creator: undefined,
							socials: undefined,
							description: undefined
						},
						search,
						news,
						badNews
					})
			});
			if (outcome.stopped) return;
			if (outcome.result?.data) {
				const output = outcome.result.data;
				if (output.verdict === 'danger') hasBadNews = true;
				const signal: AgentSignal = {
					id: `sig-${now}-researcher-${suffix()}`,
					agent: 'researcher',
					symbol: position.symbol,
					mint: position.mint,
					kind: 'research',
					summary: `Review: ${output.summary}`,
					verdict: output.verdict,
					score: output.verdict === 'legit' ? 75 : output.verdict === 'danger' ? 0 : 45,
					payload: { ...output, reviewId: review.id, badNewsFound: badNews.map((item) => ({ title: item.title, link: item.link, source: item.source })) },
					model: outcome.result.model,
					source: outcome.result.source,
					createdAt: now
				};
				pushSignal(ctx.state, signal);
				review.participants.push({ agent: 'researcher', signalId: signal.id, summary: signal.summary });
			} else {
				const skipped = addReviewSkippedSignal(ctx, review, position, 'researcher', 'research', 'the Researcher returned no valid report.');
				review.participants.push({ agent: 'researcher', signalId: skipped.id, summary: skipped.summary });
			}
		}

		const inputs = review.participants.map((participant) => ({
			agent: participant.agent,
			signalId: participant.signalId,
			summary: participant.summary
		}));
		const effectiveTrigger: PositionReview['trigger'] =
			hasBadNews && review.trigger !== 'bad-news' ? 'bad-news' : review.trigger;
		const userPrompt = [
			`Decide the position review for ${position.symbol} (trigger: ${effectiveTrigger}). Output JSON with the exact shape {"action":"PARTIAL_CLOSE|SELL|HOLD","confidence":0-100,"closePct":number,"reasoning":"...","trailTakeProfitSteps":[{"price":number,"closePct":number}],"newStopLossPrice":number|null}. HOLD with trailTakeProfitSteps moves the take-profit levels higher; the virtual stop-loss starts this discussion and never sells by itself.`,
			wrapUntrusted('position', {
				id: position.id,
				symbol: position.symbol,
				mint: position.mint,
				avgEntry: position.avgEntry,
				remainingAmount: position.remainingAmount,
				costBasis: position.costBasis,
				currentPrice: price,
				unrealizedPnl: price * position.remainingAmount - position.costBasis,
				trigger: effectiveTrigger,
				originalTrigger: review.trigger,
				stepClosePct: step?.closePct ?? null,
				plan: plan
					? {
							takeProfitSteps: plan.takeProfitSteps,
							stopLoss: plan.stopLoss
						}
					: null,
				note: sanitizeUntrustedText(review.note, 300)
			}),
			wrapUntrusted(
				'reports',
				review.participants.map((participant) => ({
					agent: participant.agent,
					summary: sanitizeUntrustedText(participant.summary, 600),
					verdict: ctx.state.signals.find((signal) => signal.id === participant.signalId)?.verdict ?? ''
				}))
			)
		].join('\n');
		const outcome = await invokeAgent(ctx, 'supervisor', {
			userPrompt,
			validate: validateSupervisorReview,
			simulate: () =>
				simulateSupervisorReview({
					trigger: effectiveTrigger,
					stepClosePct: step?.closePct,
					hasBadNews
				})
		});
		if (outcome.stopped) return;
		if (!outcome.result?.data) {
			ctx.errors.push(`review ${review.symbol}: ${outcome.error ?? 'no valid Supervisor decision'}`);
			continue;
		}
		const output = outcome.result.data;
		const active = getActivePlaybook(ctx.state);
		const decisionKind: AgentDecision['kind'] =
			effectiveTrigger === 'bad-news'
				? 'emergency-exit'
				: review.trigger === 'stop-loss'
					? 'stop-loss'
					: 'take-profit';
		const decision: AgentDecision = {
			id: `dec-${now}-${suffix()}`,
			mint: position.mint,
			symbol: position.symbol,
			positionId: position.id,
			kind: decisionKind,
			action: output.action,
			confidence: output.confidence,
			...(output.closePct !== undefined ? { closePct: output.closePct } : {}),
			reasoning: output.reasoning,
			inputs,
			validation: { ok: true, reasons: [] },
			...(output.trailTakeProfitSteps.length > 0 || output.newStopLossPrice !== null
				? {
						plan: {
							takeProfitSteps: output.trailTakeProfitSteps,
							...(output.newStopLossPrice !== null ? { stopLossPrice: output.newStopLossPrice } : {})
						}
					}
				: {}),
			approval: 'not-needed',
			executionStatus: 'pending',
			playbookVersion: active.version,
			usage: { calls: outcome.result.calls, estimatedCostUsd: round(outcome.result.costUsd, 6) },
			source: outcome.result.source,
			createdAt: now
		};
		const applied = applyDecisionExecution({
			state: ctx.state,
			trading: ctx.trading,
			decision,
			mode: ctx.state.executionMode,
			now,
			prices: ctx.deps.prices,
			price,
			solPrice: ctx.deps.solPrice ?? DEFAULT_SOL_PRICE,
			signals: ctx.state.signals
		});
		ctx.trading = applied.trading;
		review.decisionId = decision.id;
		applyReviewDecisionToPlan(
			ctx.state,
			review,
			decision,
			{
				executed: decision.executionStatus === 'executed',
				awaitingApproval: applied.awaitingApproval,
				closed: applied.closed
			},
			now
		);
		ctx.actions.push(`review:${effectiveTrigger}:${review.symbol}:${decision.action}:${decision.executionStatus}`);
		ctx.stagesRun += 1;
		if (ctx.deps.onCheckpoint) await ctx.deps.onCheckpoint();
	}
}

export async function runPendingReviews(ctx: PipelineContext): Promise<void> {
	await runPendingReviewsInternal(ctx);
}

function addReviewSkippedSignal(
	ctx: PipelineContext,
	review: PositionReview,
	position: Position,
	agent: AgentId,
	kind: AgentSignal['kind'],
	reason: string
): AgentSignal {
	const signal: AgentSignal = {
		id: `sig-${ctx.deps.now}-${agent}-${suffix()}`,
		agent,
		symbol: position.symbol,
		mint: position.mint,
		kind,
		summary: `Skipped: ${reason}`,
		verdict: 'skipped',
		payload: { skipped: true, reason, reviewId: review.id },
		model: 'code',
		source: 'simulated',
		createdAt: ctx.deps.now
	};
	pushSignal(ctx.state, signal);
	return signal;
}

/**
 * Researcher bad-news alerts on open positions: an alert signal is recorded; for watched
 * positions a bad-news review is opened and the Supervisor decides the emergency exit.
 */
export async function processBadNewsAlerts(
	ctx: PipelineContext,
	options: { news?: NewsItem[]; autoProcess?: boolean } = {}
): Promise<number> {
	if (!effectiveAgentEnabled(ctx.state, 'researcher', ctx.deps.now)) return 0;
	let news = options.news;
	if (!news) {
		try {
			news = (await ctx.services.getNews()).items;
		} catch {
			news = [];
		}
	}
	let alerts = 0;
	let createdReview = false;
	const now = ctx.deps.now;
	for (const position of getOpenPositions(ctx.trading)) {
		if (ctx.stopped) break;
		const token = ctx.deps.tokens.find((item) => item.mint === position.mint);
		const badNews = findBadNews(news, position.symbol, token?.name);
		if (badNews.length === 0) continue;
		const headline = badNews[0].title;
		const alreadyAlerted = ctx.state.signals.some(
			(signal) =>
				signal.agent === 'researcher' &&
				signal.kind === 'alert' &&
				signal.payload?.positionId === position.id &&
				signal.payload?.headline === headline
		);
		if (alreadyAlerted) continue;
		const alertSignal: AgentSignal = {
			id: `sig-${now}-researcher-${suffix()}`,
			agent: 'researcher',
			symbol: position.symbol,
			mint: position.mint,
			kind: 'alert',
			verdict: 'danger',
			summary: `Bad news for ${position.symbol}: ${headline}. Emergency alert sent to the Supervisor.`,
			payload: {
				positionId: position.id,
				headline,
				link: badNews[0].link,
				source: badNews[0].source,
				items: badNews.slice(0, 3).map((item) => ({ title: item.title, link: item.link, source: item.source }))
			},
			model: 'code',
			source: 'simulated',
			createdAt: now
		};
		pushSignal(ctx.state, alertSignal);
		alerts += 1;
		ctx.actions.push(`alert:${position.symbol}`);
		const watched = position.openedBy === 'agent' || position.teamWatch === true;
		if (watched) {
			const review: PositionReview = {
				id: `review-${now}-${suffix()}`,
				positionId: position.id,
				mint: position.mint,
				symbol: position.symbol,
				trigger: 'bad-news',
				note: headline,
				participants: [{ agent: 'researcher', signalId: alertSignal.id, summary: alertSignal.summary }],
				createdAt: now
			};
			pushReview(ctx.state, review);
			createdReview = true;
		}
	}
	if (createdReview && options.autoProcess !== false && !ctx.stopped) {
		await runPendingReviews(ctx);
	}
	return alerts;
}

/** Creates plans for positions the team watches and that do not have a plan yet. */
export async function ensureWatchPlans(ctx: PipelineContext): Promise<number> {
	let created = 0;
	const now = ctx.deps.now;
	for (const position of getOpenPositions(ctx.trading)) {
		if (ctx.stopped) break;
		const watched = position.openedBy === 'agent' || position.teamWatch === true;
		if (!watched) continue;
		if (planForPosition(ctx.state, position.id)) continue;
		if (!withinBudget(ctx)) break;
		const price = priceForMint(ctx.deps.prices, position.mint, position.avgEntry) || position.avgEntry;
		const token = ctx.deps.tokens.find((item) => item.mint === position.mint);
		const origin = position.openedBy === 'agent' ? 'team' : 'opt-in';
		let takeProfitSteps: Array<{ price: number; closePct: number }> = [];
		let stopLossPct: number | null = null;
		if (effectiveAgentEnabled(ctx.state, 'analyst', now)) {
			const userPrompt = [
				`Create the multi-step virtual take-profit plan for the open ${position.symbol} position. Output JSON with the exact shape {"summary":"...","takeProfitSteps":[{"price":number,"closePct":number}]}. At most 4 steps; the close percentages cannot total more than 100%.`,
				wrapUntrusted('position', {
					id: position.id,
					symbol: position.symbol,
					name: token?.name ?? position.symbol,
					mint: position.mint,
					avgEntry: position.avgEntry,
					currentPrice: price,
					remainingAmount: position.remainingAmount
				})
			].join('\n');
			const outcome = await invokeAgent(ctx, 'analyst', {
				userPrompt,
				validate: validateAnalystPlanOutput,
				simulate: () => simulateAnalystPlan({ price, symbol: position.symbol })
			});
			if (outcome.stopped) return created;
			if (outcome.result?.data) takeProfitSteps = outcome.result.data.takeProfitSteps;
			else if (outcome.error) ctx.errors.push(`plan ${position.symbol}: ${outcome.error}`);
		}
		if (effectiveAgentEnabled(ctx.state, 'advocate', now)) {
			const userPrompt = [
				`Set the virtual stop-loss percentage for the open ${position.symbol} position. Output JSON with the exact shape {"stopLossPct":number,"summary":"..."}. Place it where the setup is invalidated, not at a round number.`,
				wrapUntrusted('position', {
					id: position.id,
					symbol: position.symbol,
					name: token?.name ?? position.symbol,
					mint: position.mint,
					avgEntry: position.avgEntry,
					currentPrice: price,
					remainingAmount: position.remainingAmount
				})
			].join('\n');
			const outcome = await invokeAgent(ctx, 'advocate', {
				userPrompt,
				validate: validateStopPlanOutput,
				simulate: () => ({
					stopLossPct: 7,
					summary: `Virtual stop-loss placed 7% below the entry; the stop only starts a review and never sells by itself.`
				})
			});
			if (outcome.stopped) return created;
			if (outcome.result?.data) stopLossPct = outcome.result.data.stopLossPct;
			else if (outcome.error) ctx.errors.push(`plan ${position.symbol}: ${outcome.error}`);
		}
		if (ctx.stopped) return created;
		createOptInPlanFromAgents(ctx.state, position, { takeProfitSteps, stopLossPct, now });
		created += 1;
		ctx.actions.push(`plan:${origin}:${position.symbol}`);
		ctx.stagesRun += 1;
		if (ctx.deps.onCheckpoint) await ctx.deps.onCheckpoint();
	}
	return created;
}

/** Two team-closed losses in a row: Advocate requests, Supervisor pauses new entries for an hour. */
export async function ensureLossStreakPause(ctx: PipelineContext): Promise<boolean> {
	const now = ctx.deps.now;
	const streak = lossStreak(ctx.trading);
	ctx.state.lossStreak = streak;
	if (streak < 2) return false;
	if (!effectiveAgentEnabled(ctx.state, 'advocate', now)) return false;
	if (ctx.state.tradingPausedUntil && ctx.state.tradingPausedUntil > now) return false;
	const latestTeamClosed = ctx.trading.positions
		.filter((position) => position.status === 'closed' && position.closeDecision?.kind === 'agent')
		.sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))[0];
	if (!latestTeamClosed || latestTeamClosed.realizedPnlUsd >= 0) return false;
	const lastPauseDecision = ctx.state.decisions.find((decision) => decision.kind === 'pause');
	if (lastPauseDecision && lastPauseDecision.createdAt >= (latestTeamClosed.closedAt ?? 0)) return false;

	let pauseSignal = ctx.state.signals.find(
		(signal) =>
			signal.kind === 'pause-request' &&
			signal.payload?.lossStreak === streak &&
			signal.payload?.latestTeamLossAt === latestTeamClosed.closedAt
	);
	if (!pauseSignal) {
		pauseSignal = {
			id: `sig-${now}-advocate-${suffix()}`,
			agent: 'advocate',
			symbol: 'PORTFOLIO',
			kind: 'pause-request',
			verdict: 'pause',
			summary: `Two team-closed positions lost in a row (streak ${streak}). Requesting a 60-minute pause on new entries.`,
			payload: {
				lossStreak: streak,
				latestTeamLossAt: latestTeamClosed.closedAt,
				latestSymbol: latestTeamClosed.symbol,
				latestPnl: latestTeamClosed.realizedPnlUsd
			},
			model: 'code',
			source: 'simulated',
			createdAt: now
		};
		pushSignal(ctx.state, pauseSignal);
		ctx.actions.push(`pause-request:${streak}`);
	}
	const userPrompt = [
		`Consider the Advocate's pause request. Two positions closed by the team lost in a row (streak: ${streak}; last: ${latestTeamClosed.symbol} ${latestTeamClosed.realizedPnlUsd.toFixed(2)} USD). Output JSON with the exact shape {"action":"PAUSE|NO_PAUSE","pauseMinutes":number,"reasoning":"..."}. The playbook asks for a one-hour pause after two team losses; positions closed manually are not counted.`,
		wrapUntrusted('pause_request', {
			summary: pauseSignal.summary,
			lossStreak: streak,
			latestSymbol: latestTeamClosed.symbol,
			latestPnl: latestTeamClosed.realizedPnlUsd
		})
	].join('\n');
	const outcome = await invokeAgent(ctx, 'supervisor', {
		userPrompt,
		validate: validateSupervisorPause,
		simulate: () => simulateSupervisorPause({ lossStreak: streak, alreadyPaused: false })
	});
	if (outcome.stopped || !outcome.result?.data) {
		if (outcome.error && !outcome.stopped) ctx.errors.push(`pause decision: ${outcome.error}`);
		return false;
	}
	const output = outcome.result.data;
	const active = getActivePlaybook(ctx.state);
	const decision: AgentDecision = {
		id: `dec-${now}-${suffix()}`,
		symbol: 'PORTFOLIO',
		kind: 'pause',
		action: output.action === 'PAUSE' ? 'PAUSE' : 'HOLD',
		confidence: 85,
		reasoning: output.reasoning,
		inputs: [{ agent: 'advocate', signalId: pauseSignal.id, summary: pauseSignal.summary }],
		validation: { ok: true, reasons: [] },
		approval: 'not-needed',
		executionStatus: output.action === 'PAUSE' ? 'executed' : 'hold',
		playbookVersion: active.version,
		usage: { calls: outcome.result.calls, estimatedCostUsd: round(outcome.result.costUsd, 6) },
		source: outcome.result.source,
		createdAt: now
	};
	addAgentDecision(ctx.state, decision);
	if (output.action === 'PAUSE') {
		ctx.state.tradingPausedUntil = now + output.pauseMinutes * 60_000;
		ctx.state.pauseReason = output.reasoning;
		ctx.actions.push(`pause:${output.pauseMinutes}m`);
	}
	ctx.stagesRun += 1;
	return output.action === 'PAUSE';
}

export async function runMarketCheck(ctx: PipelineContext): Promise<unknown> {
	const now = ctx.deps.now;
	if (!effectiveAgentEnabled(ctx.state, 'supervisor', now)) return null;
	let context: MarketContextResult;
	try {
		context = await ctx.services.getMarketContext();
	} catch (error) {
		ctx.errors.push(`market check: ${error instanceof Error ? error.message : 'unavailable'}`);
		return null;
	}
	const snapshot = context.snapshot;
	const userPrompt = [
		`Set the market regime (risk-on, neutral or risk-off) and the active capital percentage. Output JSON with the exact shape {"regime":"risk-on|neutral|risk-off","activeCapitalPct":0-100,"summary":"...","pauseAgents":[{"agent":"hunter|researcher|analyst|advocate","reason":"...","untilMinutes":number|null}]}. In risk-off open no new tokens; the playbook guidance is all capital in risk-on, about 60% in neutral and about 25% in risk-off.`,
		wrapUntrusted('market_snapshot', snapshot),
		wrapUntrusted('trending', context.trending.slice(0, 12)),
		wrapUntrusted('news', context.news.slice(0, 10))
	].join('\n');
	const outcome = await invokeAgent(ctx, 'supervisor', {
		userPrompt,
		validate: validateSupervisorMarket,
		simulate: () =>
			simulateSupervisorMarket({
				snapshot,
				rules: allRuleTexts(ctx.state),
				supervisorMarketMinutes: ctx.state.schedules.supervisorMarketMinutes
			})
	});
	if (outcome.stopped || !outcome.result?.data) {
		if (outcome.error && !outcome.stopped) ctx.errors.push(`market check: ${outcome.error}`);
		return null;
	}
	const output = outcome.result.data;
	ctx.state.market = {
		regime: output.regime,
		activeCapitalPct: output.activeCapitalPct,
		checkedAt: now,
		summary: output.summary
	};
	ctx.state.lastSupervisorMarketAt = now;
	const active = getActivePlaybook(ctx.state);
	const usage = { calls: outcome.result.calls, estimatedCostUsd: round(outcome.result.costUsd, 6) };
	addAgentDecision(ctx.state, {
		id: `dec-${now}-${suffix()}`,
		symbol: 'MARKET',
		kind: 'market-regime',
		action: 'SET_REGIME',
		confidence: 75,
		reasoning: output.summary,
		inputs: [],
		validation: { ok: true, reasons: [] },
		approval: 'not-needed',
		executionStatus: 'executed',
		playbookVersion: active.version,
		usage,
		source: outcome.result.source,
		createdAt: now
	});
	// Clear market-regime pauses that are no longer requested; apply the new ones.
	const requested = new Map(output.pauseAgents.map((item) => [item.agent, item]));
	for (const agentId of ['hunter', 'researcher', 'analyst', 'advocate'] as AgentId[]) {
		const override = ctx.state.overrides[agentId];
		if (override?.paused && override.reason.startsWith('Market regime is') && !requested.has(agentId)) {
			delete ctx.state.overrides[agentId];
		}
	}
	for (const pause of output.pauseAgents) {
		if (pause.agent === 'supervisor' || pause.agent === 'coach') continue;
		ctx.state.overrides[pause.agent] = {
			paused: true,
			reason: pause.reason,
			until: pause.untilMinutes !== null ? now + pause.untilMinutes * 60_000 : null,
			decidedAt: now
		};
		addAgentDecision(ctx.state, {
			id: `dec-${now}-${suffix()}`,
			symbol: pause.agent,
			kind: 'agent-toggle',
			action: 'TOGGLE_AGENT',
			confidence: 80,
			reasoning: `Paused ${pause.agent}: ${pause.reason}`,
			inputs: [],
			validation: { ok: true, reasons: [] },
			approval: 'not-needed',
			executionStatus: 'executed',
			playbookVersion: active.version,
			usage: { calls: 0, estimatedCostUsd: 0 },
			source: outcome.result.source,
			createdAt: now
		});
	}
	ctx.actions.push(`market:${output.regime}:${output.activeCapitalPct}%`);
	ctx.stagesRun += 1;
	return output;
}

export interface TeamCycleOptions {
	candidates?: FilteredTokenCandidate[];
	news?: NewsItem[];
	runMarketCheck?: boolean;
	skipWatchPlans?: boolean;
	skipBadNews?: boolean;
	skipReviews?: boolean;
}

/** Simulated end-to-end cycle used by tests and run-now commands: plans/reviews first, then proposals. */
export async function runTeamCycle(
	ctx: PipelineContext,
	options: TeamCycleOptions = {}
): Promise<PipelineContext> {
	expirePendingApprovals(ctx.state, ctx.deps.now);
	if (!ctx.state.teamEnabled) return ctx;
	if (!options.skipWatchPlans) await ensureWatchPlans(ctx);
	if (ctx.stopped) return ctx;
	const triggers = watchPositionTriggers(ctx.state, ctx.trading, ctx.deps.prices, ctx.deps.now);
	for (const review of triggers.reviews) ctx.actions.push(`trigger:${review.trigger}:${review.symbol}`);
	if (!options.skipBadNews) {
		await processBadNewsAlerts(ctx, { news: options.news, autoProcess: false });
	}
	if (ctx.stopped) return ctx;
	if (!options.skipReviews) await runPendingReviews(ctx);
	if (ctx.stopped) return ctx;
	await ensureLossStreakPause(ctx);
	if (ctx.stopped) return ctx;
	if (options.runMarketCheck) await runMarketCheck(ctx);
	if (ctx.stopped) return ctx;
	if (options.candidates && options.candidates.length > 0 && shouldRunHunter(ctx.state, ctx.deps.now)) {
		addProposalsFromCandidates(ctx, options.candidates);
	}
	if (!ctx.stopped) await processPendingProposals(ctx);
	ctx.state.lossStreak = lossStreak(ctx.trading);
	return ctx;
}

export interface CloseCommentsResult {
	ok: boolean;
	error?: string;
	state: AgentStateV2;
	trading: TradingStateV2;
	usage: AgentRunUsage;
}

/** Ask the Analyst, Researcher and Supervisor for a short comment on a manual close. */
export async function generateCloseComments(params: {
	state: AgentStateV2;
	trading: TradingStateV2;
	positionId: string;
	deps: TeamPipelineDeps;
}): Promise<CloseCommentsResult> {
	const state = JSON.parse(JSON.stringify(params.state)) as AgentStateV2;
	const trading = JSON.parse(JSON.stringify(params.trading)) as TradingStateV2;
	const deps = params.deps;
	const now = deps.now;
	const position = trading.positions.find((item) => item.id === params.positionId);
	if (!position) {
		return { ok: false, error: 'The position was not found.', state, trading, usage: { calls: 0, costUsd: 0 } };
	}
	if (position.status !== 'closed') {
		return { ok: false, error: 'Only a closed position can receive close comments.', state, trading, usage: { calls: 0, costUsd: 0 } };
	}
	if (!state.teamEnabled || !effectiveAgentEnabled(state, 'supervisor', now)) {
		return { ok: false, error: 'The AI team is switched off.', state, trading, usage: { calls: 0, costUsd: 0 } };
	}
	const ctx = createPipelineContext({ state, trading, deps });
	const token = deps.tokens.find((item) => item.mint === position.mint);
	const agents: AgentId[] = ['analyst', 'researcher', 'supervisor'].filter(
		(agent) => agent === 'supervisor' || effectiveAgentEnabled(state, agent as AgentId, now)
	) as AgentId[];
	const comments: NonNullable<Position['aiCloseReview']> = [];
	let totalCalls = 0;
	let totalCost = 0;
	const ratingText = position.rating
		? `${position.rating.stars}/5 — "${sanitizeUntrustedText(position.rating.comment, 400)}"`
		: 'not rated yet';
	const payload = {
		symbol: position.symbol,
		mint: position.mint,
		name: token?.name ?? position.symbol,
		openedAt: position.openedAt,
		closedAt: position.closedAt,
		avgEntry: position.avgEntry,
		investedUsdc: position.investedUsdc,
		returnedUsdc: position.returnedUsdc,
		realizedPnlUsd: round(position.realizedPnlUsd, 2),
		returnPct: position.investedUsdc > 0 ? round((position.realizedPnlUsd / position.investedUsdc) * 100, 2) : null,
		openedBy: position.openedBy,
		openReason: position.openDecision.kind === 'agent' ? sanitizeUntrustedText(position.openDecision.agent?.reasoning, 400) : sanitizeUntrustedText(position.openDecision.note, 300),
		closeNote: sanitizeUntrustedText(position.closeDecision?.note, 400),
		userRating: ratingText
	};
	for (const agent of agents) {
		if (ctx.stopped) break;
		const userPrompt = [
			`Write a short comment (one or two sentences) on the close of ${position.symbol} from your role's perspective. ${position.rating ? 'Take the user\'s rating and comment into account as one factor.' : 'The position has no user rating yet.'} Output JSON with the exact shape {"comment":"..."}.`,
			wrapUntrusted('closed_position', payload)
		].join('\n');
		const outcome = await invokeAgent(ctx, agent, {
			userPrompt,
			validate: validateCloseComment,
			simulate: () => {
				const pnl = position.realizedPnlUsd;
				const resultText = pnl >= 0 ? `locked in a $${pnl.toFixed(2)} gain` : `limited the loss to $${pnl.toFixed(2)}`;
				if (agent === 'analyst') {
					return {
						comment: `Analyst view: the exit ${resultText}. The technical plan and the closing note are recorded on the position; ${position.rating ? `the user's ${position.rating.stars}/5 rating is weighed next to the result.` : 'the user has not rated this close yet.'}`
					};
				}
				if (agent === 'researcher') {
					return {
						comment: `Researcher view: no unresolved bad-news flag is recorded for ${position.symbol}; ${position.rating ? `the user's rating (${position.rating.stars}/5)${position.rating.comment ? ` — "${sanitizeUntrustedText(position.rating.comment, 120)}"` : ''} is noted,` : 'the user has not rated this close yet,'} and the narrative should be checked again before re-entry.`
					};
				}
				return {
					comment: `Supervisor view: the decision ${resultText}; ${position.rating ? `rated ${position.rating.stars}/5 by the user,` : 'not rated by the user yet,'} the process is reviewed in the next introspection.`
				};
			}
		});
		if (outcome.stopped) {
			return {
				ok: false,
				error: ctx.stopReason ?? 'The AI quota or LLM budget is exhausted.',
				state,
				trading,
				usage: { calls: totalCalls, costUsd: totalCost }
			};
		}
		if (outcome.result?.data) {
			totalCalls += outcome.result.calls;
			totalCost += outcome.result.costUsd;
			comments.push({ agent: agent as NonNullable<Position['aiCloseReview']>[number]['agent'], comment: outcome.result.data.comment, createdAt: now });
		} else if (outcome.error) {
			ctx.errors.push(`close-comment ${agent}: ${outcome.error}`);
		}
	}
	if (comments.length === 0) {
		return {
			ok: false,
			error: 'No agent returned a valid close comment.',
			state,
			trading,
			usage: { calls: totalCalls, costUsd: totalCost }
		};
	}
	position.aiCloseReview = comments;
	return { ok: true, state, trading, usage: { calls: totalCalls, costUsd: totalCost } };
}

export {
	applyReviewDecisionToPlan,
	buildPlan,
	removePlanForPosition,
	resolvePendingDecision,
	upsertPlan,
	validateSupervisorDecision
};
