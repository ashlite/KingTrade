import type {
	AgentDecision,
	AgentExecutionMode,
	AgentId,
	AgentSignal,
	AgentStateV2,
	DecisionPlan,
	PositionPlan,
	TradeProposal
} from '#lib/agent/types.ts';
import { AGENT_ROLE_LABELS } from './agents/roles.ts';
import {
	availableTokenAmount,
	computeEquityUsdc,
	DEFAULT_SOL_PRICE,
	executeMarketOrder,
	priceForMint
} from '#lib/trading/engine.ts';
import type {
	AgentContribution,
	Position,
	PositionDecision,
	PriceMap,
	TradingStateV2
} from '#lib/trading/types.ts';

export const MIN_ORDER_USDC = 25;
export const APPROVAL_TTL_MS = 30 * 60_000;
const MAX_DECISIONS = 100;

export interface DecisionValidation {
	ok: boolean;
	reasons: string[];
}

export interface SupervisorDecisionContext {
	trading: TradingStateV2;
	prices: PriceMap;
	price: number;
	symbol?: string;
}

export interface ExecutionContext extends SupervisorDecisionContext {
	now: number;
	solPrice: number;
	signals: AgentSignal[];
}

function pruneDecisions(decisions: AgentDecision[]): AgentDecision[] {
	return decisions.slice(0, MAX_DECISIONS);
}

export function addAgentDecision(state: AgentStateV2, decision: AgentDecision): void {
	state.decisions = pruneDecisions([decision, ...state.decisions.filter((item) => item.id !== decision.id)]);
}

export function recordSpend(state: AgentStateV2, agent: AgentId, costUsd: number, calls: number, now: number): void {
	if (calls <= 0) return;
	state.spendLog = [{ at: now, agent, costUsd: Math.max(0, costUsd), calls }, ...state.spendLog].slice(0, 300);
}

function signalStance(signal: AgentSignal | undefined): AgentContribution['stance'] {
	if (!signal) return 'neutral';
	if (signal.kind === 'hunter') return 'support';
	if (signal.kind === 'research') {
		return signal.verdict === 'legit' ? 'support' : signal.verdict === 'danger' ? 'against' : 'neutral';
	}
	if (signal.kind === 'analyst') {
		if (signal.verdict === 'buy') return 'support';
		if (signal.verdict === 'wait' || signal.verdict === 'skipped') return 'info';
		return 'against';
	}
	if (signal.kind === 'advocate') {
		return signal.verdict === 'no_objection' ? 'support' : 'against';
	}
	if (signal.kind === 'alert' || signal.kind === 'pause-request') return 'against';
	return 'neutral';
}

function signalKeyPoints(signal: AgentSignal | undefined): string[] {
	if (!signal) return [];
	const payload = signal.payload as Record<string, unknown>;
	const direct = payload.keyPoints;
	if (Array.isArray(direct)) {
		return direct.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 6);
	}
	for (const key of ['positives', 'redFlags', 'sources', 'sourcesUnavailable']) {
		const value = payload[key];
		if (Array.isArray(value) && value.length > 0) {
			return value.filter((item): item is string => typeof item === 'string').slice(0, 5);
		}
	}
	if (signal.kind === 'hunter') {
		const catalyst = typeof payload.catalyst === 'string' ? payload.catalyst : '';
		const riskNote = typeof payload.riskNote === 'string' ? payload.riskNote : '';
		return [catalyst, riskNote].filter(Boolean);
	}
	if (signal.kind === 'advocate') {
		const warnings = Array.isArray(payload.warnings)
			? (payload.warnings as unknown[]).filter((item): item is string => typeof item === 'string')
			: [];
		if (warnings.length > 0) return warnings.slice(0, 4);
	}
	if (signal.kind === 'analyst') {
		const reason = typeof payload.reason === 'string' ? payload.reason : '';
		return reason ? [reason] : [];
	}
	return [];
}

/** Builds the compact agent contributions stored on the position's decision record. */
export function buildContributions(
	inputs: AgentDecision['inputs'],
	signals: AgentSignal[]
): AgentContribution[] {
	const byId = new Map(signals.map((signal) => [signal.id, signal]));
	return inputs.map((input) => {
		const signal = byId.get(input.signalId);
		return {
			agent: input.agent,
			role: AGENT_ROLE_LABELS[input.agent] ?? input.agent,
			stance: signalStance(signal ?? (input.summary.toLowerCase().startsWith('skipped') ? undefined : undefined)),
			summary: input.summary,
			keyPoints: signal ? signalKeyPoints(signal) : [],
			model: signal?.model ?? 'code'
		};
	});
}

