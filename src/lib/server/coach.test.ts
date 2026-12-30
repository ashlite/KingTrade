import { describe, expect, test } from 'bun:test';
import { getActivePlaybook } from '#lib/agent/defaults.ts';
import { resetAgentStateForAccountReset } from '#lib/agent/migrate.ts';
import { availableTokenAmount, executeMarketOrder, ratePosition } from '#lib/trading/engine.ts';
import type { PositionDecision, TradingStateV2 } from '#lib/trading/types.ts';
import {
	approveIntrospectionReport,
	rejectIntrospectionReport,
	rollbackPlaybook,
	runIntrospection,
	savePlaybookEdits
} from './agents/coach.ts';
import { NOW, makeState, makeTrading } from './testHelpers.ts';

function addClosed(
	trading: TradingStateV2,
	params: {
		mint: string;
		openAt: number;
		closeAt: number;
		entry: number;
		exit: number;
		actor: 'agent' | 'user';
		origin?: string;
		rating?: { stars: 1 | 2 | 3 | 4 | 5; comment: string };
	}
): { trading: TradingStateV2; positionId: string } {
	const openDecision: PositionDecision =
		params.actor === 'user'
			? { kind: 'user', note: 'manual entry', capturedAt: params.openAt }
			: {
					kind: 'agent',
					decisionId: 'legacy-entry',
					capturedAt: params.openAt,
					agent: {
						decisionId: 'legacy-entry',
						decisionMaker: 'supervisor',
						...(params.origin ? { origin: params.origin } : {}),
						kind: 'entry',
						trigger: 'test',
						action: 'BUY',
						confidence: 80,
						reasoning: 'Entry reason.',
						contributions: [],
						validated: true,
						blockedReasons: [],
						playbookVersion: 1
					}
				};
	const bought = executeMarketOrder(trading, {
		mint: params.mint,
		symbol: params.mint.slice(0, 4).toUpperCase(),
		side: 'buy',
		inputAmount: 1000,
		price: params.entry,
		slippagePct: 0,
		priority: 'normal',
		solPrice: 0,
		decision: openDecision,
		actor: params.actor,
		prices: new Map([[params.mint, params.entry]]),
		now: params.openAt
	});
	if (!bought.ok) throw new Error(bought.message);
	const qty = availableTokenAmount(bought.state, params.mint);
	const closeDecision: PositionDecision =
		params.actor === 'user'
			? { kind: 'user', note: 'manual close', capturedAt: params.closeAt }
			: { kind: 'agent', capturedAt: params.closeAt };
	const sold = executeMarketOrder(bought.state, {
		mint: params.mint,
		symbol: params.mint.slice(0, 4).toUpperCase(),
		side: 'sell',
		inputAmount: qty,
		price: params.exit,
		slippagePct: 0,
		priority: 'normal',
		solPrice: 0,
		decision: closeDecision,
		actor: params.actor,
		prices: new Map([[params.mint, params.exit]]),
		now: params.closeAt
	});
	if (!sold.ok) throw new Error(sold.message);
	let next = sold.state;
	if (params.rating) {
		const rated = ratePosition(next, {
			positionId: bought.positionId,
			stars: params.rating.stars,
			comment: params.rating.comment,
			now: params.closeAt + 1
		});
		if (!rated.ok) throw new Error(rated.message);
		next = rated.state;
	}
	return { trading: next, positionId: bought.positionId };
}

function fixtureTrading(): { trading: TradingStateV2; ids: string[] } {
	let trading = makeTrading();
	const a = addClosed(trading, {
		mint: 'MintH111111111111111111111111111111111111111',
		openAt: NOW - 20_000,
		closeAt: NOW - 18_000,
		entry: 1,
		exit: 0.8,
		actor: 'agent',
		origin: 'hunter',
		rating: { stars: 2, comment: 'Chased a bad entry' }
	});
	trading = a.trading;
	const b = addClosed(trading, {
		mint: 'MintA222222222222222222222222222222222222222',
		openAt: NOW - 16_000,
		closeAt: NOW - 14_000,
		entry: 1,
		exit: 1.2,
		actor: 'agent',
		origin: 'analyst',
		rating: { stars: 5, comment: 'Good process, followed the plan' }
	});
	trading = b.trading;
	const c = addClosed(trading, {
		mint: 'MintM333333333333333333333333333333333333333',
		openAt: NOW - 12_000,
		closeAt: NOW - 10_000,
		entry: 1,
		exit: 1.3,
		actor: 'user',
		rating: { stars: 1, comment: 'Lucky win, size was too big' }
	});
	trading = c.trading;
	return { trading, ids: [a.positionId, b.positionId, c.positionId] };
}

