import type { MarketRegime } from '#lib/agent/types.ts';
import { getSolanaMarkets } from './markets.ts';
import type { SolanaToken } from '#lib/types.ts';

export interface TrendingToken {
	mint: string;
	symbol: string;
	name: string;
	source: 'coingecko' | 'dexscreener' | 'coinmarketcap' | 'catalog';
	price?: number;
	change24h?: number;
	volume24h?: number;
	liquidity?: number;
	marketCap?: number;
}

export interface NewsItem {
	title: string;
	link: string;
	source: string;
	publishedAt: number | null;
	summary: string;
}

export interface WebSearchResult {
	title: string;
	url: string;
	snippet: string;
	source: string;
}

export interface WebSearchResponse {
	available: boolean;
	provider: 'brave' | 'exa' | 'tavily' | null;
	results: WebSearchResult[];
	reason?: string;
}

export interface MarketSnapshot {
	checkedAt: number;
	solChange24h: number | null;
	btcChange24h: number | null;
	breadthPct: number;
	averageChange24h: number;
	volatilityPct: number;
	suggestedRegime: MarketRegime;
	summary: string;
	sources: {
		prices: 'live' | 'fallback';
		coingecko: boolean;
		dexscreener: boolean;
		coinmarketcap: boolean;
	};
}

export interface MarketContextResult {
	trending: TrendingToken[];
	news: NewsItem[];
	snapshot: MarketSnapshot;
	errors: string[];
}

const TRENDING_TTL_MS = 120_000;
const NEWS_TTL_MS = 300_000;
const SNAPSHOT_TTL_MS = 60_000;
const SEARCH_TTL_MS = 300_000;

const trendingCache = new Map<string, { expiresAt: number; items: TrendingToken[] }>();
const newsCache = new Map<string, { expiresAt: number; items: NewsItem[]; errors: string[] }>();
const snapshotCache = new Map<string, { expiresAt: number; snapshot: MarketSnapshot }>();
const searchCache = new Map<string, { expiresAt: number; response: WebSearchResponse }>();

function cacheKey(prefix: string, parts: unknown[]): string {
	return `${prefix}:${parts.map((part) => String(part ?? '')).join('|')}`;
}

function num(value: unknown, fallback = 0): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : fallback;
}

async function fetchJsonWithTimeout(
	fetchFn: typeof fetch,
	url: string,
	init: RequestInit = {},
	timeoutMs = 9000
): Promise<unknown> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetchFn(url, { ...init, signal: controller.signal });
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		return await response.json();
	} finally {
		clearTimeout(timeout);
	}
}

function findCatalogToken(tokens: SolanaToken[], symbol: string, name?: string): SolanaToken | undefined {
	const upper = symbol.trim().toUpperCase();
	if (upper) {
		const bySymbol = tokens.find((token) => token.symbol.toUpperCase() === upper);
		if (bySymbol) return bySymbol;
	}
	const targetName = (name ?? '').trim().toLowerCase();
	if (targetName) return tokens.find((token) => token.name.toLowerCase() === targetName);
	return undefined;
}

async function fetchCoinGeckoTrending(
	fetchFn: typeof fetch,
	tokens: SolanaToken[]
): Promise<TrendingToken[]> {
	const key = process.env.COINGECKO_API_KEY?.trim();
	const headers: Record<string, string> = { accept: 'application/json' };
	if (key) headers['x-cg-demo-api-key'] = key;
	const body = (await fetchJsonWithTimeout(
		fetchFn,
		'https://api.coingecko.com/api/v3/search/trending',
		{ headers },
		8000
	)) as {
		coins?: Array<{
			item?: {
				symbol?: string;
				name?: string;
				data?: {
					price?: number | string;
					price_change_percentage_24h?: { usd?: number };
					total_volume?: string;
					market_cap?: string;
				};
			};
		}>;
	};
	const items: TrendingToken[] = [];
	for (const row of body.coins ?? []) {
		const item = row.item;
		if (!item?.symbol) continue;
		const catalog = findCatalogToken(tokens, item.symbol, item.name);
		if (!catalog) continue;
		items.push({
			mint: catalog.mint,
			symbol: catalog.symbol,
			name: catalog.name,
			source: 'coingecko',
			price: num(item.data?.price, catalog.price),
			change24h: num(item.data?.price_change_percentage_24h?.usd, catalog.change24h),
			volume24h: num(item.data?.total_volume, catalog.volume24h),
			marketCap: num(item.data?.market_cap, catalog.marketCap)
		});
	}
	return items;
}

