import { generateFakeTxSignature } from '../market.ts';
import { INITIAL_TOKENS } from '../tokens.ts';
import type { OrderSide, OrderType, PriorityTier, Timeframe } from '../types';
import {
	computeEquityUsdc,
	isOpenPosition,
	netDepositsAt,
	priceForMint
} from './metrics.ts';
import type {
	CashMovement,
	DerivedTrade,
	DerivedTransaction,
	EquityPoint,
	OpenOrder,
	OrderEvent,
	Position,
	PositionDecision,
	PositionFill,
	PriceMap,
	TradingError,
	TradingErrorCode,
	TradingStateV2
} from './types';

export const DEFAULT_USDC_BALANCE = 10_000;
export const MAX_CASH_MOVE_USDC = 10_000;
export const CLOSED_POSITIONS_CAP = 200;
export const CASH_MOVES_CAP = 500;
export const ORDER_EVENTS_CAP = 500;
export const EQUITY_HISTORY_CAP = 1_000;
export const EQUITY_HOURLY_DAYS = 30;
export const SWAP_FEE_RATE = 0.001;

export const PRIORITY_FEE_SOL: Record<PriorityTier, number> = {
	normal: 0.00005,
	fast: 0.0005,
	turbo: 0.0025
};

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const EPSILON = 1e-8;
const VALID_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

const SOL_TOKEN = INITIAL_TOKENS.find((token) => token.symbol === 'SOL') ?? INITIAL_TOKENS[0];
export const DEFAULT_SOL_MINT = SOL_TOKEN.mint;
export const DEFAULT_SOL_PRICE = SOL_TOKEN.price;
export const DEFAULT_FAVORITE_MINTS: string[] = ['SOL', 'JUP', 'WIF', 'BONK']
	.map((symbol) => INITIAL_TOKENS.find((token) => token.symbol === symbol)?.mint)
	.filter((mint): mint is string => Boolean(mint));

export const TRADING_ERROR_MESSAGES: Record<TradingErrorCode, string> = {
	INVALID_AMOUNT: 'Enter an amount greater than 0.',
	INVALID_PRICE: 'Enter a price greater than 0.',
	INVALID_ORDER: 'Check the limit price and order amount.',
	INVALID_RATING: 'Choose between 1 and 5 stars.',
	INVALID_COMMENT: 'Add a comment explaining the rating.',
	INVALID_CASH_AMOUNT: 'Enter an amount greater than 0.',
	CASH_LIMIT_EXCEEDED: 'The maximum is 10,000 USDC per deposit or withdrawal.',
	INSUFFICIENT_USDC: 'Insufficient USDC balance.',
	INSUFFICIENT_TOKEN: 'Insufficient token balance.',
	POSITION_NOT_FOUND: 'No open position was found for this token.',
	POSITION_NOT_OPEN: 'This position is not open.',
	POSITION_NOT_CLOSED: 'Only closed positions can be rated.',
	ORDER_NOT_FOUND: 'The limit order was not found.',
	ORDER_NOT_FILLABLE: 'The limit order can no longer be filled against the position.'
};

export function tradingError(code: TradingErrorCode): TradingError {
	return { ok: false, code, message: TRADING_ERROR_MESSAGES[code] };
}

export type TradingResult<T = object> = ({ ok: true; state: TradingStateV2 } & T) | TradingError;

function clonePlain<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

/** Deep-clones a state (safe for Svelte $state proxies because JSON serialization is used). */
export function cloneTradingState(state: TradingStateV2): TradingStateV2 {
	return clonePlain(state);
}

function isValidTimeframe(value: unknown): value is Timeframe {
	return typeof value === 'string' && VALID_TIMEFRAMES.includes(value as Timeframe);
}

function randomSuffix(): string {
	return Math.random().toString(36).slice(2, 7);
}

function roundUsdc(value: number): number {
	return Number(value.toFixed(6));
}

export interface FreshStateOptions {
	now?: number;
	favorites?: string[];
	selectedMint?: string;
	timeframe?: Timeframe;
	depositNote?: string;
}

