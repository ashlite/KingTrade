import type {
	AgentDecision,
	AgentStateV2,
	DecisionPlan,
	PositionPlan,
	PositionReview,
	TradeProposal
} from '#lib/agent/types.ts';
import { priceForMint } from '#lib/trading/engine.ts';
import type { Position, PriceMap, TradingStateV2 } from '#lib/trading/types.ts';

const MAX_REVIEWS = 60;

function reviewSuffix(): string {
	return Math.random().toString(36).slice(2, 7);
}

export function cloneAgent<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

export function cloneTrading<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

/** Finds the plan attached to a position. */
export function planForPosition(state: AgentStateV2, positionId: string): PositionPlan | undefined {
	return state.positionPlans.find((plan) => plan.positionId === positionId);
}

/** Builds a plan from an entry decision's take-profit steps and stop-loss price. */
export function buildPlan(
	position: Pick<Position, 'id' | 'mint' | 'symbol'>,
	origin: PositionPlan['origin'],
	params: { takeProfitSteps?: DecisionPlan['takeProfitSteps']; stopLossPrice?: number | null; now: number }
): PositionPlan {
	return {
		positionId: position.id,
		mint: position.mint,
		symbol: position.symbol,
		origin,
		takeProfitSteps: (params.takeProfitSteps ?? []).map((step, index) => ({
			id: `${position.id}-tp-${index + 1}`,
			price: step.price,
			closePct: step.closePct,
			status: 'pending'
		})),
		stopLoss:
			typeof params.stopLossPrice === 'number' && params.stopLossPrice > 0
				? { price: params.stopLossPrice, status: 'pending' }
				: null,
		updatedAt: params.now
	};
}

export function upsertPlan(state: AgentStateV2, plan: PositionPlan): PositionPlan {
	state.positionPlans = [plan, ...state.positionPlans.filter((item) => item.positionId !== plan.positionId)];
	return plan;
}

export function removePlanForPosition(state: AgentStateV2, positionId: string): boolean {
	const before = state.positionPlans.length;
	state.positionPlans = state.positionPlans.filter((plan) => plan.positionId !== positionId);
	return state.positionPlans.length !== before;
}

export function createOptInPlanFromAgents(
	state: AgentStateV2,
	position: Pick<Position, 'id' | 'mint' | 'symbol' | 'avgEntry'>,
	params: { takeProfitSteps: Array<{ price: number; closePct: number }>; stopLossPct: number | null; now: number }
): PositionPlan {
	const price = position.avgEntry;
	const stopLossPrice =
		params.stopLossPct && params.stopLossPct > 0 && price > 0
			? Number((price * (1 - params.stopLossPct / 100)).toFixed(10))
			: null;
	const plan = buildPlan(position, 'opt-in', {
		takeProfitSteps: params.takeProfitSteps,
		stopLossPrice,
		now: params.now
	});
	return upsertPlan(state, plan);
}

export interface TriggerResult {
	reviews: PositionReview[];
	changed: boolean;
}

/**
 * Price-trigger watcher: creates a position review when a pending take-profit step or
 * the virtual stop-loss is reached. It never places an order by itself.
 */
