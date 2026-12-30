import { INITIAL_TOKENS } from '../tokens.ts';
import type { OrderSide, OrderType, Timeframe } from '../types';
import {
	DEFAULT_FAVORITE_MINTS,
	DEFAULT_SOL_MINT,
	DEFAULT_USDC_BALANCE,
	createFreshTradingState,
	pruneCashMoves,
	pruneClosedPositions,
	pruneEquityHistory,
	pruneOrderEvents
} from './engine.ts';
import type {
	CashMovement,
	EquityPoint,
	OpenOrder,
	OrderEvent,
	Position,
	PositionDecision,
	PositionFill,
	TradingStateV2
} from './types';

const VALID_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
const EPSILON = 1e-8;
const CLOSED_REALIZED_NOTE = 'Initial demo balance';

const LEGACY_SEEDED_MINTS = new Set(
	INITIAL_TOKENS.filter((token) => token.symbol === 'SOL' || token.symbol === 'JUP').map(
		(token) => token.mint
	)
);

export interface TokenLike {
	symbol: string;
	mint: string;
}

export type SymbolResolver = (symbol: string) => string | null;

/**
 * Builds a symbol → mint resolver from the market catalog.
 * Legacy seeded symbols always resolve to their known mint; other symbols resolve only
 * when the catalog contains exactly one token with that symbol. Symbols that are unknown
 * or ambiguous return null so nothing is guessed.
 */
export function buildSymbolResolver(tokens: TokenLike[] = INITIAL_TOKENS): SymbolResolver {
	const source = Array.isArray(tokens) && tokens.length > 0 ? tokens : INITIAL_TOKENS;
	const legacyBySymbol = new Map(
		INITIAL_TOKENS.map((token) => [token.symbol.trim().toUpperCase(), token.mint])
	);
	const bySymbol = new Map<string, Set<string>>();
	for (const token of source) {
		if (!token || typeof token.symbol !== 'string' || typeof token.mint !== 'string') continue;
		const symbol = token.symbol.trim().toUpperCase();
		const mint = token.mint.trim();
		if (!symbol || !mint) continue;
		if (!bySymbol.has(symbol)) bySymbol.set(symbol, new Set());
		bySymbol.get(symbol)?.add(mint);
	}
	return (symbol: string) => {
		const key = String(symbol ?? '').trim().toUpperCase();
		if (!key) return null;
		const legacy = legacyBySymbol.get(key);
		if (legacy) return legacy;
		const mints = bySymbol.get(key);
		if (mints && mints.size === 1) return [...mints][0];
		return null;
	};
}

export interface MigrationSummary {
	fromVersion: 1 | 2 | null;
	migrated: boolean;
	droppedFavorites: string[];
	droppedSelected: string | null;
	droppedHoldings: string[];
	droppedOpenOrders: string[];
	droppedTrades: number;
	positionsMigrated: number;
	tradesMigrated: number;
	openOrdersMigrated: number;
}

export interface MigrationOptions {
	tokens?: TokenLike[];
	resolveSymbol?: SymbolResolver;
	now?: number;
}

export function isTradingStateV2(raw: unknown): raw is TradingStateV2 {
	return (
		Boolean(raw) &&
		typeof raw === 'object' &&
		!Array.isArray(raw) &&
		(raw as { schemaVersion?: unknown }).schemaVersion === 2
	);
}

/** True when a stored document looks like the schema v1 trading state. */
export function isLegacyTradingState(raw: unknown): boolean {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
	if (isTradingStateV2(raw)) return false;
	const source = raw as Record<string, unknown>;
	if (source.schemaVersion === 1) return true;
	return [
		'usdcBalance',
		'holdings',
		'openOrders',
		'trades',
		'favorites',
		'selectedSymbol',
		'timeframe'
	].some((key) => key in source);
}

function numberOr(value: unknown, fallback = 0): number {
	const num = Number(value);
	return Number.isFinite(num) ? num : fallback;
}

function validTimeframe(value: unknown): Timeframe {
	return typeof value === 'string' && VALID_TIMEFRAMES.includes(value as Timeframe)
		? (value as Timeframe)
		: '15m';
}

function emptySummary(partial: Partial<MigrationSummary> = {}): MigrationSummary {
	return {
		fromVersion: null,
		migrated: false,
		droppedFavorites: [],
		droppedSelected: null,
		droppedHoldings: [],
		droppedOpenOrders: [],
		droppedTrades: 0,
		positionsMigrated: 0,
		tradesMigrated: 0,
		openOrdersMigrated: 0,
		...partial
	};
}