type PositionDecisionAgentKind = 'entry' | 'exit' | 'take-profit' | 'stop-loss' | 'emergency-exit';

function summaryKindFor(decision: AgentDecision): PositionDecisionAgentKind {
	if (decision.kind === 'entry') return 'entry';
	if (decision.kind === 'take-profit') return 'take-profit';
	if (decision.kind === 'stop-loss') return 'stop-loss';
	if (decision.kind === 'emergency-exit') return 'emergency-exit';
	return 'exit';
}

export function decisionToPositionDecision(
	decision: AgentDecision,
	options: { signals: AgentSignal[]; origin?: string; trigger?: string }
): PositionDecision {
	const summaryKind = summaryKindFor(decision);
	return {
		kind: 'agent',
		decisionId: decision.id,
		capturedAt: decision.decidedAt ?? decision.createdAt,
		agent: {
			decisionId: decision.id,
			decisionMaker: 'supervisor',
			...(options.origin ? { origin: options.origin } : {}),
			kind: summaryKind,
			trigger: options.trigger ?? decision.kind,
			action: decision.action,
			confidence: decision.confidence,
			...(decision.allocationPct !== undefined ? { allocationPct: decision.allocationPct } : {}),
			...(decision.closePct !== undefined ? { closePct: decision.closePct } : {}),
			reasoning: decision.reasoning,
			contributions: buildContributions(decision.inputs, options.signals),
			validated: decision.validation.ok,
			blockedReasons: decision.validation.reasons,
			playbookVersion: decision.playbookVersion
		}
	};
}

export function decisionPlanFrom(decision: AgentDecision): DecisionPlan | undefined {
	return decision.plan;
}

function validatePlan(plan: DecisionPlan | undefined): string[] {
	const reasons: string[] = [];
	if (!plan) return reasons;
	if (!Array.isArray(plan.takeProfitSteps)) {
		reasons.push('The take-profit plan is malformed.');
		return reasons;
	}
	let total = 0;
	for (const step of plan.takeProfitSteps) {
		if (!step || !Number.isFinite(step.price) || step.price <= 0) {
			reasons.push('A take-profit step has an invalid price.');
		}
		if (!step || !Number.isFinite(step.closePct) || step.closePct <= 0 || step.closePct > 100) {
			reasons.push('A take-profit step has an invalid close percentage.');
		} else {
			total += step.closePct;
		}
	}
	if (total > 100.0001) reasons.push('The take-profit steps close more than 100% of the position.');
	if (plan.stopLossPrice !== undefined && (!Number.isFinite(plan.stopLossPrice) || plan.stopLossPrice <= 0)) {
		reasons.push('The stop-loss price is invalid.');
	}
	return reasons;
}

/**
 * Mechanical validation only: a well-formed instruction the account can fund.
 * No risk limit (confidence, size, position count, daily loss, slippage) is applied here.
 */
