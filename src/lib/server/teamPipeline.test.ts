import { describe, expect, test } from 'bun:test';
import type { AgentDecision, AgentStateV2, PositionPlan, TradeProposal } from '#lib/agent/types.ts';
import { getActivePlaybook } from '#lib/agent/defaults.ts';
import {
	availableTokenAmount,
	executeMarketOrder,
	lossStreak,
	ratePosition,
	setTeamWatch
} from '#lib/trading/engine.ts';
import type { PositionDecision, TradingStateV2 } from '#lib/trading/types.ts';
import {
	applyReviewDecisionToPlan,
	buildPlan,
	createManualReview,
	createOptInPlanFromAgents,
	removePlanForPosition,
	upsertPlan,
	watchPositionTriggers
} from './positionPlans.ts';
import {
	applyDecisionExecution,
	expirePendingApprovals,
	resolvePendingDecision,
	validateSupervisorDecision
} from './supervisor.ts';
import {
	agentRules,
	createPipelineContext,
	effectiveAgentEnabled,
	ensureLossStreakPause,
	ensureWatchPlans,
	generateCloseComments,
	processBadNewsAlerts,
	processPendingProposals,
	queueProposal,
	runMarketCheck,
	runPendingReviews,
	runTeamCycle,
	shouldRunHunter
} from './teamPipeline.ts';
import type { TeamPipelineDeps } from './teamPipeline.ts';
import {
	MINT_A,
	MINT_B,
	NOW,
	makeCandles,
	makeCandidate,
	makeDeps,
	makeServices,
	makeState,
	makeToken,
	makeTrading
} from './testHelpers.ts';

const SOL_MINT = 'So11111111111111111111111111111111111111112';

function agentSummary(kind: 'entry' | 'exit', origin?: string, action: 'BUY' | 'SELL' = 'BUY') {
	return {
		decisionId: `legacy-dec-${origin ?? 'team'}`,
		decisionMaker: 'supervisor' as const,
		...(origin ? { origin } : {}),
		kind,
		trigger: 'test',
		action,
		confidence: 80,
		reasoning: 'Test decision.',
		contributions: [],
		validated: true,
		blockedReasons: [],
		playbookVersion: 1
	};
}

function buy(
	trading: TradingStateV2,
	params: { mint: string; symbol?: string; usdc: number; price: number; now: number; actor?: 'agent' | 'user'; origin?: string }
): { trading: TradingStateV2; positionId: string } {
	const decision: PositionDecision =
		params.actor === 'user'
			? { kind: 'user', note: 'manual entry', capturedAt: params.now }
			: {
					kind: 'agent',
					decisionId: `legacy-dec-entry`,
					agent: agentSummary('entry', params.origin),
					capturedAt: params.now
				};
	const result = executeMarketOrder(trading, {
		mint: params.mint,
		symbol: params.symbol ?? 'TOK',
		side: 'buy',
		inputAmount: params.usdc,
		price: params.price,
		slippagePct: 0,
		priority: 'normal',
		solPrice: 0,
		decision,
		actor: params.actor ?? 'agent',
		prices: new Map([[params.mint, params.price]]),
		now: params.now
	});
	if (!result.ok) throw new Error(`buy failed: ${result.message}`);
	return { trading: result.state, positionId: result.positionId };
}

function close(
	trading: TradingStateV2,
	params: { mint: string; price: number; now: number; kind: 'agent' | 'user'; note?: string }
): { trading: TradingStateV2; closed: boolean } {
	const qty = availableTokenAmount(trading, params.mint);
	const decision: PositionDecision =
		params.kind === 'agent'
			? {
					kind: 'agent',
					decisionId: `legacy-dec-exit`,
					agent: agentSummary('exit', undefined, 'SELL'),
					capturedAt: params.now
				}
			: { kind: 'user', ...(params.note ? { note: params.note } : {}), capturedAt: params.now };
	const result = executeMarketOrder(trading, {
		mint: params.mint,
		symbol: 'TOK',
		side: 'sell',
		inputAmount: qty,
		price: params.price,
		slippagePct: 0,
		priority: 'normal',
		solPrice: 0,
		decision,
		actor: params.kind === 'agent' ? 'agent' : 'user',
		prices: new Map([[params.mint, params.price]]),
		now: params.now
	});
	if (!result.ok) throw new Error(`sell failed: ${result.message}`);
	return { trading: result.state, closed: result.closed };
}

function closedPosition(
	trading: TradingStateV2,
	params: {
		mint: string;
		symbol?: string;
		openAt: number;
		closeAt: number;
		entry?: number;
		exit: number;
		usdc?: number;
		closeKind?: 'agent' | 'user';
		origin?: string;
		rating?: { stars: 1 | 2 | 3 | 4 | 5; comment: string };
	}
): { trading: TradingStateV2; positionId: string } {
	const opened = buy(trading, {
		mint: params.mint,
		symbol: params.symbol ?? 'TOK',
		usdc: params.usdc ?? 1000,
		price: params.entry ?? 1,
		now: params.openAt,
		actor: params.closeKind === 'user' ? 'user' : 'agent',
		origin: params.origin
	});
	const closed = close(opened.trading, {
		mint: params.mint,
		price: params.exit,
		now: params.closeAt,
		kind: params.closeKind ?? 'agent'
	});
	let nextTrading = closed.trading;
	if (params.rating) {
		const rated = ratePosition(nextTrading, {
			positionId: opened.positionId,
			stars: params.rating.stars,
			comment: params.rating.comment,
			now: params.closeAt + 1
		});
		if (!rated.ok) throw new Error(`rate failed: ${rated.message}`);
		nextTrading = rated.state;
	}
	return { trading: nextTrading, positionId: opened.positionId };
}

function runCtx(state: AgentStateV2, trading: TradingStateV2, deps: TeamPipelineDeps) {
	return createPipelineContext({ state, trading, deps, actions: [], errors: [] });
}

function placementPlan(positionId: string, mint: string, price: number): PositionPlan {
	return buildPlan(
		{ id: positionId, mint, symbol: 'AAA' },
		'team',
		{
			takeProfitSteps: [
				{ price: Number((price * 1.1).toFixed(8)), closePct: 30 },
				{ price: Number((price * 1.2).toFixed(8)), closePct: 40 }
			],
			stopLossPrice: Number((price * 0.9).toFixed(8)),
			now: NOW
		}
	);
}

