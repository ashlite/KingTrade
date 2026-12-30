import { describe, expect, test } from 'bun:test';
import {
	CASH_MOVES_CAP,
	CLOSED_POSITIONS_CAP,
	EQUITY_HISTORY_CAP,
	ORDER_EVENTS_CAP,
	createFreshTradingState
} from './engine.ts';
import type {
	CashMovement,
	EquityPoint,
	OrderEvent,
	Position,
	PositionDecision,
	PositionFill,
	TradingStateV2
} from './types.ts';

const HOUR = 3_600_000;
const SIGNATURE =
	'5'.repeat(64);

function baseFill(
	positionIndex: number,
	side: 'buy' | 'sell',
	timestamp: number,
	decision: PositionDecision
): PositionFill {
	return {
		id: `fill-${positionIndex}-${side}`,
		side,
		orderType: 'market',
		price: side === 'buy' ? 10 : 11,
		tokenAmount: 10,
		usdcValue: side === 'buy' ? 100 : 110,
		feeUsdc: 0.1,
		...(side === 'sell' ? { realizedPnl: 9.8 } : {}),
		timestamp,
		actor: 'user',
		decision,
		txSignature: SIGNATURE
	};
}

function maximumState(): TradingStateV2 {
	const base = createFreshTradingState({ now: 0 });
	const start = 1_700_000_000_000;
	const positions: Position[] = [];

	for (let index = 0; index < CLOSED_POSITIONS_CAP; index++) {
		const openedAt = start + index * HOUR;
		const closedAt = openedAt + HOUR / 2;
		const openDecision: PositionDecision = {
			kind: 'user',
			note: 'Momentum breakout with rising volume.',
			capturedAt: openedAt
		};
		const closeDecision: PositionDecision = {
			kind: 'user',
			note: 'Target reached.',
			capturedAt: closedAt
		};
		positions.push({
			id: `pos-${index}`,
			mint: `Mint${String(index).padStart(40, '0')}`,
			symbol: `T${index}`,
			status: 'closed',
			openedAt,
			closedAt,
			fills: [
				baseFill(index, 'buy', openedAt, openDecision),
				baseFill(index, 'sell', closedAt, closeDecision)
			],
			remainingAmount: 0,
			avgEntry: 0,
			costBasis: 0,
			investedUsdc: 100,
			returnedUsdc: 110,
			feesUsdc: 0.2,
			realizedPnlUsd: 9.8,
			openedBy: 'user',
			openDecision,
			closeDecision,
			...(index % 2 === 0
				? {
						rating: {
							stars: 4 as const,
							comment: 'Good process and a clear exit.',
							ratedAt: closedAt + 1_000,
							updatedAt: closedAt + 1_000
						}
					}
				: {})
		});
	}

	// A couple of open positions and open orders.
	positions.push({
		id: 'pos-open-1',
		mint: 'OpenMint111111111111111111111111111111111111',
		symbol: 'OPEN',
		status: 'open',
		openedAt: start + 300 * HOUR,
		closedAt: null,
		fills: [baseFill(900, 'buy', start + 300 * HOUR, { kind: 'user', capturedAt: start + 300 * HOUR })],
		remainingAmount: 10,
		avgEntry: 10,
		costBasis: 100,
		investedUsdc: 100,
		returnedUsdc: 0,
		feesUsdc: 0.1,
		realizedPnlUsd: 0,
		openedBy: 'user',
		openDecision: { kind: 'user', note: 'Long-term momentum trade', capturedAt: start + 300 * HOUR }
	});

	const cashMoves: CashMovement[] = [];
	for (let index = 0; index < CASH_MOVES_CAP; index++) {
		cashMoves.push({
			id: `cash-${index}`,
			type: index === 0 ? 'deposit' : index % 5 === 0 ? 'withdraw' : 'deposit',
			amountUsdc: 100,
			balanceAfter: 10_000,
			note: index % 3 === 0 ? 'Monthly cash movement' : undefined,
			timestamp: start + index * HOUR
		});
	}

	const orderEvents: OrderEvent[] = [];
	for (let index = 0; index < ORDER_EVENTS_CAP; index++) {
		orderEvents.push({
			id: `oe-${index}`,
			orderId: `ord-${index}`,
			mint: positions[index % CLOSED_POSITIONS_CAP].mint,
			side: index % 2 === 0 ? 'buy' : 'sell',
			type: 'placed',
			usdcValue: 100,
			timestamp: start + index * HOUR
		});
	}

	const equityHistory: EquityPoint[] = [];
	for (let index = 0; index < EQUITY_HISTORY_CAP; index++) {
		equityHistory.push({
			t: start + index * HOUR,
			equity: 10_000 + index,
			performance: index
		});
	}

	return {
		...base,
		usdcBalance: 10_000,
		positions,
		openOrders: [
			{
				id: 'ord-open-buy',
				mint: 'OpenMint222222222222222222222222222222222222',
				symbol: 'OPEN2',
				side: 'buy',
				triggerPrice: 1,
				tokenAmount: 150,
				usdcValue: 150,
				createdAt: start + 500 * HOUR,
				slippagePct: 0.5,
				decision: { kind: 'user', note: 'Buy the dip', capturedAt: start + 500 * HOUR }
			}
		],
		cashMoves,
		orderEvents,
		equityHistory,
		favorites: ['So11111111111111111111111111111111111111112'],
		selectedMint: 'So11111111111111111111111111111111111111112',
		timeframe: '15m'
	};
}

describe('state size at maximum retention', () => {
	test('200 closed positions, 500 cash movements and 1,000 equity points stay below 400 KB', () => {
		const state = maximumState();
		const withoutOrderEvents: TradingStateV2 = { ...state, orderEvents: [] };
		expect(state.positions.filter((position) => position.status === 'closed')).toHaveLength(
			CLOSED_POSITIONS_CAP
		);
		expect(state.cashMoves).toHaveLength(CASH_MOVES_CAP);
		expect(state.equityHistory).toHaveLength(EQUITY_HISTORY_CAP);

		const bytes = Buffer.byteLength(JSON.stringify(withoutOrderEvents), 'utf8');
		expect(bytes).toBeLessThan(400 * 1024);
	});

	test('with all collections at their caps the state stays well below the 800 KB Firestore limit', () => {
		const state = maximumState();
		expect(state.orderEvents).toHaveLength(ORDER_EVENTS_CAP);
		const bytes = Buffer.byteLength(JSON.stringify(state), 'utf8');
		expect(bytes).toBeLessThan(800 * 1024);
	});
});