export function validateSupervisorDecision(
	decision: AgentDecision,
	context: SupervisorDecisionContext
): DecisionValidation & { usdcSize?: number; sellQty?: number } {
	const reasons: string[] = [];

	if (decision.action === 'BUY') {
		const allocation = Number(decision.allocationPct);
		if (!(allocation > 0 && allocation <= 100)) {
			reasons.push('The decision has no valid allocation percentage.');
		}
		if (!(context.price > 0)) {
			reasons.push('No current price is available for this token.');
		}
		reasons.push(...validatePlan(decision.plan));
		const equity = computeEquityUsdc(context.trading, context.prices);
		const usdcSize = Number.isFinite(equity) && allocation > 0 ? (equity * allocation) / 100 : 0;
		if (!(usdcSize > 0)) {
			reasons.push('The order size is zero or invalid.');
		} else if (usdcSize < MIN_ORDER_USDC - 1e-6) {
			reasons.push(
				`The order size ($${usdcSize.toFixed(2)}) is below the ${MIN_ORDER_USDC} USDC minimum order.`
			);
		} else if (usdcSize > context.trading.usdcBalance + 1e-6) {
			reasons.push(
				`Not enough USDC to fund the order: $${usdcSize.toFixed(2)} needed, $${context.trading.usdcBalance.toFixed(2)} available.`
			);
		}
		return { ok: reasons.length === 0, reasons, usdcSize };
	}

	if (decision.action === 'PARTIAL_CLOSE' || decision.action === 'SELL') {
		const closePct =
			decision.action === 'SELL' ? 100 : Number(decision.closePct ?? 0);
		if (!(closePct > 0 && closePct <= 100)) {
			reasons.push('The decision has no valid close percentage.');
		}
		if (decision.action === 'PARTIAL_CLOSE' && closePct >= 100) {
			reasons.push('A partial close must be below 100%; use SELL for a full close.');
		}
		const position = context.trading.positions.find(
			(item) => item.status === 'open' && (item.id === decision.positionId || item.mint === decision.mint)
		);
		if (!position) {
			reasons.push('There is no open position to sell.');
			return { ok: false, reasons };
		}
		const available = availableTokenAmount(context.trading, position.mint);
		if (!(available > 0)) {
			reasons.push(`There is no ${position.symbol} available to sell (it may be reserved by open sell orders).`);
			return { ok: false, reasons };
		}
		const sellQty = (available * closePct) / 100;
		if (!(sellQty > 0)) {
			reasons.push('The sell quantity is zero.');
		} else if (sellQty > available + 1e-8) {
			reasons.push(`Not enough ${position.symbol} to sell.`);
		}
		if (!(context.price > 0)) {
			reasons.push('No current price is available for this token.');
		}
		return { ok: reasons.length === 0, reasons, sellQty };
	}

	return { ok: true, reasons: [] };
}

function cancelPlanRemainder(plan: PositionPlan, now: number): void {
	plan.takeProfitSteps = plan.takeProfitSteps.map((step) =>
		step.status === 'pending' || step.status === 'triggered'
			? { ...step, status: 'cancelled' }
			: step
	);
	if (plan.stopLoss && (plan.stopLoss.status === 'pending' || plan.stopLoss.status === 'triggered')) {
		plan.stopLoss = { ...plan.stopLoss, status: 'cancelled' };
	}
	plan.updatedAt = now;
}

/** Creates (or refreshes) the position plan from the Supervisor's decision. */
export function upsertTeamPositionPlan(
	state: AgentStateV2,
	position: Position,
	decision: AgentDecision,
	now: number
): PositionPlan {
	const plan: PositionPlan = {
		positionId: position.id,
		mint: position.mint,
		symbol: position.symbol,
		origin: 'team',
		takeProfitSteps: (decision.plan?.takeProfitSteps ?? []).map((step, index) => ({
			id: `${position.id}-tp-${index + 1}`,
			price: step.price,
			closePct: step.closePct,
			status: 'pending'
		})),
		stopLoss:
			decision.plan?.stopLossPrice !== undefined
				? { price: decision.plan.stopLossPrice, status: 'pending' }
				: null,
		updatedAt: now
	};
	state.positionPlans = [plan, ...state.positionPlans.filter((item) => item.positionId !== position.id)];
	return plan;
}

