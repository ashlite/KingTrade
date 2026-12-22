import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { INITIAL_TOKENS } from '#lib/tokens.ts';

interface CachedPrices {
	timestamp: number;
	source: 'live' | 'fallback';
	prices: Record<
		string,
		{
			price: number;
			change24h: number;
			volume24h: number;
			marketCap: number;
		}
	>;
}

let cache: CachedPrices | null = null;
const CACHE_TTL_MS = 20_000;

export const GET: RequestHandler = async ({ fetch }) => {
	const now = Date.now();
	if (cache && now - cache.timestamp < CACHE_TTL_MS) {
		return json(cache);
	}

	const ids = INITIAL_TOKENS.map((t) => t.coingeckoId)
		.filter(Boolean)
		.join(',');
	const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true&include_market_cap=true`;

	try {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 5000);
		const res = await fetch(url, {
			signal: controller.signal,
			headers: { accept: 'application/json' }
		});
		clearTimeout(timeout);

		if (!res.ok) {
			throw new Error(`CoinGecko returned ${res.status}`);
		}

		const data = (await res.json()) as Record<
			string,
			{
				usd?: number;
				usd_24h_change?: number;
				usd_24h_vol?: number;
				usd_market_cap?: number;
			}
		>;

		const prices: CachedPrices['prices'] = {};
		for (const token of INITIAL_TOKENS) {
			const row = token.coingeckoId ? data[token.coingeckoId] : undefined;
			if (row?.usd && Number.isFinite(row.usd) && row.usd > 0) {
				prices[token.symbol] = {
					price: row.usd,
					change24h: row.usd_24h_change ?? token.change24h,
					volume24h: row.usd_24h_vol ?? token.volume24h,
					marketCap: row.usd_market_cap ?? token.marketCap
				};
			}
		}

		if (Object.keys(prices).length === 0) {
			throw new Error('No prices parsed');
		}

		cache = { timestamp: now, source: 'live', prices };
		return json(cache);
	} catch {
		if (cache) {
			return json(cache);
		}
		const fallback: CachedPrices['prices'] = {};
		for (const token of INITIAL_TOKENS) {
			fallback[token.symbol] = {
				price: token.price,
				change24h: token.change24h,
				volume24h: token.volume24h,
				marketCap: token.marketCap
			};
		}
		return json({ timestamp: now, source: 'fallback', prices: fallback });
	}
};
