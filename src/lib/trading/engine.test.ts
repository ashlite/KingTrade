import { describe, expect, test } from 'bun:test';
import { INITIAL_TOKENS } from '../tokens.ts';
import {
	CASH_MOVES_CAP,
	CLOSED_POSITIONS_CAP,
	DEFAULT_FAVORITE_MINTS,
	DEFAULT_SOL_MINT,
	EQUITY_HISTORY_CAP,
	MAX_CASH_MOVE_USDC,
	ORDER_EVENTS_CAP,
	SWAP_FEE_RATE,
	availableTokenAmount,
	cancelLimitOrder,
	createFreshTradingState,
	deposit,
	derivedTrades,
	derivedTransactions,
	executeMarketOrder,
	fillLimitOrder,
	fillTriggeredLimitOrders,
	findOpenPositionByMint,
	getClosedPositions,
	getOpenPositions,
	lossStreak,
	placeLimitOrder,
	pruneCashMoves,
	pruneClosedPositions,
	pruneEquityHistory,
	pruneOrderEvents,
	ratePosition,
	recordEquityPoint,
	resetAccount,
	setPositionNote,
	setTeamWatch,
	withdraw,
	type MarketOrderResult
} from './engine.ts';
import { computeEquityUsdc, computePortfolioMetrics, lockedUsdc } from './metrics.ts';
import type {
	CashMovement,
	EquityPoint,
	OrderEvent,
	Position,
	PositionDecision,
	TradingStateV2
} from './types.ts';

const A = 'MintA1111111111111111111111111111111111111111';
const B = 'MintB2222222222222222222222222222222222222222';
const C = 'MintC3333333333333333333333333333333333333333';
const D = 'MintD4444444444444444444444444444444444444444';

function fresh(now = 1_000): TradingStateV2 {
	return createFreshTradingState({ now });
}

function buy(
	state: TradingStateV2,
	mint: string,
	usdc: number,
	price: number,
	now: number,
	options: {
		symbol?: string;
		decision?: PositionDecision;
		slippagePct?: number;
		solPrice?: number;
		priority?: 'normal' | 'fast' | 'turbo';
		prices?: Record<string, number>;
	} = {}
) {
	const result = executeMarketOrder(state, {
		mint,
		symbol: options.symbol ?? 'TKA',
		side: 'buy',
		inputAmount: usdc,
		price,
		slippagePct: options.slippagePct ?? 0,
		priority: options.priority ?? 'normal',
		solPrice: options.solPrice ?? 0,
		decision: options.decision,
		prices: options.prices ?? { [mint]: price },
		now,
		fillId: `fill-${now}`,
		txSignature: `sig-${now}`
	});
	if (!result.ok) throw new Error(`buy failed: ${result.code}`);
	return result;
}

function sell(
	state: TradingStateV2,
	mint: string,
	qty: number,
	price: number,
	now: number,
	options: {
		symbol?: string;
		decision?: PositionDecision;
		slippagePct?: number;
		solPrice?: number;
		priority?: 'normal' | 'fast' | 'turbo';
		prices?: Record<string, number>;
	} = {}
) {
	const result = executeMarketOrder(state, {
		mint,
		symbol: options.symbol ?? 'TKA',
		side: 'sell',
		inputAmount: qty,
		price,
		slippagePct: options.slippagePct ?? 0,
		priority: options.priority ?? 'normal',
		solPrice: options.solPrice ?? 0,
		decision: options.decision,
		prices: options.prices ?? { [mint]: price },
		now,
		fillId: `fill-${now}`,
		txSignature: `sig-${now}`
	});
	if (!result.ok) throw new Error(`sell failed: ${result.code}`);
	return result;
}

describe('fresh account', () => {
	test('starts with 10,000 USDC recorded as an initial deposit and no positions', () => {
		const state = fresh(100);
		expect(state.schemaVersion).toBe(2);
		expect(state.usdcBalance).toBe(10_000);
		expect(state.positions).toEqual([]);
		expect(state.openOrders).toEqual([]);
		expect(state.orderEvents).toEqual([]);
		expect(state.equityHistory).toEqual([]);
		expect(state.cashMoves).toHaveLength(1);
		expect(state.cashMoves[0]).toMatchObject({
			type: 'deposit',
			amountUsdc: 10_000,
			balanceAfter: 10_000
		});
		expect(state.favorites).toEqual(DEFAULT_FAVORITE_MINTS);
		expect(state.selectedMint).toBe(DEFAULT_SOL_MINT);
		expect(state.timeframe).toBe('15m');
	});
});