describe('simulated end-to-end team cycle', () => {
	test('runs Hunter -> filters -> Researcher -> skipped Analyst -> Advocate -> Supervisor -> paper execution with no API key', async () => {
		const state = makeState({ executionMode: 'auto-paper' });
		const trading = makeTrading();
		const candidate = makeCandidate();
		const deps = makeDeps({
			liveCandles: false,
			prices: new Map([
				[SOL_MINT, 180],
				[candidate.mint, candidate.price]
			])
		});
		const ctx = runCtx(state, trading, deps);
		await runTeamCycle(ctx, { candidates: [candidate], skipBadNews: true });

		expect(ctx.errors).toEqual([]);
		expect(ctx.state.proposals).toHaveLength(1);
		const proposal = ctx.state.proposals[0]!;
		expect(proposal.status).toBe('accepted');
		expect(proposal.stage).toBe('done');
		expect(proposal.decisionId).toBeTruthy();
		expect(proposal.stages?.map((stage) => `${stage.stage}:${stage.status}`)).toEqual([
			'hunter:completed',
			'researcher:completed',
			'analyst:skipped',
			'advocate:completed',
			'supervisor:completed'
		]);

		const decision = ctx.state.decisions.find((item) => item.id === proposal.decisionId)!;
		expect(decision.action).toBe('BUY');
		expect(decision.kind).toBe('entry');
		expect(decision.executionStatus).toBe('executed');
		expect(decision.approval).toBe('not-needed');
		expect(decision.source).toBe('simulated');
		expect(decision.usage.calls).toBe(0);
		expect(decision.inputs.map((input) => input.agent)).toEqual([
			'hunter',
			'researcher',
			'analyst',
			'advocate'
		]);
		const skippedAnalyst = ctx.state.signals.find(
			(signal) => signal.agent === 'analyst' && signal.verdict === 'skipped'
		)!;
		expect(skippedAnalyst.summary).toContain('no real candles');
		expect(decision.inputs.find((input) => input.agent === 'analyst')?.summary).toContain('Skipped');

		expect(ctx.trading.positions).toHaveLength(1);
		const position = ctx.trading.positions[0]!;
		expect(position.status).toBe('open');
		expect(position.openedBy).toBe('agent');
		expect(position.mint).toBe(candidate.mint);
		expect(position.investedUsdc).toBeGreaterThan(140);
		expect(position.investedUsdc).toBeLessThan(160); // 1.5% of 10,000 equity: smallest size without technical review
		expect(position.openDecision.kind).toBe('agent');
		expect(position.openDecision.decisionId).toBe(decision.id);
		expect(position.openDecision.agent?.decisionMaker).toBe('supervisor');
		expect(position.openDecision.agent?.contributions.map((item) => item.agent)).toEqual([
			'hunter',
			'researcher',
			'analyst',
			'advocate'
		]);
		const analystContribution = position.openDecision.agent?.contributions.find(
			(item) => item.agent === 'analyst'
		);
		expect(analystContribution?.stance).toBe('info');
		expect(analystContribution?.summary).toContain('Skipped');
		const plan = ctx.state.positionPlans.find((item) => item.positionId === position.id);
		expect(plan?.origin).toBe('team');
		expect(plan?.stopLoss).not.toBeNull();
		expect(plan?.takeProfitSteps).toEqual([]);
		expect(ctx.trading.usdcBalance).toBeLessThan(9900);
	});

	test('with real candles the Analyst buys, sets take-profit steps and the Supervisor uses the larger new-token size', async () => {
		const state = makeState({ executionMode: 'auto-paper' });
		const trading = makeTrading();
		const candidate = makeCandidate();
		const deps = makeDeps({
			liveCandles: true,
			services: makeServices({ liveCandles: true }),
			prices: new Map([
				[SOL_MINT, 180],
				[candidate.mint, candidate.price]
			])
		});
		const ctx = runCtx(state, trading, deps);
		await runTeamCycle(ctx, { candidates: [candidate], skipBadNews: true });
		const analystSignal = ctx.state.signals.find(
			(signal) => signal.agent === 'analyst' && signal.kind === 'analyst'
		)!;
		expect(analystSignal.verdict).toBe('buy');
		expect(analystSignal.payload.takeProfitSteps).toBeTruthy();
		expect(analystSignal.source).toBe('simulated');
		const decision = ctx.state.decisions.find((item) => item.kind === 'entry')!;
		expect(decision.action).toBe('BUY');
		expect(decision.allocationPct).toBe(3); // new-token playbook rule with a technical review
		expect(decision.plan?.takeProfitSteps.length).toBeGreaterThan(0);
		const position = ctx.trading.positions[0]!;
		expect(position.investedUsdc).toBeGreaterThan(290);
		expect(position.investedUsdc).toBeLessThan(310);
		const plan = ctx.state.positionPlans[0]!;
		expect(plan.takeProfitSteps.length).toBeGreaterThan(0);
		expect(plan.stopLoss?.price).toBeGreaterThan(0);
	});

	test('the Analyst never issues a buy signal on simulated candles; established proposals are dropped', async () => {
		const state = makeState();
		const trading = makeTrading();
		const token = makeToken({ mint: MINT_B, symbol: 'BBB', name: 'Beta' });
		const deps = makeDeps({
			liveCandles: false,
			tokens: [token],
			services: makeServices({ liveCandles: false }),
			prices: new Map([[token.mint, token.price]])
		});
		const ctx = runCtx(state, trading, deps);
		queueProposal(ctx, { ...makeCandidate({ mint: token.mint, symbol: token.symbol, name: token.name }) }, 'analyst');
		await processPendingProposals(ctx);
		const analystSignals = ctx.state.signals.filter((signal) => signal.agent === 'analyst');
		expect(analystSignals.some((signal) => signal.verdict === 'buy')).toBe(false);
		expect(analystSignals.every((signal) => signal.verdict !== 'buy')).toBe(true);
		expect(ctx.state.proposals[0]?.status).toBe('dropped');
		expect(ctx.state.proposals[0]?.reason).toContain('No real candles');
		expect(ctx.trading.positions).toHaveLength(0);
	});
});