async function fetchDexScreenerTrending(
	fetchFn: typeof fetch,
	tokens: SolanaToken[]
): Promise<TrendingToken[]> {
	const results: TrendingToken[] = [];
	const endpoints = [
		'https://api.dexscreener.com/token-boosts/top/v1',
		'https://api.dexscreener.com/token-profiles/latest/v1'
	];
	for (const endpoint of endpoints) {
		try {
			const body = (await fetchJsonWithTimeout(
				fetchFn,
				endpoint,
				{ headers: { accept: 'application/json' } },
				8000
			)) as unknown;
			const rows = Array.isArray(body) ? (body as Array<Record<string, unknown>>) : [];
			for (const row of rows) {
				if (row.chainId !== 'solana') continue;
				const mint = typeof row.tokenAddress === 'string' ? row.tokenAddress.trim() : '';
				if (!mint) continue;
				const catalog = tokens.find((token) => token.mint === mint);
				if (!catalog) continue;
				if (results.some((item) => item.mint === mint)) continue;
				results.push({
					mint,
					symbol: catalog.symbol,
					name: catalog.name,
					source: 'dexscreener',
					price: catalog.price,
					change24h: catalog.change24h,
					volume24h: catalog.volume24h,
					liquidity: catalog.liquidity,
					marketCap: catalog.marketCap
				});
			}
		} catch {
			// One trending source failing does not block the others.
		}
	}
	return results;
}

async function fetchCoinMarketCapTrending(
	fetchFn: typeof fetch,
	tokens: SolanaToken[]
): Promise<TrendingToken[]> {
	const key = process.env.CMC_API_KEY?.trim();
	if (!key) return [];
	const body = (await fetchJsonWithTimeout(
		fetchFn,
		'https://pro-api.coinmarketcap.com/v1/cryptocurrency/listings/latest?limit=25&sort=percent_change_24h',
		{ headers: { accept: 'application/json', 'X-CMC_PRO_API_KEY': key } },
		8000
	)) as { data?: Array<{ symbol?: string; name?: string; quote?: { USD?: Record<string, unknown> } }> };
	const items: TrendingToken[] = [];
	for (const row of body.data ?? []) {
		if (!row.symbol) continue;
		const catalog = findCatalogToken(tokens, row.symbol, row.name);
		if (!catalog) continue;
		const usd = row.quote?.USD ?? {};
		items.push({
			mint: catalog.mint,
			symbol: catalog.symbol,
			name: catalog.name,
			source: 'coinmarketcap',
			price: num(usd.price, catalog.price),
			change24h: num(usd.percent_change_24h, catalog.change24h),
			volume24h: num(usd.volume_24h, catalog.volume24h),
			marketCap: num(usd.market_cap, catalog.marketCap)
		});
	}
	return items.slice(0, 12);
}

function dedupeTrending(items: TrendingToken[]): TrendingToken[] {
	const seen = new Set<string>();
	const result: TrendingToken[] = [];
	for (const item of items) {
		if (seen.has(item.mint)) continue;
		seen.add(item.mint);
		result.push(item);
	}
	return result.slice(0, 25);
}