export function watchPositionTriggers(
	state: AgentStateV2,
	trading: TradingStateV2,
	prices: PriceMap,
	now: number
): TriggerResult {
	const reviews: PositionReview[] = [];
	let changed = false;
	for (const plan of state.positionPlans) {
		const position = trading.positions.find(
			(item) => item.id === plan.positionId && item.status === 'open'
		);
		if (!position) continue;
		const price = priceForMint(prices, position.mint, 0);
		if (!(price > 0)) continue;
		// One undecided review per position at a time so a trigger is never queued twice.
		const hasOpenReview = state.reviews.some(
			(review) => review.positionId === plan.positionId && !review.decisionId
		);
		if (hasOpenReview) continue;

		if (plan.stopLoss && plan.stopLoss.status === 'pending' && price <= plan.stopLoss.price) {
			plan.stopLoss = { ...plan.stopLoss, status: 'triggered', triggeredAt: now };
			plan.updatedAt = now;
			const review: PositionReview = {
				id: `review-${now}-${reviewSuffix()}`,
				positionId: plan.positionId,
				mint: position.mint,
				symbol: position.symbol,
				trigger: 'stop-loss',
				participants: [],
				note: `Price ${price} fell to the virtual stop-loss ${plan.stopLoss.price}.`,
				createdAt: now
			};
			state.reviews = [review, ...state.reviews].slice(0, MAX_REVIEWS);
			reviews.push(review);
			changed = true;
			continue;
		}

		const hitStep = plan.takeProfitSteps.find(
			(step) => step.status === 'pending' && price >= step.price
		);
		if (hitStep) {
			hitStep.status = 'triggered';
			hitStep.triggeredAt = now;
			plan.updatedAt = now;
			const review: PositionReview = {
				id: `review-${now}-${reviewSuffix()}`,
				positionId: plan.positionId,
				mint: position.mint,
				symbol: position.symbol,
				trigger: 'take-profit',
				stepId: hitStep.id,
				participants: [],
				note: `Price ${price} reached take-profit step ${hitStep.price} (close ${hitStep.closePct}%).`,
				createdAt: now
			};
			state.reviews = [review, ...state.reviews].slice(0, MAX_REVIEWS);
			reviews.push(review);
			changed = true;
		}
	}
	return { reviews, changed };
}

/** Adds a manual review for an open position. */
export function createManualReview(
	state: AgentStateV2,
	position: Pick<Position, 'id' | 'mint' | 'symbol'>,
	trigger: PositionReview['trigger'],
	now: number,
	note?: string
): PositionReview {
	const review: PositionReview = {
		id: `review-${now}-${reviewSuffix()}`,
		positionId: position.id,
		mint: position.mint,
		symbol: position.symbol,
		trigger,
		...(note ? { note } : {}),
		participants: [],
		createdAt: now
	};
	state.reviews = [review, ...state.reviews].slice(0, MAX_REVIEWS);
	return review;
}

function applyTrailPlan(plan: PositionPlan, trail: Array<{ price: number; closePct: number }>, now: number): void {
	if (trail.length === 0) return;
	plan.takeProfitSteps = plan.takeProfitSteps.map((step) =>
		step.status === 'pending' || step.status === 'triggered'
			? { ...step, status: 'cancelled' }
			: step
	);
	let index = plan.takeProfitSteps.length + 1;
	for (const step of trail) {
		plan.takeProfitSteps.push({
			id: `${plan.positionId}-tp-${index++}-${reviewSuffix()}`,
			price: step.price,
			closePct: step.closePct,
			status: 'pending'
		});
	}
	plan.updatedAt = now;
}

/**
 * Records a review decision on the position plan:
 * partial close marks the triggered step taken, a trail moves pending levels higher,
 * a HOLD cancels the triggered step so it does not retrigger every tick.
 */