function executeOrderForDecision(
	decision: AgentDecision,
	context: ExecutionContext,
	origin?: string
): { trading: TradingStateV2; changed: boolean; positionId?: string; closed?: boolean; error?: string } {
	const validation = validateSupervisorDecision(decision, context);
	decision.validation = { ok: validation.ok, reasons: validation.reasons };
	if (!validation.ok) {
		decision.executionStatus = 'blocked';
		decision.approval = 'not-needed';
		return { trading: context.trading, changed: false, error: validation.reasons[0] };
	}

	if (decision.action === 'BUY') {
		const price = context.price;
		const usdcSize = Math.max(MIN_ORDER_USDC, validation.usdcSize ?? 0);
		const positionDecision = decisionToPositionDecision(decision, {
			signals: context.signals,
			origin,
			trigger: decision.kind
		});
		const result = executeMarketOrder(context.trading, {
			mint: decision.mint ?? '',
			symbol: decision.symbol,
			side: 'buy',
			inputAmount: Number(usdcSize.toFixed(6)),
			price,
			slippagePct: 0.5,
			priority: 'fast',
			solPrice: context.solPrice,
			decision: positionDecision,
			actor: 'agent',
			prices: context.prices,
			now: context.now
		});
		if (!result.ok) {
			decision.executionStatus = 'blocked';
			decision.approval = 'not-needed';
			decision.validation = { ok: false, reasons: [result.message] };
			return { trading: context.trading, changed: false, error: result.message };
		}
		decision.positionId = result.positionId;
		decision.executionStatus = 'executed';
		if (decision.approval !== 'approved') decision.approval = 'not-needed';
		decision.validation = { ok: true, reasons: [] };
		decision.decidedAt = context.now;
		return { trading: result.state, changed: true, positionId: result.positionId, closed: false };
	}

	if (decision.action === 'PARTIAL_CLOSE' || decision.action === 'SELL') {
		const position = context.trading.positions.find(
			(item) => item.status === 'open' && (item.id === decision.positionId || item.mint === decision.mint)
		);
		if (!position) {
			decision.executionStatus = 'blocked';
			decision.validation = { ok: false, reasons: ['There is no open position to sell.'] };
			return { trading: context.trading, changed: false, error: 'There is no open position to sell.' };
		}
		const available = availableTokenAmount(context.trading, position.mint);
		const closePct = decision.action === 'SELL' ? 100 : Number(decision.closePct ?? 0);
		const sellQty = (available * closePct) / 100;
		const positionDecision = decisionToPositionDecision(decision, {
			signals: context.signals,
			origin,
			trigger: decision.kind
		});
		const result = executeMarketOrder(context.trading, {
			mint: position.mint,
			symbol: position.symbol,
			side: 'sell',
			inputAmount: sellQty,
			price: context.price,
			slippagePct: 0.5,
			priority: 'fast',
			solPrice: context.solPrice,
			decision: positionDecision,
			actor: 'agent',
			prices: context.prices,
			now: context.now
		});
		if (!result.ok) {
			decision.executionStatus = 'blocked';
			decision.validation = { ok: false, reasons: [result.message] };
			return { trading: context.trading, changed: false, error: result.message };
		}
		decision.positionId = result.positionId;
		decision.executionStatus = 'executed';
		if (decision.approval !== 'approved') decision.approval = 'not-needed';
		decision.validation = { ok: true, reasons: [] };
		decision.decidedAt = context.now;
		return {
			trading: result.state,
			changed: true,
			positionId: result.positionId,
			closed: result.closed
		};
	}

	decision.validation = { ok: true, reasons: [] };
	decision.executionStatus = decision.action === 'HOLD' ? 'hold' : 'dismissed';
	decision.approval = 'not-needed';
	return { trading: context.trading, changed: false };
}

export interface ApplyModeResult {
	state: AgentStateV2;
	trading: TradingStateV2;
	decision: AgentDecision;
	changedTrading: boolean;
	awaitingApproval: boolean;
	positionId?: string;
	closed?: boolean;
	error?: string;
}

/**
 * Applies the user's execution mode to a Supervisor decision:
 * advisory (report only), semi-auto (pending approval, 30-minute expiry) or auto-paper.
 */
