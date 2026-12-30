import { describe, expect, test } from 'bun:test';
import { deposit, withdraw } from './engine.ts';
import {
	buildEquitySeries,
	computeEquityUsdc,
	computePortfolioMetrics,
	lockedUsdc,
	netDepositsAt,
	priceForMint,
	totalNetDeposits
} from './metrics.ts';
import type { Position, TradingStateV2 } from './types.ts';

const A = 'MintA1111111111111111111111111111111111111111';
const B = 'MintB2222222222222222222222222222222222222222';
const C = 'MintC3333333333333333333333333333333333333333';
const D = 'MintD4444444444444444444444444444444444444444';
const HOUR = 3_600_000;
const DAY = 86_400_000;

function basePosition(partial: Partial<Position> & Pick<Position, 'id' | 'mint' | 'symbol' | 'status'>): Position {
	return {
		openedAt: 1_000,
		closedAt: null,
		fills: [],
		remainingAmount: 0,
		avgEntry: 0,
		costBasis: 0,
		investedUsdc: 0,
		returnedUsdc: 0,
		feesUsdc: 0,
		realizedPnlUsd: 0,
		openedBy: 'user',
		openDecision: { kind: 'none', capturedAt: 1_000 },
		...partial
	};
}

function fixture(): TradingStateV2 {
	return {
		schemaVersion: 2,
		usdcBalance: 5_000,
		openOrders: [
			{
				id: 'order-1',
				mint: B,
				symbol: 'TKB',
				side: 'buy',
				triggerPrice: 1,
				tokenAmount: 500,
				usdcValue: 500,
				createdAt: 1_500,
				slippagePct: 0.5
			}
		],
		positions: [
			basePosition({
				id: 'pos-open',
				mint: A,
				symbol: 'TKA',
				status: 'open',
				openedAt: 1_000,
				remainingAmount: 10,
				avgEntry: 100,
				costBasis: 1_000,
				investedUsdc: 1_000
			}),
			basePosition({
				id: 'pos-win',
				mint: B,
				symbol: 'TKB',
				status: 'closed',
				openedAt: 2_000,
				closedAt: 3_000,
				realizedPnlUsd: 300,
				rating: { stars: 5, comment: 'great', ratedAt: 3_100, updatedAt: 3_100 },
				closeDecision: { kind: 'agent', capturedAt: 3_000 }
			}),
			basePosition({
				id: 'pos-loss',
				mint: C,
				symbol: 'TKC',
				status: 'closed',
				openedAt: 2_100,
				closedAt: 4_000,
				realizedPnlUsd: -100,
				rating: { stars: 3, comment: 'bad entry', ratedAt: 4_100, updatedAt: 4_100 },
				closeDecision: { kind: 'agent', capturedAt: 4_000 }
			}),
			basePosition({
				id: 'pos-small-win',
				mint: D,
				symbol: 'TKD',
				status: 'closed',
				openedAt: 2_200,
				closedAt: 5_000,
				realizedPnlUsd: 50,
				closeDecision: { kind: 'user', capturedAt: 5_000 }
			})
		],
		cashMoves: [
			{ id: 'cash-1', type: 'deposit', amountUsdc: 10_000, balanceAfter: 10_000, timestamp: 500 },
			{ id: 'cash-2', type: 'withdraw', amountUsdc: 1_000, balanceAfter: 9_000, timestamp: 2_500 }
		],
		orderEvents: [],
		equityHistory: [
			{ t: 1_000, equity: 10_000, performance: 0 },
			{ t: 2_000, equity: 11_000, performance: 2_000 },
			{ t: 3_000, equity: 9_500, performance: 500 }
		],
		favorites: [A],
		selectedMint: A,
		timeframe: '15m'
	};
}