export function applyReviewDecisionToPlan(
	state: AgentStateV2,
	review: PositionReview,
	decision: AgentDecision,
	outcome: { executed: boolean; awaitingApproval: boolean; closed?: boolean },
	now: number
): void {
	const plan = state.positionPlans.find((item) => item.positionId === review.positionId);
	if (!plan) return;
	if (outcome.closed || decision.action === 'SELL') {
		const position = review.positionId;
		if (outcome.closed) {
			plan.takeProfitSteps = plan.takeProfitSteps.map((step) =>
				step.status === 'pending' || step.status === 'triggered' ? { ...step, status: 'cancelled' } : step
			);
			if (plan.stopLoss && (plan.stopLoss.status === 'pending' || plan.stopLoss.status === 'triggered')) {
				plan.stopLoss = { ...plan.stopLoss, status: 'cancelled' };
			}
			plan.updatedAt = now;
			return;
		}
		void position;
	}
	if (review.trigger === 'take-profit' && review.stepId) {
		const step = plan.takeProfitSteps.find((item) => item.id === review.stepId);
		if (decision.action === 'HOLD') {
			if (decision.plan?.takeProfitSteps?.length) {
				applyTrailPlan(plan, decision.plan.takeProfitSteps, now);
				if (step) step.status = 'cancelled';
			} else if (step) {
				step.status = 'cancelled';
				plan.updatedAt = now;
			}
			if (decision.plan?.stopLossPrice && plan.stopLoss) {
				plan.stopLoss = { price: decision.plan.stopLossPrice, status: 'pending' };
			}
		} else if (decision.action === 'PARTIAL_CLOSE' || decision.action === 'SELL') {
			if (step) step.status = outcome.executed ? 'taken' : 'triggered';
			plan.updatedAt = now;
		}
	} else if (review.trigger === 'stop-loss') {
		if (decision.action === 'HOLD') {
			plan.stopLoss = { ...(plan.stopLoss ?? { price: 0, status: 'pending' }), status: 'triggered' };
			if (decision.plan?.stopLossPrice && decision.plan.stopLossPrice > 0) {
				plan.stopLoss = { price: decision.plan.stopLossPrice, status: 'pending' };
			}
			if (decision.plan?.takeProfitSteps?.length) {
				applyTrailPlan(plan, decision.plan.takeProfitSteps, now);
			}
			plan.updatedAt = now;
		} else if (decision.action === 'PARTIAL_CLOSE' || decision.action === 'SELL') {
			if (plan.stopLoss) {
				plan.stopLoss = { ...plan.stopLoss, status: outcome.executed ? 'triggered' : 'triggered' };
			}
			if (decision.plan?.takeProfitSteps?.length) {
				applyTrailPlan(plan, decision.plan.takeProfitSteps, now);
			}
			if (decision.plan?.stopLossPrice && decision.plan.stopLossPrice > 0) {
				plan.stopLoss = { price: decision.plan.stopLossPrice, status: 'pending' };
			}
			plan.updatedAt = now;
		}
	} else if (decision.action === 'HOLD') {
		if (decision.plan?.takeProfitSteps?.length) applyTrailPlan(plan, decision.plan.takeProfitSteps, now);
		if (decision.plan?.stopLossPrice && plan.stopLoss) {
			plan.stopLoss = { price: decision.plan.stopLossPrice, status: 'pending' };
		}
		plan.updatedAt = now;
	}
}

/** After a pending approval executes, updates the plan for the review decision that produced it. */
export function syncPlanAfterApproval(state: AgentStateV2, decision: AgentDecision, now: number): void {
	const review = state.reviews.find((item) => item.decisionId === decision.id);
	if (!review) return;
	applyReviewDecisionToPlan(
		state,
		review,
		decision,
		{ executed: decision.executionStatus === 'executed', awaitingApproval: false },
		now
	);
}

/** Whether a token was closed by the team at a loss recently (used by the Advocate). */
export function recentClosedForToken(
	trading: TradingStateV2,
	mint: string,
	now: number,
	windowMs = 120 * 60_000
): Array<{ closedAt: number | null; realizedPnlUsd: number }> {
	return trading.positions
		.filter(
			(position) =>
				position.mint === mint &&
				position.status === 'closed' &&
				(position.closedAt ?? 0) >= now - windowMs
		)
		.sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
		.slice(0, 5)
		.map((position) => ({ closedAt: position.closedAt, realizedPnlUsd: position.realizedPnlUsd }));
}

/** Cleanup helper for tests or routes: drops proposals stuck on positions that no longer exist. */
export function purgeStaleReviews(state: AgentStateV2, trading: TradingStateV2): void {
	const openIds = new Set(trading.positions.filter((position) => position.status === 'open').map((p) => p.id));
	state.reviews = state.reviews.filter(
		(review) => review.decisionId || openIds.has(review.positionId)
	);
}

export { applyTrailPlan };