export function applyDecisionExecution(params: {
	state: AgentStateV2;
	trading: TradingStateV2;
	decision: AgentDecision;
	mode: AgentExecutionMode;
	now: number;
	prices: PriceMap;
	price: number;
	solPrice?: number;
	signals: AgentSignal[];
	origin?: string;
}): ApplyModeResult {
	const { state, decision, mode, now } = params;
	let trading = params.trading;
	const context: ExecutionContext = {
		trading,
		prices: params.prices,
		price: params.price,
		symbol: decision.symbol,
		now,
		solPrice: params.solPrice ?? DEFAULT_SOL_PRICE,
		signals: params.signals
	};
	const isOrderDecision = decision.action === 'BUY' || decision.action === 'PARTIAL_CLOSE' || decision.action === 'SELL';

	if (!isOrderDecision) {
		decision.validation = { ok: true, reasons: [] };
		decision.executionStatus = decision.action === 'HOLD' ? 'hold' : 'dismissed';
		decision.approval = 'not-needed';
		decision.decidedAt = now;
		addAgentDecision(state, decision);
		return { state, trading, decision, changedTrading: false, awaitingApproval: false };
	}

	// Mechanical validation runs in every mode, before an approval can be queued.
	const precheck = validateSupervisorDecision(decision, context);
	decision.validation = { ok: precheck.ok, reasons: precheck.reasons };
	if (!precheck.ok) {
		decision.executionStatus = 'blocked';
		decision.approval = 'not-needed';
		decision.decidedAt = now;
		addAgentDecision(state, decision);
		return {
			state,
			trading,
			decision,
			changedTrading: false,
			awaitingApproval: false,
			error: precheck.reasons[0]
		};
	}

	if (mode === 'advisory') {
		decision.approval = 'not-needed';
		decision.executionStatus = 'dismissed';
		decision.decidedAt = now;
		addAgentDecision(state, decision);
		return { state, trading, decision, changedTrading: false, awaitingApproval: false };
	}

	if (mode === 'semi-auto') {
		decision.approval = 'pending';
		decision.executionStatus = 'pending';
		decision.expiresAt = now + APPROVAL_TTL_MS;
		decision.decidedAt = now;
		addAgentDecision(state, decision);
		return { state, trading, decision, changedTrading: false, awaitingApproval: true };
	}

	// auto-paper
	const executed = executeOrderForDecision(decision, context, params.origin);
	trading = executed.trading;
	decision.decidedAt = now;
	addAgentDecision(state, decision);
	if (executed.changed && executed.positionId && decision.action === 'BUY') {
		const position = trading.positions.find((item) => item.id === executed.positionId);
		if (position) upsertTeamPositionPlan(state, position, decision, now);
	}
	if (decision.action !== 'BUY' && decision.positionId) {
		const plan = state.positionPlans.find((item) => item.positionId === decision.positionId);
		if (plan) {
			if (executed.closed) cancelPlanRemainder(plan, now);
			else plan.updatedAt = now;
		}
	}
	return {
		state,
		trading,
		decision,
		changedTrading: executed.changed,
		awaitingApproval: false,
		positionId: executed.positionId,
		closed: executed.closed,
		error: executed.error
	};
}

export function expirePendingApprovals(state: AgentStateV2, now: number): number {
	let expired = 0;
	for (const decision of state.decisions) {
		if (
			decision.approval === 'pending' &&
			typeof decision.expiresAt === 'number' &&
			decision.expiresAt <= now
		) {
			decision.approval = 'expired';
			decision.executionStatus = 'dismissed';
			decision.decidedAt = decision.decidedAt ?? now;
			expired += 1;
			for (const proposal of state.proposals) {
				if (proposal.decisionId === decision.id && proposal.status === 'pending') {
					proposal.status = 'expired';
					proposal.stage = 'done';
					proposal.reason = 'Approval expired after 30 minutes.';
					proposal.updatedAt = now;
				}
			}
		}
	}
	return expired;
}

export interface ApproveResult {
	ok: boolean;
	status?: number;
	code?: string;
	error?: string;
	state: AgentStateV2;
	trading: TradingStateV2;
	decision?: AgentDecision;
	changedTrading?: boolean;
}

