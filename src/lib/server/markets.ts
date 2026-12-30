import { INITIAL_TOKENS } from '#lib/tokens.ts';
import { normalizeTokenCategory, type SolanaToken, type TokenCategory } from '#lib/types.ts';

interface JupiterToken {
	id?: string;
	name?: string;
	symbol?: string;
	decimals?: number;
	mcap?: number;
	usdPrice?: number;
	liquidity?: number;
	tags?: string[];
	stats24h?: {
		priceChange?: number;
		buyVolume?: number;
		sellVolume?: number;
	} | null;
}

interface MarketsCacheEntry {
	timestamp: number;
	fetchedAt: number;
	source: 'live' | 'fallback';
	tokens: SolanaToken[];
}

export interface SolanaMarketsResult extends MarketsCacheEntry {
	cached: boolean;
	stale: boolean;
}

const JUPITER_TOKENS_URL = 'https://lite-api.jup.ag/tokens/v2/tag?query=verified';
const MARKETS_TTL_MS = 60 * 1000;
const MARKETS_FAILURE_RETRY_MS = 20 * 1000;
const MARKETS_FETCH_TIMEOUT_MS = 12_000;

/** Jupiter tags for tokenized stock/RWA tokens — not Solana market crypto coins. */
const RWA_TAGS = new Set([
	'stocks',
	'xstocks',
	'equities',
	'rwa',
	'prestocks',
	'commodities',
	'ondo'
]);

const ACCENT_PALETTE = [
	'#9945ff',
	'#14f195',
	'#38bdf8',
	'#f59e0b',
	'#fb923c',
	'#a78bfa',
	'#f472b6',
	'#22d3ee',
	'#34d399',
	'#facc15',
	'#60a5fa',
	'#f87171',
	'#2dd4bf',
	'#c084fc',
	'#fb7185',
	'#a3e635'
];

const LEGACY_BY_MINT = new Map(INITIAL_TOKENS.map((token) => [token.mint, token]));

let marketsCache: MarketsCacheEntry | null = null;
let inflight: Promise<SolanaMarketsResult> | null = null;
let lastFailureAt = 0;

function fallbackTokens(): SolanaToken[] {
	return INITIAL_TOKENS.map((token) => ({ ...token, lastDirection: 'flat' as const }));
}

function fallbackResult(timestamp: number): SolanaMarketsResult {
	return {
		timestamp,
		fetchedAt: timestamp,
		source: 'fallback',
		cached: false,
		stale: false,
		tokens: fallbackTokens()
	};
}

function accentFor(mint: string): string {
	let hash = 0;
	for (let index = 0; index < mint.length; index++) {
		hash = (hash * 31 + mint.charCodeAt(index)) >>> 0;
	}
	return ACCENT_PALETTE[hash % ACCENT_PALETTE.length];
}

function categorize(tags: Set<string>, legacy?: SolanaToken): TokenCategory {
	if (legacy) return normalizeTokenCategory(legacy.category) ?? 'Other';
	if (tags.has('stable')) return 'Stable';
	if (tags.has('meme')) return 'Meme';
	if (tags.has('defi') || tags.has('lst')) return 'DeFi';
	if (tags.has('major')) return 'L1';
	return 'Other';
}

/** Jupiter does not provide 24h high/low; estimate them from the price and 24h change. */
function deriveHighLow(price: number, change24h: number): { high24h: number; low24h: number } {
	const change = Number.isFinite(change24h) ? Math.max(-95, Math.min(500, change24h)) : 0;
	const previous = price / (1 + change / 100);
	return {
		high24h: Math.max(price, previous) * 1.015,
		low24h: Math.min(price, previous) * 0.985
	};
}