/** Trending Solana tokens from CoinGecko, DexScreener and CoinMarketCap (when configured). */
export async function getTrendingTokens(
	fetchFn: typeof fetch,
	options: { tokens?: SolanaToken[]; forceRefresh?: boolean; now?: number } = {}
): Promise<{ items: TrendingToken[]; errors: string[] }> {
	const tokens = options.tokens ?? (await getSolanaMarkets(fetchFn, {})).tokens;
	const key = cacheKey('trending', [tokens.length]);
	const cached = trendingCache.get(key);
	if (!options.forceRefresh && cached && cached.expiresAt > (options.now ?? Date.now())) {
		return { items: cached.items, errors: [] };
	}
	const errors: string[] = [];
	const [gecko, dexscreener, cmc] = await Promise.all([
		fetchCoinGeckoTrending(fetchFn, tokens).catch((error) => {
			errors.push(`coingecko: ${error instanceof Error ? error.message : 'unavailable'}`);
			return [] as TrendingToken[];
		}),
		fetchDexScreenerTrending(fetchFn, tokens).catch((error) => {
			errors.push(`dexscreener: ${error instanceof Error ? error.message : 'unavailable'}`);
			return [] as TrendingToken[];
		}),
		fetchCoinMarketCapTrending(fetchFn, tokens).catch((error) => {
			errors.push(`coinmarketcap: ${error instanceof Error ? error.message : 'unavailable'}`);
			return [] as TrendingToken[];
		})
	]);
	const items = dedupeTrending([...gecko, ...dexscreener, ...cmc]);
	trendingCache.set(key, { expiresAt: (options.now ?? Date.now()) + TRENDING_TTL_MS, items });
	return { items, errors };
}

const RSS_FEEDS: Array<{ name: string; url: string }> = [
	{ name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
	{ name: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
	{ name: 'Decrypt', url: 'https://decrypt.co/feed' }
];

function decodeXmlEntities(value: string): string {
	return value
		.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
		.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
		.replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

function readXmlTag(block: string, tag: string): string {
	const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block);
	return match ? decodeXmlEntities(match[1]) : '';
}

function parseRssFeed(xml: string, source: string): NewsItem[] {
	const items: NewsItem[] = [];
	const blocks = xml.match(/<item[\s\S]*?<\/item>/gi) ?? xml.match(/<entry[\s\S]*?<\/entry>/gi) ?? [];
	for (const block of blocks.slice(0, 20)) {
		const title = readXmlTag(block, 'title');
		if (!title) continue;
		const linkMatch =
			/<link[^>]*href=["']([^"']+)["']/i.exec(block) ?? /<link[^>]*>([\s\S]*?)<\/link>/i.exec(block);
		const link = linkMatch ? decodeXmlEntities(linkMatch[1]) : '';
		const publishedRaw = readXmlTag(block, 'pubDate') || readXmlTag(block, 'published') || readXmlTag(block, 'updated');
		const parsedDate = publishedRaw ? Date.parse(publishedRaw) : NaN;
		const description = readXmlTag(block, 'description') || readXmlTag(block, 'summary') || readXmlTag(block, 'content');
		items.push({
			title,
			link,
			source,
			publishedAt: Number.isFinite(parsedDate) ? parsedDate : null,
			summary: description.slice(0, 320)
		});
	}
	return items;
}

/** Latest crypto news from keyless RSS feeds. */
export async function getCryptoNews(
	fetchFn: typeof fetch,
	options: { forceRefresh?: boolean; now?: number } = {}
): Promise<{ items: NewsItem[]; errors: string[] }> {
	const key = cacheKey('news', [RSS_FEEDS.length]);
	const cached = newsCache.get(key);
	if (!options.forceRefresh && cached && cached.expiresAt > (options.now ?? Date.now())) {
		return { items: cached.items, errors: cached.errors };
	}
	const errors: string[] = [];
	const settled = await Promise.allSettled(
		RSS_FEEDS.map(async (feed) => {
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), 8000);
			try {
				const response = await fetchFn(feed.url, {
					signal: controller.signal,
					headers: { accept: 'application/rss+xml, application/xml, text/xml' }
				});
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				const xml = await response.text();
				return parseRssFeed(xml, feed.name);
			} finally {
				clearTimeout(timeout);
			}
		})
	);
	const items: NewsItem[] = [];
	settled.forEach((result, index) => {
		if (result.status === 'fulfilled') items.push(...result.value);
		else {
			const reason = result.reason instanceof Error ? result.reason.message : 'unavailable';
			errors.push(`${RSS_FEEDS[index].name}: ${reason}`);
		}
	});
	items.sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
	const trimmed = items.slice(0, 40);
	newsCache.set(key, { expiresAt: (options.now ?? Date.now()) + NEWS_TTL_MS, items: trimmed, errors });
	return { items: trimmed, errors };
}