describe('proposal pipeline state machine', () => {
	test('resumes after an interruption with each stage saved and skipped stages recorded', async () => {
		const state = makeState({ executionMode: 'auto-paper' });
		const trading = makeTrading();
		const candidate = makeCandidate();
		const deps = makeDeps({
			liveCandles: false,
			maxStagesPerCycle: 1,
			prices: new Map([
				[SOL_MINT, 180],
				[candidate.mint, candidate.price]
			])
		});
		let checkpoints = 0;
		const first = createPipelineContext({
			state,
			trading,
			deps: {
				...deps,
				onCheckpoint: () => {
					checkpoints += 1;
				}
			},
			actions: [],
			errors: []
		});
		await runTeamCycle(first, { candidates: [candidate], skipBadNews: true });
		expect(first.state.proposals[0]?.status).toBe('pending');
		expect(first.state.proposals[0]?.stage).toBe('researcher');
		expect(first.state.proposals[0]?.stages?.map((s) => `${s.stage}:${s.status}`)).toEqual(['hunter:completed']);
		expect(first.state.signals.filter((s) => s.kind === 'hunter')).toHaveLength(1);
		expect(checkpoints).toBeGreaterThanOrEqual(1);

		// Continue on the next tick with the saved state (same objects).
		const second = runCtx(first.state, first.trading, { ...deps, maxStagesPerCycle: 1 });
		await processPendingProposals(second);
		expect(second.state.proposals[0]?.stage).toBe('analyst');
		expect(second.state.proposals[0]?.stages?.map((s) => `${s.stage}:${s.status}`)).toEqual([
			'hunter:completed',
			'researcher:completed'
		]);

		const third = runCtx(second.state, second.trading, { ...deps, maxStagesPerCycle: 1 });
		await processPendingProposals(third);
		expect(third.state.proposals[0]?.stage).toBe('advocate');
		expect(third.state.proposals[0]?.stages?.map((s) => `${s.stage}:${s.status}`)).toEqual([
			'hunter:completed',
			'researcher:completed',
			'analyst:skipped'
		]);
		expect(third.state.signals.find((s) => s.agent === 'analyst')?.verdict).toBe('skipped');

		const fourth = runCtx(third.state, third.trading, { ...deps, maxStagesPerCycle: 1 });
		await processPendingProposals(fourth);
		expect(fourth.state.proposals[0]?.stage).toBe('supervisor');

		const fifth = runCtx(fourth.state, fourth.trading, { ...deps, maxStagesPerCycle: 1 });
		await processPendingProposals(fifth);
		expect(fifth.state.proposals[0]?.status).toBe('accepted');
		expect(fifth.trading.positions).toHaveLength(1);
	});

	test('one active proposal per token and a 60-minute cooldown after a finished proposal', async () => {
		const state = makeState();
		const trading = makeTrading();
		const deps = makeDeps();
		const ctx = runCtx(state, trading, deps);
		const candidate = makeCandidate();
		const first = queueProposal(ctx, candidate, 'hunter');
		expect(first).not.toBeNull();
		expect(queueProposal(ctx, candidate, 'hunter')).toBeNull();

		// Finish the proposal and test the cooldown boundary.
		first!.status = 'rejected';
		first!.stage = 'done';
		first!.updatedAt = NOW - 30 * 60_000;
		expect(queueProposal(ctx, candidate, 'hunter')).toBeNull();
		first!.updatedAt = NOW - 61 * 60_000;
		const again = queueProposal(ctx, candidate, 'hunter');
		expect(again).not.toBeNull();
		expect(ctx.state.proposals).toHaveLength(2);
	});

	test('advancing-only stage skips the Hunter when Hunter is off; risk-off blocks new tokens', async () => {
		const state = makeState();
		state.agents.hunter.enabled = false;
		const ctx = runCtx(state, makeTrading(), makeDeps());
		// Even if a proposal exists at the Hunter stage, it is dropped without calling the Hunter.
		ctx.state.proposals.push({
			id: 'prop-1',
			mint: MINT_A,
			symbol: 'AAA',
			name: 'Alpha',
			origin: 'hunter',
			stage: 'hunter',
			status: 'pending',
			signalIds: [],
			stages: [],
			candidateContext: { ...makeCandidate() },
			createdAt: NOW,
			updatedAt: NOW
		});
		await processPendingProposals(ctx);
		expect(ctx.state.proposals[0]?.status).toBe('dropped');
		expect(ctx.state.proposals[0]?.reason).toContain('Hunter is off');
		expect(ctx.state.signals).toHaveLength(0);

		const riskOn = makeState();
		expect(shouldRunHunter(riskOn, NOW)).toBe(true);
		expect(shouldRunHunter({ ...riskOn, agents: { ...riskOn.agents, hunter: { enabled: false } } }, NOW)).toBe(false);
		expect(shouldRunHunter({ ...riskOn, market: { ...riskOn.market, regime: 'risk-off' } }, NOW)).toBe(false);
		expect(shouldRunHunter({ ...riskOn, teamEnabled: false }, NOW)).toBe(false);
	});

	test('researcher off discards new-token proposals, analyst off skips the technical stage', async () => {
		const candidate = makeCandidate();
		const prices = new Map([
			[SOL_MINT, 180],
			[candidate.mint, candidate.price]
		]);
		const deps = makeDeps({ liveCandles: false, prices });

		const stateResearcherOff = makeState();
		stateResearcherOff.agents.researcher.enabled = false;
		const ctx1 = runCtx(stateResearcherOff, makeTrading(), deps);
		await runTeamCycle(ctx1, { candidates: [candidate], skipBadNews: true });
		expect(ctx1.state.proposals[0]?.status).toBe('dropped');
		expect(ctx1.state.proposals[0]?.reason).toContain('Researcher is off');
		expect(ctx1.state.decisions).toHaveLength(0);

		const stateAnalystOff = makeState();
		stateAnalystOff.agents.analyst.enabled = false;
		const ctx2 = runCtx(stateAnalystOff, makeTrading(), deps);
		await runTeamCycle(ctx2, { candidates: [candidate], skipBadNews: true });
		expect(ctx2.state.signals.find((s) => s.agent === 'analyst')?.summary).toContain('Analyst is off');
		expect(ctx2.state.proposals[0]?.stages?.find((s) => s.stage === 'analyst')?.status).toBe('skipped');
		expect(ctx2.state.proposals[0]?.status).toBe('accepted');
		expect(ctx2.state.decisions[0]?.action).toBe('BUY');
	});
});

