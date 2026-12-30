import type {
	CashMovement,
	EquityPoint,
	Position,
	PriceMap,
	TradingStateV2
} from './types';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export type EquityRange = '24h' | '7d' | '30d' | 'all';

export interface PortfolioMetrics {
	totalEquityUsdc: number;
	availableUsdc: number;
	lockedUsdc: number;
	openPositionsValue: number;
	openPositionsCostBasis: number;
	unrealizedPnl: number;
	realizedPnl: number;
	netDeposits: number;
	/** Total equity − net deposits (realized + unrealized, net of fees). */
	netPerformance: number;
	/** Alias of netPerformance. */
	netPnl: number;
	/** net PnL ÷ net deposits × 100; null when net deposits ≤ 0. */
	returnPct: number | null;
	closedPositionsCount: number;
	winningPositionsCount: number;
	losingPositionsCount: number;
	/** Winning closed positions ÷ closed positions (0–1); null when there are no closed positions. */
	winRate: number | null;
	/** Same as winRate, as a percentage (0–100). */
	winRatePct: number | null;
	/** Σ winning positions ÷ |Σ losing positions|; null when there are no losing positions. */
	profitFactor: number | null;
	/** Mean of rating.stars over rated closed positions; null when none are rated. */
	averageRating: number | null;
	ratedPositionsCount: number;
	bestPosition: { positionId: string; symbol: string; realizedPnlUsd: number } | null;
	worstPosition: { positionId: string; symbol: string; realizedPnlUsd: number } | null;
}

export interface EquityChartMarker extends CashMovement {}

export interface EquitySeries {
	range: EquityRange;
	points: EquityPoint[];
	markers: EquityChartMarker[];
}

/** Reads a positive price for a mint from a Map or a plain record; falls back when missing. */
export function priceForMint(prices: PriceMap | null | undefined, mint: string, fallback = 0): number {
	if (prices) {
		const raw = prices instanceof Map ? prices.get(mint) : prices[mint];
		const value = Number(raw);
		if (Number.isFinite(value) && value > 0) return value;
	}
	return fallback;
}

export function isOpenPosition(position: Position): boolean {
	return position.status === 'open' && position.remainingAmount > 1e-8;
}

/** USDC reserved by open buy limit orders. */
export function lockedUsdc(state: TradingStateV2): number {
	return state.openOrders
		.filter((order) => order.side === 'buy')
		.reduce((sum, order) => sum + (Number(order.usdcValue) || 0), 0);
}

/** Current market value of an open position. Closed positions are worth 0. */
export function positionMarketValue(position: Position, prices: PriceMap | null | undefined): number {
	if (!isOpenPosition(position)) return 0;
	const price = priceForMint(prices, position.mint, position.avgEntry || 0);
	return Math.max(0, position.remainingAmount) * price;
}

/** Total equity = available USDC + USDC locked in buy limit orders + market value of open positions. */
export function computeEquityUsdc(state: TradingStateV2, prices: PriceMap | null | undefined): number {
	let total = Number(state.usdcBalance) || 0;
	total += lockedUsdc(state);
	for (const position of state.positions) {
		if (isOpenPosition(position)) total += positionMarketValue(position, prices);
	}
	return total;
}

/** Net deposits in the cash ledger up to and including time `t` (deposits − withdrawals). */
export function netDepositsAt(state: Pick<TradingStateV2, 'cashMoves'>, t: number): number {
	let total = 0;
	for (const move of state.cashMoves) {
		if (move.timestamp > t) continue;
		total += move.type === 'deposit' ? move.amountUsdc : -move.amountUsdc;
	}
	return Number(total.toFixed(6));
}

/** Net deposits over the whole ledger. */
export function totalNetDeposits(state: Pick<TradingStateV2, 'cashMoves'>): number {
	let total = 0;
	for (const move of state.cashMoves) {
		total += move.type === 'deposit' ? move.amountUsdc : -move.amountUsdc;
	}
	return Number(total.toFixed(6));
}