function clonePlain<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

function normalizePosition(raw: Position): Position {
	const fills = Array.isArray(raw.fills) ? raw.fills.filter(Boolean) : [];
	const remainingAmount = Math.max(0, numberOr(raw.remainingAmount));
	const status: Position['status'] = raw.status === 'closed' ? 'closed' : 'open';
	return {
		...raw,
		status,
		fills,
		openedAt: numberOr(raw.openedAt),
		closedAt: typeof raw.closedAt === 'number' ? raw.closedAt : null,
		remainingAmount: status === 'closed' ? 0 : remainingAmount,
		avgEntry: Math.max(0, numberOr(raw.avgEntry)),
		costBasis: Math.max(0, numberOr(raw.costBasis)),
		investedUsdc: Math.max(0, numberOr(raw.investedUsdc)),
		returnedUsdc: Math.max(0, numberOr(raw.returnedUsdc)),
		feesUsdc: Math.max(0, numberOr(raw.feesUsdc)),
		realizedPnlUsd: numberOr(raw.realizedPnlUsd),
		openDecision: raw.openDecision ?? { kind: 'none', reason: 'not-recorded', capturedAt: numberOr(raw.openedAt) }
	};
}

/** Normalizes and caps an existing schema v2 state. */
export function normalizeTradingStateV2(raw: unknown, now: number = Date.now()): TradingStateV2 {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return createFreshTradingState({ now });
	}
	const source = clonePlain(raw) as Partial<TradingStateV2>;
	const positions = (Array.isArray(source.positions) ? source.positions : [])
		.filter(
			(position): position is Position =>
				Boolean(position) &&
				typeof position === 'object' &&
				typeof (position as Position).id === 'string' &&
				typeof (position as Position).mint === 'string'
		)
		.map(normalizePosition);
	const openOrders = (Array.isArray(source.openOrders) ? source.openOrders : []).filter(
		(order): order is OpenOrder =>
			Boolean(order) &&
			typeof order === 'object' &&
			typeof (order as OpenOrder).id === 'string' &&
			typeof (order as OpenOrder).mint === 'string'
	);
	const cashMoves = (Array.isArray(source.cashMoves) ? source.cashMoves : []).filter(
		(move): move is CashMovement =>
			Boolean(move) &&
			typeof move === 'object' &&
			typeof (move as CashMovement).id === 'string' &&
			((move as CashMovement).type === 'deposit' || (move as CashMovement).type === 'withdraw')
	);
	const orderEvents = (Array.isArray(source.orderEvents) ? source.orderEvents : []).filter(
		(event): event is OrderEvent =>
			Boolean(event) &&
			typeof event === 'object' &&
			typeof (event as OrderEvent).id === 'string'
	);
	const equityHistory = (Array.isArray(source.equityHistory) ? source.equityHistory : []).filter(
		(point): point is EquityPoint =>
			Boolean(point) && typeof point === 'object' && Number.isFinite(Number((point as EquityPoint).t))
	);
	const favoritesRaw = Array.isArray(source.favorites)
		? source.favorites.filter((item): item is string => typeof item === 'string' && item.length > 0)
		: [...DEFAULT_FAVORITE_MINTS];
	const favorites = [...new Set(favoritesRaw)];

	return {
		schemaVersion: 2,
		usdcBalance: Math.max(0, numberOr(source.usdcBalance, DEFAULT_USDC_BALANCE)),
		positions: pruneClosedPositions(positions),
		openOrders,
		cashMoves: pruneCashMoves(cashMoves),
		orderEvents: pruneOrderEvents(orderEvents),
		equityHistory: pruneEquityHistory(equityHistory, now),
		favorites,
		selectedMint:
			typeof source.selectedMint === 'string' && source.selectedMint.trim()
				? source.selectedMint.trim()
				: DEFAULT_SOL_MINT,
		timeframe: validTimeframe(source.timeframe)
	};
}

interface LegacyHolding {
	symbol?: string;
	amount?: number;
	avgEntry?: number;
}

interface LegacyOpenOrder {
	id?: string;
	symbol?: string;
	side?: OrderSide | string;
	triggerPrice?: number;
	tokenAmount?: number;
	usdcValue?: number;
	createdAt?: number;
	slippagePct?: number;
}

interface LegacyTrade {
	id?: string;
	symbol?: string;
	side?: OrderSide | string;
	orderType?: OrderType | string;
	price?: number;
	tokenAmount?: number;
	usdcValue?: number;
	feeUsdc?: number;
	realizedPnl?: number;
	timestamp?: number;
	txSignature?: string;
}

