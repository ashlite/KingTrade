import type { CandlePoint } from '../types';

export interface VolumeProfileLevel {
	price: number;
	volume: number;
	sharePct: number;
}

export interface OrderFlowEstimate {
	buyVolume: number;
	sellVolume: number;
	delta: number;
	deltaPct: number;
}

export interface IndicatorSnapshot {
	candles: number;
	latestClose: number;
	changePct: number;
	sma7: number | null;
	sma25: number | null;
	sma99: number | null;
	rsi14: number | null;
	vwap: number | null;
	volumeProfile: VolumeProfileLevel[];
	orderFlow: OrderFlowEstimate;
	high: number;
	low: number;
	volume: number;
}

function sma(values: number[], period: number): number | null {
	if (values.length < period) return null;
	const slice = values.slice(-period);
	return slice.reduce((sum, value) => sum + value, 0) / period;
}

export function calculateRSI(closes: number[], period = 14): number | null {
	if (closes.length <= period) return null;
	let gains = 0;
	let losses = 0;
	for (let index = closes.length - period; index < closes.length; index++) {
		const change = closes[index] - closes[index - 1];
		if (change >= 0) gains += change;
		else losses -= change;
	}
	if (losses === 0) return 100;
	const rs = gains / losses;
	return 100 - 100 / (1 + rs);
}

export function calculateIndicators(candles: CandlePoint[]): IndicatorSnapshot {
	const sorted = [...candles].sort((a, b) => a.time - b.time);
	const closes = sorted.map((candle) => candle.close);
	const latestClose = closes.at(-1) ?? 0;
	const firstClose = closes[0] ?? latestClose;
	const changePct = firstClose > 0 ? ((latestClose - firstClose) / firstClose) * 100 : 0;

	let cumulativePV = 0;
	let cumulativeVolume = 0;
	let buyVolume = 0;
	let sellVolume = 0;
	let high = -Infinity;
	let low = Infinity;
	let volume = 0;

	for (const candle of sorted) {
		const typical = (candle.high + candle.low + candle.close) / 3;
		cumulativePV += typical * candle.volume;
		cumulativeVolume += candle.volume;
		if (candle.close >= candle.open) buyVolume += candle.volume;
		else sellVolume += candle.volume;
		high = Math.max(high, candle.high);
		low = Math.min(low, candle.low);
		volume += candle.volume;
	}

	// Volume profile by price bucket (12 bins across the candle range).
	const bucketCount = 12;
	const minPrice = Number.isFinite(low) ? low : 0;
	const maxPrice = Number.isFinite(high) ? high : minPrice;
	const span = Math.max(maxPrice - minPrice, maxPrice * 0.01, 1e-12);
	const bins = Array.from({ length: bucketCount }, (_, index) => ({
		price: minPrice + ((index + 0.5) / bucketCount) * span,
		volume: 0
	}));
	for (const candle of sorted) {
		const typical = (candle.high + candle.low + candle.close) / 3;
		const index = Math.min(bucketCount - 1, Math.max(0, Math.floor(((typical - minPrice) / span) * bucketCount)));
		bins[index].volume += candle.volume;
	}
	const profileVolume = bins.reduce((sum, bin) => sum + bin.volume, 0) || 1;
	const volumeProfile = bins
		.map((bin) => ({ ...bin, sharePct: (bin.volume / profileVolume) * 100 }))
		.sort((a, b) => b.volume - a.volume)
		.slice(0, 4);

	const totalFlow = buyVolume + sellVolume || 1;
	const delta = buyVolume - sellVolume;

	return {
		candles: sorted.length,
		latestClose,
		changePct,
		sma7: sma(closes, 7),
		sma25: sma(closes, 25),
		sma99: sma(closes, 99),
		rsi14: calculateRSI(closes, 14),
		vwap: cumulativeVolume > 0 ? cumulativePV / cumulativeVolume : null,
		volumeProfile,
		orderFlow: {
			buyVolume,
			sellVolume,
			delta,
			deltaPct: (delta / totalFlow) * 100
		},
		high: Number.isFinite(high) ? high : 0,
		low: Number.isFinite(low) ? low : 0,
		volume
	};
}