describe('semi-auto approvals and mechanical validation', () => {
	test('semi-auto waits for approval, executes on approval and expires after 30 minutes', async () => {
		const candidate = makeCandidate();
		const prices = new Map([
			[SOL_MINT, 180],
			[candidate.mint, candidate.price]
		]);
		const deps = makeDeps({ liveCandles: false, prices });
		const state = makeState({ executionMode: 'semi-auto' });
		const ctx = runCtx(state, makeTrading(), deps);
		await runTeamCycle(ctx, { candidates: [candidate], skipBadNews: true });
		const decision = ctx.state.decisions.find((item) => item.kind === 'entry')!;
		expect(decision.action).toBe('BUY');
		expect(decision.approval).toBe('pending');
		expect(decision.executionStatus).toBe('pending');
		expect(decision.expiresAt).toBe(NOW + 30 * 60_000);
		expect(ctx.trading.positions).toHaveLength(0);
		expect(ctx.state.proposals[0]?.stage).toBe('approval');
		expect(ctx.state.proposals[0]?.status).toBe('pending');

		// Approving executes through the shared engine on the server side.
		const approved = resolvePendingDecision({
			state: ctx.state,
			trading: ctx.trading,
			decisionId: decision.id,
			approve: true,
			now: NOW + 60_000,
			prices,
			price: candidate.price,
			solPrice: 180
		});
		expect(approved.ok).toBe(true);
		expect(approved.decision?.approval).toBe('approved');
		expect(approved.decision?.executionStatus).toBe('executed');
		expect(approved.trading.positions).toHaveLength(1);
		expect(approved.trading.positions[0]?.openDecision.decisionId).toBe(decision.id);
		expect(approved.state.proposals[0]?.status).toBe('accepted');
		expect(approved.state.positionPlans.find((plan) => plan.positionId === approved.decision?.positionId)).toBeTruthy();

		// Expiry after 30 minutes.
		const expireState = makeState({ executionMode: 'semi-auto' });
		const expireCtx = runCtx(expireState, makeTrading(), deps);
		await runTeamCycle(expireCtx, { candidates: [candidate], skipBadNews: true });
		const pending = expireCtx.state.decisions.find((item) => item.kind === 'entry')!;
		expect(expirePendingApprovals(expireCtx.state, NOW + 30 * 60_000 - 1)).toBe(0);
		expect(expirePendingApprovals(expireCtx.state, NOW + 30 * 60_000)).toBe(1);
		expect(pending.approval).toBe('expired');
		expect(pending.executionStatus).toBe('dismissed');
		expect(expireCtx.state.proposals[0]?.status).toBe('expired');
		const late = resolvePendingDecision({
			state: expireCtx.state,
			trading: expireCtx.trading,
			decisionId: pending.id,
			approve: true,
			now: NOW + 31 * 60_000,
			prices,
			price: candidate.price
		});
		expect(late.ok).toBe(false);
		expect(late.status).toBe(410);
		expect(late.code).toBe('APPROVAL_EXPIRED');
		expect(expireCtx.trading.positions).toHaveLength(0);
	});

	test('a decision the account cannot fund is refused and logged; no risk limit overrides a fundable decision', () => {
		const token = makeToken();
		const prices = new Map([[token.mint, token.price]]);
		// Spend almost all USDC so a 50% allocation cannot be funded from the remaining cash.
		const spent = executeMarketOrder(makeTrading(), {
			mint: token.mint,
			symbol: token.symbol,
			side: 'buy',
			inputAmount: 9950,
			price: token.price,
			slippagePct: 0,
			priority: 'normal',
			solPrice: 0,
			actor: 'user',
			prices,
			now: NOW
		});
		expect(spent.ok).toBe(true);
		if (!spent.ok) return;
		const trading = spent.state;
		const state = makeState({ executionMode: 'auto-paper' });
		const decision: AgentDecision = {
			id: 'dec-unfundable',
			mint: token.mint,
			symbol: token.symbol,
			kind: 'entry',
			action: 'BUY',
			confidence: 95,
			allocationPct: 50,
			reasoning: 'Large order.',
			inputs: [],
			validation: { ok: true, reasons: [] },
			approval: 'not-needed',
			executionStatus: 'pending',
			playbookVersion: 1,
			usage: { calls: 1, estimatedCostUsd: 0.01 },
			source: 'live',
			createdAt: NOW
		};
		const validation = validateSupervisorDecision(decision, { trading, prices, price: token.price });
		expect(validation.ok).toBe(false);
		expect(validation.reasons.join(' ')).toContain('Not enough USDC');
		const applied = applyDecisionExecution({
			state,
			trading,
			decision,
			mode: 'auto-paper',
			now: NOW,
			prices,
			price: token.price,
			solPrice: 180,
			signals: []
		});
		expect(applied.changedTrading).toBe(false);
		expect(applied.decision.executionStatus).toBe('blocked');
		expect(applied.decision.validation.ok).toBe(false);
		expect(applied.decision.validation.reasons.join(' ')).toContain('Not enough USDC');
		expect(applied.trading.positions).toHaveLength(1); // only the earlier manual position

		// Below the fixed 25 USDC minimum order.
		const tinyState = makeState();
		const tinyTrading = makeTrading();
		tinyTrading.usdcBalance = 20;
		const tiny: AgentDecision = { ...decision, id: 'dec-tiny', allocationPct: 100 };
		const tinyValidation = validateSupervisorDecision(tiny, {
			trading: tinyTrading,
			prices,
			price: token.price
		});
		expect(tinyValidation.ok).toBe(false);
		expect(tinyValidation.reasons.join(' ')).toContain('25 USDC minimum');

		// No risk limit in code: confidence 1/100 and a large allocation are accepted when fundable.
		const riskState = makeState();
		const riskTrading = makeTrading();
		const riskDecision: AgentDecision = {
			...decision,
			id: 'dec-risk',
			confidence: 1,
			allocationPct: 80,
			validation: { ok: true, reasons: [] }
		};
		const riskApplied = applyDecisionExecution({
			state: riskState,
			trading: riskTrading,
			decision: riskDecision,
			mode: 'auto-paper',
			now: NOW,
			prices,
			price: token.price,
			solPrice: 180,
			signals: []
		});
		expect(riskApplied.decision.executionStatus).toBe('executed');
		expect(riskApplied.changedTrading).toBe(true);
		expect(riskApplied.trading.positions[0]?.investedUsdc).toBeGreaterThan(7900);

		// Sell without a position is refused with a logged reason.
		const sellState = makeState();
		const sellDecision: AgentDecision = {
			...decision,
			id: 'dec-sell-empty',
			kind: 'take-profit',
			action: 'PARTIAL_CLOSE',
			closePct: 30,
			allocationPct: undefined,
			validation: { ok: true, reasons: [] }
		};
		const sellApplied = applyDecisionExecution({
			state: sellState,
			trading: makeTrading(),
			decision: sellDecision,
			mode: 'auto-paper',
			now: NOW,
			prices,
			price: token.price,
			solPrice: 180,
			signals: []
		});
		expect(sellApplied.decision.executionStatus).toBe('blocked');
		expect(sellApplied.decision.validation.reasons.join(' ')).toContain('no open position');
	});
});