/** A new paper account: 10,000 USDC recorded as an initial deposit, no positions. */
export function createFreshTradingState(options: FreshStateOptions = {}): TradingStateV2 {
	const now = options.now ?? Date.now();
	const favorites = options.favorites
		? [...new Set(options.favorites.filter((mint): mint is string => typeof mint === 'string' && mint.length > 0))]
		: [...DEFAULT_FAVORITE_MINTS];
	return {
		schemaVersion: 2,
		usdcBalance: DEFAULT_USDC_BALANCE,
		positions: [],
		openOrders: [],
		cashMoves: [
			{
				id: `cash-${now}-initial`,
				type: 'deposit',
				amountUsdc: DEFAULT_USDC_BALANCE,
				balanceAfter: DEFAULT_USDC_BALANCE,
				note: options.depositNote ?? 'Initial deposit',
				timestamp: now
			}
		],
		orderEvents: [],
		equityHistory: [],
		favorites,
		selectedMint: options.selectedMint ?? DEFAULT_SOL_MINT,
		timeframe: isValidTimeframe(options.timeframe) ? options.timeframe : '15m'
	};
}

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

export function getOpenPositions(state: Pick<TradingStateV2, 'positions'>): Position[] {
	return state.positions.filter(isOpenPosition);
}

export function getClosedPositions(state: Pick<TradingStateV2, 'positions'>): Position[] {
	return state.positions
		.filter((position) => position.status === 'closed')
		.sort((a, b) => (b.closedAt ?? b.openedAt) - (a.closedAt ?? a.openedAt));
}

export function findOpenPositionByMint(
	state: Pick<TradingStateV2, 'positions'>,
	mint: string
): Position | undefined {
	return state.positions.find(
		(position) => position.mint === mint && position.status === 'open' && position.remainingAmount > EPSILON
	);
}

/** Tokens reserved by open sell limit orders for this mint. */
export function reservedSellAmount(state: Pick<TradingStateV2, 'openOrders'>, mint: string): number {
	return state.openOrders
		.filter((order) => order.mint === mint && order.side === 'sell')
		.reduce((sum, order) => sum + (Number(order.tokenAmount) || 0), 0);
}

/** Tokens of the open position that can be sold now (remaining amount minus open sell limits). */
export function availableTokenAmount(state: TradingStateV2, mint: string): number {
	const position = findOpenPositionByMint(state, mint);
	if (!position) return 0;
	return Math.max(0, position.remainingAmount - reservedSellAmount(state, mint));
}

/** Flattens position fills into the derived trade history, newest first. */
export function derivedTrades(state: Pick<TradingStateV2, 'positions'>): DerivedTrade[] {
	const rows: DerivedTrade[] = [];
	for (const position of state.positions) {
		for (const fill of position.fills) {
			rows.push({
				id: fill.id,
				positionId: position.id,
				mint: position.mint,
				symbol: position.symbol,
				side: fill.side,
				orderType: fill.orderType,
				price: fill.price,
				tokenAmount: fill.tokenAmount,
				usdcValue: fill.usdcValue,
				feeUsdc: fill.feeUsdc,
				realizedPnl: fill.realizedPnl,
				timestamp: fill.timestamp,
				txSignature: fill.txSignature,
				actor: fill.actor,
				decision: fill.decision
			});
		}
	}
	return rows.sort((a, b) => b.timestamp - a.timestamp);
}

/** Combines fills, limit-order events and cash movements, newest first. */
export function derivedTransactions(state: TradingStateV2): DerivedTransaction[] {
	const rows: DerivedTransaction[] = [];
	for (const trade of derivedTrades(state)) rows.push({ kind: 'fill', ...trade });
	for (const event of state.orderEvents) {
		rows.push({
			kind: 'order',
			id: event.id,
			timestamp: event.timestamp,
			orderId: event.orderId,
			mint: event.mint,
			side: event.side,
			type: event.type,
			usdcValue: event.usdcValue
		});
	}
	for (const move of state.cashMoves) rows.push({ kind: 'cash', ...move });
	return rows.sort((a, b) => b.timestamp - a.timestamp);
}

/**
 * Number of consecutive losses among positions closed by the team (most recent first).
 * Manual closes are ignored and do not break the streak.
 */
export function lossStreak(state: Pick<TradingStateV2, 'positions'>): number {
	const teamClosed = state.positions
		.filter((position) => position.status === 'closed' && position.closeDecision?.kind === 'agent')
		.sort((a, b) => (b.closedAt ?? b.openedAt) - (a.closedAt ?? a.openedAt));
	let streak = 0;
	for (const position of teamClosed) {
		if (position.realizedPnlUsd < 0) streak += 1;
		else break;
	}
	return streak;
}

// ---------------------------------------------------------------------------
// Retention
// ---------------------------------------------------------------------------

function closedRemovalPriority(a: Position, b: Position): number {
	const aRated = a.rating ? 1 : 0;
	const bRated = b.rating ? 1 : 0;
	if (aRated !== bRated) return aRated - bRated;
	return (a.closedAt ?? a.openedAt) - (b.closedAt ?? b.openedAt);
}

