import { describe, expect, test } from 'bun:test';
import type { DebateRun } from '../agent/types.ts';
import {
	createFreshTradingState,
	executeMarketOrder,
	fillLimitOrder,
	findOpenPositionByMint,
	placeLimitOrder
} from './engine.ts';
import {
	debateRunToAgentDecisionSummary,
	debateRunToPositionDecision
} from './legacy.ts';

const A = 'MintA1111111111111111111111111111111111111111';

function debateRun(): DebateRun {
	return {
		runId: 'deb-1000-SOL',
		symbol: 'SOL',
		priceAtRun: 100,
		timestamp: 1_000,
		playbookVersion: 2,
		trigger: {
			source: 'daily-scan',
			detail: 'Daily Scanner found a breakout in SOL'
		},
		executionMode: 'auto-paper',
		decision: {
			action: 'BUY',
			confidence: 78,
			allocationPct: 5,
			slippagePct: 0.5,
			stopLossPct: 3.5,
			takeProfitPct: 8,
			reasoning: 'Momentum and volume support a small entry.',
			riskVeto: false
		},
		guardrails: {
			passed: true,
			blockedReasons: [],
			checks: [{ label: 'Confidence >= 70', ok: true, detail: 'Score 78/100' }]
		},
		transcript: [
			{
				module: 'technical_analyst',
				label: 'Technical Analyst',
				model: 'model-a',
				stance: 'BULLISH',
				round: 1,
				summary: 'Price is above VWAP with rising volume.',
				keyPoints: ['Volume 2x average']
			},
			{
				module: 'token_risk',
				label: 'Token Risk Scanner',
				model: 'model-a',
				stance: 'NEUTRAL',
				round: 1,
				summary: 'Liquidity is healthy.',
				keyPoints: ['Pool $2M']
			},
			{
				module: 'debate_bull',
				label: 'Bull Advocate',
				model: 'model-b',
				stance: 'BULLISH',
				round: 2,
				summary: 'Risk-reward is attractive.',
				keyPoints: ['Upside target +8%']
			},
			{
				module: 'debate_bear',
				label: 'Bear / Risk Officer',
				model: 'model-c',
				stance: 'BEARISH',
				round: 2,
				summary: 'A pullback could hit the stop quickly.',
				keyPoints: ['Volatility is high']
			},
			{
				module: 'trading_chair',
				label: 'Trading Chair',
				model: 'model-d',
				stance: 'BUY',
				round: 3,
				summary: 'Momentum and volume support a small entry.',
				keyPoints: ['Confidence: 78/100']
			}
		],
		usage: { totalTokens: 2_000, estimatedCostUsd: 0.02 },
		executionStatus: 'pending',
		source: 'live'
	};
}