describe('loss-streak pause and market regime', () => {
	test('two team-closed losses in a row pause new entries for 60 minutes; manual closes are ignored', async () => {
		let trading = makeTrading();
		trading = closedPosition(trading, { mint: 'MintL111111111111111111111111111111111111111', openAt: NOW - 5000, closeAt: NOW - 4000, entry: 1, exit: 0.8 }).trading;
		trading = closedPosition(trading, { mint: 'MintL222222222222222222222222222222222222222', openAt: NOW - 3000, closeAt: NOW - 2000, entry: 1, exit: 0.8 }).trading;
		expect(lossStreak(trading)).toBe(2);
		const state = makeState();
		const ctx = runCtx(state, trading, makeDeps({ prices: new Map([[SOL_MINT, 180]]) }));
		const paused = await ensureLossStreakPause(ctx);
		expect(paused).toBe(true);
		expect(ctx.state.lossStreak).toBe(2);
		expect(ctx.state.tradingPausedUntil).toBe(NOW + 60 * 60_000);
		expect(ctx.state.pauseReason).toContain('Two team-closed positions');
		const pauseDecision = ctx.state.decisions.find((decision) => decision.kind === 'pause')!;
		expect(pauseDecision.action).toBe('PAUSE');
		expect(pauseDecision.executionStatus).toBe('executed');
		expect(ctx.state.signals.find((signal) => signal.kind === 'pause-request')?.agent).toBe('advocate');

		// A new candidate during the pause is dropped without any new execution or Hunter call.
		const candidate = makeCandidate({ mint: MINT_B, symbol: 'BBB' });
		const beforeSignals = ctx.state.signals.length;
		ctx.deps.prices = new Map([
			[SOL_MINT, 180],
			[candidate.mint, candidate.price]
		]) as unknown as typeof ctx.deps.prices;
		await runTeamCycle(ctx, { candidates: [candidate], skipBadNews: true });
		expect(ctx.trading.positions.filter((position) => position.status === 'open')).toHaveLength(0);
		expect(ctx.state.proposals.find((p) => p.mint === MINT_B)?.status).toBe('dropped');
		expect(ctx.state.proposals.find((p) => p.mint === MINT_B)?.reason).toContain('Entries are paused');
		expect(ctx.state.signals.length).toBe(beforeSignals);

		// After the pause expires, the same losses do not trigger a second pause.
		const later = runCtx(ctx.state, ctx.trading, makeDeps({ now: NOW + 61 * 60_000 }));
		later.state.tradingPausedUntil = NOW;
		const rePaused = await ensureLossStreakPause(later);
		expect(rePaused).toBe(false);
		expect(later.state.tradingPausedUntil).toBe(NOW);
	});

	test('manual losses do not count toward the streak and the pause is not enforced when the Advocate is off', async () => {
		let manualOnly = makeTrading();
		manualOnly = closedPosition(manualOnly, { mint: 'MintM111111111111111111111111111111111111111', openAt: NOW - 4000, closeAt: NOW - 3000, exit: 0.8, closeKind: 'user' }).trading;
		manualOnly = closedPosition(manualOnly, { mint: 'MintM222222222222222222222222222222222222222', openAt: NOW - 2000, closeAt: NOW - 1000, exit: 0.8, closeKind: 'user' }).trading;
		expect(lossStreak(manualOnly)).toBe(0);
		const manualCtx = runCtx(makeState(), manualOnly, makeDeps());
		expect(await ensureLossStreakPause(manualCtx)).toBe(false);
		expect(manualCtx.state.tradingPausedUntil).toBeNull();

		// One team loss + one manual loss in between does not reach a two-team-loss streak.
		let mixed = makeTrading();
		mixed = closedPosition(mixed, { mint: 'MintX111111111111111111111111111111111111111', openAt: NOW - 7000, closeAt: NOW - 6000, exit: 0.8 }).trading;
		mixed = closedPosition(mixed, { mint: 'MintX222222222222222222222222222222222222222', openAt: NOW - 5000, closeAt: NOW - 4000, exit: 0.8, closeKind: 'user' }).trading;
		expect(lossStreak(mixed)).toBe(1);
		const mixedCtx = runCtx(makeState(), mixed, makeDeps());
		expect(await ensureLossStreakPause(mixedCtx)).toBe(false);

		// Advocate off: two team losses do not enforce the pause.
		let twoTeam = makeTrading();
		twoTeam = closedPosition(twoTeam, { mint: 'MintT111111111111111111111111111111111111111', openAt: NOW - 5000, closeAt: NOW - 4000, exit: 0.8 }).trading;
		twoTeam = closedPosition(twoTeam, { mint: 'MintT222222222222222222222222222222222222222', openAt: NOW - 3000, closeAt: NOW - 2000, exit: 0.8 }).trading;
		const stateAdvocateOff = makeState();
		stateAdvocateOff.agents.advocate.enabled = false;
		const ctxOff = runCtx(stateAdvocateOff, twoTeam, makeDeps());
		expect(await ensureLossStreakPause(ctxOff)).toBe(false);
		expect(ctxOff.state.tradingPausedUntil).toBeNull();
	});

	test('market check sets the regime, active capital and a logged Hunter pause in risk-off; user switch is the upper bound', async () => {
		const state = makeState();
		const deps = makeDeps({
			services: makeServices({
				snapshot: { suggestedRegime: 'risk-off', summary: 'Falling market and high volatility.' }
			})
		});
		const ctx = runCtx(state, makeTrading(), deps);
		await runMarketCheck(ctx);
		expect(ctx.state.market.regime).toBe('risk-off');
		expect(ctx.state.market.activeCapitalPct).toBe(25);
		expect(ctx.state.market.checkedAt).toBe(NOW);
		expect(ctx.state.overrides.hunter?.paused).toBe(true);
		expect(ctx.state.overrides.hunter?.reason).toContain('risk-off');
		expect(effectiveAgentEnabled(ctx.state, 'hunter', NOW)).toBe(false);
		expect(shouldRunHunter(ctx.state, NOW)).toBe(false);
		expect(ctx.state.decisions.some((decision) => decision.kind === 'market-regime' && decision.action === 'SET_REGIME')).toBe(true);
		expect(ctx.state.decisions.some((decision) => decision.kind === 'agent-toggle' && decision.symbol === 'hunter')).toBe(true);

		// The user's switch is the upper bound even when the Supervisor would allow the agent.
		ctx.state.agents.hunter.enabled = false;
		ctx.state.overrides = {};
		ctx.state.market.regime = 'risk-on';
		expect(effectiveAgentEnabled(ctx.state, 'hunter', NOW)).toBe(false);
		expect(shouldRunHunter(ctx.state, NOW)).toBe(false);

		// A user switch clearing the pause: removing the override makes the agent run again.
		ctx.state.agents.hunter.enabled = true;
		ctx.state.overrides.hunter = { paused: true, reason: 'Manual pause test', until: null, decidedAt: NOW };
		expect(effectiveAgentEnabled(ctx.state, 'hunter', NOW)).toBe(false);
		delete ctx.state.overrides.hunter;
		expect(effectiveAgentEnabled(ctx.state, 'hunter', NOW)).toBe(true);

		// Risk-on market check clears the market-regime pause and raises active capital.
		const riskOnCtx = runCtx(
			ctx.state,
			makeTrading(),
			makeDeps({
				services: makeServices({
					snapshot: { suggestedRegime: 'risk-on', summary: 'Broad gains and calm volatility.' }
				})
			})
		);
		await runMarketCheck(riskOnCtx);
		expect(riskOnCtx.state.market.regime).toBe('risk-on');
		expect(riskOnCtx.state.market.activeCapitalPct).toBe(100);
		expect(riskOnCtx.state.overrides.hunter).toBeUndefined();
		expect(effectiveAgentEnabled(riskOnCtx.state, 'hunter', NOW)).toBe(true);
	});
});