/** Keeps open positions plus at most 200 closed positions: oldest unrated first, then oldest. */
export function pruneClosedPositions(positions: Position[]): Position[] {
	const closed = positions.filter((position) => position.status === 'closed');
	if (closed.length <= CLOSED_POSITIONS_CAP) return positions;
	const excess = closed.length - CLOSED_POSITIONS_CAP;
	const removed = new Set(
		[...closed]
			.sort(closedRemovalPriority)
			.slice(0, excess)
			.map((position) => position.id)
	);
	return positions.filter((position) => !removed.has(position.id));
}

export function pruneCashMoves(moves: CashMovement[]): CashMovement[] {
	if (moves.length <= CASH_MOVES_CAP) return moves;
	return [...moves].sort((a, b) => a.timestamp - b.timestamp).slice(-CASH_MOVES_CAP);
}

export function pruneOrderEvents(events: OrderEvent[]): OrderEvent[] {
	if (events.length <= ORDER_EVENTS_CAP) return events;
	return [...events].sort((a, b) => a.timestamp - b.timestamp).slice(-ORDER_EVENTS_CAP);
}

/**
 * Keeps hourly snapshots for the last 30 days, older points are thinned to one per day,
 * and the total is capped at 1,000 points.
 */
export function pruneEquityHistory(history: EquityPoint[], now: number): EquityPoint[] {
	if (history.length === 0) return history;
	const cutoff = now - EQUITY_HOURLY_DAYS * DAY_MS;
	const sorted = [...history].sort((a, b) => a.t - b.t);
	const oldByDay = new Map<number, EquityPoint>();
	const recent: EquityPoint[] = [];
	for (const point of sorted) {
		if (point.t < cutoff) {
			const day = Math.floor(point.t / DAY_MS);
			oldByDay.set(day, point);
		} else {
			recent.push(point);
		}
	}
	const combined = [...oldByDay.entries()]
		.sort((a, b) => a[0] - b[0])
		.map(([, point]) => point)
		.concat(recent);
	return combined.slice(-EQUITY_HISTORY_CAP);
}

function appendEquityPoint(
	state: TradingStateV2,
	prices: PriceMap | undefined,
	now: number,
	force: boolean
): boolean {
	const last = state.equityHistory[state.equityHistory.length - 1];
	if (!force && last && Math.floor(last.t / HOUR_MS) === Math.floor(now / HOUR_MS)) {
		return false;
	}
	const equity = roundUsdc(computeEquityUsdc(state, prices));
	const performance = roundUsdc(equity - netDepositsAt(state, now));
	state.equityHistory.push({ t: now, equity, performance });
	state.equityHistory = pruneEquityHistory(state.equityHistory, now);
	return true;
}

/**
 * Pure helper that appends an equity snapshot to a cloned state.
 * Price syncs call it with { force: false } (one point per hour);
 * fills and cash movements record with force (the default).
 */
export function recordEquityPoint(
	state: TradingStateV2,
	prices: PriceMap | undefined,
	now: number = Date.now(),
	options: { force?: boolean } = {}
): { state: TradingStateV2; added: boolean } {
	const draft = cloneTradingState(state);
	const added = appendEquityPoint(draft, prices, now, options.force ?? true);
	return { state: draft, added };
}

// ---------------------------------------------------------------------------
// Position and fill helpers
// ---------------------------------------------------------------------------

function defaultDecision(now: number, reason: string): PositionDecision {
	return { kind: 'none', reason, capturedAt: now };
}

function normalizeDecision(decision: PositionDecision | undefined, now: number): PositionDecision {
	if (!decision) return defaultDecision(now, 'not-recorded');
	const cloned = clonePlain(decision);
	if (!Number.isFinite(cloned.capturedAt)) cloned.capturedAt = now;
	if (cloned.note !== undefined) {
		const trimmed = String(cloned.note).trim();
		cloned.note = trimmed || undefined;
	}
	return cloned;
}

function makeFill(params: {
	id: string;
	side: OrderSide;
	orderType: OrderType;
	price: number;
	tokenAmount: number;
	usdcValue: number;
	feeUsdc: number;
	realizedPnl?: number;
	timestamp: number;
	actor: 'user' | 'agent' | 'system';
	decision: PositionDecision;
	txSignature: string;
}): PositionFill {
	return {
		id: params.id,
		side: params.side,
		orderType: params.orderType,
		price: params.price,
		tokenAmount: params.tokenAmount,
		usdcValue: params.usdcValue,
		feeUsdc: params.feeUsdc,
		...(params.realizedPnl !== undefined ? { realizedPnl: params.realizedPnl } : {}),
		timestamp: params.timestamp,
		actor: params.actor,
		decision: params.decision,
		txSignature: params.txSignature
	};
}