export function computePortfolioMetrics(
	state: TradingStateV2,
	prices: PriceMap | null | undefined
): PortfolioMetrics {
	const locked = lockedUsdc(state);
	const available = Number(state.usdcBalance) || 0;
	const openPositions = state.positions.filter(isOpenPosition);
	const closedPositions = state.positions.filter((position) => position.status === 'closed');

	let openValue = 0;
	let openCostBasis = 0;
	let unrealizedPnl = 0;
	for (const position of openPositions) {
		const value = positionMarketValue(position, prices);
		openValue += value;
		openCostBasis += position.costBasis;
		unrealizedPnl += value - position.costBasis;
	}

	const realizedPnl = state.positions.reduce(
		(sum, position) => sum + (Number(position.realizedPnlUsd) || 0),
		0
	);
	const netDeposits = totalNetDeposits(state);
	const equity = available + locked + openValue;
	const netPerformance = equity - netDeposits;
	const returnPct = netDeposits > 0 ? (netPerformance / netDeposits) * 100 : null;

	let winning = 0;
	let losing = 0;
	let winningSum = 0;
	let losingSum = 0;
	let ratingSum = 0;
	let ratedCount = 0;
	let best: PortfolioMetrics['bestPosition'] = null;
	let worst: PortfolioMetrics['worstPosition'] = null;

	for (const position of closedPositions) {
		const pnl = Number(position.realizedPnlUsd) || 0;
		if (pnl > 0) {
			winning += 1;
			winningSum += pnl;
		} else if (pnl < 0) {
			losing += 1;
			losingSum += pnl;
		}
		if (!best || pnl > best.realizedPnlUsd) {
			best = { positionId: position.id, symbol: position.symbol, realizedPnlUsd: pnl };
		}
		if (!worst || pnl < worst.realizedPnlUsd) {
			worst = { positionId: position.id, symbol: position.symbol, realizedPnlUsd: pnl };
		}
		if (position.rating) {
			ratingSum += position.rating.stars;
			ratedCount += 1;
		}
	}

	const closedCount = closedPositions.length;
	const winRate = closedCount > 0 ? winning / closedCount : null;
	const profitFactor = losing > 0 ? winningSum / Math.abs(losingSum) : null;

	return {
		totalEquityUsdc: equity,
		availableUsdc: available,
		lockedUsdc: locked,
		openPositionsValue: openValue,
		openPositionsCostBasis: openCostBasis,
		unrealizedPnl,
		realizedPnl,
		netDeposits,
		netPerformance,
		netPnl: netPerformance,
		returnPct,
		closedPositionsCount: closedCount,
		winningPositionsCount: winning,
		losingPositionsCount: losing,
		winRate,
		winRatePct: winRate === null ? null : winRate * 100,
		profitFactor,
		averageRating: ratedCount > 0 ? ratingSum / ratedCount : null,
		ratedPositionsCount: ratedCount,
		bestPosition: best,
		worstPosition: worst
	};
}

export function equityRangeStart(range: EquityRange, now: number): number | null {
	if (range === '24h') return now - 24 * HOUR_MS;
	if (range === '7d') return now - 7 * DAY_MS;
	if (range === '30d') return now - 30 * DAY_MS;
	return null;
}

/**
 * Builds the equity/performance chart series from the stored snapshots,
 * including cash-movement markers inside the selected range.
 */
export function buildEquitySeries(
	state: Pick<TradingStateV2, 'equityHistory' | 'cashMoves'>,
	options: { range?: EquityRange; now?: number } = {}
): EquitySeries {
	const range = options.range ?? 'all';
	const latestPoint = state.equityHistory.reduce((max, point) => Math.max(max, point.t), 0);
	const now = options.now ?? Math.max(Date.now(), latestPoint);
	const start = equityRangeStart(range, now);
	const points = [...state.equityHistory]
		.filter((point) => start === null || point.t >= start)
		.sort((a, b) => a.t - b.t);
	const markers = [...state.cashMoves]
		.filter((move) => start === null || move.timestamp >= start)
		.sort((a, b) => a.timestamp - b.timestamp);
	return { range, points, markers };
}
