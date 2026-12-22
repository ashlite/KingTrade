import type { CandlePoint, OrderBookRow, OrderSide, Timeframe, TradeTapeEntry } from './types';

export function getPriceDecimals(price: number): number {
	if (!Number.isFinite(price) || price <= 0) return 2;
	if (price >= 1000) return 2;
	if (price >= 10) return 2;
	if (price >= 1) return 3;
	if (price >= 0.1) return 4;
	if (price >= 0.01) return 5;
	if (price >= 0.0001) return 8;
	// Harga mikro (mis. token meme baru): tampilkan ~4 angka signifikan, maksimal 14 desimal.
	return Math.min(14, Math.max(8, Math.ceil(-Math.log10(price)) + 3));
}

export function formatPrice(price: number): string {
	if (!Number.isFinite(price)) return '$0.00';
	const decimals = getPriceDecimals(price);
	return `$${price.toLocaleString('en-US', {
		minimumFractionDigits: decimals,
		maximumFractionDigits: decimals
	})}`;
}

export function formatPriceRaw(price: number): string {
	if (!Number.isFinite(price)) return '0.00';
	const decimals = getPriceDecimals(price);
	return price.toFixed(decimals);
}

export function formatUsdc(value: number): string {
	if (!Number.isFinite(value)) return '$0.00';
	const abs = Math.abs(value);
	const sign = value < 0 ? '-' : '';
	return `${sign}$${abs.toLocaleString('en-US', {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	})}`;
}

export function formatCompact(value: number): string {
	if (!Number.isFinite(value)) return '$0';
	if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
	if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
	if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
	return `$${value.toFixed(2)}`;
}