interface EntryParams {
	mint: string;
	symbol: string;
	price: number;
	tokenAmount: number;
	usdcValue: number;
	feeUsdc: number;
	timestamp: number;
	actor: 'user' | 'agent' | 'system';
	orderType: OrderType;
	decision: PositionDecision;
	fillId: string;
	txSignature: string;
	positionId?: string;
}

function recordEntry(state: TradingStateV2, params: EntryParams): { position: Position; fill: PositionFill } {
	const fill = makeFill({
		id: params.fillId,
		side: 'buy',
		orderType: params.orderType,
		price: params.price,
		tokenAmount: params.tokenAmount,
		usdcValue: params.usdcValue,
		feeUsdc: params.feeUsdc,
		timestamp: params.timestamp,
		actor: params.actor,
		decision: params.decision,
		txSignature: params.txSignature
	});

	let position = findOpenPositionByMint(state, params.mint);
	if (position) {
		position.remainingAmount += params.tokenAmount;
		position.costBasis += params.usdcValue;
		position.investedUsdc += params.usdcValue;
		position.feesUsdc += params.feeUsdc;
		position.avgEntry = position.remainingAmount > 0 ? position.costBasis / position.remainingAmount : 0;
		position.fills.push(fill);
	} else {
		const now = params.timestamp;
		position = {
			id: params.positionId ?? `pos-${now}-${params.mint.slice(0, 4)}-${randomSuffix()}`,
			mint: params.mint,
			symbol: params.symbol,
			status: 'open',
			openedAt: now,
			closedAt: null,
			fills: [],
			remainingAmount: params.tokenAmount,
			avgEntry: params.tokenAmount > 0 ? params.usdcValue / params.tokenAmount : 0,
			costBasis: params.usdcValue,
			investedUsdc: params.usdcValue,
			returnedUsdc: 0,
			feesUsdc: params.feeUsdc,
			realizedPnlUsd: 0,
			openedBy: params.actor,
			openDecision: params.decision
		};
		position.fills.push(fill);
		state.positions.push(position);
	}
	return { position, fill };
}

interface ExitParams {
	mint: string;
	price: number;
	tokenAmount: number;
	feeRate: number;
	priorityFeeUsdc: number;
	timestamp: number;
	actor: 'user' | 'agent' | 'system';
	orderType: OrderType;
	decision: PositionDecision;
	fillId: string;
	txSignature: string;
}

function recordExit(
	state: TradingStateV2,
	params: ExitParams
): { ok: true; position: Position; fill: PositionFill; closed: boolean; realizedPnl: number } | TradingError {
	const position = findOpenPositionByMint(state, params.mint);
	if (!position) return tradingError('POSITION_NOT_FOUND');
	if (!(params.tokenAmount > 0) || params.tokenAmount > position.remainingAmount + EPSILON) {
		return tradingError('INSUFFICIENT_TOKEN');
	}
	const actualSellQty = Math.min(params.tokenAmount, position.remainingAmount);
	const grossUsdc = actualSellQty * params.price;
	const totalFee = grossUsdc * params.feeRate + params.priorityFeeUsdc;
	const netUsdc = Math.max(0, grossUsdc - totalFee);
	const realizedPnl = netUsdc - actualSellQty * position.avgEntry;

	position.remainingAmount = Math.max(0, position.remainingAmount - actualSellQty);
	if (position.remainingAmount <= EPSILON) {
		position.remainingAmount = 0;
		position.avgEntry = 0;
		position.costBasis = 0;
		position.status = 'closed';
		position.closedAt = params.timestamp;
		position.closeDecision = params.decision;
	} else {
		position.costBasis = position.remainingAmount * position.avgEntry;
	}
	position.returnedUsdc += netUsdc;
	position.feesUsdc += totalFee;
	position.realizedPnlUsd += realizedPnl;

	const fill = makeFill({
		id: params.fillId,
		side: 'sell',
		orderType: params.orderType,
		price: params.price,
		tokenAmount: actualSellQty,
		usdcValue: netUsdc,
		feeUsdc: totalFee,
		realizedPnl,
		timestamp: params.timestamp,
		actor: params.actor,
		decision: params.decision,
		txSignature: params.txSignature
	});
	position.fills.push(fill);
	state.usdcBalance = Math.max(0, state.usdcBalance + netUsdc);

	return { ok: true, position, fill, closed: position.status === 'closed', realizedPnl };
}