describe('position plans, triggers and reviews', () => {
	test('Let the team watch creates an opt-in plan within one cycle and turning it off removes it', async () => {
		const token = makeToken();
		const prices = new Map([[token.mint, token.price]]);
		const opened = buy(makeTrading(), {
			mint: token.mint,
			symbol: token.symbol,
			usdc: 500,
			price: token.price,
			now: NOW - 10_000,
			actor: 'user'
		});
		const watched = setTeamWatch(opened.trading, opened.positionId, true);
		expect(watched.ok).toBe(true);
		if (!watched.ok) return;
		const state = makeState();
		const deps = makeDeps({ liveCandles: false, prices, tokens: [token] });
		const ctx = runCtx(state, watched.state, deps);
		await ensureWatchPlans(ctx);
		const plan = ctx.state.positionPlans.find((item) => item.positionId === opened.positionId);
		expect(plan).toBeTruthy();
		expect(plan?.origin).toBe('opt-in');
		expect(plan?.takeProfitSteps.length).toBe(3);
		expect(plan?.takeProfitSteps[0]?.status).toBe('pending');
		expect(plan?.stopLoss?.price).toBeCloseTo(watched.position.avgEntry * 0.93, 8);
		expect(ctx.actions.some((action) => action.startsWith('plan:opt-in'))).toBe(true);

		// Turning the watch off removes the plan and the next cycle does not recreate it.
		const removed = removePlanForPosition(ctx.state, opened.positionId);
		expect(removed).toBe(true);
		const unwatched = setTeamWatch(ctx.trading, opened.positionId, false);
		expect(unwatched.ok).toBe(true);
		if (!unwatched.ok) return;
		const nextCtx = runCtx(ctx.state, unwatched.state, deps);
		await ensureWatchPlans(nextCtx);
		expect(nextCtx.state.positionPlans.some((item) => item.positionId === opened.positionId)).toBe(false);
	});

	test('a take-profit trigger runs a review, partially closes and records the decision on the position', async () => {
		const token = makeToken({ symbol: 'AAA', price: 0.012 });
		const opened = buy(makeTrading(), {
			mint: token.mint,
			symbol: 'AAA',
			usdc: 1000,
			price: 0.01,
			now: NOW - 10_000,
			actor: 'agent'
		});
		const state = makeState({ executionMode: 'auto-paper' });
		const plan = placementPlan(opened.positionId, token.mint, 0.01);
		upsertPlan(state, plan);
		const prices = new Map([[token.mint, 0.0112]]); // TP1 at 0.011 reached
		const deps = makeDeps({ liveCandles: false, prices, tokens: [token] });
		const ctx = runCtx(state, opened.trading, deps);

		const trigger = watchPositionTriggers(ctx.state, ctx.trading, prices, NOW);
		expect(trigger.changed).toBe(true);
		expect(trigger.reviews).toHaveLength(1);
		const review = trigger.reviews[0]!;
		expect(review.trigger).toBe('take-profit');
		expect(review.stepId).toBe(plan.takeProfitSteps[0]?.id);
		expect(ctx.state.positionPlans[0]?.takeProfitSteps[0]?.status).toBe('triggered');
		// No automatic order from the trigger watcher itself.
		expect(ctx.trading.positions[0]?.remainingAmount).toBe(opened.trading.positions[0]?.remainingAmount);
		// A second watcher pass does not queue a duplicate review while one is in progress.
		expect(watchPositionTriggers(ctx.state, ctx.trading, prices, NOW + 1).reviews).toHaveLength(0);

		await runPendingReviews(ctx);
		const decidedReview = ctx.state.reviews.find((item) => item.id === review.id)!;
		expect(decidedReview.decisionId).toBeTruthy();
		expect(decidedReview.participants.length).toBeGreaterThan(0);
		const decision = ctx.state.decisions.find((item) => item.id === decidedReview.decisionId)!;
		expect(decision.kind).toBe('take-profit');
		expect(decision.action).toBe('PARTIAL_CLOSE');
		expect(decision.closePct).toBe(30);
		expect(decision.executionStatus).toBe('executed');
		const position = ctx.trading.positions.find((item) => item.id === opened.positionId)!;
		expect(position.status).toBe('open');
		const originalQty = opened.trading.positions[0]!.remainingAmount;
		expect(position.remainingAmount).toBeCloseTo(originalQty * 0.7, 4);
		const exitFill = position.fills.find((fill) => fill.side === 'sell')!;
		expect(exitFill.decision.kind).toBe('agent');
		expect(exitFill.decision.agent?.kind).toBe('take-profit');
		expect(exitFill.decision.agent?.action).toBe('PARTIAL_CLOSE');
		expect(exitFill.decision.agent?.closePct).toBe(30);
		expect(ctx.state.positionPlans[0]?.takeProfitSteps[0]?.status).toBe('taken');
	});

	test('a virtual stop-loss trigger runs a review and never sells automatically', async () => {
		const token = makeToken({ symbol: 'AAA', price: 0.0088 });
		const opened = buy(makeTrading(), {
			mint: token.mint,
			symbol: 'AAA',
			usdc: 1000,
			price: 0.01,
			now: NOW - 10_000,
			actor: 'agent'
		});
		const state = makeState({ executionMode: 'auto-paper' });
		upsertPlan(state, placementPlan(opened.positionId, token.mint, 0.01)); // stop 0.009
		const prices = new Map([[token.mint, 0.0088]]);
		const deps = makeDeps({ liveCandles: false, prices, tokens: [token] });
		const ctx = runCtx(state, opened.trading, deps);
		const trigger = watchPositionTriggers(ctx.state, ctx.trading, prices, NOW);
		expect(trigger.reviews).toHaveLength(1);
		expect(trigger.reviews[0]?.trigger).toBe('stop-loss');
		expect(ctx.state.positionPlans[0]?.stopLoss?.status).toBe('triggered');
		expect(ctx.trading.positions[0]?.remainingAmount).toBe(opened.trading.positions[0]?.remainingAmount);

		await runPendingReviews(ctx);
		const review = ctx.state.reviews[0]!;
		expect(review.decisionId).toBeTruthy();
		const decision = ctx.state.decisions.find((item) => item.id === review.decisionId)!;
		expect(decision.kind).toBe('stop-loss');
		expect(decision.action).toBe('HOLD');
		expect(decision.executionStatus).toBe('hold');
		const position = ctx.trading.positions.find((item) => item.id === opened.positionId)!;
		expect(position.status).toBe('open');
		expect(position.remainingAmount).toBe(opened.trading.positions[0]?.remainingAmount);
		expect(position.fills.some((fill) => fill.side === 'sell')).toBe(false);
		// The triggered stop stays recorded and does not re-trigger every tick.
		expect(ctx.state.positionPlans[0]?.stopLoss?.status).toBe('triggered');
		expect(watchPositionTriggers(ctx.state, ctx.trading, prices, NOW + 10).reviews).toHaveLength(0);
	});

	test('a bad-news alert from the Researcher produces an emergency-exit decision on a watched position', async () => {
		const token = makeToken({ symbol: 'AAA', name: 'Alpha Token', price: 0.011 });
		const opened = buy(makeTrading(), {
			mint: token.mint,
			symbol: 'AAA',
			usdc: 1000,
			price: 0.01,
			now: NOW - 10_000,
			actor: 'agent'
		});
		const state = makeState({ executionMode: 'auto-paper' });
		const prices = new Map([[token.mint, 0.011]]);
		const news = [
			{
				title: 'Alpha Token hacked: exploit drains the treasury',
				link: 'https://news.example/alpha-hack',
				source: 'CoinDesk',
				publishedAt: NOW - 1000,
				summary: 'Alpha Token suffered an exploit.'
			}
		];
		const deps = makeDeps({
			liveCandles: false,
			prices,
			tokens: [token],
			services: makeServices({ liveCandles: false, news })
		});
		const ctx = runCtx(state, opened.trading, deps);
		await processBadNewsAlerts(ctx, { news });
		const alert = ctx.state.signals.find((signal) => signal.kind === 'alert' && signal.agent === 'researcher');
		expect(alert).toBeTruthy();
		expect(alert?.verdict).toBe('danger');
		const review = ctx.state.reviews.find((item) => item.trigger === 'bad-news');
		expect(review).toBeTruthy();
		expect(review?.decisionId).toBeTruthy();
		expect(review?.participants.some((participant) => participant.agent === 'researcher')).toBe(true);
		const decision = ctx.state.decisions.find((item) => item.id === review?.decisionId)!;
		expect(decision.kind).toBe('emergency-exit');
		expect(decision.action).toBe('SELL');
		expect(decision.executionStatus).toBe('executed');
		const position = ctx.trading.positions.find((item) => item.id === opened.positionId)!;
		expect(position.status).toBe('closed');
		expect(position.closeDecision?.kind).toBe('agent');
		expect(position.closeDecision?.agent?.kind).toBe('emergency-exit');
	});

	test('unwatched user positions receive the bad-news alert but no emergency exit decision', async () => {
		const token = makeToken({ symbol: 'AAA', name: 'Alpha Token', price: 0.011 });
		const opened = buy(makeTrading(), {
			mint: token.mint,
			symbol: 'AAA',
			usdc: 1000,
			price: 0.01,
			now: NOW - 10_000,
			actor: 'user'
		});
		const news = [
			{
				title: 'Alpha Token rug pull suspected',
				link: 'https://news.example/rug',
				source: 'Cointelegraph',
				publishedAt: NOW - 1000,
				summary: 'Alpha Token rug reported.'
			}
		];
		const deps = makeDeps({
			liveCandles: false,
			prices: new Map([[token.mint, 0.011]]),
			tokens: [token],
			services: makeServices({ liveCandles: false, news })
		});
		const ctx = runCtx(makeState(), opened.trading, deps);
		await processBadNewsAlerts(ctx, { news });
		expect(ctx.state.signals.some((signal) => signal.kind === 'alert')).toBe(true);
		expect(ctx.state.reviews).toHaveLength(0);
		expect(ctx.state.decisions).toHaveLength(0);
		expect(ctx.trading.positions[0]?.status).toBe('open');
	});
});