describe('market orders and average entry', () => {
	test('average entry uses the weighted cost including fees and stays one open position', () => {
		const first = buy(fresh(), A, 1_000, 1, 1_000, {
			decision: { kind: 'user', note: 'first entry', capturedAt: 1_000 }
		});
		expect(first.ok).toBe(true);
		const firstPosition = first.position;
		expect(firstPosition.status).toBe('open');
		expect(firstPosition.id.startsWith('pos-')).toBe(true);
		expect(firstPosition.remainingAmount).toBeCloseTo(999, 6);
		expect(firstPosition.avgEntry).toBeCloseTo(1000 / 999, 9);
		expect(firstPosition.costBasis).toBeCloseTo(1_000, 6);
		expect(firstPosition.investedUsdc).toBeCloseTo(1_000, 6);
		expect(firstPosition.feesUsdc).toBeCloseTo(1, 6);
		expect(first.state.usdcBalance).toBeCloseTo(9_000, 6);
		expect(firstPosition.openDecision.note).toBe('first entry');
		expect(first.fill.actor).toBe('user');
		expect(first.fill.orderType).toBe('market');

		const second = buy(first.state, A, 500, 2, 2_000, {
			decision: { kind: 'user', note: 'add', capturedAt: 2_000 }
		});
		const position = second.position;
		const received = (500 - 500 * SWAP_FEE_RATE) / 2;
		const totalQty = 999 + received;
		expect(position.id).toBe(firstPosition.id);
		expect(position.remainingAmount).toBeCloseTo(totalQty, 6);
		expect(position.costBasis).toBeCloseTo(1_500, 6);
		expect(position.avgEntry).toBeCloseTo(1500 / totalQty, 9);
		expect(position.investedUsdc).toBeCloseTo(1_500, 6);
		expect(position.feesUsdc).toBeCloseTo(1.5, 6);
		expect(position.fills).toHaveLength(2);
		expect(position.fills[1].decision.note).toBe('add');
		expect(position.openDecision.note).toBe('first entry');
		expect(second.state.positions.filter((item) => item.status === 'open')).toHaveLength(1);
		expect(second.state.positions).toHaveLength(1);
		expect(second.state.usdcBalance).toBeCloseTo(8_500, 6);
	});

	test('slippage and priority fees change execution price and total fees', () => {
		const result = executeMarketOrder(fresh(), {
			mint: A,
			symbol: 'TKA',
			side: 'buy',
			inputAmount: 1_000,
			price: 2,
			slippagePct: 1,
			priority: 'fast',
			solPrice: 100,
			prices: { [A]: 2 },
			now: 1_000,
			fillId: 'fill-slip',
			txSignature: 'sig-slip'
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		// 1% * 0.12 = 0.12% price impact
		expect(result.fill.price).toBeCloseTo(2 * 1.0012, 10);
		// swap fee 0.10% + priority fee 0.0005 SOL * $100 = $0.05
		expect(result.fill.feeUsdc).toBeCloseTo(1 + 0.05, 8);
		expect(result.position.avgEntry).toBeCloseTo(1000 / result.fill.tokenAmount, 9);
	});

	test('rejects invalid amounts, prices and insufficient USDC', () => {
		const state = fresh();
		const zero = executeMarketOrder(state, {
			mint: A,
			symbol: 'TKA',
			side: 'buy',
			inputAmount: 0,
			price: 1,
			slippagePct: 0,
			priority: 'normal',
			solPrice: 0
		});
		expect(zero.ok).toBe(false);
		if (!zero.ok) expect(zero.code).toBe('INVALID_AMOUNT');

		const badPrice = executeMarketOrder(state, {
			mint: A,
			symbol: 'TKA',
			side: 'buy',
			inputAmount: 100,
			price: 0,
			slippagePct: 0,
			priority: 'normal',
			solPrice: 0
		});
		expect(badPrice.ok).toBe(false);
		if (!badPrice.ok) expect(badPrice.code).toBe('INVALID_PRICE');

		const tooLarge = executeMarketOrder(state, {
			mint: A,
			symbol: 'TKA',
			side: 'buy',
			inputAmount: 10_001,
			price: 1,
			slippagePct: 0,
			priority: 'normal',
			solPrice: 0
		});
		expect(tooLarge.ok).toBe(false);
		if (!tooLarge.ok) expect(tooLarge.code).toBe('INSUFFICIENT_USDC');
	});
});

describe('partial close, full close and reopening', () => {
	test('partial close keeps the average entry and records realized PnL; full close closes the position', () => {
		const opened = buy(fresh(), A, 1_000, 1, 1_000);
		const avgEntry = 1000 / 999;

		const partial = sell(opened.state, A, 400, 1.5, 2_000, {
			decision: { kind: 'user', note: 'take some profit', capturedAt: 2_000 }
		});
		expect(partial.ok).toBe(true);
		expect(partial.closed).toBe(false);
		const partialPosition = partial.position;
		const expectedNet1 = 600 - 600 * SWAP_FEE_RATE;
		const expectedRealized1 = expectedNet1 - 400 * avgEntry;
		expect(partialPosition.status).toBe('open');
		expect(partialPosition.remainingAmount).toBeCloseTo(599, 6);
		expect(partialPosition.avgEntry).toBeCloseTo(avgEntry, 9);
		expect(partialPosition.costBasis).toBeCloseTo(599 * avgEntry, 6);
		expect(partial.fill.realizedPnl).toBeCloseTo(expectedRealized1, 6);
		expect(partialPosition.realizedPnlUsd).toBeCloseTo(expectedRealized1, 6);
		expect(partialPosition.returnedUsdc).toBeCloseTo(expectedNet1, 6);
		expect(partialPosition.closeDecision).toBeUndefined();
		expect(partial.state.usdcBalance).toBeCloseTo(9_000 + expectedNet1, 6);
		expect(partialPosition.fills).toHaveLength(2);

		const closed = sell(partial.state, A, 599, 1.5, 3_000, {
			decision: { kind: 'user', note: 'close the rest', capturedAt: 3_000 }
		});
		const closedPosition = closed.position;
		const expectedNet2 = 599 * 1.5 - 599 * 1.5 * SWAP_FEE_RATE;
		const totalReturned = expectedNet1 + expectedNet2;
		expect(closed.closed).toBe(true);
		expect(closedPosition.status).toBe('closed');
		expect(closedPosition.remainingAmount).toBe(0);
		expect(closedPosition.avgEntry).toBe(0);
		expect(closedPosition.costBasis).toBe(0);
		expect(closedPosition.closedAt).toBe(3_000);
		expect(closedPosition.closeDecision?.note).toBe('close the rest');
		expect(closedPosition.realizedPnlUsd).toBeCloseTo(totalReturned - 1_000, 6);
		expect(closed.state.usdcBalance).toBeCloseTo(9_000 + totalReturned, 6);
		expect(getOpenPositions(closed.state)).toHaveLength(0);
		expect(getClosedPositions(closed.state)).toHaveLength(1);

		// Selling again fails, and buying the same token opens a brand-new position.
		const sellAgain = executeMarketOrder(closed.state, {
			mint: A,
			symbol: 'TKA',
			side: 'sell',
			inputAmount: 1,
			price: 1.5,
			slippagePct: 0,
			priority: 'normal',
			solPrice: 0
		});
		expect(sellAgain.ok).toBe(false);
		if (!sellAgain.ok) expect(sellAgain.code).toBe('POSITION_NOT_FOUND');

		const reopened = buy(closed.state, A, 200, 1, 4_000);
		expect(reopened.position.id).not.toBe(closedPosition.id);
		expect(reopened.position.status).toBe('open');
		expect(reopened.state.positions).toHaveLength(2);
		expect(reopened.state.positions.find((p) => p.id === closedPosition.id)?.status).toBe('closed');
	});

	test('rejects selling more than the position', () => {
		const opened = buy(fresh(), A, 100, 1, 1_000);
		const tooMuch = executeMarketOrder(opened.state, {
			mint: A,
			symbol: 'TKA',
			side: 'sell',
			inputAmount: 1_000,
			price: 1,
			slippagePct: 0,
			priority: 'normal',
			solPrice: 0
		});
		expect(tooMuch.ok).toBe(false);
		if (!tooMuch.ok) expect(tooMuch.code).toBe('INSUFFICIENT_TOKEN');
	});
});

describe('two tokens with the same symbol', () => {
	test('stay separate for buying, adding, selling and closing', () => {
		const first = buy(fresh(), A, 100, 1, 1_000, { symbol: 'DUP' });
		const second = buy(first.state, B, 200, 2, 1_100, { symbol: 'DUP' });
		expect(second.position.id).not.toBe(first.position.id);
		expect(second.state.positions).toHaveLength(2);
		expect(findOpenPositionByMint(second.state, A)?.remainingAmount).toBeCloseTo(99.9, 6);
		expect(findOpenPositionByMint(second.state, B)?.remainingAmount).toBeCloseTo(99.9, 6);

		const third = buy(second.state, A, 50, 1.2, 1_200, { symbol: 'DUP' });
		expect(third.position.id).toBe(first.position.id);
		expect(third.position.remainingAmount).toBeGreaterThan(99.9);
		expect(findOpenPositionByMint(third.state, B)?.remainingAmount).toBeCloseTo(99.9, 6);

		const closedA = sell(third.state, A, availableTokenAmount(third.state, A), 1.5, 1_300, {
			symbol: 'DUP',
			decision: { kind: 'user', note: 'close A', capturedAt: 1_300 }
		});
		expect(closedA.closed).toBe(true);
		expect(findOpenPositionByMint(closedA.state, A)).toBeUndefined();
		expect(findOpenPositionByMint(closedA.state, B)?.remainingAmount).toBeCloseTo(99.9, 6);
		expect(getOpenPositions(closedA.state)).toHaveLength(1);
		expect(closedA.state.positions.filter((p) => p.symbol === 'DUP')).toHaveLength(2);
	});
});

describe('limit orders', () => {
	test('buy limit reserves USDC, only fills when triggered and records the order events', () => {
		const placed = placeLimitOrder(fresh(), {
			mint: A,
			symbol: 'TKA',
			side: 'buy',
			triggerPrice: 0.5,
			amount: 500,
			slippagePct: 0.5,
			now: 1_000,
			orderId: 'order-1'
		});
		expect(placed.ok).toBe(true);
		if (!placed.ok) return;
		expect(placed.state.usdcBalance).toBe(9_500);
		expect(lockedUsdc(placed.state)).toBe(500);
		expect(placed.state.openOrders).toHaveLength(1);
		expect(placed.state.openOrders[0].mint).toBe(A);
		expect(placed.state.openOrders[0].tokenAmount).toBe(1_000);
		expect(placed.state.orderEvents).toHaveLength(1);
		expect(placed.state.orderEvents[0]).toMatchObject({
			orderId: 'order-1',
			type: 'placed',
			side: 'buy',
			mint: A
		});

		const notTriggered = fillTriggeredLimitOrders(placed.state, { [A]: 0.6 }, { now: 1_100 });
		expect(notTriggered.filled).toHaveLength(0);
		expect(notTriggered.state).toEqual(placed.state);

		const triggered = fillTriggeredLimitOrders(placed.state, { [A]: 0.45 }, { now: 1_200 });
		expect(triggered.filled).toHaveLength(1);
		expect(triggered.filledOrderIds).toEqual(['order-1']);
		expect(triggered.state.openOrders).toHaveLength(0);
		expect(triggered.state.usdcBalance).toBe(9_500);
		const position = findOpenPositionByMint(triggered.state, A);
		expect(position).toBeDefined();
		expect(position?.avgEntry).toBeCloseTo(500 / 999, 9);
		expect(position?.remainingAmount).toBeCloseTo(999, 6);
		const fill = triggered.filled[0];
		expect(fill.price).toBe(0.5);
		expect(fill.orderType).toBe('limit');
		expect(fill.actor).toBe('system');
		expect(fill.usdcValue).toBe(500);
		expect(fill.feeUsdc).toBeCloseTo(0.5, 8);
		expect(fill.decision.kind).toBe('none');
		expect(triggered.state.equityHistory.length).toBe(1);
	});

	test('cancel refunds a buy limit and records a cancelled event', () => {
		const placed = placeLimitOrder(fresh(), {
			mint: A,
			symbol: 'TKA',
			side: 'buy',
			triggerPrice: 1,
			amount: 200,
			slippagePct: 0.5,
			now: 1_000,
			orderId: 'order-cancel'
		});
		if (!placed.ok) throw new Error('place failed');
		expect(placed.state.usdcBalance).toBe(9_800);
		const cancelled = cancelLimitOrder(placed.state, 'order-cancel', { now: 1_100 });
		expect(cancelled.ok).toBe(true);
		if (!cancelled.ok) return;
		expect(cancelled.state.usdcBalance).toBe(10_000);
		expect(cancelled.state.openOrders).toHaveLength(0);
		expect(cancelled.state.orderEvents.map((event) => event.type)).toEqual(['placed', 'cancelled']);
		const missing = cancelLimitOrder(cancelled.state, 'order-cancel');
		expect(missing.ok).toBe(false);
		if (!missing.ok) expect(missing.code).toBe('ORDER_NOT_FOUND');
	});

	test('sell limit reserves tokens without removing them from the position and fills at its trigger', () => {
		const opened = buy(fresh(), A, 1_000, 1, 1_000);
		const state = opened.state;
		const first = placeLimitOrder(state, {
			mint: A,
			symbol: 'TKA',
			side: 'sell',
			triggerPrice: 2,
			amount: 400,
			slippagePct: 0.5,
			now: 1_100,
			orderId: 'sell-1'
		});
		expect(first.ok).toBe(true);
		if (!first.ok) return;
		expect(findOpenPositionByMint(first.state, A)?.remainingAmount).toBeCloseTo(999, 6);
		expect(availableTokenAmount(first.state, A)).toBeCloseTo(599, 6);
		expect(lockedUsdc(first.state)).toBe(0);

		const second = placeLimitOrder(first.state, {
			mint: A,
			symbol: 'TKA',
			side: 'sell',
			triggerPrice: 2.5,
			amount: 500,
			slippagePct: 0.5,
			now: 1_200,
			orderId: 'sell-2'
		});
		expect(second.ok).toBe(true);
		if (!second.ok) return;
		expect(availableTokenAmount(second.state, A)).toBeCloseTo(99, 6);

		const tooMany = placeLimitOrder(second.state, {
			mint: A,
			symbol: 'TKA',
			side: 'sell',
			triggerPrice: 3,
			amount: 700,
			slippagePct: 0.5,
			now: 1_250
		});
		expect(tooMany.ok).toBe(false);
		if (!tooMany.ok) expect(tooMany.code).toBe('INSUFFICIENT_TOKEN');

		const marketSell = executeMarketOrder(second.state, {
			mint: A,
			symbol: 'TKA',
			side: 'sell',
			inputAmount: 100,
			price: 1.5,
			slippagePct: 0,
			priority: 'normal',
			solPrice: 0
		});
		expect(marketSell.ok).toBe(false);
		if (!marketSell.ok) expect(marketSell.code).toBe('INSUFFICIENT_TOKEN');

		const triggered = fillTriggeredLimitOrders(second.state, { [A]: 2.1 }, { now: 1_300 });
		expect(triggered.filled).toHaveLength(1);
		expect(triggered.filledOrderIds).toEqual(['sell-1']);
		expect(triggered.filled[0].price).toBe(2);
		expect(triggered.filled[0].tokenAmount).toBeCloseTo(400, 6);
		expect(triggered.filled[0].actor).toBe('system');
		expect(triggered.filled[0].orderType).toBe('limit');
		expect(triggered.state.openOrders.map((order) => order.id)).toEqual(['sell-2']);
		const position = findOpenPositionByMint(triggered.state, A);
		expect(position?.remainingAmount).toBeCloseTo(599, 6);
		expect(availableTokenAmount(triggered.state, A)).toBeCloseTo(99, 6);
		const expectedNet = 400 * 2 - 400 * 2 * SWAP_FEE_RATE;
		expect(triggered.filled[0].usdcValue).toBeCloseTo(expectedNet, 6);

		const cancelled = cancelLimitOrder(triggered.state, 'sell-2', { now: 1_400 });
		expect(cancelled.ok).toBe(true);
		if (!cancelled.ok) return;
		expect(findOpenPositionByMint(cancelled.state, A)?.remainingAmount).toBeCloseTo(599, 6);
		expect(availableTokenAmount(cancelled.state, A)).toBeCloseTo(599, 6);
		expect(cancelled.state.openOrders).toHaveLength(0);
	});

	test('a buy limit placed with a decision carries that decision to the position', () => {
		const decision: PositionDecision = {
			kind: 'user',
			note: 'buy the dip',
			capturedAt: 1_000
		};
		const placed = placeLimitOrder(fresh(), {
			mint: A,
			symbol: 'TKA',
			side: 'buy',
			triggerPrice: 1,
			amount: 100,
			slippagePct: 0.5,
			decision,
			now: 1_000,
			orderId: 'order-decision'
		});
		if (!placed.ok) throw new Error('place failed');
		const filled = fillLimitOrder(placed.state, 'order-decision', { now: 2_000, prices: { [A]: 0.9 } });
		expect(filled.ok).toBe(true);
		if (!filled.ok) return;
		expect(filled.position.openDecision.note).toBe('buy the dip');
		expect(filled.position.openDecision.kind).toBe('user');
		expect(filled.fill.decision.note).toBe('buy the dip');
		const missing = fillLimitOrder(filled.state, 'order-decision');
		expect(missing.ok).toBe(false);
		if (!missing.ok) expect(missing.code).toBe('ORDER_NOT_FOUND');
	});
});

describe('cash ledger', () => {
	test('deposits and withdrawals change equity and net deposits but never performance', () => {
		const start = fresh(1_000);
		const before = computePortfolioMetrics(start, {});
		expect(before.totalEquityUsdc).toBe(10_000);
		expect(before.netDeposits).toBe(10_000);
		expect(before.netPerformance).toBe(0);

		const deposited = deposit(start, { amountUsdc: 5_000, note: 'top up', prices: {}, now: 2_000 });
		expect(deposited.ok).toBe(true);
		if (!deposited.ok) return;
		const afterDeposit = computePortfolioMetrics(deposited.state, {});
		expect(afterDeposit.totalEquityUsdc).toBe(15_000);
		expect(afterDeposit.netDeposits).toBe(15_000);
		expect(afterDeposit.netPerformance).toBe(before.netPerformance);
		expect(deposited.state.usdcBalance).toBe(15_000);
		expect(deposited.state.cashMoves).toHaveLength(2);
		expect(deposited.movement).toMatchObject({
			type: 'deposit',
			amountUsdc: 5_000,
			balanceAfter: 15_000,
			note: 'top up'
		});
		const lastPoint = deposited.state.equityHistory.at(-1);
		expect(lastPoint).toMatchObject({ equity: 15_000, performance: 0 });
		expect(derivedTransactions(deposited.state).some((row) => row.kind === 'cash' && row.type === 'deposit')).toBe(true);

		const withdrawn = withdraw(deposited.state, { amountUsdc: 2_000, prices: {}, now: 3_000 });
		expect(withdrawn.ok).toBe(true);
		if (!withdrawn.ok) return;
		const afterWithdraw = computePortfolioMetrics(withdrawn.state, {});
		expect(afterWithdraw.totalEquityUsdc).toBe(13_000);
		expect(afterWithdraw.netDeposits).toBe(13_000);
		expect(afterWithdraw.netPerformance).toBe(0);
		expect(withdrawn.movement.type).toBe('withdraw');
		expect(withdrawn.movement.balanceAfter).toBe(13_000);
	});

	test('performance stays unchanged when depositing with an open position', () => {
		const opened = buy(fresh(), A, 1_000, 1, 1_000);
		const prices = { [A]: 1.2 };
		const before = computePortfolioMetrics(opened.state, prices);
		const deposited = deposit(opened.state, { amountUsdc: 4_000, prices, now: 2_000 });
		expect(deposited.ok).toBe(true);
		if (!deposited.ok) return;
		const after = computePortfolioMetrics(deposited.state, prices);
		expect(after.totalEquityUsdc - before.totalEquityUsdc).toBeCloseTo(4_000, 6);
		expect(after.netPerformance).toBeCloseTo(before.netPerformance, 6);
		expect(after.unrealizedPnl).toBeCloseTo(before.unrealizedPnl, 6);
	});

	test('enforces the 10,000 USDC limit and the available balance', () => {
		const limit = MAX_CASH_MOVE_USDC + 1;
		const tooLargeDeposit = deposit(fresh(), { amountUsdc: limit });
		expect(tooLargeDeposit.ok).toBe(false);
		if (!tooLargeDeposit.ok) expect(tooLargeDeposit.code).toBe('CASH_LIMIT_EXCEEDED');

		const tooLargeWithdraw = withdraw(fresh(), { amountUsdc: limit });
		expect(tooLargeWithdraw.ok).toBe(false);
		if (!tooLargeWithdraw.ok) expect(tooLargeWithdraw.code).toBe('CASH_LIMIT_EXCEEDED');

		for (const amount of [0, -1, Number.NaN]) {
			const invalid = deposit(fresh(), { amountUsdc: amount });
			expect(invalid.ok).toBe(false);
			if (!invalid.ok) expect(invalid.code).toBe('INVALID_CASH_AMOUNT');
		}

		const withdrawAll = withdraw(fresh(), { amountUsdc: 10_000 });
		expect(withdrawAll.ok).toBe(true);
		if (!withdrawAll.ok) return;
		expect(withdrawAll.state.usdcBalance).toBe(0);
		const tooMuch = withdraw(withdrawAll.state, { amountUsdc: 1 });
		expect(tooMuch.ok).toBe(false);
		if (!tooMuch.ok) expect(tooMuch.code).toBe('INSUFFICIENT_USDC');
	});
});

describe('ratings, notes and team watch', () => {
	test('only closed positions can be rated and the first rating date is kept', () => {
		const opened = buy(fresh(), A, 1_000, 1, 1_000);
		const positionId = opened.position.id;
		const refused = ratePosition(opened.state, {
			positionId,
			stars: 5,
			comment: 'Great call',
			now: 1_500
		});
		expect(refused.ok).toBe(false);
		if (!refused.ok) expect(refused.code).toBe('POSITION_NOT_CLOSED');

		const closed = sell(opened.state, A, 999, 1.2, 2_000);
		const rated = ratePosition(closed.state, {
			positionId,
			stars: 4,
			comment: 'Good process, small mistake',
			now: 3_000
		});
		expect(rated.ok).toBe(true);
		if (!rated.ok) return;
		expect(rated.position.rating).toEqual({
			stars: 4,
			comment: 'Good process, small mistake',
			ratedAt: 3_000,
			updatedAt: 3_000
		});

		const rerated = ratePosition(rated.state, {
			positionId,
			stars: 5,
			comment: 'Actually great',
			now: 4_000
		});
		expect(rerated.ok).toBe(true);
		if (!rerated.ok) return;
		expect(rerated.position.rating).toEqual({
			stars: 5,
			comment: 'Actually great',
			ratedAt: 3_000,
			updatedAt: 4_000
		});

		const invalidStars = ratePosition(rerated.state, {
			positionId,
			stars: 6 as unknown as 1,
			comment: 'x',
			now: 5_000
		});
		expect(invalidStars.ok).toBe(false);
		if (!invalidStars.ok) expect(invalidStars.code).toBe('INVALID_RATING');

		const invalidComment = ratePosition(rerated.state, {
			positionId,
			stars: 5,
			comment: '   ',
			now: 5_000
		});
		expect(invalidComment.ok).toBe(false);
		if (!invalidComment.ok) expect(invalidComment.code).toBe('INVALID_COMMENT');

		const unknown = ratePosition(rerated.state, {
			positionId: 'missing',
			stars: 3,
			comment: 'x',
			now: 5_000
		});
		expect(unknown.ok).toBe(false);
		if (!unknown.ok) expect(unknown.code).toBe('POSITION_NOT_FOUND');
	});

	test('position notes are stored on decisions and fills; team watch applies only to open positions', () => {
		const opened = buy(fresh(), A, 1_000, 1, 1_000);
		const positionId = opened.position.id;
		const noteOpen = setPositionNote(opened.state, positionId, 'open', '  breakout thesis  ');
		expect(noteOpen.ok).toBe(true);
		if (!noteOpen.ok) return;
		expect(noteOpen.position.openDecision.note).toBe('breakout thesis');
		expect(noteOpen.position.fills[0].decision.note).toBe('breakout thesis');

		const earlyCloseNote = setPositionNote(noteOpen.state, positionId, 'close', 'nope');
		expect(earlyCloseNote.ok).toBe(false);
		if (!earlyCloseNote.ok) expect(earlyCloseNote.code).toBe('POSITION_NOT_CLOSED');

		const closed = sell(noteOpen.state, A, 999, 1.1, 2_000, {
			decision: { kind: 'user', note: 'target reached', capturedAt: 2_000 }
		});
		const noteClose = setPositionNote(closed.state, positionId, 'close', 'target reached early');
		expect(noteClose.ok).toBe(true);
		if (!noteClose.ok) return;
		expect(noteClose.position.closeDecision?.note).toBe('target reached early');
		expect(noteClose.position.fills.at(-1)?.decision.note).toBe('target reached early');

		const watch = setTeamWatch(opened.state, positionId, true);
		expect(watch.ok).toBe(true);
		if (!watch.ok) return;
		expect(watch.position.teamWatch).toBe(true);
		const unwatch = setTeamWatch(watch.state, positionId, false);
		expect(unwatch.ok).toBe(true);
		if (!unwatch.ok) return;
		expect(unwatch.position.teamWatch).toBe(false);
		const closedWatch = setTeamWatch(closed.state, positionId, true);
		expect(closedWatch.ok).toBe(false);
		if (!closedWatch.ok) expect(closedWatch.code).toBe('POSITION_NOT_OPEN');
	});
});

describe('loss streak', () => {
	test('counts consecutive losses among team-closed positions and ignores manual closes', () => {
		let state = fresh();
		let now = 1_000;

		const teamLoss = (mint: string) => {
			const opened = buy(state, mint, 100, 10, now);
			now += 100;
			const closed = sell(opened.state, mint, availableTokenAmount(opened.state, mint), 5, now, {
				decision: {
					kind: 'agent',
					decisionId: `d-${now}`,
					capturedAt: now
				}
			});
			now += 100;
			state = closed.state;
		};
		const manualLoss = (mint: string) => {
			const opened = buy(state, mint, 100, 10, now);
			now += 100;
			const closed = sell(opened.state, mint, availableTokenAmount(opened.state, mint), 5, now, {
				decision: { kind: 'user', note: 'manual close', capturedAt: now }
			});
			now += 100;
			state = closed.state;
		};
		const teamWin = (mint: string) => {
			const opened = buy(state, mint, 100, 10, now);
			now += 100;
			const closed = sell(opened.state, mint, availableTokenAmount(opened.state, mint), 20, now, {
				decision: { kind: 'agent', decisionId: `d-${now}`, capturedAt: now }
			});
			now += 100;
			state = closed.state;
		};

		expect(lossStreak(state)).toBe(0);
		teamLoss(A);
		expect(lossStreak(state)).toBe(1);
		manualLoss(B);
		expect(lossStreak(state)).toBe(1);
		teamLoss(C);
		expect(lossStreak(state)).toBe(2);
		manualLoss(D);
		expect(lossStreak(state)).toBe(2);
		teamWin(A);
		expect(lossStreak(state)).toBe(0);
		teamLoss(B);
		expect(lossStreak(state)).toBe(1);
	});
});

describe('reset account', () => {
	test('wipes positions, orders, ledger and history but keeps preferences', () => {
		const start = createFreshTradingState({
			now: 1_000,
			favorites: [A, B],
			selectedMint: B,
			timeframe: '1h'
		});
		const opened = buy(start, A, 1_000, 1, 1_000);
		const placed = placeLimitOrder(opened.state, {
			mint: B,
			symbol: 'TKB',
			side: 'buy',
			triggerPrice: 1,
			amount: 100,
			slippagePct: 0.5,
			now: 1_100,
			orderId: 'o-reset'
		});
		if (!placed.ok) throw new Error('place failed');
		const withDeposit = deposit(placed.state, { amountUsdc: 500, prices: {}, now: 1_200 });
		if (!withDeposit.ok) throw new Error('deposit failed');

		const reset = resetAccount(withDeposit.state, { now: 2_000 });
		expect(reset.schemaVersion).toBe(2);
		expect(reset.usdcBalance).toBe(10_000);
		expect(reset.positions).toEqual([]);
		expect(reset.openOrders).toEqual([]);
		expect(reset.orderEvents).toEqual([]);
		expect(reset.equityHistory).toEqual([]);
		expect(reset.cashMoves).toHaveLength(1);
		expect(reset.cashMoves[0]).toMatchObject({
			type: 'deposit',
			amountUsdc: 10_000,
			balanceAfter: 10_000
		});
		expect(reset.favorites).toEqual([A, B]);
		expect(reset.selectedMint).toBe(B);
		expect(reset.timeframe).toBe('1h');
	});
});

describe('derived views and equity sampling', () => {
	test('derived trades and transactions include fills, order events and cash movements', () => {
		const freshState = fresh(1_000);
		const deposited = deposit(freshState, { amountUsdc: 1_000, prices: {}, now: 1_500, id: 'cash-2' });
		if (!deposited.ok) throw new Error('deposit failed');
		const opened = buy(deposited.state, A, 1_000, 1, 2_000);
		const sellResult = sell(opened.state, A, 500, 1.5, 3_000);
		const trades = derivedTrades(sellResult.state);
		expect(trades).toHaveLength(2);
		expect(trades[0].side).toBe('sell');
		expect(trades[0].mint).toBe(A);
		expect(trades[0].timestamp).toBe(3_000);
		expect(trades[1].side).toBe('buy');
		expect(trades.every((trade) => trade.symbol === 'TKA')).toBe(true);
		const transactions = derivedTransactions(sellResult.state);
		expect(transactions.some((row) => row.kind === 'fill')).toBe(true);
		expect(transactions.some((row) => row.kind === 'cash')).toBe(true);
		expect(transactions.findIndex((row) => row.kind === 'fill')).toBeLessThan(
			transactions.findIndex((row) => row.kind === 'cash')
		);
	});

	test('price syncs sample once per hour bucket while fills and cash moves always append', () => {
		const state = fresh(1_000);
		const hour = 3_600_000;
		const base = 10 * hour;
		const first = recordEquityPoint(state, {}, base, { force: false });
		expect(first.added).toBe(true);
		expect(first.state.equityHistory).toHaveLength(1);
		expect(first.state.equityHistory[0]).toMatchObject({ t: base, equity: 10_000, performance: 0 });

		const sameHour = recordEquityPoint(first.state, {}, base + 60_000, { force: false });
		expect(sameHour.added).toBe(false);
		expect(sameHour.state.equityHistory).toHaveLength(1);

		const nextHour = recordEquityPoint(first.state, {}, base + hour, { force: false });
		expect(nextHour.added).toBe(true);
		expect(nextHour.state.equityHistory).toHaveLength(2);

		const depositResult = deposit(first.state, { amountUsdc: 100, prices: {}, now: base + 60_000 });
		expect(depositResult.ok).toBe(true);
		if (!depositResult.ok) return;
		expect(depositResult.state.equityHistory).toHaveLength(2);
		const last = depositResult.state.equityHistory.at(-1);
		expect(last?.t).toBe(base + 60_000);
		expect(last?.equity).toBe(10_100);
		expect(last?.performance).toBeCloseTo(0, 8);
	});

	test('equity and performance reflect open position prices', () => {
		const opened = buy(fresh(), A, 1_000, 1, 1_000);
		const prices = { [A]: 2 };
		expect(computeEquityUsdc(opened.state, prices)).toBeCloseTo(9_000 + 999 * 2, 6);
		const sampled = recordEquityPoint(opened.state, prices, 2_000, { force: true });
		const point = sampled.state.equityHistory.at(-1);
		expect(point?.equity).toBeCloseTo(9_000 + 999 * 2, 6);
		expect(point?.performance).toBeCloseTo(9_000 + 999 * 2 - 10_000, 6);
	});
});

describe('retention caps', () => {
	function closedPosition(index: number, rated: boolean): Position {
		return {
			id: `closed-${index}`,
			mint: `mint-${index}`,
			symbol: `T${index}`,
			status: 'closed',
			openedAt: index,
			closedAt: index,
			fills: [],
			remainingAmount: 0,
			avgEntry: 0,
			costBasis: 0,
			investedUsdc: 0,
			returnedUsdc: 0,
			feesUsdc: 0,
			realizedPnlUsd: 0,
			openedBy: 'user',
			openDecision: { kind: 'none', capturedAt: index },
			...(rated
				? { rating: { stars: 4 as const, comment: 'ok', ratedAt: index, updatedAt: index } }
				: {})
		};
	}

	test('keeps at most 200 closed positions, removing oldest unrated first then oldest', () => {
		const open: Position = {
			...closedPosition(999, false),
			id: 'open-1',
			status: 'open',
			closedAt: null,
			remainingAmount: 1
		};
		// 202 closed: m0 rated, m1 unrated, m2..m201 rated. Two removals -> m1 (oldest unrated) and m0 (oldest rated).
		const positions = [
			open,
			closedPosition(0, true),
			closedPosition(1, false),
			...Array.from({ length: 200 }, (_, i) => closedPosition(i + 2, true))
		];
		const pruned = pruneClosedPositions(positions);
		expect(pruned.filter((p) => p.status === 'closed')).toHaveLength(CLOSED_POSITIONS_CAP);
		expect(pruned.some((p) => p.id === 'open-1')).toBe(true);
		expect(pruned.some((p) => p.id === 'closed-0')).toBe(false);
		expect(pruned.some((p) => p.id === 'closed-1')).toBe(false);
		expect(pruned.some((p) => p.id === 'closed-2')).toBe(true);

		// All rated: oldest removed.
		const allRated = Array.from({ length: 203 }, (_, i) => closedPosition(i, true));
		const prunedRated = pruneClosedPositions(allRated);
		expect(prunedRated).toHaveLength(CLOSED_POSITIONS_CAP);
		expect(prunedRated.some((p) => p.id === 'closed-0')).toBe(false);
		expect(prunedRated.some((p) => p.id === 'closed-2')).toBe(false);
		expect(prunedRated.some((p) => p.id === 'closed-3')).toBe(true);
	});

	test('cash movements and order events keep the newest 500', () => {
		const moves: CashMovement[] = Array.from({ length: 505 }, (_, i) => ({
			id: `cash-${i}`,
			type: 'deposit',
			amountUsdc: 10,
			balanceAfter: 10,
			timestamp: i
		}));
		const prunedMoves = pruneCashMoves(moves);
		expect(prunedMoves).toHaveLength(CASH_MOVES_CAP);
		expect(prunedMoves[0].id).toBe('cash-5');
		expect(prunedMoves.at(-1)?.id).toBe('cash-504');

		const events: OrderEvent[] = Array.from({ length: 520 }, (_, i) => ({
			id: `event-${i}`,
			orderId: `order-${i}`,
			mint: A,
			side: 'buy',
			type: 'placed',
			usdcValue: 1,
			timestamp: i
		}));
		const prunedEvents = pruneOrderEvents(events);
		expect(prunedEvents).toHaveLength(ORDER_EVENTS_CAP);
		expect(prunedEvents[0].id).toBe('event-20');
	});

	test('equity history is capped at 1000 points and thinned to one per day after 30 days', () => {
		const hour = 3_600_000;
		const now = 2_000 * hour;
		const points: EquityPoint[] = Array.from({ length: 1_400 }, (_, i) => ({
			t: now - (1_399 - i) * hour,
			equity: 10_000 + i,
			performance: i
		}));
		const pruned = pruneEquityHistory(points, now);
		expect(pruned.length).toBeLessThanOrEqual(EQUITY_HISTORY_CAP);
		expect(pruned.length).toBeGreaterThan(500);
		const cutoff = now - 30 * 86_400_000;
		const oldPoints = pruned.filter((point) => point.t < cutoff);
		const days = oldPoints.map((point) => Math.floor(point.t / 86_400_000));
		expect(new Set(days).size).toBe(days.length);
		expect([...pruned].sort((a, b) => a.t - b.t)).toEqual(pruned);
	});
});

describe('selected initial token', () => {
	test('the default favorite mints are mint addresses, not symbols', () => {
		expect(DEFAULT_SOL_MINT).toBe(INITIAL_TOKENS.find((token) => token.symbol === 'SOL')?.mint as string);
		expect(DEFAULT_FAVORITE_MINTS.every((mint) => mint.length > 30)).toBe(true);
	});
});
