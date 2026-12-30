import { describe, expect, test } from 'bun:test';
import { INITIAL_TOKENS } from '../tokens.ts';
import { DEFAULT_FAVORITE_MINTS, DEFAULT_SOL_MINT, createFreshTradingState } from './engine.ts';
import {
	buildSymbolResolver,
	isLegacyTradingState,
	isTradingStateV2,
	migrateTradingState,
	normalizeTradingStateV2,
	type TokenLike
} from './migrate.ts';
import type { Position, TradingStateV2 } from './types.ts';

const TOKEN = (symbol: string) => INITIAL_TOKENS.find((token) => token.symbol === symbol)!;
const EXTRA_MINT = 'ExtraMint111111111111111111111111111111111111';
const DUP_1 = 'DupMint1111111111111111111111111111111111111111';
const DUP_2 = 'DupMint2222222222222222222222222222222222222222';

const CATALOG: TokenLike[] = [
	...INITIAL_TOKENS.map((token) => ({ symbol: token.symbol, mint: token.mint })),
	{ symbol: 'EXTRA', mint: EXTRA_MINT },
	{ symbol: 'DUPX', mint: DUP_1 },
	{ symbol: 'DUPX', mint: DUP_2 }
];

function legacyFixture(): Record<string, unknown> {
	return {
		usdcBalance: 9_123.45,
		holdings: {
			SOL: { symbol: 'SOL', amount: 12.5, avgEntry: 176.4 },
			JUP: { symbol: 'JUP', amount: 850, avgEntry: 0.89 }
		},
		openOrders: [
			{
				id: 'ord-legacy',
				symbol: 'BONK',
				side: 'buy',
				triggerPrice: 0.00001,
				tokenAmount: 100_000,
				usdcValue: 1,
				createdAt: 1_400,
				slippagePct: 0.5
			},
			{
				id: 'ord-bad',
				symbol: 'UNKNOWN',
				side: 'buy',
				triggerPrice: 1,
				tokenAmount: 1,
				usdcValue: 1,
				createdAt: 1_400,
				slippagePct: 0.5
			}
		],
		trades: [
			// newest first, like v1
			{
				id: 'tr-4',
				symbol: 'WIF',
				side: 'sell',
				orderType: 'market',
				price: 2,
				tokenAmount: 10,
				usdcValue: 19.98,
				feeUsdc: 0.0198,
				realizedPnl: 4.96,
				timestamp: 1_800,
				txSignature: 'sig-4'
			},
			{
				id: 'tr-2',
				symbol: 'SOL',
				side: 'sell',
				orderType: 'market',
				price: 180,
				tokenAmount: 0.2,
				usdcValue: 35.96,
				feeUsdc: 0.036,
				realizedPnl: 2.2,
				timestamp: 1_500,
				txSignature: 'sig-2'
			},
			{
				id: 'tr-3',
				symbol: 'WIF',
				side: 'buy',
				orderType: 'market',
				price: 1.5,
				tokenAmount: 10,
				usdcValue: 15,
				feeUsdc: 0.015,
				timestamp: 1_200,
				txSignature: 'sig-3'
			},
			{
				id: 'tr-1',
				symbol: 'SOL',
				side: 'buy',
				orderType: 'market',
				price: 170,
				tokenAmount: 0.5,
				usdcValue: 85,
				feeUsdc: 0.085,
				timestamp: 1_000,
				txSignature: 'sig-1'
			}
		],
		favorites: ['SOL', 'JUP', 'WIF', 'EXTRA', 'UNKNOWN', 'DUPX', 'SOL'],
		selectedSymbol: 'WIF',
		timeframe: '1h',
		// Unrelated legacy enum values must not break the migration.
		routingPreset: 'seimbang',
		weeklyReviewDay: 'Minggu',
		tokenCategory: 'Lainnya'
	};
}