describe('portfolio metrics', () => {
	test('matches manual calculations for equity, deposits, performance, win rate, profit factor and rating', () => {
		const state = fixture();
		const prices = { [A]: 120 };
		expect(lockedUsdc(state)).toBe(500);
		expect(computeEquityUsdc(state, prices)).toBe(6_700);

		const metrics = computePortfolioMetrics(state, prices);
		expect(metrics.totalEquityUsdc).toBe(6_700);
		expect(metrics.availableUsdc).toBe(5_000);
		expect(metrics.lockedUsdc).toBe(500);
		expect(metrics.openPositionsValue).toBe(1_200);
		expect(metrics.openPositionsCostBasis).toBe(1_000);
		expect(metrics.unrealizedPnl).toBe(200);
		expect(metrics.realizedPnl).toBe(250);
		expect(metrics.netDeposits).toBe(9_000);
		expect(metrics.netPerformance).toBe(-2_300);
		expect(metrics.netPnl).toBe(-2_300);
		expect(metrics.returnPct).toBeCloseTo((-2_300 / 9_000) * 100, 9);
		expect(metrics.closedPositionsCount).toBe(3);
		expect(metrics.winningPositionsCount).toBe(2);
		expect(metrics.losingPositionsCount).toBe(1);
		expect(metrics.winRate).toBeCloseTo(2 / 3, 9);
		expect(metrics.winRatePct).toBeCloseTo((2 / 3) * 100, 9);
		expect(metrics.profitFactor).toBeCloseTo(3.5, 9);
		expect(metrics.ratedPositionsCount).toBe(2);
		expect(metrics.averageRating).toBe(4);
		expect(metrics.bestPosition).toEqual({ positionId: 'pos-win', symbol: 'TKB', realizedPnlUsd: 300 });
		expect(metrics.worstPosition).toEqual({ positionId: 'pos-loss', symbol: 'TKC', realizedPnlUsd: -100 });
	});

	test('return and win rate are null without data; profit factor is null without losing positions', () => {
		const state: TradingStateV2 = {
			schemaVersion: 2,
			usdcBalance: 0,
			openOrders: [],
			positions: [
				basePosition({
					id: 'win',
					mint: A,
					symbol: 'TKA',
					status: 'closed',
					openedAt: 1,
					closedAt: 2,
					realizedPnlUsd: 100
				})
			],
			cashMoves: [],
			orderEvents: [],
			equityHistory: [],
			favorites: [],
			selectedMint: A,
			timeframe: '15m'
		};
		const metrics = computePortfolioMetrics(state, {});
		expect(metrics.netDeposits).toBe(0);
		expect(metrics.returnPct).toBeNull();
		expect(metrics.profitFactor).toBeNull();
		expect(metrics.winRate).toBe(1);
		expect(metrics.averageRating).toBeNull();

		const empty = computePortfolioMetrics({ ...state, positions: [] }, {});
		expect(empty.winRate).toBeNull();
		expect(empty.winRatePct).toBeNull();
		expect(empty.averageRating).toBeNull();
	});

	test('net deposits at a point in time ignore later movements', () => {
		const state = fixture();
		expect(netDepositsAt(state, 499)).toBe(0);
		expect(netDepositsAt(state, 500)).toBe(10_000);
		expect(netDepositsAt(state, 2_500)).toBe(9_000);
		expect(totalNetDeposits(state)).toBe(9_000);
	});

	test('a deposit or withdrawal never changes net performance', () => {
		const state = fixture();
		const prices = { [A]: 120 };
		const before = computePortfolioMetrics(state, prices);

		const deposited = deposit(state, { amountUsdc: 5_000, prices, now: 6_000 });
		expect(deposited.ok).toBe(true);
		if (!deposited.ok) return;
		const afterDeposit = computePortfolioMetrics(deposited.state, prices);
		expect(afterDeposit.totalEquityUsdc).toBeCloseTo(before.totalEquityUsdc + 5_000, 6);
		expect(afterDeposit.netDeposits).toBeCloseTo(before.netDeposits + 5_000, 6);
		expect(afterDeposit.netPerformance).toBeCloseTo(before.netPerformance, 6);
		expect(afterDeposit.returnPct).not.toBeCloseTo(before.returnPct ?? 0, 6);
		const lastPoint = deposited.state.equityHistory.at(-1);
		expect(lastPoint?.performance).toBeCloseTo(before.netPerformance, 6);

		const withdrawn = withdraw(deposited.state, { amountUsdc: 1_500, prices, now: 7_000 });
		expect(withdrawn.ok).toBe(true);
		if (!withdrawn.ok) return;
		const afterWithdraw = computePortfolioMetrics(withdrawn.state, prices);
		expect(afterWithdraw.totalEquityUsdc).toBeCloseTo(before.totalEquityUsdc + 3_500, 6);
		expect(afterWithdraw.netDeposits).toBeCloseTo(before.netDeposits + 3_500, 6);
		expect(afterWithdraw.netPerformance).toBeCloseTo(before.netPerformance, 6);
	});
});

describe('equity series', () => {
	test('filters points and cash markers by range and sorts them by time', () => {
		const state = fixture();
		const now = 10 * DAY;
		state.equityHistory = [
			{ t: now - 40 * DAY, equity: 10_000, performance: 0 },
			{ t: now - 8 * DAY, equity: 10_100, performance: 100 },
			{ t: now - 2 * DAY, equity: 10_200, performance: 200 },
			{ t: now - 2 * HOUR, equity: 10_300, performance: 300 }
		];
		state.cashMoves = [
			{ id: 'old', type: 'deposit', amountUsdc: 10_000, balanceAfter: 10_000, timestamp: now - 45 * DAY },
			{ id: 'week', type: 'withdraw', amountUsdc: 100, balanceAfter: 9_900, timestamp: now - 3 * DAY },
			{ id: 'today', type: 'deposit', amountUsdc: 250, balanceAfter: 10_150, timestamp: now - HOUR }
		];

		const all = buildEquitySeries(state, { range: 'all', now });
		expect(all.points).toHaveLength(4);
		expect(all.markers.map((marker) => marker.id)).toEqual(['old', 'week', 'today']);

		const month = buildEquitySeries(state, { range: '30d', now });
		expect(month.points.map((point) => point.equity)).toEqual([10_100, 10_200, 10_300]);
		expect(month.markers.map((marker) => marker.id)).toEqual(['week', 'today']);

		const week = buildEquitySeries(state, { range: '7d', now });
		expect(week.points.map((point) => point.equity)).toEqual([10_200, 10_300]);
		expect(week.markers.map((marker) => marker.id)).toEqual(['week', 'today']);

		const day = buildEquitySeries(state, { range: '24h', now });
		expect(day.points.map((point) => point.equity)).toEqual([10_300]);
		expect(day.markers.map((marker) => marker.id)).toEqual(['today']);
	});

	test('price lookup supports a Map and falls back for missing or invalid prices', () => {
		expect(priceForMint(new Map([[A, 12]]), A, 1)).toBe(12);
		expect(priceForMint({ [A]: 0 }, A, 7)).toBe(7);
		expect(priceForMint(undefined, A, 3)).toBe(3);
	});
});
