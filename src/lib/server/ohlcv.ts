import type { CandlePoint, Timeframe } from '#lib/types.ts';
import { fetchDexScreenerPair } from './tokenInfo.ts';

export type OhlcvSource = 'live' | 'simulated';
export type OhlcvProvider = 'geckoterminal' | 'birdeye' | 'none';

export interface OhlcvResult {
	mint: string;
	timeframe: Timeframe;
	source: OhlcvSource;
	provider: OhlcvProvider;
	candles: CandlePoint[];
	fetchedAt: number;
	poolAddress?: string;
	error?: string;
}

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, { expiresAt: number; result: OhlcvResult }>();

const TIMEFRAME_PATHS: Record<Timeframe, { path: string; aggregate: number }> = {
	'1m': { path: 'minute', aggregate: 1 },
	'5m': { path: 'minute', aggregate: 5 },
	'15m': { path: 'minute', aggregate: 15 },
	'1h': { path: 'hour', aggregate: 1 },
	'4h': { path: 'hour', aggregate: 4 },
	'1d': { path: 'day', aggregate: 1 }
};

function parseOhlcvRows(raw: unknown): CandlePoint[] {
	const rows = Array.isArray(raw) ? raw : [];
	const candles: CandlePoint[] = [];
	for (const row of rows) {
		if (!Array.isArray(row) || row.length < 6) continue;
		const time = Number(row[0]);
		const open = Number(row[1]);
		const high = Number(row[2]);
		const low = Number(row[3]);
		const close = Number(row[4]);
		const volume = Number(row[5]);
		if (![time, open, high, low, close].every((value) => Number.isFinite(value) && value >= 0)) continue;
		if (!(close > 0)) continue;
		candles.push({ time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
	}
	candles.sort((a, b) => a.time - b.time);
	return candles;
}

async function fetchGeckoTerminal(
	fetchFn: typeof fetch,
	poolAddress: string,
	timeframe: Timeframe,
	limit: number
): Promise<CandlePoint[]> {
	const { path, aggregate } = TIMEFRAME_PATHS[timeframe] ?? TIMEFRAME_PATHS['15m'];
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 9000);
	try {
		const response = await fetchFn(
			`https://api.geckoterminal.com/api/v2/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/${path}?aggregate=${aggregate}&limit=${limit}&currency=usd`,
			{ signal: controller.signal, headers: { accept: 'application/json' } }
		);
		if (!response.ok) throw new Error(`GeckoTerminal returned ${response.status}`);
		const body = (await response.json()) as {
			data?: { attributes?: { ohlcv_list?: unknown } };
		};
		const rows = body.data?.attributes?.ohlcv_list;
		const candles = parseOhlcvRows(rows);
		if (candles.length === 0) throw new Error('Empty GeckoTerminal candle list');
		return candles;
	} finally {
		clearTimeout(timeout);
	}
}

async function fetchBirdeye(
	fetchFn: typeof fetch,
	mint: string,
	timeframe: Timeframe,
	limit: number
): Promise<CandlePoint[]> {
	const apiKey = process.env.BIRDEYE_API_KEY?.trim();
	if (!apiKey) return [];
	const interval = timeframe === '1m' ? '1m' : timeframe === '5m' ? '5m' : timeframe === '15m' ? '15m' : timeframe === '1h' ? '1H' : timeframe === '4h' ? '4H' : '1D';
	const now = Math.floor(Date.now() / 1000);
	const from = now - 60 * 60 * 24 * 30;
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 8000);
	try {
		const response = await fetchFn(
			`https://public-api.birdeye.so/defi/ohlcv?address=${encodeURIComponent(mint)}&type=${interval}&time_from=${from}&time_to=${now}`,
			{
				signal: controller.signal,
				headers: { accept: 'application/json', 'X-API-KEY': apiKey, 'x-chain': 'solana' }
			}
		);
		if (!response.ok) return [];
		const body = (await response.json()) as { data?: { items?: Array<Record<string, unknown>> } };
		const items = Array.isArray(body.data?.items) ? body.data.items : [];
		const candles: CandlePoint[] = items
			.map((item) => ({
				time: Math.floor(Number(item.unixTime) / 1000),
				open: Number(item.o),
				high: Number(item.h),
				low: Number(item.l),
				close: Number(item.c),
				volume: Number(item.v ?? 0)
			}))
			.filter((candle) => Number.isFinite(candle.time) && candle.close > 0)
			.sort((a, b) => a.time - b.time);
		return candles.slice(-limit);
	} catch {
		return [];
	} finally {
		clearTimeout(timeout);
	}
}

/**
 * Real OHLCV candles for a Solana token: GeckoTerminal primary (keyless), optional Birdeye
 * supplement. When no real candles are available the result is flagged source: 'simulated'
 * with no candles so the Analyst never signals on generated data.
 */
export async function getOhlcv(
	fetchFn: typeof fetch,
	mint: string,
	timeframe: Timeframe = '15m',
	options: { limit?: number; forceRefresh?: boolean } = {}
): Promise<OhlcvResult> {
	const limit = Math.max(30, Math.min(500, Math.round(options.limit ?? 120)));
	const key = `${mint}:${timeframe}:${limit}`;
	const cached = cache.get(key);
	if (!options.forceRefresh && cached && cached.expiresAt > Date.now()) return cached.result;
	const fetchedAt = Date.now();

	const pair = await fetchDexScreenerPair(fetchFn, mint);
	const poolAddress = pair?.pairAddress;
	if (poolAddress) {
		try {
			const candles = await fetchGeckoTerminal(fetchFn, poolAddress, timeframe, limit);
			const result: OhlcvResult = {
				mint,
				timeframe,
				source: 'live',
				provider: 'geckoterminal',
				candles,
				fetchedAt,
				poolAddress
			};
			cache.set(key, { expiresAt: fetchedAt + CACHE_TTL_MS, result });
			return result;
		} catch (error) {
			const birdeyeCandles = await fetchBirdeye(fetchFn, mint, timeframe, limit);
			if (birdeyeCandles.length > 0) {
				const result: OhlcvResult = {
					mint,
					timeframe,
					source: 'live',
					provider: 'birdeye',
					candles: birdeyeCandles,
					fetchedAt,
					poolAddress
				};
				cache.set(key, { expiresAt: fetchedAt + CACHE_TTL_MS, result });
				return result;
			}
			const result: OhlcvResult = {
				mint,
				timeframe,
				source: 'simulated',
				provider: 'none',
				candles: [],
				fetchedAt,
				poolAddress,
				error: error instanceof Error ? error.message : 'Candle source unavailable'
			};
			cache.set(key, { expiresAt: fetchedAt + 20_000, result });
			return result;
		}
	}

	const result: OhlcvResult = {
		mint,
		timeframe,
		source: 'simulated',
		provider: 'none',
		candles: [],
		fetchedAt,
		error: 'No Solana pool found for this token'
	};
	cache.set(key, { expiresAt: fetchedAt + 20_000, result });
	return result;
}

/** Candle availability for the Analyst stage: real candles only, at least 30 bars. */
export function hasRealCandles(result: OhlcvResult): boolean {
	return result.source === 'live' && result.provider !== 'none' && result.candles.length >= 30;
}

export function clearOhlcvCache(): void {
	cache.clear();
}