function buildTokens(raw: JupiterToken[]): SolanaToken[] {
	const candidates: Array<{ token: SolanaToken; legacy: boolean }> = [];
	const seenMints = new Set<string>();

	for (const item of raw) {
		const mint = typeof item.id === 'string' ? item.id.trim() : '';
		if (!mint || seenMints.has(mint)) continue;
		seenMints.add(mint);

		const legacy = LEGACY_BY_MINT.get(mint);
		const tags = new Set(item.tags ?? []);
		if (!legacy && [...tags].some((tag) => RWA_TAGS.has(tag))) continue;

		const symbol = (legacy?.symbol ?? String(item.symbol ?? '').trim().toUpperCase()).trim();
		const name = (legacy?.name ?? String(item.name ?? '').trim()) || symbol;
		if (!symbol || !name) continue;

		const rawPrice = Number(item.usdPrice ?? 0);
		const price = rawPrice > 0 && Number.isFinite(rawPrice) ? rawPrice : (legacy?.price ?? 0);
		if (!(price > 0)) continue;

		const change24h = Number(item.stats24h?.priceChange ?? 0);
		const rawVolume =
			Number(item.stats24h?.buyVolume ?? 0) + Number(item.stats24h?.sellVolume ?? 0);
		const volume24h = Math.max(
			0,
			Number.isFinite(rawVolume) && rawVolume > 0 ? rawVolume : (legacy?.volume24h ?? 0)
		);
		const rawMarketCap = Number(item.mcap ?? 0);
		const marketCap = Math.max(
			0,
			Number.isFinite(rawMarketCap) && rawMarketCap > 0 ? rawMarketCap : (legacy?.marketCap ?? 0)
		);
		const rawLiquidity = Number(item.liquidity ?? 0);
		const liquidity = Math.max(
			0,
			Number.isFinite(rawLiquidity) && rawLiquidity > 0 ? rawLiquidity : (legacy?.liquidity ?? 0)
		);
		const { high24h, low24h } = deriveHighLow(price, change24h);

		candidates.push({
			legacy: Boolean(legacy),
			token: {
				symbol,
				name,
				mint,
				...(legacy?.coingeckoId ? { coingeckoId: legacy.coingeckoId } : {}),
				...(legacy?.binanceSymbol ? { binanceSymbol: legacy.binanceSymbol } : {}),
				category: categorize(tags, legacy),
				accent: legacy?.accent ?? accentFor(mint),
				decimals:
					legacy?.decimals ??
					(Number.isFinite(Number(item.decimals)) ? Number(item.decimals) : 6),
				price,
				prevPrice: price,
				change24h: Number.isFinite(change24h) ? change24h : 0,
				high24h,
				low24h,
				volume24h,
				liquidity,
				marketCap,
				lastDirection: 'flat'
			}
		});
	}

	// Tokens are identified by mint across the app; different mints may share a symbol.
	// Keep one token per mint (prefer known legacy tokens, then the largest market cap and liquidity).
	candidates.sort(
		(a, b) =>
			Number(b.legacy) - Number(a.legacy) ||
			b.token.marketCap - a.token.marketCap ||
			b.token.liquidity - a.token.liquidity
	);

	const byMint = new Map<string, SolanaToken>();
	for (const candidate of candidates) {
		if (!byMint.has(candidate.token.mint)) byMint.set(candidate.token.mint, candidate.token);
	}

	// Keep legacy tokens available even when they do not appear in the Jupiter response.
	for (const legacy of INITIAL_TOKENS) {
		if (!byMint.has(legacy.mint)) {
			byMint.set(legacy.mint, { ...legacy, lastDirection: 'flat' });
		}
	}

	return [...byMint.values()].sort(
		(a, b) =>
			b.marketCap - a.marketCap ||
			b.volume24h - a.volume24h ||
			a.symbol.localeCompare(b.symbol) ||
			a.mint.localeCompare(b.mint)
	);
}

async function fetchMarketsCatalog(
	fetchFn: typeof fetch,
	requestedAt: number
): Promise<SolanaMarketsResult> {
	try {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), MARKETS_FETCH_TIMEOUT_MS);
		let res: Response;
		try {
			res = await fetchFn(JUPITER_TOKENS_URL, {
				signal: controller.signal,
				headers: { accept: 'application/json' }
			});
		} finally {
			clearTimeout(timeout);
		}

		if (!res.ok) throw new Error(`Jupiter tokens returned ${res.status}`);

		const body = (await res.json()) as unknown;
		const raw = Array.isArray(body) ? (body as JupiterToken[]) : [];
		if (raw.length === 0) throw new Error('Empty Jupiter token list');

		const tokens = buildTokens(raw);
		if (tokens.length === 0) throw new Error('No tradable Solana tokens');

		const fetchedAt = Date.now();
		lastFailureAt = 0;
		marketsCache = { timestamp: fetchedAt, fetchedAt, source: 'live', tokens };
		return { ...marketsCache, cached: false, stale: false };
	} catch {
		lastFailureAt = Date.now();
		if (marketsCache) {
			return { ...marketsCache, cached: true, stale: true };
		}
		return fallbackResult(requestedAt);
	}
}

export async function getSolanaMarkets(
	fetchFn: typeof fetch,
	options: { forceRefresh?: boolean } = {}
): Promise<SolanaMarketsResult> {
	const now = Date.now();

	if (!options.forceRefresh) {
		if (marketsCache && now - marketsCache.timestamp < MARKETS_TTL_MS) {
			return { ...marketsCache, cached: true, stale: false };
		}
		if (lastFailureAt > 0 && now - lastFailureAt < MARKETS_FAILURE_RETRY_MS) {
			return marketsCache
				? { ...marketsCache, cached: true, stale: true }
				: fallbackResult(now);
		}
	}

	if (inflight) return inflight;
	inflight = fetchMarketsCatalog(fetchFn, now).finally(() => {
		inflight = null;
	});
	return inflight;
}