function findPositionById(state: Pick<TradingStateV2, 'positions'>, positionId: string): Position | undefined {
	return state.positions.find((position) => position.id === positionId);
}

// ---------------------------------------------------------------------------
// Market orders
// ---------------------------------------------------------------------------

export interface MarketOrderParams {
	mint: string;
	symbol: string;
	side: OrderSide;
	/** USDC to spend on a buy, token quantity to sell on a sell. */
	inputAmount: number;
	/** Current token price; slippage is applied on top. */
	price: number;
	slippagePct: number;
	priority: PriorityTier;
	solPrice: number;
	decision?: PositionDecision;
	actor?: 'user' | 'agent' | 'system';
	prices?: PriceMap;
	now?: number;
	fillId?: string;
	txSignature?: string;
}

export interface MarketOrderResult {
	fill: PositionFill;
	positionId: string;
	position: Position;
	closed: boolean;
}

export function executeMarketOrder(
	state: TradingStateV2,
	params: MarketOrderParams
): TradingResult<MarketOrderResult> {
	if (!params.mint) return tradingError('INVALID_ORDER');
	if (!Number.isFinite(params.price) || params.price <= 0) return tradingError('INVALID_PRICE');
	if (!Number.isFinite(params.inputAmount) || params.inputAmount <= 0) return tradingError('INVALID_AMOUNT');

	const now = params.now ?? Date.now();
	const draft = cloneTradingState(state);
	const decision = normalizeDecision(params.decision, now);
	const actor = params.actor ?? 'user';
	const slippagePct = Math.max(0, Math.min(5, Number(params.slippagePct) || 0));
	const slippageFactor = (slippagePct * 0.12) / 100;
	const execPrice =
		params.side === 'buy' ? params.price * (1 + slippageFactor) : params.price * (1 - slippageFactor);
	const priorityFeeUsdc = (PRIORITY_FEE_SOL[params.priority] ?? 0) * (Number(params.solPrice) || 0);
	const fillId = params.fillId ?? `tr-${now}-${randomSuffix()}`;
	const txSignature = params.txSignature ?? generateFakeTxSignature();

	if (params.side === 'buy') {
		const usdcSpend = params.inputAmount;
		if (usdcSpend > draft.usdcBalance + 1e-6) return tradingError('INSUFFICIENT_USDC');
		const swapFee = usdcSpend * SWAP_FEE_RATE;
		const totalFee = swapFee + priorityFeeUsdc;
		const netForTokens = Math.max(0, usdcSpend - totalFee);
		const receivedQty = netForTokens / execPrice;
		if (!(receivedQty > 0)) return tradingError('INVALID_AMOUNT');

		draft.usdcBalance = Math.max(0, draft.usdcBalance - usdcSpend);
		const { position, fill } = recordEntry(draft, {
			mint: params.mint,
			symbol: params.symbol,
			price: execPrice,
			tokenAmount: receivedQty,
			usdcValue: usdcSpend,
			feeUsdc: totalFee,
			timestamp: now,
			actor,
			orderType: 'market',
			decision,
			fillId,
			txSignature
		});
		appendEquityPoint(draft, params.prices, now, true);
		return { ok: true, state: draft, fill, positionId: position.id, position, closed: false };
	}

	const position = findOpenPositionByMint(draft, params.mint);
	if (!position) return tradingError('POSITION_NOT_FOUND');
	const available = availableTokenAmount(draft, params.mint);
	if (params.inputAmount > available + EPSILON) return tradingError('INSUFFICIENT_TOKEN');
	const sellQty = Math.min(params.inputAmount, available);
	if (!(sellQty > 0)) return tradingError('INSUFFICIENT_TOKEN');

	const exit = recordExit(draft, {
		mint: params.mint,
		price: execPrice,
		tokenAmount: sellQty,
		feeRate: SWAP_FEE_RATE,
		priorityFeeUsdc,
		timestamp: now,
		actor,
		orderType: 'market',
		decision,
		fillId,
		txSignature
	});
	if (!exit.ok) return exit;
	draft.positions = pruneClosedPositions(draft.positions);
	appendEquityPoint(draft, params.prices, now, true);
	return {
		ok: true,
		state: draft,
		fill: exit.fill,
		positionId: exit.position.id,
		position: exit.position,
		closed: exit.closed
	};
}

// ---------------------------------------------------------------------------
// Limit orders
// ---------------------------------------------------------------------------