describe('legacy debate bridge', () => {
	test('maps the chair to the decision and the other messages to contributions', () => {
		const run = debateRun();
		const summary = debateRunToAgentDecisionSummary(run, 'entry');
		expect(summary.decisionId).toBe(run.runId);
		expect(summary.decisionMaker).toBe('trading_chair');
		expect(summary.kind).toBe('entry');
		expect(summary.action).toBe('BUY');
		expect(summary.confidence).toBe(78);
		expect(summary.allocationPct).toBe(5);
		expect(summary.validated).toBe(true);
		expect(summary.blockedReasons).toEqual([]);
		expect(summary.playbookVersion).toBe(2);
		expect(summary.trigger).toBe('Daily Scanner found a breakout in SOL');
		expect(summary.reasoning).toBe('Momentum and volume support a small entry.');
		expect(summary.contributions.map((contribution) => contribution.agent)).toEqual([
			'technical_analyst',
			'token_risk',
			'debate_bull',
			'debate_bear'
		]);
		expect(summary.contributions.find((item) => item.agent === 'debate_bull')).toMatchObject({
			role: 'Bull Advocate',
			stance: 'support',
			summary: 'Risk-reward is attractive.'
		});
		expect(summary.contributions.find((item) => item.agent === 'debate_bear')).toMatchObject({
			role: 'Bear / Risk Officer',
			stance: 'against',
			summary: 'A pullback could hit the stop quickly.'
		});
		expect(summary.contributions.find((item) => item.agent === 'technical_analyst')?.stance).toBe(
			'support'
		);
		expect(summary.contributions.find((item) => item.agent === 'token_risk')?.stance).toBe(
			'neutral'
		);
		expect(summary.contributions.some((item) => item.agent === 'trading_chair')).toBe(false);
	});

	test('the PositionDecision carries the decision and both Bull/Bear contributions into the engine', () => {
		const run = debateRun();
		const decision = debateRunToPositionDecision(run, 'entry', 1_500);
		expect(decision.kind).toBe('agent');
		expect(decision.decisionId).toBe(run.runId);
		expect(decision.capturedAt).toBe(1_500);
		expect(decision.agent?.contributions.map((item) => item.agent)).toContain('debate_bull');
		expect(decision.agent?.contributions.map((item) => item.agent)).toContain('debate_bear');

		const result = executeMarketOrder(createFreshTradingState({ now: 1_000 }), {
			mint: A,
			symbol: 'SOL',
			side: 'buy',
			inputAmount: 500,
			price: 100,
			slippagePct: run.decision.slippagePct,
			priority: 'fast',
			solPrice: 100,
			decision,
			actor: 'agent',
			now: 1_500,
			fillId: 'fill-agent',
			txSignature: 'sig-agent'
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const position = findOpenPositionByMint(result.state, A)!;
		expect(position.openedBy).toBe('agent');
		expect(position.openDecision.kind).toBe('agent');
		expect(position.openDecision.decisionId).toBe('deb-1000-SOL');
		expect(position.openDecision.agent?.decisionMaker).toBe('trading_chair');
		expect(position.openDecision.agent?.contributions).toHaveLength(4);
		expect(position.openDecision.agent?.contributions.find((c) => c.agent === 'debate_bull')?.stance).toBe(
			'support'
		);
		expect(position.openDecision.agent?.contributions.find((c) => c.agent === 'debate_bear')?.stance).toBe(
			'against'
		);
		expect(position.fills[0].actor).toBe('agent');
		expect(position.fills[0].decision.kind).toBe('agent');
		expect(position.fills[0].decision.decisionId).toBe('deb-1000-SOL');
	});

	test('a limit order placed after a debate carries the decision record to the filled position', () => {
		const run = debateRun();
		const decision = debateRunToPositionDecision(run, 'entry', 1_600, 'Limit buy after the debate');
		const placed = placeLimitOrder(createFreshTradingState({ now: 1_000 }), {
			mint: A,
			symbol: 'SOL',
			side: 'buy',
			triggerPrice: 90,
			amount: 450,
			slippagePct: 0.5,
			decision,
			now: 1_600,
			orderId: 'ord-debate'
		});
		expect(placed.ok).toBe(true);
		if (!placed.ok) return;
		const filled = fillLimitOrder(placed.state, 'ord-debate', { now: 2_000, prices: { [A]: 88 } });
		expect(filled.ok).toBe(true);
		if (!filled.ok) return;
		const position = findOpenPositionByMint(filled.state, A)!;
		expect(position.openedBy).toBe('system');
		expect(position.openDecision.kind).toBe('agent');
		expect(position.openDecision.note).toBe('Limit buy after the debate');
		expect(position.openDecision.decisionId).toBe('deb-1000-SOL');
		expect(position.openDecision.agent?.contributions.map((item) => item.agent)).toContain(
			'debate_bull'
		);
		expect(position.openDecision.agent?.contributions.map((item) => item.agent)).toContain(
			'debate_bear'
		);
		expect(filled.fill.actor).toBe('system');
		expect(filled.fill.orderType).toBe('limit');
		expect(filled.fill.decision.kind).toBe('agent');
	});

	test('long legacy reasoning and summaries are compacted', () => {
		const run = debateRun();
		run.decision.reasoning = 'word '.repeat(500);
		run.transcript[2].summary = 'bullish '.repeat(400);
		const summary = debateRunToAgentDecisionSummary(run, 'entry');
		expect(summary.reasoning.length).toBeLessThanOrEqual(1000);
		expect(summary.contributions.find((item) => item.agent === 'debate_bull')?.summary.length).toBeLessThanOrEqual(
			420
		);
	});
});