/** Approves or rejects a decision waiting in semi-auto mode; approval executes on the server. */
export function resolvePendingDecision(params: {
	state: AgentStateV2;
	trading: TradingStateV2;
	decisionId: string;
	approve: boolean;
	now: number;
	prices: PriceMap;
	price: number;
	solPrice?: number;
}): ApproveResult {
	const { state, decisionId, approve, now } = params;
	const decision = state.decisions.find((item) => item.id === decisionId);
	if (!decision) {
		return { ok: false, status: 404, code: 'DECISION_NOT_FOUND', error: 'The decision was not found.', state, trading: params.trading };
	}
	if (decision.approval === 'expired') {
		return {
			ok: false,
			status: 410,
			code: 'APPROVAL_EXPIRED',
			error: 'This approval has expired (older than 30 minutes).',
			state,
			trading: params.trading,
			decision
		};
	}
	if (decision.approval !== 'pending') {
		return {
			ok: false,
			status: 409,
			code: 'DECISION_NOT_PENDING',
			error: `This decision is not waiting for approval (status: ${decision.approval}).`,
			state,
			trading: params.trading,
			decision
		};
	}
	if (typeof decision.expiresAt === 'number' && decision.expiresAt <= now) {
		decision.approval = 'expired';
		decision.executionStatus = 'dismissed';
		for (const proposal of state.proposals) {
			if (proposal.decisionId === decision.id && proposal.status === 'pending') {
				proposal.status = 'expired';
				proposal.stage = 'done';
				proposal.reason = 'Approval expired after 30 minutes.';
				proposal.updatedAt = now;
			}
		}
		return {
			ok: false,
			status: 410,
			code: 'APPROVAL_EXPIRED',
			error: 'This approval has expired (older than 30 minutes).',
			state,
			trading: params.trading,
			decision
		};
	}

	const proposal = state.proposals.find((item) => item.decisionId === decision.id);
	if (!approve) {
		decision.approval = 'rejected';
		decision.executionStatus = 'dismissed';
		decision.decidedAt = now;
		if (proposal && proposal.status === 'pending') {
			proposal.status = 'rejected';
			proposal.stage = 'done';
			proposal.reason = 'Rejected by the user.';
			proposal.updatedAt = now;
		}
		return { ok: true, state, trading: params.trading, decision, changedTrading: false };
	}

	decision.approval = 'approved';
	const context: ExecutionContext = {
		trading: params.trading,
		prices: params.prices,
		price: params.price,
		symbol: decision.symbol,
		now,
		solPrice: params.solPrice ?? DEFAULT_SOL_PRICE,
		signals: state.signals
	};
	const executed = executeOrderForDecision(decision, context, proposal?.origin);
	decision.decidedAt = now;
	if (!executed.changed) {
		decision.approval = 'approved';
		if (proposal && proposal.status === 'pending') {
			proposal.status = 'rejected';
			proposal.stage = 'done';
			proposal.reason = executed.error ?? 'The decision could not be executed.';
			proposal.updatedAt = now;
		}
		return {
			ok: false,
			status: 409,
			code: 'DECISION_REFUSED',
			error: executed.error ?? 'The decision could not be executed.',
			state,
			trading: params.trading,
			decision,
			changedTrading: false
		};
	}
	if (proposal && proposal.status === 'pending') {
		proposal.status = 'accepted';
		proposal.stage = 'done';
		proposal.reason = 'Approved by the user and executed.';
		proposal.updatedAt = now;
	}
	if (decision.action === 'BUY' && decision.positionId) {
		const position = executed.trading.positions.find((item) => item.id === decision.positionId);
		if (position) upsertTeamPositionPlan(state, position, decision, now);
	}
	if (decision.action !== 'BUY' && decision.positionId) {
		const plan = state.positionPlans.find((item) => item.positionId === decision.positionId);
		if (plan) {
			if (executed.closed) cancelPlanRemainder(plan, now);
			else plan.updatedAt = now;
		}
	}
	return {
		ok: true,
		state,
		trading: executed.trading,
		decision,
		changedTrading: true
	};
}

/** Builds the Supervisor input contribution list from the proposal's recorded signals. */
export function decisionInputsFromSignals(
	signals: AgentSignal[],
	proposalSignalIds: string[]
): AgentDecision['inputs'] {
	const byId = new Map(signals.map((signal) => [signal.id, signal]));
	const inputs: AgentDecision['inputs'] = [];
	for (const id of proposalSignalIds) {
		const signal = byId.get(id);
		if (!signal) continue;
		inputs.push({ agent: signal.agent, signalId: signal.id, summary: signal.summary });
	}
	return inputs;
}

/** Marks the proposal for a recorded Supervisor decision. */
export function linkProposalToDecision(
	state: AgentStateV2,
	proposal: TradeProposal,
	decision: AgentDecision,
	outcome: { awaitingApproval: boolean; executed: boolean; blocked: boolean; rejected: boolean; reason?: string },
	now: number
): void {
	proposal.decisionId = decision.id;
	proposal.updatedAt = now;
	if (outcome.awaitingApproval) {
		proposal.stage = 'approval';
		proposal.status = 'pending';
		proposal.reason = 'Waiting for the user\'s approval (semi-auto mode).';
		return;
	}
	proposal.stage = 'done';
	if (outcome.rejected) {
		proposal.status = 'rejected';
		proposal.reason = outcome.reason ?? 'Rejected by the Supervisor.';
	} else if (outcome.blocked) {
		proposal.status = 'rejected';
		proposal.reason = outcome.reason ?? 'Refused: the decision is not mechanically valid.';
	} else {
		proposal.status = 'accepted';
		proposal.reason = outcome.reason ?? (outcome.executed ? 'Executed in paper trading.' : 'Advisory decision recorded.');
	}
	// Keep the proposal referenced by the state even when the decision was reconstructed.
	if (!state.proposals.some((item) => item.id === proposal.id)) state.proposals.unshift(proposal);
}

export { priceForMint };