export interface LimitOrderParams {
	mint: string;
	symbol: string;
	side: OrderSide;
	triggerPrice: number;
	/** USDC to spend for a buy, token quantity to sell for a sell. */
	amount: number;
	slippagePct: number;
	decision?: PositionDecision;
	now?: number;
	orderId?: string;
}

export function placeLimitOrder(
	state: TradingStateV2,
	params: LimitOrderParams
): TradingResult<{ order: OpenOrder }> {
	if (!params.mint) return tradingError('INVALID_ORDER');
	if (!Number.isFinite(params.triggerPrice) || params.triggerPrice <= 0) return tradingError('INVALID_PRICE');
	if (!Number.isFinite(params.amount) || params.amount <= 0) return tradingError('INVALID_AMOUNT');

	const now = params.now ?? Date.now();
	const draft = cloneTradingState(state);
	const slippagePct = Math.max(0, Number(params.slippagePct) || 0);
	const orderId = params.orderId ?? `ord-${now}-${randomSuffix()}`;
	let tokenAmount: number;
	let usdcValue: number;

	if (params.side === 'buy') {
		usdcValue = params.amount;
		if (usdcValue > draft.usdcBalance + 1e-6) return tradingError('INSUFFICIENT_USDC');
		draft.usdcBalance = Math.max(0, draft.usdcBalance - usdcValue);
		tokenAmount = usdcValue / params.triggerPrice;
	} else {
		const position = findOpenPositionByMint(draft, params.mint);
		if (!position) return tradingError('POSITION_NOT_FOUND');
		const available = availableTokenAmount(draft, params.mint);
		if (params.amount > available + EPSILON) return tradingError('INSUFFICIENT_TOKEN');
		tokenAmount = params.amount;
		usdcValue = tokenAmount * params.triggerPrice;
	}

	const order: OpenOrder = {
		id: orderId,
		mint: params.mint,
		symbol: params.symbol,
		side: params.side,
		triggerPrice: params.triggerPrice,
		tokenAmount,
		usdcValue,
		createdAt: now,
		slippagePct,
		...(params.decision ? { decision: normalizeDecision(params.decision, now) } : {})
	};
	draft.openOrders.unshift(order);
	const event: OrderEvent = {
		id: `oe-${now}-${randomSuffix()}`,
		orderId: order.id,
		mint: order.mint,
		side: order.side,
		type: 'placed',
		usdcValue: order.usdcValue,
		timestamp: now
	};
	draft.orderEvents = pruneOrderEvents([...draft.orderEvents, event]);
	return { ok: true, state: draft, order };
}

export function cancelLimitOrder(
	state: TradingStateV2,
	orderId: string,
	options: { now?: number } = {}
): TradingResult<{ order: OpenOrder }> {
	const draft = cloneTradingState(state);
	const index = draft.openOrders.findIndex((order) => order.id === orderId);
	if (index < 0) return tradingError('ORDER_NOT_FOUND');
	const now = options.now ?? Date.now();
	const [order] = draft.openOrders.splice(index, 1);
	if (order.side === 'buy') {
		draft.usdcBalance = Math.max(0, draft.usdcBalance + order.usdcValue);
	}
	const event: OrderEvent = {
		id: `oe-${now}-${randomSuffix()}`,
		orderId: order.id,
		mint: order.mint,
		side: order.side,
		type: 'cancelled',
		usdcValue: order.usdcValue,
		timestamp: now
	};
	draft.orderEvents = pruneOrderEvents([...draft.orderEvents, event]);
	return { ok: true, state: draft, order };
}

export interface FillLimitOrderOptions {
	now?: number;
	prices?: PriceMap;
	fillId?: string;
	txSignature?: string;
}

/**
 * Fills a limit order at its trigger price. Buy orders were already funded at placement;
 * sell orders sell from the open position. No priority fee is charged on limit fills.
 */