/** Web search using Brave, Exa or Tavily when one of their keys is configured. */
export async function webSearch(
	fetchFn: typeof fetch,
	query: string,
	options: { forceRefresh?: boolean; now?: number; count?: number } = {}
): Promise<WebSearchResponse> {
	const cleanQuery = query.trim().slice(0, 240);
	if (!cleanQuery) {
		return { available: false, provider: null, results: [], reason: 'The search query is empty.' };
	}
	const key = cacheKey('search', [cleanQuery.toLowerCase(), options.count ?? 5]);
	const cached = searchCache.get(key);
	if (!options.forceRefresh && cached && cached.expiresAt > (options.now ?? Date.now())) {
		return cached.response;
	}

	const braveKey = process.env.BRAVE_SEARCH_API_KEY?.trim();
	const exaKey = process.env.EXA_API_KEY?.trim();
	const tavilyKey = process.env.TAVILY_API_KEY?.trim();
	const count = Math.max(1, Math.min(8, Math.round(options.count ?? 5)));
	let response: WebSearchResponse;
	try {
		if (braveKey) {
			const body = (await fetchJsonWithTimeout(
				fetchFn,
				`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(cleanQuery)}&count=${count}`,
				{ headers: { accept: 'application/json', 'X-Subscription-Token': braveKey } },
				9000
			)) as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
			const results = (body.web?.results ?? []).slice(0, count).map((row) => ({
				title: String(row.title ?? ''),
				url: String(row.url ?? ''),
				snippet: decodeXmlEntities(String(row.description ?? '')),
				source: 'brave'
			}));
			response = { available: true, provider: 'brave', results };
		} else if (exaKey) {
			const body = (await fetchJsonWithTimeout(
				fetchFn,
				'https://api.exa.ai/search',
				{
					method: 'POST',
					headers: { accept: 'application/json', 'content-type': 'application/json', 'x-api-key': exaKey },
					body: JSON.stringify({
						query: cleanQuery,
						numResults: count,
						contents: { text: { maxCharacters: 500 } }
					})
				},
				9000
			)) as { results?: Array<{ title?: string; url?: string; text?: string; snippet?: string }> };
			const results = (body.results ?? []).slice(0, count).map((row) => ({
				title: String(row.title ?? ''),
				url: String(row.url ?? ''),
				snippet: String(row.snippet ?? row.text ?? '').slice(0, 500),
				source: 'exa'
			}));
			response = { available: true, provider: 'exa', results };
		} else if (tavilyKey) {
			const body = (await fetchJsonWithTimeout(
				fetchFn,
				'https://api.tavily.com/search',
				{
					method: 'POST',
					headers: { accept: 'application/json', 'content-type': 'application/json' },
					body: JSON.stringify({ api_key: tavilyKey, query: cleanQuery, max_results: count })
				},
				9000
			)) as { results?: Array<{ title?: string; url?: string; content?: string }> };
			const results = (body.results ?? []).slice(0, count).map((row) => ({
				title: String(row.title ?? ''),
				url: String(row.url ?? ''),
				snippet: String(row.content ?? '').slice(0, 500),
				source: 'tavily'
			}));
			response = { available: true, provider: 'tavily', results };
		} else {
			response = {
				available: false,
				provider: null,
				results: [],
				reason: 'No web-search API key is configured (Brave, Exa or Tavily).'
			};
		}
	} catch (error) {
		response = {
			available: false,
			provider: braveKey ? 'brave' : exaKey ? 'exa' : 'tavily',
			results: [],
			reason: `Web search failed: ${error instanceof Error ? error.message : 'unavailable'}`
		};
	}
	searchCache.set(key, { expiresAt: (options.now ?? Date.now()) + SEARCH_TTL_MS, response });
	return response;
}