interface TradeEntry {
	index: number;
	mint: string;
	symbol: string;
	trade: LegacyTrade;
	timestamp: number;
	side: OrderSide;
	orderType: OrderType;
}

function legacyFill(entry: TradeEntry): PositionFill {
	const { trade } = entry;
	const actor: PositionFill['actor'] = entry.orderType === 'limit' ? 'system' : 'user';
	return {
		id: typeof trade.id === 'string' && trade.id ? trade.id : `tr-mig-${entry.mint.slice(0, 6)}-${entry.index}`,
		side: entry.side,
		orderType: entry.orderType,
		price: numberOr(trade.price),
		tokenAmount: numberOr(trade.tokenAmount),
		usdcValue: numberOr(trade.usdcValue),
		feeUsdc: numberOr(trade.feeUsdc),
		...(Number.isFinite(Number(trade.realizedPnl)) ? { realizedPnl: Number(trade.realizedPnl) } : {}),
		timestamp: entry.timestamp,
		actor,
		decision: { kind: 'none', reason: 'migrated', capturedAt: entry.timestamp },
		txSignature:
			typeof trade.txSignature === 'string' && trade.txSignature
				? trade.txSignature
				: `migrated-${typeof trade.id === 'string' && trade.id ? trade.id : entry.index}`
	};
}

function legacyDecision(reason: string, timestamp: number): PositionDecision {
	return { kind: 'none', reason, capturedAt: timestamp };
}

/**
 * Migrates a stored trading state from schema v1 to v2 (idempotent).
 * A v2 state is normalized and returned unchanged in meaning; a v1 state is converted
 * using the supplied market catalog symbol resolver. A missing/empty state becomes a
 * fresh paper account.
 */