export function fillLimitOrder(
	state: TradingStateV2,
	orderId: string,
	options: FillLimitOrderOptions = {}
): TradingResult<MarketOrderResult & { order: OpenOrder }> {
	const draft = cloneTradingState(state);
	const index = draft.openOrders.findIndex((order) => order.id === orderId);
	if (index < 0) return tradingError('ORDER_NOT_FOUND');
	const order = draft.openOrders[index];
	const now = options.now ?? Date.now();
	const decision = normalizeDecision(
		order.decision ?? defaultDecision(order.createdAt, 'limit-order'),
		order.createdAt
	);
	const fillId = options.fillId ?? `tr-${now}-${randomSuffix()}`;
	const txSignature = options.txSignature ?? generateFakeTxSignature();

	if (order.side === 'buy') {
		draft.openOrders.splice(index, 1);
		const execPrice = order.triggerPrice;
		const grossUsdc = order.tokenAmount * execPrice;
		const feeUsdc = grossUsdc * SWAP_FEE_RATE;
		const netTokens = Math.max(0, (order.usdcValue - feeUsdc) / execPrice);
		if (!(netTokens > 0)) return tradingError('ORDER_NOT_FILLABLE');
		const { position, fill } = recordEntry(draft, {
			mint: order.mint,
			symbol: order.symbol,
			price: execPrice,
			tokenAmount: netTokens,
			usdcValue: order.usdcValue,
			feeUsdc,
			timestamp: now,
			actor: 'system',
			orderType: 'limit',
			decision,
			fillId,
			txSignature
		});
		appendEquityPoint(draft, options.prices, now, true);
		return {
			ok: true,
			state: draft,
			fill,
			order,
			positionId: position.id,
			position,
			closed: false
		};
	}

	// A sell limit order is checked against the tokens available once this order is removed.
	draft.openOrders.splice(index, 1);
	const position = findOpenPositionByMint(draft, order.mint);
	if (!position) return tradingError('POSITION_NOT_FOUND');
	const available = availableTokenAmount(draft, order.mint);
	if (order.tokenAmount > available + EPSILON) return tradingError('ORDER_NOT_FILLABLE');
	const exit = recordExit(draft, {
		mint: order.mint,
		price: order.triggerPrice,
		tokenAmount: order.tokenAmount,
		feeRate: SWAP_FEE_RATE,
		priorityFeeUsdc: 0,
		timestamp: now,
		actor: 'system',
		orderType: 'limit',
		decision,
		fillId,
		txSignature
	});
	if (!exit.ok) return exit;
	draft.positions = pruneClosedPositions(draft.positions);
	appendEquityPoint(draft, options.prices, now, true);
	return {
		ok: true,
		state: draft,
		fill: exit.fill,
		order,
		positionId: exit.position.id,
		position: exit.position,
		closed: exit.closed
	};
}

export interface FillTriggeredResult {
	state: TradingStateV2;
	filled: PositionFill[];
	filledOrderIds: string[];
	errors: TradingError[];
}

/** Fills every open limit order whose trigger is reached by the supplied price map. */
export function fillTriggeredLimitOrders(
	state: TradingStateV2,
	prices: PriceMap,
	options: { now?: number } = {}
): FillTriggeredResult {
	let current = cloneTradingState(state);
	const filled: PositionFill[] = [];
	const filledOrderIds: string[] = [];
	const errors: TradingError[] = [];
	const now = options.now ?? Date.now();
	const orderIds = current.openOrders.map((order) => order.id);

	for (const orderId of orderIds) {
		const order = current.openOrders.find((item) => item.id === orderId);
		if (!order) continue;
		const price = priceForMint(prices, order.mint, 0);
		if (!(price > 0)) continue;
		const hit =
			(order.side === 'buy' && price <= order.triggerPrice) ||
			(order.side === 'sell' && price >= order.triggerPrice);
		if (!hit) continue;
		const result = fillLimitOrder(current, orderId, { now, prices });
		if (result.ok) {
			current = result.state;
			filled.push(result.fill);
			filledOrderIds.push(orderId);
		} else {
			errors.push(result);
		}
	}
	return { state: current, filled, filledOrderIds, errors };
}

// ---------------------------------------------------------------------------
// Cash ledger
// ---------------------------------------------------------------------------

export interface CashMoveParams {
	amountUsdc: number;
	note?: string;
	prices?: PriceMap;
	now?: number;
	id?: string;
}

function applyCashMove(
	state: TradingStateV2,
	type: 'deposit' | 'withdraw',
	params: CashMoveParams
): TradingResult<{ movement: CashMovement }> {
	const amount = Number(params.amountUsdc);
	if (!Number.isFinite(amount) || amount <= 0) return tradingError('INVALID_CASH_AMOUNT');
	if (amount > MAX_CASH_MOVE_USDC + 1e-9) return tradingError('CASH_LIMIT_EXCEEDED');
	const now = params.now ?? Date.now();
	const draft = cloneTradingState(state);
	if (type === 'withdraw' && amount > draft.usdcBalance + 1e-6) return tradingError('INSUFFICIENT_USDC');
	const nextBalance =
		type === 'deposit'
			? roundUsdc(draft.usdcBalance + amount)
			: roundUsdc(Math.max(0, draft.usdcBalance - amount));
	draft.usdcBalance = nextBalance;
	const movement: CashMovement = {
		id: params.id ?? `cash-${now}-${randomSuffix()}`,
		type,
		amountUsdc: roundUsdc(amount),
		balanceAfter: nextBalance,
		...(params.note?.trim() ? { note: params.note.trim() } : {}),
		timestamp: now
	};
	draft.cashMoves = pruneCashMoves([...draft.cashMoves, movement]);
	appendEquityPoint(draft, params.prices, now, true);
	return { ok: true, state: draft, movement };
}

