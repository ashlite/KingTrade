import { describe, expect, test } from 'bun:test';
import { calculateIndicators, calculateRSI } from '#lib/trading/indicators.ts';
import { computeSuggestedRegime, findBadNews } from './marketContext.ts';
import { clearTokenInfoCache, resolveTokenInfo, resolveTokens } from './tokenInfo.ts';
import { MINT_A, MINT_B, makeCandles } from './testHelpers.ts';

describe('OHLCV indicator library', () => {
	test('computes RSI, moving averages, VWAP, volume profile and approximate order flow', () => {
		expect(calculateRSI(Array.from({ length: 20 }, (_, index) => index + 1), 14)).toBe(100);
		expect(calculateRSI([1, 2, 3], 14)).toBeNull();
		const candles = makeCandles();
		const indicators = calculateIndicators(candles);
		expect(indicators.candles).toBe(120);
		expect(indicators.latestClose).toBeGreaterThan(0);
		expect(indicators.sma7).not.toBeNull();
		expect(indicators.sma25).not.toBeNull();
		expect(indicators.sma7!).toBeGreaterThan(indicators.sma25!);
		expect(indicators.latestClose).toBeGreaterThan(indicators.vwap!);
		expect(indicators.rsi14).not.toBeNull();
		expect(indicators.rsi14!).toBeGreaterThan(40);
		expect(indicators.rsi14!).toBeLessThan(80);
		expect(indicators.volumeProfile).toHaveLength(4);
		expect(indicators.volumeProfile.every((level) => level.sharePct >= 0 && level.sharePct <= 100)).toBe(true);
		expect(indicators.high).toBeGreaterThanOrEqual(indicators.low);
		const totalFlow = indicators.orderFlow.buyVolume + indicators.orderFlow.sellVolume;
		expect(totalFlow).toBeGreaterThan(0);
		expect(Math.abs(indicators.orderFlow.deltaPct)).toBeLessThanOrEqual(100);
	});

	test('sorts candles by time before computing indicators', () => {
		const candles = makeCandles();
		const shuffled = [...candles].reverse();
		expect(calculateIndicators(shuffled).latestClose).toBeCloseTo(calculateIndicators(candles).latestClose, 10);
	});
});

describe('market context helpers', () => {
	test('suggests risk-on, neutral and risk-off regimes from breadth, majors and volatility', () => {
		expect(
			computeSuggestedRegime({
				solChange24h: 3,
				btcChange24h: 2,
				breadthPct: 70,
				averageChange24h: 2,
				volatilityPct: 5
			})
		).toBe('risk-on');
		expect(
			computeSuggestedRegime({
				solChange24h: -4,
				btcChange24h: -3,
				breadthPct: 30,
				averageChange24h: -3,
				volatilityPct: 16
			})
		).toBe('risk-off');
		expect(
			computeSuggestedRegime({
				solChange24h: 0.5,
				btcChange24h: -0.5,
				breadthPct: 50,
				averageChange24h: 0.1,
				volatilityPct: 7
			})
		).toBe('neutral');
	});

	test('finds bad news about a token by symbol or name and bad-news keywords', () => {
		const news = [
			{ title: 'Alpha Token hacked in an exploit', link: 'https://a', source: 'CoinDesk', publishedAt: 1, summary: 'Funds drained.' },
			{ title: 'Solana network upgrade goes live', link: 'https://b', source: 'Decrypt', publishedAt: 2, summary: 'No issues.' },
			{ title: 'AAA token delisted from an exchange', link: 'https://c', source: 'Cointelegraph', publishedAt: 3, summary: '' }
		];
		const found = findBadNews(news, 'AAA', 'Alpha Token');
		expect(found.map((item) => item.title)).toEqual([
			'Alpha Token hacked in an exploit',
			'AAA token delisted from an exchange'
		]);
		expect(findBadNews(news, 'ZZZ', 'Zeta')).toEqual([]);
	});
});

describe('token resolution (GET /api/tokens)', () => {
	test('resolves a pooled token through DexScreener and caches the result for 60 seconds', async () => {
		clearTokenInfoCache();
		let calls = 0;
		const fetchFn = (async (input: RequestInfo | URL) => {
			calls += 1;
			const url = String(input);
			if (url.includes('dexscreener.com/latest/dex/tokens/')) {
				return new Response(
					JSON.stringify({
						pairs: [
							{
								chainId: 'solana',
								dexId: 'raydium',
								pairAddress: 'Pool1111111111111111111111111111111111111111',
								baseToken: { address: MINT_A, symbol: 'pump', name: 'Pump Cat' },
								priceUsd: '0.0123',
								priceChange: { h24: 12.5 },
								volume: { h24: 250_000 },
								liquidity: { usd: 84_000 },
								marketCap: 1_230_000,
								pairCreatedAt: 1_799_000_000_000
							}
						]
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			return new Response('{}', { status: 404 });
		}) as unknown as typeof fetch;
		const token = await resolveTokenInfo(fetchFn, MINT_A);
		expect(token?.symbol).toBe('PUMP');
		expect(token?.name).toBe('Pump Cat');
		expect(token?.price).toBeCloseTo(0.0123, 8);
		expect(token?.liquidity).toBe(84_000);
		expect(token?.marketCap).toBe(1_230_000);
		expect(calls).toBe(1);
		const cached = await resolveTokenInfo(fetchFn, MINT_A);
		expect(cached?.symbol).toBe('PUMP');
		expect(calls).toBe(1);
		await resolveTokenInfo(fetchFn, MINT_A, { forceRefresh: true });
		expect(calls).toBe(2);
	});

	test('falls back to pump.fun data for a bonding-curve token and deduplicates mints', async () => {
		clearTokenInfoCache();
		const fetchFn = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes('dexscreener.com')) return new Response(JSON.stringify({ pairs: [] }), { status: 200 });
			if (url.includes(`frontend-api-v3.pump.fun/coins/${MINT_B}`)) {
				return new Response(
					JSON.stringify({
						mint: MINT_B,
						symbol: 'cat',
						name: 'Curve Cat',
						usd_market_cap: 420_000,
						virtual_sol_reserves: 90_000_000_000,
						price: 0.00042
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				);
			}
			return new Response('{}', { status: 404 });
		}) as unknown as typeof fetch;
		const token = await resolveTokenInfo(fetchFn, MINT_B);
		expect(token?.mint).toBe(MINT_B);
		expect(token?.symbol).toBe('CAT');
		expect(token?.name).toBe('Curve Cat');
		expect(token?.price).toBeCloseTo(0.00042, 10);
		expect(token?.marketCap).toBe(420_000);
		expect(token?.liquidity).toBeGreaterThan(0);

		const many = await resolveTokens(fetchFn, [MINT_B, MINT_B, '']);
		expect(many).toHaveLength(1);
	});
});
