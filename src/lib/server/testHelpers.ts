import { createDefaultAgentState } from '#lib/agent/defaults.ts';
import type { AgentStateV2 } from '#lib/agent/types.ts';
import { createFreshTradingState } from '#lib/trading/engine.ts';
import type { TradingStateV2 } from '#lib/trading/types.ts';
import type { CandlePoint, SolanaToken } from '#lib/types.ts';
import type { MarketContextResult, MarketSnapshot, NewsItem, WebSearchResponse } from './marketContext.ts';
import type { FilteredTokenCandidate, NewTokenCandidate } from './newTokens.ts';
import type { OhlcvResult } from './ohlcv.ts';
import type { TeamPipelineDeps, TeamServices } from './teamPipeline.ts';

export const NOW = 1_800_000_000_000;
export const MINT_A = 'MintA111111111111111111111111111111111111111';
export const MINT_B = 'MintB222222222222222222222222222222222222222';

export function makeToken(overrides: Partial<SolanaToken> = {}): SolanaToken {
	return {
		symbol: 'AAA',
		name: 'Alpha Token',
		mint: MINT_A,
		category: 'Other',
		accent: '#9945ff',
		decimals: 6,
		price: 0.01,
		prevPrice: 0.01,
		change24h: 3,
		high24h: 0.011,
		low24h: 0.009,
		volume24h: 120_000,
		liquidity: 50_000,
		marketCap: 1_000_000,
		lastDirection: 'flat',
		...overrides
	};
}

export function makeState(overrides: Partial<AgentStateV2> = {}, now = NOW): AgentStateV2 {
	const base = createDefaultAgentState(now);
	return {
		...base,
		teamEnabled: true,
		executionMode: 'auto-paper',
		...overrides
	};
}

export function makeTrading(now = NOW): TradingStateV2 {
	return createFreshTradingState({ now });
}

export function makeCandidate(overrides: Partial<FilteredTokenCandidate> = {}): FilteredTokenCandidate {
	const base: NewTokenCandidate = {
		mint: MINT_A,
		symbol: 'AAA',
		name: 'Alpha Token',
		source: 'pump.fun',
		price: 0.01,
		liquidityUsd: 50_000,
		marketCapUsd: 1_000_000,
		volume24hUsd: 120_000,
		creator: 'CreatorWallet1111111111111111111111111111111',
		socials: {
			twitter: 'https://x.com/alpha',
			telegram: 'https://t.me/alpha',
			website: 'https://alpha.example'
		},
		description: 'Alpha community token',
		ageMinutes: 180,
		bondingCurve: true,
		graduated: false
	};
	return {
		...base,
		checks: {
			available: true,
			source: 'helius',
			top10HoldersPct: 25,
			devWalletPct: 5,
			devWalletLocked: null,
			holdersVerified: true,
			liquidityLocked: null,
			excludedAccounts: []
		},
		filterResults: [
			{ rule: 'liquidity', ok: true, detail: 'ok' },
			{ rule: 'holders', ok: true, detail: 'ok' },
			{ rule: 'developer', ok: true, detail: 'ok' }
		],
		...overrides
	};
}

export function makeCandles(options: {
	count?: number;
	start?: number;
	startPrice?: number;
	drift?: number;
} = {}): CandlePoint[] {
	const count = options.count ?? 120;
	const start = options.start ?? 1_700_000_000;
	const startPrice = options.startPrice ?? 0.01;
	const drift = options.drift ?? 0.002;
	const candles: CandlePoint[] = [];
	let price = startPrice;
	for (let index = 0; index < count; index++) {
		const time = start + index * 900;
		const step = index % 3 === 0 ? -0.003 : 0.0024 + drift * 0.2;
		const close = Math.max(startPrice * 0.2, price * (1 + step));
		const open = price;
		const high = Math.max(open, close) * 1.004;
		const low = Math.min(open, close) * 0.996;
		const volume = 1000 + index * 12 + (index % 3) * 120;
		candles.push({ time, open, high, low, close, volume });
		price = close;
	}
	return candles;
}

export function makeOhlcv(mint: string, timeframe: OhlcvResult['timeframe'], live: boolean): OhlcvResult {
	return {
		mint,
		timeframe,
		source: live ? 'live' : 'simulated',
		provider: live ? 'geckoterminal' : 'none',
		candles: live ? makeCandles() : [],
		fetchedAt: NOW,
		...(live ? { poolAddress: 'PoolAddress111111111111111111111111111111111' } : { error: 'No pool found' })
	};
}

export function makeSnapshot(overrides: Partial<MarketSnapshot> = {}): MarketSnapshot {
	return {
		checkedAt: NOW,
		solChange24h: 1.5,
		btcChange24h: 1,
		breadthPct: 55,
		averageChange24h: 0.4,
		volatilityPct: 5,
		suggestedRegime: 'neutral',
		summary: 'Mixed market with a neutral regime.',
		sources: { prices: 'live', coingecko: true, dexscreener: false, coinmarketcap: false },
		...overrides
	};
}

export function makeServices(options: {
	liveCandles?: boolean;
	news?: NewsItem[];
	search?: WebSearchResponse;
	snapshot?: Partial<MarketSnapshot>;
	trending?: MarketContextResult['trending'];
	onGetOhlcv?: (mint: string, timeframe: string) => void;
} = {}): TeamServices {
	const search: WebSearchResponse = options.search ?? {
		available: false,
		provider: null,
		results: [],
		reason: 'No web-search API key is configured.'
	};
	return {
		getOhlcv: async (mint, timeframe) => {
			options.onGetOhlcv?.(mint, timeframe);
			return makeOhlcv(mint, timeframe, options.liveCandles !== false);
		},
		webSearch: async () => search,
		getNews: async () => ({ items: options.news ?? [] }),
		getMarketContext: async () => ({
			trending: options.trending ?? [],
			news: options.news ?? [],
			snapshot: makeSnapshot(options.snapshot),
			errors: []
		})
	};
}

export function makeDeps(
	overrides: Partial<TeamPipelineDeps> & { liveCandles?: boolean } = {}
): TeamPipelineDeps {
	const token = makeToken();
	const { liveCandles = false, services, ...rest } = overrides;
	return {
		now: NOW,
		fetchFn: (async () => {
			throw new Error('Network is not available in tests');
		}) as unknown as typeof fetch,
		tokens: [token],
		prices: new Map([[token.mint, token.price]]),
		solPrice: 180,
		forceSimulation: true,
		...rest,
		services: services ?? makeServices({ liveCandles })
	};
}