export function formatQty(qty: number): string {
	if (!Number.isFinite(qty) || qty === 0) return '0';
	if (qty >= 1_000_000) return `${(qty / 1_000_000).toFixed(2)}M`;
	if (qty >= 10_000) return `${(qty / 1_000).toFixed(2)}K`;
	if (qty >= 100) return qty.toLocaleString('en-US', { maximumFractionDigits: 2 });
	if (qty >= 1) return qty.toLocaleString('en-US', { maximumFractionDigits: 4 });
	return qty.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

export function formatPercent(value: number): string {
	if (!Number.isFinite(value)) return '0.00%';
	const sign = value > 0 ? '+' : '';
	return `${sign}${value.toFixed(2)}%`;
}

export function shortenAddress(addr: string, start = 4, end = 4): string {
	if (addr.length <= start + end + 3) return addr;
	return `${addr.slice(0, start)}...${addr.slice(-end)}`;
}

export function formatTimeAgo(timestampMs: number): string {
	const d = new Date(timestampMs);
	return d.toLocaleTimeString('id-ID', {
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
		hour12: false
	});
}

export function getTimeframeSeconds(tf: Timeframe): number {
	switch (tf) {
		case '1m':
			return 60;
		case '5m':
			return 300;
		case '15m':
			return 900;
		case '1h':
			return 3600;
		case '4h':
			return 14400;
		case '1d':
			return 86400;
	}
}

export function generateCandles(
	currentPrice: number,
	tf: Timeframe,
	count = 160,
	seed = 42
): CandlePoint[] {
	const stepSec = getTimeframeSeconds(tf);
	const nowSec = Math.floor(Date.now() / 1000 / stepSec) * stepSec;
	const volatility =
		tf === '1m' ? 0.0028 : tf === '5m' ? 0.0052 : tf === '15m' ? 0.0082 : tf === '1h' ? 0.014 : tf === '4h' ? 0.025 : 0.042;

	let s = seed + Math.floor(nowSec / (stepSec * 20));
	const rand = () => {
		s = (s * 16807) % 2147483647;
		return (s - 1) / 2147483646;
	};

	const rawCloses: number[] = new Array(count);
	rawCloses[count - 1] = currentPrice;

	// Walk backwards so last close lands cleanly on currentPrice
	for (let i = count - 2; i >= 0; i--) {
		const drift = (rand() - 0.502) * volatility * 1.9;
		rawCloses[i] = Math.max(currentPrice * 0.45, rawCloses[i + 1] / (1 + drift));
	}

	const candles: CandlePoint[] = [];
	for (let i = 0; i < count; i++) {
		const time = nowSec - (count - 1 - i) * stepSec;
		const open = i === 0 ? rawCloses[i] * (1 + (rand() - 0.5) * volatility * 0.5) : rawCloses[i - 1];
		const close = rawCloses[i];
		const bodyMax = Math.max(open, close);
		const bodyMin = Math.min(open, close);
		const high = bodyMax * (1 + rand() * volatility * 0.72);
		const low = bodyMin * (1 - rand() * volatility * 0.72);
		const bodyRatio = Math.abs(close - open) / Math.max(open, 1e-10);
		const volume = (450 + rand() * 1450) * (1 + bodyRatio * 55);

		candles.push({ time, open, high, low, close, volume });
	}

	return candles;
}

export function computeSMA(candles: CandlePoint[], period: number): Array<{ time: number; value: number }> {
	const result: Array<{ time: number; value: number }> = [];
	if (candles.length < period) return result;
	let sum = 0;
	for (let i = 0; i < candles.length; i++) {
		sum += candles[i].close;
		if (i >= period) sum -= candles[i - period].close;
		if (i >= period - 1) {
			result.push({ time: candles[i].time, value: sum / period });
		}
	}
	return result;
}

export function generateOrderBook(midPrice: number, levels = 9): {
	asks: OrderBookRow[];
	bids: OrderBookRow[];
	spread: number;
	spreadPct: number;
} {
	const spreadBps = 0.00035;
	const asksRaw: Array<{ price: number; size: number; total: number }> = [];
	const bidsRaw: Array<{ price: number; size: number; total: number }> = [];

	const baseSize = midPrice >= 100 ? 18 : midPrice >= 1 ? 1450 : midPrice >= 0.05 ? 18_500 : 12_500_000;

	let askCum = 0;
	for (let i = 1; i <= levels; i++) {
		const jitter = 0.7 + ((Math.sin(i * 7.13 + midPrice * 13) + 1) / 2) * 0.9;
		const price = midPrice * (1 + spreadBps * i * 1.4);
		const size = baseSize * jitter * (0.65 + i * 0.14);
		askCum += size;
		asksRaw.push({ price, size, total: askCum });
	}

	let bidCum = 0;
	for (let i = 1; i <= levels; i++) {
		const jitter = 0.7 + ((Math.cos(i * 5.71 + midPrice * 11) + 1) / 2) * 0.9;
		const price = midPrice * (1 - spreadBps * i * 1.4);
		const size = baseSize * jitter * (0.65 + i * 0.14);
		bidCum += size;
		bidsRaw.push({ price, size, total: bidCum });
	}

	const maxTotal = Math.max(askCum, bidCum, 1);
	const asks: OrderBookRow[] = asksRaw
		.map((r) => ({ ...r, depthPct: (r.total / maxTotal) * 100 }))
		.reverse();
	const bids: OrderBookRow[] = bidsRaw.map((r) => ({ ...r, depthPct: (r.total / maxTotal) * 100 }));

	const bestAsk = asksRaw[0]?.price ?? midPrice;
	const bestBid = bidsRaw[0]?.price ?? midPrice;
	const spread = bestAsk - bestBid;
	const spreadPct = (spread / midPrice) * 100;

	return { asks, bids, spread, spreadPct };
}

export function createTradeEntry(midPrice: number, side?: OrderSide): TradeTapeEntry {
	const actualSide: OrderSide = side ?? (Math.random() > 0.48 ? 'buy' : 'sell');
	const offset = (Math.random() - 0.5) * 0.0016;
	const price = midPrice * (1 + offset);
	const baseSize = midPrice >= 100 ? 12 : midPrice >= 1 ? 820 : midPrice >= 0.05 ? 9500 : 8_200_000;
	const size = Math.max(0.01, baseSize * (0.08 + Math.pow(Math.random(), 2.2) * 1.8));
	return {
		id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
		price,
		size,
		side: actualSide,
		time: Date.now()
	};
}

export function generateFakeTxSignature(): string {
	const chars = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
	let out = '';
	for (let i = 0; i < 64; i++) {
		out += chars[Math.floor(Math.random() * chars.length)];
	}
	return out;
}