/** Adds paper USDC (at most 10,000 per movement). */
export function deposit(state: TradingStateV2, params: CashMoveParams): TradingResult<{ movement: CashMovement }> {
	return applyCashMove(state, 'deposit', params);
}

/** Withdraws paper USDC (at most 10,000 per movement and never more than the available balance). */
export function withdraw(state: TradingStateV2, params: CashMoveParams): TradingResult<{ movement: CashMovement }> {
	return applyCashMove(state, 'withdraw', params);
}

// ---------------------------------------------------------------------------
// Notes, rating and team watch
// ---------------------------------------------------------------------------

export interface RatingParams {
	positionId: string;
	stars: 1 | 2 | 3 | 4 | 5;
	comment: string;
	now?: number;
}

/** Rates a closed position. The first rating date is preserved when the rating changes. */
export function ratePosition(
	state: TradingStateV2,
	params: RatingParams
): TradingResult<{ position: Position }> {
	const stars = Number(params.stars);
	if (!Number.isInteger(stars) || stars < 1 || stars > 5) return tradingError('INVALID_RATING');
	const comment = String(params.comment ?? '').trim();
	if (!comment) return tradingError('INVALID_COMMENT');
	const draft = cloneTradingState(state);
	const position = findPositionById(draft, params.positionId);
	if (!position) return tradingError('POSITION_NOT_FOUND');
	if (position.status !== 'closed') return tradingError('POSITION_NOT_CLOSED');
	const now = params.now ?? Date.now();
	const existing = position.rating;
	position.rating = {
		stars: stars as 1 | 2 | 3 | 4 | 5,
		comment,
		ratedAt: existing?.ratedAt ?? now,
		updatedAt: now
	};
	return { ok: true, state: draft, position };
}

/** Sets the opening or closing note of a position (and mirrors it to the matching fill). */
export function setPositionNote(
	state: TradingStateV2,
	positionId: string,
	scope: 'open' | 'close',
	note: string | undefined,
	options: { now?: number } = {}
): TradingResult<{ position: Position }> {
	const draft = cloneTradingState(state);
	const position = findPositionById(draft, positionId);
	if (!position) return tradingError('POSITION_NOT_FOUND');
	const cleaned = typeof note === 'string' ? note.trim() : '';
	if (scope === 'close') {
		if (position.status !== 'closed') return tradingError('POSITION_NOT_CLOSED');
		if (!position.closeDecision) {
			position.closeDecision = {
				kind: 'none',
				reason: 'not-recorded',
				capturedAt: options.now ?? position.closedAt ?? Date.now()
			};
		}
		position.closeDecision.note = cleaned || undefined;
		const lastExit = [...position.fills].reverse().find((fill) => fill.side === 'sell');
		if (lastExit) lastExit.decision.note = position.closeDecision.note;
	} else {
		position.openDecision.note = cleaned || undefined;
		const firstEntry = position.fills.find((fill) => fill.side === 'buy');
		if (firstEntry) firstEntry.decision.note = position.openDecision.note;
	}
	return { ok: true, state: draft, position };
}

/** Turns the team watch flag on or off for an open position. */
export function setTeamWatch(
	state: TradingStateV2,
	positionId: string,
	enabled: boolean
): TradingResult<{ position: Position }> {
	const draft = cloneTradingState(state);
	const position = findPositionById(draft, positionId);
	if (!position) return tradingError('POSITION_NOT_FOUND');
	if (position.status !== 'open') return tradingError('POSITION_NOT_OPEN');
	position.teamWatch = Boolean(enabled);
	return { ok: true, state: draft, position };
}

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

/** Resets the paper account (positions, orders, fills, ledger, history, ratings). Keeps preferences. */
export function resetAccount(
	state: TradingStateV2,
	options: { now?: number } = {}
): TradingStateV2 {
	return createFreshTradingState({
		now: options.now,
		favorites: [...state.favorites],
		selectedMint: state.selectedMint,
		timeframe: state.timeframe
	});
}

// Re-export a couple of metrics helpers used by engine callers.
export { computeEquityUsdc, priceForMint };