/** BTC 24h change from CoinGecko (optional, works keyless too). */
async function fetchMajorChanges(
	fetchFn: typeof fetch
): Promise<{ sol: number | null; btc: number | null }> {
	const key = process.env.COINGECKO_API_KEY?.trim();
	const headers: Record<string, string> = { accept: 'application/json' };
	if (key) headers['x-cg-demo-api-key'] = key;
	try {
		const body = (await fetchJsonWithTimeout(
			fetchFn,
			'https://api.coingecko.com/api/v3/simple/price?ids=solana,bitcoin&vs_currencies=usd&include_24hr_change=true',
			{ headers },
			7000
		)) as Record<string, { usd_24h_change?: number }>;
		return {
			sol: Number.isFinite(Number(body.solana?.usd_24h_change))
				? Number(body.solana?.usd_24h_change)
				: null,
			btc: Number.isFinite(Number(body.bitcoin?.usd_24h_change))
				? Number(body.bitcoin?.usd_24h_change)
				: null
		};
	} catch {
		return { sol: null, btc: null };
	}
}

export function computeSuggestedRegime(params: {
	solChange24h: number | null;
	btcChange24h: number | null;
	breadthPct: number;
	averageChange24h: number;
	volatilityPct: number;
}): MarketRegime {
	const sol = params.solChange24h ?? params.averageChange24h;
	const majors = [sol, params.btcChange24h].filter((value): value is number => value !== null);
	const majorAverage = majors.length > 0 ? majors.reduce((sum, value) => sum + value, 0) / majors.length : 0;
	if (
		majorAverage <= -3 ||
		params.breadthPct <= 35 ||
		params.averageChange24h <= -2.5 ||
		params.volatilityPct >= 15
	) {
		return 'risk-off';
	}
	if (
		majorAverage >= 2 &&
		params.breadthPct >= 60 &&
		params.averageChange24h >= 1 &&
		params.volatilityPct < 12
	) {
		return 'risk-on';
	}
	return 'neutral';
}