describe('manual close comments and helper exports', () => {
	test('Ask the AI team on a closed position stores comments from the Analyst, Researcher and Supervisor', async () => {
		const token = makeToken({ symbol: 'AAA', name: 'Alpha Token' });
		const opened = buy(makeTrading(), {
			mint: token.mint,
			symbol: 'AAA',
			usdc: 1000,
			price: 0.01,
			now: NOW - 10_000,
			actor: 'user'
		});
		const closed = close(opened.trading, { mint: token.mint, price: 0.012, now: NOW - 5000, kind: 'user', note: 'Took profit manually' });
		const rated = ratePosition(closed.trading, {
			positionId: opened.positionId,
			stars: 4,
			comment: 'Good entry, exit was reasonable.',
			now: NOW - 4000
		});
		expect(rated.ok).toBe(true);
		if (!rated.ok) return;
		const state = makeState();
		const result = await generateCloseComments({
			state,
			trading: rated.state,
			positionId: opened.positionId,
			deps: makeDeps({ liveCandles: false, tokens: [token], prices: new Map([[token.mint, 0.012]]) })
		});
		expect(result.ok).toBe(true);
		const position = result.trading.positions.find((item) => item.id === opened.positionId)!;
		expect(position.aiCloseReview?.map((comment) => comment.agent)).toEqual([
			'analyst',
			'researcher',
			'supervisor'
		]);
		expect(position.aiCloseReview?.[0]?.comment).toContain('4/5');
		expect(position.aiCloseReview?.[1]?.comment).toContain('Good entry, exit was reasonable.');
		expect(position.rating?.comment).toBe('Good entry, exit was reasonable.');
	});

	test('a HOLD with a trail moves take-profit levels higher and a manual open review records a decision', async () => {
		const state = makeState();
		const plan = buildPlan(
			{ id: 'pos-trail', mint: MINT_A, symbol: 'AAA' },
			'team',
			{
				takeProfitSteps: [{ price: 1.1, closePct: 30 }],
				stopLossPrice: 0.9,
				now: NOW
			}
		);
		upsertPlan(state, plan);
		const review = {
			id: 'review-trail',
			positionId: 'pos-trail',
			mint: MINT_A,
			symbol: 'AAA',
			trigger: 'take-profit' as const,
			stepId: plan.takeProfitSteps[0]?.id,
			participants: [],
			createdAt: NOW
		};
		const holdDecision: AgentDecision = {
			id: 'dec-trail',
			mint: MINT_A,
			symbol: 'AAA',
			positionId: 'pos-trail',
			kind: 'take-profit',
			action: 'HOLD',
			confidence: 70,
			reasoning: 'Trend still strong: trail higher.',
			inputs: [],
			validation: { ok: true, reasons: [] },
			plan: { takeProfitSteps: [{ price: 1.15, closePct: 30 }, { price: 1.3, closePct: 40 }], stopLossPrice: 1.0 },
			approval: 'not-needed',
			executionStatus: 'hold',
			playbookVersion: 1,
			usage: { calls: 0, estimatedCostUsd: 0 },
			source: 'simulated',
			createdAt: NOW
		};
		applyReviewDecisionToPlan(state, review, holdDecision, { executed: false, awaitingApproval: false }, NOW + 10);
		const updated = state.positionPlans[0]!;
		expect(updated.takeProfitSteps[0]?.status).toBe('cancelled');
		const pending = updated.takeProfitSteps.filter((step) => step.status === 'pending');
		expect(pending.map((step) => step.price)).toEqual([1.15, 1.3]);
		expect(updated.stopLoss).toEqual({ price: 1.0, status: 'pending' });
		expect(updated.updatedAt).toBe(NOW + 10);

		// Manual review of an open position records a Supervisor decision and marks the review decided.
		const token = makeToken({ symbol: 'AAA', price: 0.01 });
		const opened = buy(makeTrading(), {
			mint: token.mint,
			symbol: 'AAA',
			usdc: 500,
			price: 0.01,
			now: NOW - 1000,
			actor: 'agent'
		});
		const manualState = makeState();
		upsertPlan(manualState, buildPlan(opened.trading.positions[0]!, 'team', { takeProfitSteps: [{ price: 0.012, closePct: 50 }], stopLossPrice: 0.009, now: NOW }));
		const manualReview = createManualReview(manualState, opened.trading.positions[0]!, 'manual-close', NOW, 'Please check this position');
		const ctx = runCtx(manualState, opened.trading, makeDeps({ liveCandles: false, tokens: [token], prices: new Map([[MINT_A, 0.01]]) }));
		await runPendingReviews(ctx);
		const decided = ctx.state.reviews.find((item) => item.id === manualReview.id)!;
		expect(decided.decisionId).toBeTruthy();
		const decision = ctx.state.decisions.find((item) => item.id === decided.decisionId)!;
		expect(decision.kind).toBe('take-profit');
		expect(decision.action).toBe('HOLD');
		expect(ctx.trading.positions[0]?.status).toBe('open');
	});

	test('createOptInPlanFromAgents, removePlanForPosition and watchPositionTriggers work on plain state', () => {
		const state = makeState();
		const plan = createOptInPlanFromAgents(
			state,
			{ id: 'pos-1', mint: MINT_A, symbol: 'AAA', avgEntry: 1 },
			{ takeProfitSteps: [{ price: 1.1, closePct: 50 }], stopLossPct: 10, now: NOW }
		);
		expect(plan.stopLoss?.price).toBeCloseTo(0.9, 8);
		expect(removePlanForPosition(state, 'pos-1')).toBe(true);
		expect(state.positionPlans).toHaveLength(0);
	});
});