describe('schema v1 to v2 migration', () => {
	test('converts holdings, trades, favorites, open orders and the initial deposit', () => {
		const { state, summary } = migrateTradingState(legacyFixture(), {
			tokens: CATALOG,
			now: 5_000
		});

		expect(state.schemaVersion).toBe(2);
		expect(state.usdcBalance).toBe(9_123.45);
		expect('trades' in state).toBe(false);
		expect('holdings' in state).toBe(false);
		expect('selectedSymbol' in state).toBe(false);
		expect('routingPreset' in state).toBe(false);
		expect('weeklyReviewDay' in state).toBe(false);
		expect(state.timeframe).toBe('1h');
		expect(state.selectedMint).toBe(TOKEN('WIF').mint);
		expect(state.favorites).toEqual([
			TOKEN('SOL').mint,
			TOKEN('JUP').mint,
			TOKEN('WIF').mint,
			EXTRA_MINT
		]);

		expect(state.cashMoves).toEqual([
			{
				id: 'cash-mig-initial',
				type: 'deposit',
				amountUsdc: 10_000,
				balanceAfter: 10_000,
				note: 'Initial demo balance',
				timestamp: 1_000
			}
		]);
		expect(state.orderEvents).toEqual([]);
		expect(state.equityHistory).toEqual([]);

		expect(state.openOrders).toHaveLength(1);
		expect(state.openOrders[0]).toMatchObject({
			id: 'ord-legacy',
			mint: TOKEN('BONK').mint,
			symbol: 'BONK',
			side: 'buy',
			triggerPrice: 0.00001,
			tokenAmount: 100_000,
			usdcValue: 1,
			createdAt: 1_400,
			slippagePct: 0.5
		});
		expect(state.openOrders[0].decision).toBeUndefined();

		expect(state.positions).toHaveLength(3);
		const sol = state.positions.find((position) => position.mint === TOKEN('SOL').mint)!;
		expect(sol).toMatchObject({
			id: `pos-mig-${TOKEN('SOL').mint.slice(0, 8)}`,
			symbol: 'SOL',
			status: 'open',
			remainingAmount: 12.5,
			avgEntry: 176.4,
			costBasis: 12.5 * 176.4,
			investedUsdc: 85,
			returnedUsdc: 35.96,
			realizedPnlUsd: 2.2,
			openedAt: 1_000,
			closedAt: null,
			openedBy: 'user',
			migrated: true
		});
		expect(sol.fills.map((fill) => fill.id)).toEqual(['tr-1', 'tr-2']);
		expect(sol.fills[0]).toMatchObject({
			side: 'buy',
			orderType: 'market',
			price: 170,
			tokenAmount: 0.5,
			usdcValue: 85,
			feeUsdc: 0.085,
			timestamp: 1_000,
			actor: 'user',
			txSignature: 'sig-1'
		});
		expect(sol.fills[1]).toMatchObject({ side: 'sell', realizedPnl: 2.2, actor: 'user' });
		expect(sol.fills[0].decision).toEqual({ kind: 'none', reason: 'migrated', capturedAt: 1_000 });
		expect(sol.openDecision).toEqual({ kind: 'none', reason: 'migrated', capturedAt: 1_000 });
		expect(sol.feesUsdc).toBeCloseTo(0.121, 9);

		const jup = state.positions.find((position) => position.mint === TOKEN('JUP').mint)!;
		expect(jup).toMatchObject({
			status: 'open',
			remainingAmount: 850,
			avgEntry: 0.89,
			fills: [],
			investedUsdc: 0,
			returnedUsdc: 0,
			realizedPnlUsd: 0,
			openedBy: 'system',
			migrated: true
		});
		expect(jup.openDecision.kind).toBe('none');
		expect(jup.openDecision.reason).toBe('demo-seed');

		const wif = state.positions.find((position) => position.mint === TOKEN('WIF').mint)!;
		expect(wif).toMatchObject({
			status: 'closed',
			remainingAmount: 0,
			avgEntry: 0,
			costBasis: 0,
			realizedPnlUsd: 4.96,
			investedUsdc: 15,
			returnedUsdc: 19.98,
			openedAt: 1_200,
			closedAt: 1_800,
			openedBy: 'user',
			migrated: true
		});
		expect(wif.fills.map((fill) => fill.id)).toEqual(['tr-3', 'tr-4']);
		expect(wif.openDecision).toEqual({ kind: 'none', reason: 'migrated', capturedAt: 1_200 });
		expect(wif.closeDecision).toEqual({ kind: 'none', reason: 'migrated', capturedAt: 1_800 });

		expect(summary).toEqual({
			fromVersion: 1,
			migrated: true,
			droppedFavorites: ['UNKNOWN', 'DUPX'],
			droppedSelected: null,
			droppedHoldings: [],
			droppedOpenOrders: ['UNKNOWN'],
			droppedTrades: 0,
			positionsMigrated: 3,
			tradesMigrated: 4,
			openOrdersMigrated: 1
		});
	});

	test('is idempotent: running it on the output changes nothing, and the same input gives the same output', () => {
		const options = { tokens: CATALOG, now: 5_000 };
		const once = migrateTradingState(legacyFixture(), options);
		const again = migrateTradingState(legacyFixture(), options);
		expect(once.state).toEqual(again.state);

		const secondPass = migrateTradingState(once.state, { tokens: CATALOG, now: 9_999 });
		expect(secondPass.state).toEqual(once.state);
		expect(secondPass.summary.migrated).toBe(false);
		expect(secondPass.summary.fromVersion).toBe(2);
		expect(isTradingStateV2(once.state)).toBe(true);
		expect(isLegacyTradingState(once.state)).toBe(false);
	});

	test('a never-used account becomes a fresh paper account', () => {
		const fromNull = migrateTradingState(null, { now: 777 });
		const fresh = createFreshTradingState({ now: 777 });
		expect(fromNull.state).toEqual(fresh);
		expect(fromNull.state.usdcBalance).toBe(10_000);
		expect(fromNull.state.positions).toEqual([]);
		expect(fromNull.state.cashMoves).toHaveLength(1);
		expect(fromNull.state.cashMoves[0].note).toBe('Initial deposit');
		expect(fromNull.state.favorites).toEqual(DEFAULT_FAVORITE_MINTS);
		expect(fromNull.state.selectedMint).toBe(DEFAULT_SOL_MINT);
		expect(fromNull.summary.migrated).toBe(false);
		expect(fromNull.summary.fromVersion).toBeNull();

		const empty = migrateTradingState({}, { now: 777 });
		expect(empty.state).toEqual(fresh);
	});

	test('drops unknown favorites, holdings, open orders, trades and selected symbol without guessing', () => {
		const fixture = {
			schemaVersion: 1,
			usdcBalance: 500,
			holdings: { GHOST: { symbol: 'GHOST', amount: 5, avgEntry: 2 } },
			openOrders: [{ symbol: 'GHOST', side: 'buy', triggerPrice: 1, tokenAmount: 1, usdcValue: 1 }],
			trades: [
				{ id: 'bad-trade', symbol: 'GHOST', side: 'buy', price: 1, tokenAmount: 1, usdcValue: 1, timestamp: 1 },
				{ id: 'dup-trade', symbol: 'DUPX', side: 'buy', price: 1, tokenAmount: 1, usdcValue: 1, timestamp: 2 }
			],
			favorites: ['GHOST', 'DUPX', 'EXTRA'],
			selectedSymbol: 'GHOST',
			timeframe: 'bogus'
		};
		const { state, summary } = migrateTradingState(fixture, { tokens: CATALOG, now: 5_000 });
		expect(state.positions).toEqual([]);
		expect(state.openOrders).toEqual([]);
		expect(state.favorites).toEqual([EXTRA_MINT]);
		expect(state.selectedMint).toBe(DEFAULT_SOL_MINT);
		expect(state.timeframe).toBe('15m');
		expect(state.cashMoves[0].timestamp).toBe(1);
		expect(summary.droppedFavorites).toEqual(['GHOST', 'DUPX']);
		expect(summary.droppedSelected).toBe('GHOST');
		expect(summary.droppedHoldings).toEqual(['GHOST']);
		expect(summary.droppedOpenOrders).toEqual(['GHOST']);
		expect(summary.droppedTrades).toBe(2);
	});

	test('exits without stored entries become closed migrated positions', () => {
		const fixture = {
			usdcBalance: 10_500,
			holdings: {},
			trades: [
				{
					id: 'exit-only',
					symbol: 'POPCAT',
					side: 'sell',
					orderType: 'limit',
					price: 2,
					tokenAmount: 10,
					usdcValue: 19.98,
					feeUsdc: 0.02,
					realizedPnl: 4.5,
					timestamp: 2_000,
					txSignature: 'sig-exit'
				}
			],
			favorites: [],
			selectedSymbol: 'POPCAT',
			timeframe: '5m'
		};
		const { state } = migrateTradingState(fixture, { tokens: CATALOG, now: 5_000 });
		const position = state.positions[0] as Position;
		expect(position.status).toBe('closed');
		expect(position.migrated).toBe(true);
		expect(position.fills).toHaveLength(1);
		expect(position.fills[0]).toMatchObject({
			id: 'exit-only',
			side: 'sell',
			orderType: 'limit',
			actor: 'system',
			realizedPnl: 4.5
		});
		expect(position.investedUsdc).toBe(0);
		expect(position.returnedUsdc).toBe(19.98);
		expect(position.realizedPnlUsd).toBe(4.5);
		expect(position.openDecision.kind).toBe('none');
		expect(position.closeDecision?.kind).toBe('none');
		expect(position.openedBy).toBe('system');
	});

	test('the symbol resolver prefers legacy tokens and rejects ambiguous symbols', () => {
		const resolve = buildSymbolResolver(CATALOG);
		expect(resolve('SOL')).toBe(TOKEN('SOL').mint);
		expect(resolve('sol')).toBe(TOKEN('SOL').mint);
		expect(resolve('EXTRA')).toBe(EXTRA_MINT);
		expect(resolve('DUPX')).toBeNull();
		expect(resolve('unknown')).toBeNull();
		expect(resolve('')).toBeNull();
	});
});

describe('schema v2 normalization', () => {
	test('adds missing fields and applies retention caps without changing valid data', () => {
		const state: TradingStateV2 = {
			schemaVersion: 2,
			usdcBalance: 123,
			positions: [],
			openOrders: [],
			cashMoves: [],
			orderEvents: [],
			equityHistory: [],
			favorites: ['a', 'a', 'b'],
			selectedMint: 'mint-a',
			timeframe: '4h'
		};
		const normalized = normalizeTradingStateV2(state, 1_000);
		expect(normalized).toEqual({ ...state, favorites: ['a', 'b'] });

		const malformed = normalizeTradingStateV2(
			{ schemaVersion: 2, favorites: 'nope', selectedMint: '', timeframe: 'oops' },
			1_000
		);
		expect(malformed.usdcBalance).toBe(10_000);
		expect(malformed.favorites).toEqual(DEFAULT_FAVORITE_MINTS);
		expect(malformed.selectedMint).toBe(DEFAULT_SOL_MINT);
		expect(malformed.timeframe).toBe('15m');
	});
});