/** Breadth, volatility and the data behind the Supervisor's market regime. */
export async function getMarketSnapshot(
	fetchFn: typeof fetch,
	options: { tokens?: SolanaToken[]; forceRefresh?: boolean; now?: number } = {}
): Promise<MarketSnapshot> {
	const now = options.now ?? Date.now();
	const markets = options.tokens
		? { tokens: options.tokens, source: 'fallback' as const }
		: await getSolanaMarkets(fetchFn, { forceRefresh: options.forceRefresh });
	const tokens = markets.tokens;
	const key = cacheKey('snapshot', [tokens.length, Math.floor(now / SNAPSHOT_TTL_MS)]);
	const cached = snapshotCache.get(key);
	if (!options.forceRefresh && cached && cached.expiresAt > now) return cached.snapshot;

	const majors = await fetchMajorChanges(fetchFn);
	const solToken = tokens.find((token) => token.symbol.toUpperCase() === 'SOL');
	const solChange = majors.sol ?? (solToken ? solToken.change24h : null);
	const btcChange = majors.btc;

	const liquid = tokens
		.filter((token) => token.category !== 'Stable' && token.price > 0 && token.marketCap > 0)
		.sort((a, b) => b.marketCap - a.marketCap)
		.slice(0, 25);
	const sample = liquid.length > 0 ? liquid : tokens.filter((token) => token.price > 0).slice(0, 25);
	const breadthPct =
		sample.length > 0
			? (sample.filter((token) => token.change24h > 0).length / sample.length) * 100
			: 50;
	const averageChange24h =
		sample.length > 0
			? sample.reduce((sum, token) => sum + token.change24h, 0) / sample.length
			: 0;
	const volatilityPct =
		sample.length > 0
			? sample.reduce((sum, token) => {
					const range = token.price > 0 ? ((token.high24h - token.low24h) / token.price) * 100 : 0;
					return sum + Math.max(0, range);
				}, 0) / sample.length
			: 0;

	const suggestedRegime = computeSuggestedRegime({
		solChange24h: solChange,
		btcChange24h: btcChange,
		breadthPct,
		averageChange24h,
		volatilityPct
	});
	const summary = `SOL ${solChange === null ? 'n/a' : `${solChange >= 0 ? '+' : ''}${solChange.toFixed(2)}%`} 24h, BTC ${btcChange === null ? 'n/a' : `${btcChange >= 0 ? '+' : ''}${btcChange.toFixed(2)}%`} 24h, ${breadthPct.toFixed(0)}% of the top ${sample.length} tokens are up, average 24h change ${averageChange24h >= 0 ? '+' : ''}${averageChange24h.toFixed(2)}%, average intraday range ${volatilityPct.toFixed(1)}%.`;
	const snapshot: MarketSnapshot = {
		checkedAt: now,
		solChange24h: solChange,
		btcChange24h: btcChange,
		breadthPct,
		averageChange24h,
		volatilityPct,
		suggestedRegime,
		summary,
		sources: {
			prices: markets.source === 'live' ? 'live' : 'fallback',
			coingecko: majors.sol !== null || majors.btc !== null,
			dexscreener: false,
			coinmarketcap: Boolean(process.env.CMC_API_KEY?.trim())
		}
	};
	snapshotCache.set(key, { expiresAt: now + SNAPSHOT_TTL_MS, snapshot });
	return snapshot;
}

/** One call for the Researcher and the Supervisor's market check. */
export async function getMarketContext(
	fetchFn: typeof fetch,
	options: { tokens?: SolanaToken[]; forceRefresh?: boolean; now?: number } = {}
): Promise<MarketContextResult> {
	const tokens = options.tokens ?? (await getSolanaMarkets(fetchFn, {})).tokens;
	const [trending, news, snapshot] = await Promise.all([
		getTrendingTokens(fetchFn, { tokens, forceRefresh: options.forceRefresh, now: options.now }),
		getCryptoNews(fetchFn, { forceRefresh: options.forceRefresh, now: options.now }),
		getMarketSnapshot(fetchFn, { tokens, forceRefresh: options.forceRefresh, now: options.now })
	]);
	return {
		trending: trending.items,
		news: news.items,
		snapshot,
		errors: [...trending.errors, ...news.errors]
	};
}

export function clearMarketContextCache(): void {
	trendingCache.clear();
	newsCache.clear();
	snapshotCache.clear();
	searchCache.clear();
}

/** Bad-news keywords used by the Researcher's alerts on open positions. */
export const BAD_NEWS_KEYWORDS = [
	'hack',
	'hacked',
	'exploit',
	'exploited',
	'rug',
	'rugged',
	'rugpull',
	'delist',
	'delisted',
	'stolen',
	'drained',
	'breach',
	'ponzi',
	'collapse',
	'insolvent',
	'freeze'
];

export function findBadNews(news: NewsItem[], symbol: string, name?: string): NewsItem[] {
	const symbolUpper = symbol.trim().toUpperCase();
	const nameLower = (name ?? '').trim().toLowerCase();
	const matches: NewsItem[] = [];
	for (const item of news) {
		const haystack = `${item.title} ${item.summary}`.toLowerCase();
		const mentionsToken =
			(symbolUpper.length >= 2 && new RegExp(`\\b${symbolUpper.replace(/[^A-Z0-9]/g, '')}\\b`, 'i').test(haystack)) ||
			(nameLower.length >= 4 && haystack.includes(nameLower));
		if (!mentionsToken) continue;
		if (BAD_NEWS_KEYWORDS.some((keyword) => haystack.includes(keyword))) matches.push(item);
	}
	return matches;
}