export function migrateTradingState(
	raw: unknown,
	options: MigrationOptions = {}
): { state: TradingStateV2; summary: MigrationSummary } {
	const now = options.now ?? Date.now();
	if (isTradingStateV2(raw)) {
		return {
			state: normalizeTradingStateV2(raw, now),
			summary: emptySummary({ fromVersion: 2, migrated: false })
		};
	}
	if (!isLegacyTradingState(raw)) {
		return {
			state: createFreshTradingState({ now }),
			summary: emptySummary({ fromVersion: null, migrated: false })
		};
	}

	const source = raw as Record<string, unknown>;
	const tokens = options.tokens && options.tokens.length > 0 ? options.tokens : INITIAL_TOKENS;
	const resolveSymbol = options.resolveSymbol ?? buildSymbolResolver(tokens);
	const symbolByMint = new Map(tokens.map((token) => [token.mint, token.symbol]));
	const droppedFavorites: string[] = [];
	const droppedHoldings: string[] = [];
	const droppedOpenOrders: string[] = [];
	let droppedTrades = 0;

	// 1. Favorites and selected symbol become mints.
	const favorites: string[] = [];
	const favoritesRaw = Array.isArray(source.favorites) ? source.favorites : [];
	for (const item of favoritesRaw) {
		if (typeof item !== 'string' || !item.trim()) continue;
		const mint = resolveSymbol(item);
		if (!mint) {
			droppedFavorites.push(item);
			continue;
		}
		if (!favorites.includes(mint)) favorites.push(mint);
	}

	const selectedRaw = typeof source.selectedSymbol === 'string' ? source.selectedSymbol.trim() : '';
	let droppedSelected: string | null = null;
	let selectedMint = DEFAULT_SOL_MINT;
	if (selectedRaw) {
		const resolved = resolveSymbol(selectedRaw);
		if (resolved) selectedMint = resolved;
		else droppedSelected = selectedRaw;
	}
	const timeframe = validTimeframe(source.timeframe);
	const usdcBalance = Math.max(0, numberOr(source.usdcBalance, DEFAULT_USDC_BALANCE));

	// 2. Legacy trades (newest first in v1) are processed oldest first.
	const tradesRaw = Array.isArray(source.trades) ? (source.trades as LegacyTrade[]) : [];
	let earliestTradeAt: number | null = null;
	for (const trade of tradesRaw) {
		const ts = Number(trade?.timestamp);
		if (Number.isFinite(ts) && ts > 0 && (earliestTradeAt === null || ts < earliestTradeAt)) {
			earliestTradeAt = ts;
		}
	}
	const tradeEntries: TradeEntry[] = [];
	tradesRaw.forEach((trade, index) => {
		if (!trade || typeof trade !== 'object') {
			droppedTrades += 1;
			return;
		}
		const symbolRaw = typeof trade.symbol === 'string' ? trade.symbol.trim() : '';
		const mint = symbolRaw ? resolveSymbol(symbolRaw) : null;
		const side = trade.side === 'buy' || trade.side === 'sell' ? trade.side : null;
		const timestamp = Number(trade.timestamp);
		if (!mint || !side || !Number.isFinite(timestamp) || timestamp <= 0) {
			droppedTrades += 1;
			return;
		}
		tradeEntries.push({
			index,
			mint,
			symbol: symbolByMint.get(mint) ?? symbolRaw.toUpperCase(),
			trade,
			timestamp,
			side,
			orderType: trade.orderType === 'limit' ? 'limit' : 'market'
		});
	});
	tradeEntries.sort((a, b) => a.timestamp - b.timestamp || b.index - a.index);
	const tradesByMint = new Map<string, TradeEntry[]>();
	for (const entry of tradeEntries) {
		const list = tradesByMint.get(entry.mint);
		if (list) list.push(entry);
		else tradesByMint.set(entry.mint, [entry]);
	}

	const initialTimestamp = earliestTradeAt ?? now;
	const cashMoves: CashMovement[] = [
		{
			id: 'cash-mig-initial',
			type: 'deposit',
			amountUsdc: DEFAULT_USDC_BALANCE,
			balanceAfter: DEFAULT_USDC_BALANCE,
			note: CLOSED_REALIZED_NOTE,
			timestamp: initialTimestamp
		}
	];

	// 3. Holdings become open positions.
	const holdingsRaw = source.holdings;
	const holdings: Record<string, LegacyHolding> =
		holdingsRaw && typeof holdingsRaw === 'object' && !Array.isArray(holdingsRaw)
			? (holdingsRaw as Record<string, LegacyHolding>)
			: {};
	const heldByMint = new Map<string, { mint: string; symbol: string; amount: number; avgEntry: number }>();
	for (const [key, holding] of Object.entries(holdings)) {
		const amount = Number(holding?.amount);
		if (!holding || !Number.isFinite(amount) || amount <= EPSILON) continue;
		const symbolRaw =
			typeof holding.symbol === 'string' && holding.symbol.trim() ? holding.symbol.trim() : key.trim();
		const mint = symbolRaw ? resolveSymbol(symbolRaw) : null;
		if (!mint) {
			droppedHoldings.push(symbolRaw || key);
			continue;
		}
		const avgEntry = Math.max(0, numberOr(holding.avgEntry));
		const symbol = symbolByMint.get(mint) ?? symbolRaw.toUpperCase();
		const existing = heldByMint.get(mint);
		if (existing) {
			const totalQty = existing.amount + amount;
			existing.avgEntry = totalQty > 0 ? (existing.amount * existing.avgEntry + amount * avgEntry) / totalQty : 0;
			existing.amount = totalQty;
		} else {
			heldByMint.set(mint, { mint, symbol, amount, avgEntry });
		}
	}

	// 4. Fold trades into positions; sells without a current holding create closed positions.
	const positions: Position[] = [];
	const usedClosedMints = new Set<string>();
	for (const held of heldByMint.values()) {
		const entries = tradesByMint.get(held.mint) ?? [];
		const fills = entries.map(legacyFill);
		const firstEntry = entries.find((entry) => entry.side === 'buy');
		const firstTs = entries[0]?.timestamp ?? initialTimestamp;
		const openDecision = firstEntry
			? legacyDecision('migrated', firstEntry.timestamp)
			: legacyDecision(
					LEGACY_SEEDED_MINTS.has(held.mint) ? 'demo-seed' : 'not-recorded',
					firstTs
				);
		const investedUsdc = fills
			.filter((fill) => fill.side === 'buy')
			.reduce((sum, fill) => sum + fill.usdcValue, 0);
		const returnedUsdc = fills
			.filter((fill) => fill.side === 'sell')
			.reduce((sum, fill) => sum + fill.usdcValue, 0);
		const feesUsdc = fills.reduce((sum, fill) => sum + fill.feeUsdc, 0);
		const realizedPnlUsd = fills
			.filter((fill) => fill.side === 'sell' && typeof fill.realizedPnl === 'number')
			.reduce((sum, fill) => sum + (fill.realizedPnl ?? 0), 0);
		positions.push({
			id: `pos-mig-${held.mint.slice(0, 8)}`,
			mint: held.mint,
			symbol: held.symbol,
			status: 'open',
			openedAt: firstTs,
			closedAt: null,
			fills,
			remainingAmount: held.amount,
			avgEntry: held.avgEntry,
			costBasis: held.amount * held.avgEntry,
			investedUsdc,
			returnedUsdc,
			feesUsdc,
			realizedPnlUsd,
			openedBy: fills[0]?.actor ?? 'system',
			openDecision,
			migrated: true
		});
	}
	for (const [mint, entries] of tradesByMint.entries()) {
		if (heldByMint.has(mint)) continue;
		const fills = entries.map(legacyFill);
		const firstTs = entries[0]?.timestamp ?? initialTimestamp;
		const lastTs = entries[entries.length - 1]?.timestamp ?? firstTs;
		const firstEntry = entries.find((entry) => entry.side === 'buy');
		const openDecision = legacyDecision('migrated', firstEntry?.timestamp ?? firstTs);
		const closeDecision = legacyDecision('migrated', lastTs);
		const investedUsdc = fills
			.filter((fill) => fill.side === 'buy')
			.reduce((sum, fill) => sum + fill.usdcValue, 0);
		const returnedUsdc = fills
			.filter((fill) => fill.side === 'sell')
			.reduce((sum, fill) => sum + fill.usdcValue, 0);
		const feesUsdc = fills.reduce((sum, fill) => sum + fill.feeUsdc, 0);
		const realizedPnlUsd = fills
			.filter((fill) => fill.side === 'sell' && typeof fill.realizedPnl === 'number')
			.reduce((sum, fill) => sum + (fill.realizedPnl ?? 0), 0);
		positions.push({
			id: `pos-mig-${mint.slice(0, 8)}`,
			mint,
			symbol: symbolByMint.get(mint) ?? entries[0]?.symbol ?? mint.slice(0, 4),
			status: 'closed',
			openedAt: firstTs,
			closedAt: lastTs,
			fills,
			remainingAmount: 0,
			avgEntry: 0,
			costBasis: 0,
			investedUsdc,
			returnedUsdc,
			feesUsdc,
			realizedPnlUsd,
			openedBy: fills[0]?.actor ?? 'system',
			openDecision,
			closeDecision,
			migrated: true
		});
		usedClosedMints.add(mint);
	}

	// 5. Open orders are kept and keyed by mint (no decision recorded).
	const openOrders: OpenOrder[] = [];
	const ordersRaw = Array.isArray(source.openOrders) ? (source.openOrders as LegacyOpenOrder[]) : [];
	ordersRaw.forEach((order, index) => {
		if (!order || typeof order !== 'object') {
			droppedOpenOrders.push(`#${index}`);
			return;
		}
		const symbolRaw = typeof order.symbol === 'string' ? order.symbol.trim() : '';
		const mint = symbolRaw ? resolveSymbol(symbolRaw) : null;
		const side = order.side === 'buy' || order.side === 'sell' ? order.side : null;
		const triggerPrice = Number(order.triggerPrice);
		const tokenAmount = Number(order.tokenAmount);
		if (!mint || !side || !Number.isFinite(triggerPrice) || triggerPrice <= 0 || !Number.isFinite(tokenAmount) || tokenAmount <= 0) {
			droppedOpenOrders.push(symbolRaw || `#${index}`);
			return;
		}
		openOrders.push({
			id: typeof order.id === 'string' && order.id ? order.id : `ord-mig-${index}-${mint.slice(0, 4)}`,
			mint,
			symbol: symbolByMint.get(mint) ?? symbolRaw.toUpperCase(),
			side,
			triggerPrice,
			tokenAmount,
			usdcValue: Math.max(0, numberOr(order.usdcValue, tokenAmount * triggerPrice)),
			createdAt: numberOr(order.createdAt, initialTimestamp),
			slippagePct: Math.max(0, numberOr(order.slippagePct, 0.5))
		});
	});

	// 6. schema v2; trades are no longer stored.
	const state: TradingStateV2 = {
		schemaVersion: 2,
		usdcBalance,
		positions,
		openOrders,
		cashMoves,
		orderEvents: [],
		equityHistory: [],
		favorites,
		selectedMint,
		timeframe
	};

	return {
		state,
		summary: emptySummary({
			fromVersion: 1,
			migrated: true,
			droppedFavorites,
			droppedSelected,
			droppedHoldings,
			droppedOpenOrders,
			droppedTrades,
			positionsMigrated: positions.length,
			tradesMigrated: tradeEntries.length,
			openOrdersMigrated: openOrders.length
		})
	};
}
