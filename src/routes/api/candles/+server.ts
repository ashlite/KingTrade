import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { INITIAL_TOKENS } from '#lib/tokens.ts';
import type { CandlePoint, Timeframe } from '#lib/types.ts';
import { generateCandles } from '#lib/market.ts';

const BINANCE_INTERVALS: Record<Timeframe, string> = {
	'1m': '1m',
	'5m': '5m',
	'15m': '15m',
	'1h': '1h',
	'4h': '4h',
	'1d': '1d'
};

interface CandleCacheEntry {
	timestamp: number;
	source: 'live' | 'simulated';
	candles: CandlePoint[];
}

const cache = new Map<string, CandleCacheEntry>();
const CACHE_TTL_MS = 25_000;

export const GET: RequestHandler = async ({ url, fetch }) => {
	const mint = (url.searchParams.get('mint') || '').trim();
	const symbol = (url.searchParams.get('symbol') || 'SOL').trim().toUpperCase();
	const rawTf = (url.searchParams.get('tf') || '15m') as Timeframe;
	const tf: Timeframe = rawTf in BINANCE_INTERVALS ? rawTf : '15m';
	const refPrice = Number(url.searchParams.get('price') || 0);

	// Only legacy tokens have a direct Binance pair; other tokens use simulated candles
	// anchored to the live price from the terminal (never borrowing SOL candles).
	const legacyToken = mint
		? INITIAL_TOKENS.find((t) => t.mint === mint)
		: INITIAL_TOKENS.find((t) => t.symbol === symbol);
	const identity = mint || legacyToken?.mint || symbol;
	const cacheKey = `${identity}:${tf}`;
	const now = Date.now();
	const targetPrice =
		refPrice > 0 && Number.isFinite(refPrice) ? refPrice : (legacyToken?.price ?? 1);
	const cached = cache.get(cacheKey);
	const cachedLastClose = cached?.candles[cached.candles.length - 1]?.close ?? 0;
	const priceDrifted =
		cached?.source === 'simulated' &&
		cachedLastClose > 0 &&
		Math.abs(cachedLastClose - targetPrice) / cachedLastClose > 0.05;

	if (cached && now - cached.timestamp < CACHE_TTL_MS && !priceDrifted) {
		return json(cached);
	}

	if (legacyToken?.binanceSymbol) {
		try {
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), 5000);
			const res = await fetch(
				`https://api.binance.com/api/v3/klines?symbol=${legacyToken.binanceSymbol}&interval=${BINANCE_INTERVALS[tf]}&limit=160`,
				{ signal: controller.signal }
			);
			clearTimeout(timeout);

			if (res.ok) {
				const rows = (await res.json()) as Array<
					[number, string, string, string, string, string, ...unknown[]]
				>;
				if (Array.isArray(rows) && rows.length > 20) {
					const candles: CandlePoint[] = rows.map((r) => ({
						time: Math.floor(r[0] / 1000),
						open: Number(r[1]),
						high: Number(r[2]),
						low: Number(r[3]),
						close: Number(r[4]),
						volume: Number(r[5])
					}));
					const entry: CandleCacheEntry = {
						timestamp: now,
						source: 'live',
						candles
					};
					cache.set(cacheKey, entry);
					return json(entry);
				}
			}
		} catch {
			// Fall through to simulated candles
		}
	}

	let symbolSeed = 0;
	for (let index = 0; index < identity.length; index++) {
		symbolSeed = (symbolSeed * 31 + identity.charCodeAt(index)) % 1_000_000;
	}
	const candles = generateCandles(targetPrice, tf, 160, symbolSeed + tf.length * 17 + 1);
	const entry: CandleCacheEntry = {
		timestamp: now,
		source: 'simulated',
		candles
	};
	cache.set(cacheKey, entry);
	return json(entry);
};
