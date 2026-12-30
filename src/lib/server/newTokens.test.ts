import { describe, expect, test } from 'bun:test';
import { DEFAULT_HUNTER_THRESHOLDS } from '#lib/agent/defaults.ts';
import type { WhaleSignal, WhaleWallet } from '#lib/agent/types.ts';
import {
	buildWhaleCandidates,
	discoverNewTokens,
	evaluateHardFilters,
	fetchPumpFunNewTokens
} from './newTokens.ts';
import { checkOnChain, type OnChainCheckResult } from './onChainChecks.ts';
import { MINT_A, MINT_B, NOW, makeCandidate, makeToken } from './testHelpers.ts';

const VERIFIED: OnChainCheckResult = {
	available: true,
	source: 'helius',
	top10HoldersPct: 25,
	devWalletPct: 5,
	devWalletLocked: null,
	holdersVerified: true,
	liquidityLocked: null,
	excludedAccounts: []
};

const UNVERIFIED: OnChainCheckResult = {
	available: false,
	source: 'none',
	top10HoldersPct: null,
	devWalletPct: null,
	devWalletLocked: null,
	holdersVerified: false,
	liquidityLocked: null,
	excludedAccounts: [],
	error: 'No RPC'
};

describe('Hunter hard filters (code only)', () => {
	test('passes a token that meets all three filters', () => {
		const result = evaluateHardFilters(makeCandidate(), VERIFIED, DEFAULT_HUNTER_THRESHOLDS);
		expect(result.passed).toBe(true);
		expect(result.reasons).toEqual([]);
		expect(result.filterResults.map((item) => item.rule)).toEqual(['liquidity', 'holders', 'developer']);
	});

	test('rejects top-10 holders above 40%', () => {
		const result = evaluateHardFilters(
			makeCandidate(),
			{ ...VERIFIED, top10HoldersPct: 40.1 },
			DEFAULT_HUNTER_THRESHOLDS
		);
		expect(result.passed).toBe(false);
		expect(result.reasons.some((reason) => /Top 10 holders own 40\.1%/.test(reason))).toBe(true);
	});

	test('accepts top-10 holders exactly at 40%', () => {
		expect(
			evaluateHardFilters(makeCandidate(), { ...VERIFIED, top10HoldersPct: 40 }, DEFAULT_HUNTER_THRESHOLDS).passed
		).toBe(true);
	});

	test('rejects liquidity below $20,000', () => {
		const result = evaluateHardFilters(
			makeCandidate({ liquidityUsd: 19_999 }),
			VERIFIED,
			DEFAULT_HUNTER_THRESHOLDS
		);
		expect(result.passed).toBe(false);
		expect(result.reasons.some((reason) => /below the \$20,000 minimum/.test(reason))).toBe(true);
	});

	test('rejects an unlocked developer wallet above 10% and accepts a locked one', () => {
		const unlocked = evaluateHardFilters(
			makeCandidate(),
			{ ...VERIFIED, devWalletPct: 12, devWalletLocked: false },
			DEFAULT_HUNTER_THRESHOLDS
		);
		expect(unlocked.passed).toBe(false);
		expect(unlocked.reasons.some((reason) => /Developer wallet holds 12\.0%/.test(reason))).toBe(true);

		const locked = evaluateHardFilters(
			makeCandidate(),
			{ ...VERIFIED, devWalletPct: 12, devWalletLocked: true },
			DEFAULT_HUNTER_THRESHOLDS
		);
		expect(locked.passed).toBe(true);
	});

	test('unverified on-chain checks are rejected unless the user allows unverified tokens', () => {
		const rejected = evaluateHardFilters(makeCandidate(), UNVERIFIED, DEFAULT_HUNTER_THRESHOLDS);
		expect(rejected.passed).toBe(false);
		expect(rejected.reasons.some((reason) => /could not be verified/.test(reason))).toBe(true);

		const allowed = evaluateHardFilters(makeCandidate(), UNVERIFIED, {
			...DEFAULT_HUNTER_THRESHOLDS,
			allowUnverified: true
		});
		expect(allowed.passed).toBe(true);
	});
});