describe('Coach introspection', () => {
	test('the first run covers all history, weighs ratings and comments, and reports by origin', async () => {
		const state = makeState({ introspectionApplyMode: 'review-and-approve', signals: [
			{ id: 'sig-h', agent: 'hunter', symbol: 'ALPH', kind: 'hunter', summary: 'Good flow.', verdict: 'signal', payload: {}, score: 80, model: 'simulation', source: 'simulated', createdAt: NOW - 3000 },
			{ id: 'sig-r', agent: 'researcher', symbol: 'ALPH', kind: 'research', summary: 'Legit.', verdict: 'legit', payload: {}, model: 'simulation', source: 'simulated', createdAt: NOW - 2900 },
			{ id: 'sig-a', agent: 'analyst', symbol: 'ALPH', kind: 'analyst', summary: 'Buy setup.', verdict: 'buy', payload: {}, score: 80, model: 'simulation', source: 'simulated', createdAt: NOW - 2800 },
			{ id: 'sig-v', agent: 'advocate', symbol: 'ALPH', kind: 'advocate', summary: 'No objection.', verdict: 'no_objection', payload: {}, model: 'simulation', source: 'simulated', createdAt: NOW - 2700 }
		] });
		const { trading, ids } = fixtureTrading();
		const result = await runIntrospection({ state, trading, now: NOW, forceSimulation: true });
		expect(result.ok).toBe(true);
		expect(result.usage.calls).toBe(0);
		const report = result.report!;
		expect(report.from).toBe(0);
		expect(report.to).toBe(NOW);
		expect(report.status).toBe('pending_approval');
		expect(report.source).toBe('simulated');
		expect(report.summary.positionsReviewed).toBe(3);
		expect(report.summary.ratedPositions).toBe(3);
		expect(report.summary.averageRating).toBeCloseTo(2.67, 2);
		expect(report.summary.winRatePct).toBeCloseTo(66.7, 1);
		expect(report.summary.realizedPnlUsd).not.toBe(0);
		expect(report.byOrigin.map((row) => row.origin).sort()).toEqual(['analyst', 'hunter', 'manual']);
		expect(report.byOrigin.find((row) => row.origin === 'hunter')?.positions).toBe(1);

		// Ratings and comments are cited; a profitable position with a poor rating is a warning.
		expect(report.ratingInsights).toHaveLength(3);
		expect(report.ratingInsights.map((item) => item.positionId).sort()).toEqual([...ids].sort());
		const hunterInsight = report.ratingInsights.find((item) => item.positionId === ids[0])!;
		expect(hunterInsight.comment).toBe('Chased a bad entry');
		expect(hunterInsight.note).toContain('Chased a bad entry');
		expect(hunterInsight.note).toContain('2/5');
		const analystInsight = report.ratingInsights.find((item) => item.positionId === ids[1])!;
		expect(analystInsight.note).toContain('Good process, followed the plan');
		expect(analystInsight.note).toContain('5/5');
		const manualInsight = report.ratingInsights.find((item) => item.positionId === ids[2])!;
		expect(manualInsight.note).toContain('warning, not a success');
		expect(manualInsight.note).toContain('Lucky win, size was too big');
		expect(report.agentCalibration.map((item) => item.agent)).toEqual([
			'supervisor',
			'hunter',
			'researcher',
			'analyst',
			'advocate'
		]);
		expect(report.agentCalibration.find((item) => item.agent === 'hunter')?.note).toContain('1 signal');
		expect(report.proposedPlaybookVersion).toBe(2);
		expect(report.playbookUpdates.length).toBeGreaterThan(0);
		expect(report.playbookUpdates.every((item) => item.targetAgent === 'supervisor')).toBe(true);
		expect(report.playbookUpdates.some((item) => /user ratings are low/i.test(item.rule))).toBe(true);
		expect(result.state.lastIntrospectionAt).toBe(NOW);
		expect(result.state.introspections).toHaveLength(1);
		expect(result.state.playbooks).toHaveLength(1);

		// The input state is not mutated by the core.
		expect(state.introspections).toHaveLength(0);
		expect(state.lastIntrospectionAt).toBeNull();
	});

	test('scope: nothing is reviewed twice and nothing closed after the boundary is skipped', async () => {
		const state = makeState();
		const { trading } = fixtureTrading();
		const first = await runIntrospection({ state, trading, now: NOW, forceSimulation: true });
		expect(first.report?.summary.positionsReviewed).toBe(3);
		const second = await runIntrospection({
			state: first.state,
			trading,
			now: NOW + 1000,
			forceSimulation: true
		});
		expect(second.ok).toBe(true);
		expect(second.report?.from).toBe(NOW);
		expect(second.report?.to).toBe(NOW + 1000);
		expect(second.report?.summary.positionsReviewed).toBe(0);
		expect(second.report?.ratingInsights).toEqual([]);
		expect(second.state.lastIntrospectionAt).toBe(NOW + 1000);

		// A new close after the boundary is the only one reviewed next time.
		const added = addClosed(trading, {
			mint: 'MintN444444444444444444444444444444444444444',
			openAt: NOW + 1500,
			closeAt: NOW + 2000,
			entry: 1,
			exit: 0.9,
			actor: 'agent',
			origin: 'analyst',
			rating: { stars: 3, comment: 'Okay but late' }
		});
		const third = await runIntrospection({
			state: second.state,
			trading: added.trading,
			now: NOW + 3000,
			forceSimulation: true
		});
		expect(third.report?.from).toBe(NOW + 1000);
		expect(third.report?.to).toBe(NOW + 3000);
		expect(third.report?.summary.positionsReviewed).toBe(1);
		expect(third.report?.ratingInsights).toHaveLength(1);
		expect(third.report?.ratingInsights[0]?.positionId).toBe(added.positionId);
		expect(third.report?.ratingInsights[0]?.comment).toBe('Okay but late');
		expect(third.state.introspections).toHaveLength(3);
		expect(third.state.lastIntrospectionAt).toBe(NOW + 3000);
	});

	test('playbook revisions can be rejected, approved, rolled back, auto-applied and edited', async () => {
		const state = makeState();
		const { trading } = fixtureTrading();
		const result = await runIntrospection({ state, trading, now: NOW, forceSimulation: true });
		const report = result.report!;
		let next = result.state;

		// Reject the report first: the active playbook is unchanged and the report is read-only history.
		const rejected = rejectIntrospectionReport(next, report.id);
		expect(rejected.ok).toBe(true);
		expect(next.introspections[0]?.status).toBe('rejected');
		expect(next.activePlaybookVersion).toBe(1);
		expect(next.playbooks).toHaveLength(1);
		expect(approveIntrospectionReport(next, report.id, NOW + 100).ok).toBe(false);

		// Fresh approval path.
		const fresh = await runIntrospection({ state, trading, now: NOW, forceSimulation: true });
		next = fresh.state;
		const beforeRules = getActivePlaybook(next).rules.map((rule) => rule.rule);
		const approved = approveIntrospectionReport(next, fresh.report!.id, NOW + 200);
		expect(approved.ok).toBe(true);
		expect(approved.version).toBe(2);
		expect(next.activePlaybookVersion).toBe(2);
		expect(next.playbooks).toHaveLength(2);
		expect(next.introspections[0]?.status).toBe('approved');
		const afterRules = getActivePlaybook(next).rules.map((rule) => rule.rule);
		expect(afterRules).not.toEqual(beforeRules);
		expect(afterRules.length).toBeLessThanOrEqual(8 * 6);
		expect(afterRules.filter((rule) => beforeRules.includes(rule)).length).toBeGreaterThan(0);

		// Rollback restores version 1 as active.
		const rolledBack = rollbackPlaybook(next, 1);
		expect(rolledBack.ok).toBe(true);
		expect(next.activePlaybookVersion).toBe(1);
		expect(getActivePlaybook(next).rules.map((rule) => rule.rule)).toEqual(beforeRules);
		expect(rollbackPlaybook(next, 99).ok).toBe(false);

		// Manual edits create a new version and replace only the edited agent's rules.
		const analystRulesBefore = getActivePlaybook(next).rules.filter((rule) => rule.targetAgent === 'analyst');
		const saved = savePlaybookEdits(
			next,
			[{ targetAgent: 'supervisor', rule: 'Only trade clear setups.' }],
			'My manual rule',
			NOW + 300
		);
		expect(saved.ok).toBe(true);
		expect(saved.version).toBe(3);
		expect(next.activePlaybookVersion).toBe(3);
		expect(getActivePlaybook(next).rules.filter((rule) => rule.targetAgent === 'supervisor')).toEqual([
			{ targetAgent: 'supervisor', rule: 'Only trade clear setups.' }
		]);
		expect(getActivePlaybook(next).rules.filter((rule) => rule.targetAgent === 'analyst')).toEqual(analystRulesBefore);

		// Auto-apply mode activates the Coach revision at once.
		const autoState = makeState({ introspectionApplyMode: 'auto-apply' });
		const auto = await runIntrospection({ state: autoState, trading, now: NOW, forceSimulation: true });
		expect(auto.ok).toBe(true);
		expect(auto.report?.status).toBe('approved');
		expect(auto.state.activePlaybookVersion).toBe(2);
		expect(auto.state.playbooks).toHaveLength(2);
		expect(auto.report?.proposedPlaybookVersion).toBe(2);
	});

	test('after an account reset the initial playbook is back and a new introspection can be run and rolled back', async () => {
		const state = makeState({ introspectionApplyMode: 'auto-apply' });
		const { trading } = fixtureTrading();
		const before = await runIntrospection({ state, trading, now: NOW, forceSimulation: true });
		expect(before.state.activePlaybookVersion).toBe(2);
		const reset = resetAgentStateForAccountReset(before.state, NOW + 5000);
		expect(reset.activePlaybookVersion).toBe(1);
		expect(reset.playbooks).toHaveLength(1);
		expect(reset.playbooks[0]?.version).toBe(1);
		expect(reset.introspections).toEqual([]);
		expect(reset.lastIntrospectionAt).toBeNull();

		// A fresh trading history after the reset: next introspection covers all history again.
		const freshTrading = addClosed(makeTrading(NOW + 6000), {
			mint: 'MintR555555555555555555555555555555555555555',
			openAt: NOW + 7000,
			closeAt: NOW + 8000,
			entry: 1,
			exit: 1.15,
			actor: 'agent',
			origin: 'hunter',
			rating: { stars: 4, comment: 'Good execution after reset' }
		}).trading;
		const after = await runIntrospection({
			state: { ...reset, introspectionApplyMode: 'review-and-approve' },
			trading: freshTrading,
			now: NOW + 9000,
			forceSimulation: true
		});
		expect(after.ok).toBe(true);
		expect(after.report?.from).toBe(0);
		expect(after.report?.to).toBe(NOW + 9000);
		expect(after.report?.summary.positionsReviewed).toBe(1);
		expect(after.report?.proposedPlaybookVersion).toBe(2);
		const approved = approveIntrospectionReport(after.state, after.report!.id, NOW + 9500);
		expect(approved.ok).toBe(true);
		expect(after.state.activePlaybookVersion).toBe(2);
		expect(rollbackPlaybook(after.state, 1).ok).toBe(true);
		expect(after.state.activePlaybookVersion).toBe(1);
	});

	test('a live Coach answer is used only when it is valid JSON, and retries once', async () => {
		const state = makeState();
		const { trading } = fixtureTrading();
		const invalid = await runIntrospection({
			state,
			trading,
			now: NOW,
			llm: async () => ({
				ok: true,
				content: JSON.stringify({ summary: 'Done' }), // missing required arrays
				modelUsed: 'mock/coach',
				tokens: 100,
				estimatedCostUsd: 0.01
			})
		});
		expect(invalid.ok).toBe(false);
		expect(invalid.code).toBe('NO_RESULT');
		expect(invalid.usage.calls).toBe(2);
		expect(invalid.state.lastIntrospectionAt).toBeNull();
		expect(invalid.state.introspections).toHaveLength(0);

		let calls = 0;
		const live = await runIntrospection({
			state,
			trading,
			now: NOW,
			onUsage: () => undefined,
			llm: async () => {
				calls += 1;
				return {
					ok: true,
					content: JSON.stringify({
						summary: 'Coach summary citing ratings.',
						agentCalibration: [{ agent: 'supervisor', label: 'Supervisor', note: 'Calibrated.' }],
						ratingInsights: [],
						playbookUpdates: []
					}),
					modelUsed: 'mock/coach',
					tokens: 100,
					estimatedCostUsd: 0.01
				};
			}
		});
		expect(calls).toBe(1);
		expect(live.ok).toBe(true);
		expect(live.report?.source).toBe('live');
		expect(live.report?.model).toBe('mock/coach');
		expect(live.report?.narrative).toBe('Coach summary citing ratings.');
		expect(live.report?.summary.positionsReviewed).toBe(3);
		expect(live.report?.ratingInsights).toHaveLength(3); // deterministic insights keep every user rating
		expect(live.report?.ratingInsights[0]?.note).toContain('/5');
		expect(live.state.spendLog[0]?.agent).toBe('coach');
	});
});
