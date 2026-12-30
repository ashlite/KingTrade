import type { SolanaToken } from '#lib/types.ts';

export interface DexScreenerPair {
	chainId?: string;
	dexId?: string;
	pairAddress?: string;
	baseToken?: { address?: string; symbol?: string; name?: string };
	priceUsd?: string;
	priceChange?: { h24?: number; h6?: number; h1?: number };
	volume?: { h24?: number; h6?: number; h1?: number };
	liquidity?: { usd?: number; base?: number; quote?: number };
	fdv?: number;
	marketCap?: number;
	pairCreatedAt?: number;
	info?: { imageUrl?: string; websites?: Array<{ url?: string }>; socials?: Array<{ type?: string; url?: string }> };
}

const TOKEN_CACHE_TTL_MS = 60_000;
const tokenCache = new Map<string, { expiresAt: number; token: SolanaToken | null }>();
const pairCache = new Map<string, { expiresAt: number; pair: DexScreenerPair | null }>();

function accentFor(mint: string): string {
	const palette = ['#9945ff', '#14f195', '#38bdf8', '#f59e0b', '#fb923c', '#a78bfa', '#f472b6', '#22d3ee', '#34d399'];
	let hash = 0;
	for (let index = 0; index < mint.length; index++) hash = (hash * 31 + mint.charCodeAt(index)) >>> 0;
	return palette[hash % palette.length];
}

function num(value: unknown, fallback = 0): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : fallback;
}

function deriveHighLow(price: number, changePct: number): { high24h: number; low24h: number } {
	const change = Math.max(-95, Math.min(500, num(changePct, 0)));
	const previous = price > 0 ? price / (1 + change / 100) : 0;
	return {
		high24h: Math.max(price, previous) * 1.015,
		low24h: Math.min(price, previous) * 0.985
	};
}

/** Fetches the best Solana DEX pair for a mint from DexScreener (free, keyless). */
export async function fetchDexScreenerPair(
	fetchFn: typeof fetch,
	mint: string,
	options: { forceRefresh?: boolean } = {}
): Promise<DexScreenerPair | null> {
	const cached = pairCache.get(mint);
	if (!options.forceRefresh && cached && cached.expiresAt > Date.now()) return cached.pair;
	try {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 8000);
		let response: Response;
		try {
			response = await fetchFn(`https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(mint)}`, {
				signal: controller.signal,
				headers: { accept: 'application/json' }
			});
		} finally {
			clearTimeout(timeout);
		}
		if (!response.ok) throw new Error(`DexScreener returned ${response.status}`);
		const body = (await response.json()) as { pairs?: DexScreenerPair[] };
		const pairs = (Array.isArray(body.pairs) ? body.pairs : []).filter(
			(pair) => !pair.chainId || pair.chainId === 'solana'
		);
		pairs.sort(
			(a, b) =>
				num(b.liquidity?.usd) - num(a.liquidity?.usd) ||
				num(b.volume?.h24) - num(a.volume?.h24)
		);
		const pair = pairs[0] ?? null;
		pairCache.set(mint, { expiresAt: Date.now() + TOKEN_CACHE_TTL_MS, pair });
		return pair;
	} catch {
		pairCache.set(mint, { expiresAt: Date.now() + 15_000, pair: null });
		return null;
	}
}

export function pairToSolanaToken(mint: string, pair: DexScreenerPair): SolanaToken {
	const symbol = String(pair.baseToken?.symbol ?? mint.slice(0, 4)).trim().toUpperCase() || mint.slice(0, 4);
	const name = String(pair.baseToken?.name ?? symbol).trim() || symbol;
	const price = num(pair.priceUsd, 0);
	const change24h = num(pair.priceChange?.h24, 0);
	const { high24h, low24h } = deriveHighLow(price, change24h);
	return {
		symbol,
		name,
		mint,
		category: 'Other',
		accent: accentFor(mint),
		decimals: 6,
		price,
		prevPrice: price,
		change24h,
		high24h,
		low24h,
		volume24h: Math.max(0, num(pair.volume?.h24, 0)),
		liquidity: Math.max(0, num(pair.liquidity?.usd, 0)),
		marketCap: Math.max(0, num(pair.marketCap ?? pair.fdv, 0)),
		lastDirection: 'flat'
	};
}

/** Reads a pump.fun bonding-curve token from the pump.fun frontend API. */
export async function fetchPumpFunToken(fetchFn: typeof fetch, mint: string): Promise<SolanaToken | null> {
	try {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 8000);
		let response: Response;
		try {
			response = await fetchFn(`https://frontend-api-v3.pump.fun/coins/${encodeURIComponent(mint)}`, {
				signal: controller.signal,
				headers: { accept: 'application/json' }
			});
		} finally {
			clearTimeout(timeout);
		}
		if (!response.ok) return null;
		const body = (await response.json()) as Record<string, unknown>;
		const symbol = String(body.symbol ?? mint.slice(0, 4)).trim().toUpperCase() || mint.slice(0, 4);
		const name = String(body.name ?? symbol).trim() || symbol;
		const marketCap = Math.max(0, num(body.usd_market_cap ?? body.market_cap, 0));
		const solReserves = num(body.virtual_sol_reserves, 0) / 1e9;
		const liquidity = Math.max(0, solReserves * 2 * 180);
		const supply = 1_000_000_000;
		const price = num(body.price, 0) || (marketCap > 0 ? marketCap / supply : 0);
		const { high24h, low24h } = deriveHighLow(price, 0);
		return {
			symbol,
			name,
			mint,
			category: 'Other',
			accent: accentFor(mint),
			decimals: 6,
			price,
			prevPrice: price,
			change24h: 0,
			high24h,
			low24h,
			volume24h: 0,
			liquidity,
			marketCap,
			lastDirection: 'flat'
		};
	} catch {
		return null;
	}
}

/** Resolves a mint to a token record: DexScreener for pooled tokens, pump.fun for bonding-curve tokens. */
export async function resolveTokenInfo(
	fetchFn: typeof fetch,
	mint: string,
	options: { forceRefresh?: boolean } = {}
): Promise<SolanaToken | null> {
	const trimmed = mint.trim();
	if (!trimmed) return null;
	const cached = tokenCache.get(trimmed);
	if (!options.forceRefresh && cached && cached.expiresAt > Date.now()) return cached.token;
	const pair = await fetchDexScreenerPair(fetchFn, trimmed, options);
	let token: SolanaToken | null = null;
	if (pair && num(pair.priceUsd) > 0) {
		token = pairToSolanaToken(trimmed, pair);
	} else {
		token = await fetchPumpFunToken(fetchFn, trimmed);
	}
	tokenCache.set(trimmed, { expiresAt: Date.now() + TOKEN_CACHE_TTL_MS, token });
	return token;
}

export async function resolveTokens(
	fetchFn: typeof fetch,
	mints: string[],
	options: { forceRefresh?: boolean } = {}
): Promise<SolanaToken[]> {
	const unique = [...new Set(mints.map((mint) => mint.trim()).filter(Boolean))].slice(0, 50);
	const settled = await Promise.allSettled(
		unique.map((mint) => resolveTokenInfo(fetchFn, mint, options))
	);
	return settled
		.map((result) => (result.status === 'fulfilled' ? result.value : null))
		.filter((token): token is SolanaToken => Boolean(token));
}

export function clearTokenInfoCache(): void {
	tokenCache.clear();
	pairCache.clear();
}