describe('on-chain checks without an RPC', () => {
	test('reports not verified when no RPC is configured', async () => {
		const previousRpc = process.env.SOLANA_RPC_URL;
		const previousKey = process.env.HELIUS_API_KEY;
		delete process.env.SOLANA_RPC_URL;
		delete process.env.HELIUS_API_KEY;
		const result = await checkOnChain(
			(async () => {
				throw new Error('should not fetch');
			}) as unknown as typeof fetch,
			{ mint: MINT_A }
		);
		expect(result.available).toBe(false);
		expect(result.holdersVerified).toBe(false);
		expect(result.top10HoldersPct).toBeNull();
		expect(result.devWalletPct).toBeNull();
		if (previousRpc !== undefined) process.env.SOLANA_RPC_URL = previousRpc;
		if (previousKey !== undefined) process.env.HELIUS_API_KEY = previousKey;
	});
});

function fetchMock(handler: (url: string) => unknown) {
	return (async (input: RequestInfo | URL) => {
		const url = String(input);
		const body = handler(url);
		if (body instanceof Error) throw body;
		return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
	}) as unknown as typeof fetch;
}

describe('new-token discovery', () => {
	test('reads pump.fun creator, socials, creation time and bonding-curve liquidity', async () => {
		const fetchFn = fetchMock((url) => {
			if (url.includes('/coins/currently-live')) {
				return [
					{
						mint: MINT_A,
						symbol: 'pump',
						name: 'Pump Cat',
						creator: 'Creator111',
						created_timestamp: 1_799_999_000_000,
						virtual_sol_reserves: 80_000_000_000,
						usd_market_cap: 500_000,
						twitter: 'https://x.com/pumpcat',
						telegram: 'https://t.me/pumpcat',
						website: 'https://pumpcat.example',
						description: 'A cat on the curve'
					}
				];
			}
			throw new Error('404');
		});
		const parsed = await fetchPumpFunNewTokens(fetchFn, { solPrice: 180, now: NOW });
		expect(parsed.errors).toEqual([]); // currently-live succeeded; /coins/latest is only a fallback
		expect(parsed.candidates).toHaveLength(1);
		const token = parsed.candidates[0]!;
		expect(token.mint).toBe(MINT_A);
		expect(token.symbol).toBe('PUMP');
		expect(token.creator).toBe('Creator111');
		expect(token.socials?.twitter).toBe('https://x.com/pumpcat');
		expect(token.liquidityUsd).toBe(80 * 2 * 180);
		expect(token.bondingCurve).toBe(true);
		expect(token.createdAt).toBe(1_799_999_000_000);
	});

	test('deduplicates by mint, runs filters and logs rejections before any LLM call', async () => {
		const checksByMint: Record<string, OnChainCheckResult> = {
			[MINT_A]: VERIFIED,
			[MINT_B]: { ...VERIFIED, top10HoldersPct: 55 }
		};
		const fetchFn = fetchMock((url) => {
			if (url.includes('currently-live')) {
				return [
					{ mint: MINT_A, symbol: 'AAA', name: 'Alpha', creator: 'C1', virtual_sol_reserves: 200_000_000_000, usd_market_cap: 1_000_000, twitter: 'https://x.com/a' },
					{ mint: MINT_B, symbol: 'BBB', name: 'Beta', creator: 'C2', virtual_sol_reserves: 200_000_000_000, usd_market_cap: 1_000_000 }
				];
			}
			if (url.includes('raydium')) {
				return {
					success: true,
					data: {
						data: [
							{
								id: 'pool-ray',
								mintA: { address: MINT_A, symbol: 'AAA', name: 'Alpha' },
								mintB: { address: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Solana' },
								tvl: 90_000,
								day: { volumeQuote: 200_000 }
							}
						]
					}
				};
			}
			if (url.includes('jupiter')) return [];
			if (url.includes('dexscreener')) return { pairs: [] };
			return [];
		});
		const result = await discoverNewTokens({
			fetchFn,
			tokens: [makeToken()],
			now: NOW,
			thresholds: DEFAULT_HUNTER_THRESHOLDS,
			sources: ['pump.fun', 'raydium', 'jupiter'],
			onChainChecker: async (candidate) => checksByMint[candidate.mint] ?? VERIFIED
		});
		expect(result.candidates.filter((item) => item.mint === MINT_A)).toHaveLength(1);
		expect(result.survivors).toHaveLength(1);
		expect(result.survivors[0]?.mint).toBe(MINT_A);
		expect(result.survivors[0]?.source).toBe('pump.fun');
		expect(result.survivors[0]?.liquidityUsd).toBe(90_000);
		expect(result.rejected).toHaveLength(1);
		expect(result.rejected[0]?.candidate.mint).toBe(MINT_B);
		expect(result.rejected[0]?.reasons.join(' ')).toContain('Top 10 holders own 55.0%');
	});

	test('whale input is off by default and only feeds candidates when switched on, still through the filters', async () => {
		const wallet: WhaleWallet = {
			address: 'Whale111111111111111111111111111111111111111',
			label: 'Smart whale',
			winRatePct: 68,
			avgTradeUsd: 25_000,
			active: true,
			addedAt: NOW
		};
		const signal: WhaleSignal = {
			id: 'ws-1',
			walletAddress: wallet.address,
			walletLabel: wallet.label,
			walletWinRatePct: wallet.winRatePct,
			symbol: 'AAA',
			mint: MINT_A,
			side: 'buy',
			usdValue: 20_000,
			entryPrice: 0.01,
			timestamp: NOW,
			status: 'new'
		};
		const fetchFn = fetchMock(() => []);
		const off = await discoverNewTokens({
			fetchFn,
			tokens: [makeToken()],
			now: NOW,
			sources: [],
			hunterUseWhaleSignals: false,
			whaleSignals: [signal],
			whales: [wallet],
			onChainChecker: async () => VERIFIED
		});
		expect(off.candidates).toHaveLength(0);

		const on = await discoverNewTokens({
			fetchFn,
			tokens: [makeToken()],
			now: NOW,
			sources: [],
			hunterUseWhaleSignals: true,
			whaleSignals: [signal],
			whales: [wallet],
			onChainChecker: async () => VERIFIED
		});
		expect(on.candidates).toHaveLength(1);
		expect(on.candidates[0]?.source).toBe('whale');
		expect(on.candidates[0]?.whale?.label).toBe('Smart whale');
		expect(on.candidates[0]?.whale?.rank).toBeUndefined();
		expect(on.survivors).toHaveLength(1);

		// A failing on-chain check still rejects the whale-sourced token (same hard filters).
		const failed = await discoverNewTokens({
			fetchFn,
			tokens: [makeToken()],
			now: NOW,
			sources: [],
			hunterUseWhaleSignals: true,
			whaleSignals: [signal],
			whales: [wallet],
			onChainChecker: async () => ({ ...VERIFIED, top10HoldersPct: 60 })
		});
		expect(failed.survivors).toHaveLength(0);
		expect(failed.rejected[0]?.candidate.mint).toBe(MINT_A);
	});

	test('whale candidates require an active wallet and a new buy above the threshold', () => {
		const wallet: WhaleWallet = {
			address: 'Whale111111111111111111111111111111111111111',
			label: 'Smart whale',
			winRatePct: 68,
			avgTradeUsd: 25_000,
			active: true,
			addedAt: NOW
		};
		const base: WhaleSignal = {
			id: 'ws-1',
			walletAddress: wallet.address,
			walletLabel: wallet.label,
			walletWinRatePct: wallet.winRatePct,
			symbol: 'AAA',
			mint: MINT_A,
			side: 'buy',
			usdValue: 20_000,
			entryPrice: 0.01,
			timestamp: NOW,
			status: 'new'
		};
		const tokens = [makeToken()];
		expect(buildWhaleCandidates([base], [wallet], { thresholds: { minWhaleTxUsd: 5000 }, tokens })).toHaveLength(1);
		expect(buildWhaleCandidates([{ ...base, side: 'sell' }], [wallet], { tokens })).toHaveLength(0);
		expect(buildWhaleCandidates([{ ...base, status: 'executed' }], [wallet], { tokens })).toHaveLength(0);
		expect(buildWhaleCandidates([{ ...base, usdValue: 1000 }], [wallet], { thresholds: { minWhaleTxUsd: 5000 }, tokens })).toHaveLength(0);
		expect(buildWhaleCandidates([base], [{ ...wallet, active: false }], { tokens })).toHaveLength(0);
	});
});
