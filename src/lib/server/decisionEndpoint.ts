import { priceForMint } from '#lib/trading/engine.ts';
import { resolveTokens } from './tokenInfo.ts';
import { syncPlanAfterApproval } from './positionPlans.ts';
import { markServerAutomation, saveTeamUser, loadTeamUser } from './teamService.ts';
import { resolvePendingDecision } from './supervisor.ts';

export interface DecisionActionResult {
	status: number;
	body: Record<string, unknown>;
}

/** Shared implementation for POST /api/agent/decisions/[id]/approve and /reject. */
export async function handleDecisionAction(params: {
	uid: string;
	id: string;
	approve: boolean;
	fetchFn: typeof fetch;
	now?: number;
}): Promise<DecisionActionResult> {
	const now = params.now ?? Date.now();
	const loaded = await loadTeamUser(params.uid, params.fetchFn, now, { allowEmpty: true });
	if (!loaded.exists) {
		return { status: 404, body: { error: 'The account state was not found.', code: 'STATE_NOT_FOUND' } };
	}
	if (!loaded.agent.teamEnabled) {
		return { status: 409, body: { error: 'The AI Trading Team is switched off.', code: 'TEAM_DISABLED' } };
	}
	const decision = loaded.agent.decisions.find((item) => item.id === params.id);
	if (!decision) {
		return { status: 404, body: { error: 'The decision was not found.', code: 'DECISION_NOT_FOUND' } };
	}
	const mint = decision.mint ?? loaded.trading.positions.find((position) => position.id === decision.positionId)?.mint;
	let price = mint ? priceForMint(loaded.tokens.prices, mint, 0) : 0;
	if (mint && !(price > 0)) {
		const resolved = await resolveTokens(params.fetchFn, [mint]);
		const token = resolved[0];
		if (token && token.price > 0) {
			price = token.price;
			loaded.tokens.tokenMap.set(token.mint, token);
			loaded.tokens.tokens.push(token);
			if (loaded.tokens.prices instanceof Map) loaded.tokens.prices.set(token.mint, token.price);
		}
	}
	if (!(price > 0) && decision.positionId) {
		const position = loaded.trading.positions.find((item) => item.id === decision.positionId);
		if (position) price = position.avgEntry;
	}
	const result = resolvePendingDecision({
		state: loaded.agent,
		trading: loaded.trading,
		decisionId: params.id,
		approve: params.approve,
		now,
		prices: loaded.tokens.prices,
		price,
		solPrice: loaded.tokens.solPrice
	});
	// Persist expired/rejected state and any spend/decision change.
	let agentDirty = true;
	let tradingDirty = result.changedTrading === true;
	if (decision && decision.executionStatus === 'executed') {
		syncPlanAfterApproval(loaded.agent, decision, now);
	}
	if (result.ok || decision.approval === 'expired' || decision.approval === 'rejected') {
		markServerAutomation(loaded.agent, {
			lastRunAt: now,
			lastAction: `${params.approve ? 'approve' : 'reject'}-decision:${decision.action}:${decision.symbol}`,
			lastError: result.ok ? null : result.error ?? null
		});
		await saveTeamUser(
			params.uid,
			{ agent: loaded.agent, trading: result.trading, agentDirty, tradingDirty },
			{ saveAgent: agentDirty, saveTrading: tradingDirty }
		);
	}
	const status = result.ok ? 200 : result.status ?? 400;
	return {
		status,
		body: {
			ok: result.ok,
			...(result.error ? { error: result.error, code: result.code } : {}),
			decision: result.decision ?? decision,
			agentState: loaded.agent,
			tradingState: result.trading
		}
	};
}
