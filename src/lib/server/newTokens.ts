import type { HunterThresholds, WhaleSignal, WhaleWallet } from '#lib/agent/types.ts';
import type { SolanaToken } from '#lib/types.ts';
import { getSolanaMarkets } from './markets.ts';
import { checkOnChain, type OnChainCheckResult } from './onChainChecks.ts';

export type NewTokenSource = 'pump.fun' | 'raydium' | 'jupiter' | 'whale';

export interface NewTokenCandidate {
	mint: string;
	symbol: string;
	name: string;
	source: NewTokenSource;
	price: number;
	liquidityUsd: number;
	marketCapUsd: number;
	volume24hUsd: number;
	creator?: string;
	socials?: { twitter?: string; telegram?: string; website?: string };
	description?: string;
	createdAt?: number;
	ageMinutes?: number;
	poolAddress?: string;
	bondingCurveAddress?: string;
	bondingCurve?: boolean;
	graduated?: boolean;
	whale?: {
		address: string;
		label: string;
		rank?: number;
		winRatePct: number;
		usdValue: number;
	};
}

export interface FilteredTokenCandidate extends NewTokenCandidate {
	checks: OnChainCheckResult;
	filterResults: Array<{ rule: string; ok: boolean; detail: string }>;
}

export interface RejectedTokenCandidate {
	candidate: NewTokenCandidate;
	reasons: string[];
	checks: OnChainCheckResult | null;
}

export interface SourceError {
	source: NewTokenSource | 'dexscreener';
	error: string;
}

export interface DiscoverNewTokensResult {
	candidates: NewTokenCandidate[];
	survivors: FilteredTokenCandidate[];
	rejected: RejectedTokenCandidate[];
	errors: SourceError[];
}

const PUMP_FUN_LATEST_URL = 'https://frontend-api-v3.pump.fun/coins/latest';
const PUMP_FUN_LIVE_URL = 'https://frontend-api-v3.pump.fun/coins/currently-live';
const RAYDIUM_POOLS_URL =
	'https://api-v3.raydium.io/pools/info/list?poolType=standard&poolSortField=volume24h&sortType=desc&pageSize=20&page=1';
const JUPITER_RECENT_URL = 'https://lite-api.jup.ag/tokens/v2/recent';

const QUOTE_SYMBOLS = new Set(['SOL', 'USDC', 'USDT', 'WSOL']);

function num(value: unknown, fallback = 0): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : fallback;
}

function cleanString(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

function normalizeTimestamp(value: unknown): number | undefined {
	const parsed = Number(value);
	if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
	return parsed < 1e12 ? parsed * 1000 : parsed;
}

async function fetchJsonWithTimeout(
	fetchFn: typeof fetch,
	url: string,
	timeoutMs = 9000
): Promise<unknown> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetchFn(url, {
			signal: controller.signal,
			headers: { accept: 'application/json' }
		});
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		return await response.json();
	} finally {
		clearTimeout(timeout);
	}
}

function parsePumpFunRow(row: Record<string, unknown>, solPrice: number): NewTokenCandidate | null {
	const mint = cleanString(row.mint ?? row.address ?? row.token_mint);
	if (!mint) return null;
	const symbol = (cleanString(row.symbol) || mint.slice(0, 4)).toUpperCase();
	const name = cleanString(row.name) || symbol;
	const createdAt = normalizeTimestamp(row.created_timestamp ?? row.creation_time ?? row.createdAt);
	const virtualSol = num(row.virtual_sol_reserves ?? row.virtual_sol_reserve, 0) / 1e9;
	const marketCap = Math.max(
		0,
		num(row.usd_market_cap ?? row.market_cap_usd ?? row.market_cap ?? row.marketCap, 0)
	);
	const price = Math.max(
		0,
		num(row.price, 0) || (marketCap > 0 ? marketCap / 1_000_000_000 : 0)
	);
	const bondingCurve = row.complete !== true && !row.graduated && !row.pump_swap_pool && !row.raydium_pool;
	const canonicalLiquidity = Math.max(0, num(row.canonical_pool_liquidity_usd ?? row.liquidity, 0));
	const liquidityUsd = bondingCurve
		? virtualSol > 0
			? Math.max(0, virtualSol * 2 * (solPrice > 0 ? solPrice : 180))
			: canonicalLiquidity
		: canonicalLiquidity;
	return {
		mint,
		symbol,
		name,
		source: 'pump.fun',
		price,
		liquidityUsd,
		marketCapUsd: marketCap,
		volume24hUsd: Math.max(0, num(row.volume_24h ?? row.volume24h, 0)),
		creator: cleanString(row.creator ?? row.creator_wallet ?? row.deployer) || undefined,
		socials: {
			twitter: cleanString(row.twitter) || undefined,
			telegram: cleanString(row.telegram) || undefined,
			website: cleanString(row.website) || undefined
		},
		description: cleanString(row.description) || undefined,
		createdAt,
		poolAddress:
			cleanString(row.pump_swap_pool ?? row.raydium_pool ?? row.pool_address ?? row.poolAddress) || undefined,
		bondingCurveAddress: cleanString(row.bonding_curve ?? row.bondingCurve) || undefined,
		bondingCurve,
		graduated: row.complete === true || Boolean(row.pump_swap_pool || row.raydium_pool)
	};
}

/** pump.fun frontend API (unofficial, keyless): latest tokens and currently-live tokens. */
export async function fetchPumpFunNewTokens(
	fetchFn: typeof fetch,
	options: { solPrice?: number; now?: number } = {}
): Promise<{ candidates: NewTokenCandidate[]; errors: string[] }> {
	const errors: string[] = [];
	const candidates: NewTokenCandidate[] = [];
	const solPrice = options.solPrice ?? 180;
	// As verified by TEAM-0 (2026-12-31): /coins/latest returns 404 on the v3 frontend API,
	// while /coins/currently-live returns the live token list with creator, socials and reserves.
	// Try currently-live first and keep /coins/latest only as a fallback.
	const endpoints = [
		{ name: 'currently-live', url: PUMP_FUN_LIVE_URL },
		{ name: 'latest', url: PUMP_FUN_LATEST_URL }
	];
	for (const endpoint of endpoints) {
		try {
			const body = (await fetchJsonWithTimeout(fetchFn, endpoint.url)) as unknown;
			const rows: Record<string, unknown>[] = Array.isArray(body)
				? (body as Record<string, unknown>[])
				: body && typeof body === 'object'
					? Array.isArray((body as { coins?: unknown }).coins)
						? ((body as { coins: Record<string, unknown>[] }).coins)
						: Array.isArray((body as { data?: unknown }).data)
							? ((body as { data: Record<string, unknown>[] }).data)
							: 'mint' in (body as Record<string, unknown>)
								? [body as Record<string, unknown>]
								: []
					: [];
			for (const row of rows.slice(0, 50)) {
				const parsed = parsePumpFunRow(row, solPrice);
				if (parsed && !candidates.some((item) => item.mint === parsed.mint)) candidates.push(parsed);
			}
			if (candidates.length > 0) break;
		} catch (error) {
			errors.push(`${endpoint.name}: ${error instanceof Error ? error.message : 'unavailable'}`);
		}
	}
	return { candidates, errors };
}

interface DexScreenerPairRow {
	chainId?: string;
	pairAddress?: string;
	baseToken?: { address?: string };
	priceUsd?: string;
	volume?: { h24?: number };
	liquidity?: { usd?: number };
	marketCap?: number;
	fdv?: number;
	pairCreatedAt?: number;
	info?: { websites?: Array<{ url?: string }>; socials?: Array<{ type?: string; url?: string }> };
}

/** Enriches candidate prices/liquidity/pools with DexScreener pair data in batches. */
export async function enrichCandidatesWithDexScreener(
	fetchFn: typeof fetch,
	candidates: NewTokenCandidate[]
): Promise<{ candidates: NewTokenCandidate[]; error?: string }> {
	if (candidates.length === 0) return { candidates };
	const byMint = new Map(candidates.map((candidate) => [candidate.mint, candidate]));
	let error: string | undefined;
	const mints = [...byMint.keys()];
	for (let offset = 0; offset < mints.length; offset += 25) {
		const batch = mints.slice(offset, offset + 25);
		try {
			const body = (await fetchJsonWithTimeout(
				fetchFn,
				`https://api.dexscreener.com/latest/dex/tokens/${batch.map(encodeURIComponent).join(',')}`
			)) as { pairs?: DexScreenerPairRow[] };
			const best = new Map<string, DexScreenerPairRow>();
			for (const pair of body.pairs ?? []) {
				if (pair.chainId && pair.chainId !== 'solana') continue;
				const candidateMint = pair.baseToken?.address;
				const key =
					candidateMint && byMint.has(candidateMint)
						? candidateMint
						: batch.length === 1 && byMint.has(batch[0])
							? batch[0]
							: undefined;
				if (!key) continue;
				const existing = best.get(key);
				if (!existing || num(pair.liquidity?.usd) > num(existing.liquidity?.usd)) best.set(key, pair);
			}
			for (const [mint, pair] of best) {
				const candidate = byMint.get(mint);
				if (!candidate) continue;
				const price = num(pair.priceUsd, 0);
				const liquidity = num(pair.liquidity?.usd, 0);
				const marketCap = num(pair.marketCap ?? pair.fdv, candidate.marketCapUsd);
				const volume = num(pair.volume?.h24, candidate.volume24hUsd);
				if (price > 0) candidate.price = price;
				if (liquidity > 0) candidate.liquidityUsd = liquidity;
				if (marketCap > 0) candidate.marketCapUsd = marketCap;
				if (volume > 0) candidate.volume24hUsd = volume;
				if (pair.pairAddress) candidate.poolAddress = pair.pairAddress;
				if (pair.pairCreatedAt && !candidate.createdAt) candidate.createdAt = pair.pairCreatedAt;
				const websites = pair.info?.websites?.[0]?.url;
				const twitter = pair.info?.socials?.find((social) => social.type === 'twitter')?.url;
				const telegram = pair.info?.socials?.find((social) => social.type === 'telegram')?.url;
				candidate.socials = {
					...candidate.socials,
					...(twitter ? { twitter } : {}),
					...(telegram ? { telegram } : {}),
					...(websites ? { website: websites } : {})
				};
				if (liquidity > 0) {
					candidate.bondingCurve = false;
					candidate.graduated = true;
				}
			}
		} catch (caught) {
			error = `dexscreener: ${caught instanceof Error ? caught.message : 'unavailable'}`;
		}
	}
	return { candidates: [...byMint.values()], error };
}

/** New Raydium pools (keyless). */
export async function fetchRaydiumNewTokens(
	fetchFn: typeof fetch,
	options: { now?: number } = {}
): Promise<{ candidates: NewTokenCandidate[]; error?: string }> {
	try {
		const body = (await fetchJsonWithTimeout(fetchFn, RAYDIUM_POOLS_URL)) as {
			data?: { data?: Array<Record<string, unknown>> };
		};
		const rows = Array.isArray(body.data?.data) ? body.data.data : [];
		const candidates: NewTokenCandidate[] = [];
		for (const row of rows.slice(0, 20)) {
			const mintA = row.mintA as string | { address?: string; symbol?: string; name?: string } | undefined;
			const mintB = row.mintB as string | { address?: string; symbol?: string; name?: string } | undefined;
			const addressA = typeof mintA === 'string' ? mintA : mintA?.address;
			const addressB = typeof mintB === 'string' ? mintB : mintB?.address;
			if (!addressA || !addressB) continue;
			const symbolA = (typeof mintA === 'object' ? mintA?.symbol : '') ?? '';
			const symbolB = (typeof mintB === 'object' ? mintB?.symbol : '') ?? '';
			const baseIsA = !QUOTE_SYMBOLS.has(symbolA.toUpperCase()) || QUOTE_SYMBOLS.has(symbolB.toUpperCase());
			const base = baseIsA ? mintA : mintB;
			const baseAddress = baseIsA ? addressA : addressB;
			if (QUOTE_SYMBOLS.has((typeof base === 'object' ? base?.symbol ?? '' : '').toUpperCase())) continue;
			const symbol =
				(typeof base === 'object' && base?.symbol ? base.symbol : baseAddress.slice(0, 4)).toUpperCase();
			const name = typeof base === 'object' && base?.name ? base.name : symbol;
			const tvl = Math.max(0, num(row.tvl ?? row.tvlUsd ?? row.liquidity, 0));
			const day = (row.day ?? {}) as Record<string, unknown>;
			const volume24h = Math.max(0, num(day.volumeQuote ?? day.volume ?? row.volume24h, 0));
			const createdAt = normalizeTimestamp(row.openTime ?? row.createdAt ?? row.poolCreatedAt);
			candidates.push({
				mint: baseAddress,
				symbol,
				name,
				source: 'raydium',
				price: 0,
				liquidityUsd: tvl,
				marketCapUsd: 0,
				volume24hUsd: volume24h,
				poolAddress: cleanString(row.id ?? row.poolId ?? row.poolAddress) || undefined,
				createdAt,
				graduated: true
			});
		}
		return { candidates };
	} catch (error) {
		return { candidates: [], error: `raydium: ${error instanceof Error ? error.message : 'unavailable'}` };
	}
}

/** Recently listed Jupiter tokens; falls back to the verified catalog's most active tokens. */
export async function fetchJupiterNewTokens(
	fetchFn: typeof fetch,
	options: { tokens?: SolanaToken[]; now?: number } = {}
): Promise<{ candidates: NewTokenCandidate[]; error?: string }> {
	try {
		const body = (await fetchJsonWithTimeout(fetchFn, JUPITER_RECENT_URL, 8000)) as unknown;
		const rows = Array.isArray(body) ? (body as Array<Record<string, unknown>>) : [];
		const candidates: NewTokenCandidate[] = [];
		for (const row of rows.slice(0, 20)) {
			const mint = cleanString(row.id ?? row.address ?? row.mint);
			if (!mint) continue;
			const symbol = (cleanString(row.symbol) || mint.slice(0, 4)).toUpperCase();
			const price = Math.max(0, num(row.usdPrice ?? row.price, 0));
			if (!(price > 0)) continue;
			const stats = (row.stats24h ?? {}) as Record<string, unknown>;
			candidates.push({
				mint,
				symbol,
				name: cleanString(row.name) || symbol,
				source: 'jupiter',
				price,
				liquidityUsd: Math.max(0, num(row.liquidity, 0)),
				marketCapUsd: Math.max(0, num(row.mcap ?? row.marketCap, 0)),
				volume24hUsd: Math.max(0, num(stats.buyVolume, 0) + num(stats.sellVolume, 0))
			});
		}
		if (candidates.length > 0) return { candidates };
	} catch {
		// Fall through to the verified catalog.
	}
	try {
		const markets = await getSolanaMarkets(fetchFn, {});
		const tokens = options.tokens ?? markets.tokens;
		const candidates = [...tokens]
			.filter((token) => token.category !== 'Stable' && token.price > 0)
			.sort((a, b) => b.volume24h - a.volume24h)
			.slice(0, 10)
			.map<NewTokenCandidate>((token) => ({
				mint: token.mint,
				symbol: token.symbol,
				name: token.name,
				source: 'jupiter',
				price: token.price,
				liquidityUsd: token.liquidity,
				marketCapUsd: token.marketCap,
				volume24hUsd: token.volume24h
			}));
		return { candidates };
	} catch (error) {
		return { candidates: [], error: `jupiter: ${error instanceof Error ? error.message : 'unavailable'}` };
	}
}

export interface BuildWhaleCandidatesOptions {
	thresholds?: Pick<HunterThresholds, 'minWhaleTxUsd'>;
	tokens?: SolanaToken[];
}

/**
 * Whale-sourced Hunter input. Only called when the user switched "Use whale signals" on;
 * a whale buy is a lead that goes through the same hard filters as every other candidate.
 */
export function buildWhaleCandidates(
	signals: WhaleSignal[],
	whales: WhaleWallet[],
	options: BuildWhaleCandidatesOptions = {}
): NewTokenCandidate[] {
	const minTx = options.thresholds?.minWhaleTxUsd ?? 5000;
	const tokens = options.tokens ?? [];
	const activeWallets = new Map(
		whales.filter((wallet) => wallet.active !== false).map((wallet) => [wallet.address, wallet])
	);
	const byMint = new Map<string, NewTokenCandidate>();
	for (const signal of signals) {
		if (signal.side !== 'buy' || signal.status !== 'new') continue;
		if (num(signal.usdValue) < minTx) continue;
		const wallet = activeWallets.get(signal.walletAddress);
		if (!wallet) continue;
		let token = signal.mint ? tokens.find((item) => item.mint === signal.mint) : undefined;
		if (!token && !signal.mint) {
			const symbolMatches = tokens.filter(
				(item) => item.symbol.toUpperCase() === signal.symbol.toUpperCase()
			);
			if (symbolMatches.length === 1) token = symbolMatches[0];
		}
		const mint = token?.mint ?? signal.mint;
		if (!mint || !token) continue;
		const candidate: NewTokenCandidate = {
			mint,
			symbol: token.symbol,
			name: token.name,
			source: 'whale',
			price: token.price > 0 ? token.price : signal.entryPrice,
			liquidityUsd: token.liquidity,
			marketCapUsd: token.marketCap,
			volume24hUsd: token.volume24h,
			creator: undefined,
			whale: {
				address: wallet.address,
				label: wallet.label,
				rank: wallet.rank,
				winRatePct: wallet.winRatePct,
				usdValue: signal.usdValue
			}
		};
		const existing = byMint.get(mint);
		if (!existing || (candidate.whale?.usdValue ?? 0) > (existing.whale?.usdValue ?? 0)) {
			byMint.set(mint, candidate);
		}
	}
	return [...byMint.values()];
}

/** Evaluates the three hard Hunter filters (code only, no LLM call). */
export function evaluateHardFilters(
	candidate: NewTokenCandidate,
	checks: OnChainCheckResult | null,
	thresholds: HunterThresholds
): { passed: boolean; reasons: string[]; filterResults: FilteredTokenCandidate['filterResults'] } {
	const reasons: string[] = [];
	const filterResults: FilteredTokenCandidate['filterResults'] = [];

	const liquidityOk = candidate.liquidityUsd >= thresholds.minLiquidityUsd;
	filterResults.push({
		rule: 'liquidity',
		ok: liquidityOk,
		detail: `Liquidity $${Math.round(candidate.liquidityUsd).toLocaleString('en-US')} (minimum $${Math.round(thresholds.minLiquidityUsd).toLocaleString('en-US')})`
	});
	if (!liquidityOk) {
		reasons.push(
			`Liquidity $${Math.round(candidate.liquidityUsd).toLocaleString('en-US')} is below the $${Math.round(thresholds.minLiquidityUsd).toLocaleString('en-US')} minimum.`
		);
	}

	const verified = Boolean(checks?.available && checks.holdersVerified);
	if (!verified) {
		if (!thresholds.allowUnverified) {
			reasons.push('On-chain checks could not be verified (holders and developer wallet are unknown).');
			filterResults.push({ rule: 'holders', ok: false, detail: 'Not verified' });
			filterResults.push({ rule: 'developer', ok: false, detail: 'Not verified' });
		} else {
			filterResults.push({ rule: 'holders', ok: true, detail: 'Not verified (allowed by settings)' });
			filterResults.push({ rule: 'developer', ok: true, detail: 'Not verified (allowed by settings)' });
		}
	} else {
		const top10 = checks?.top10HoldersPct;
		const holdersOk = top10 !== null && top10 !== undefined && top10 <= thresholds.maxTop10HoldersPct;
		filterResults.push({
			rule: 'holders',
			ok: holdersOk,
			detail: top10 === null || top10 === undefined ? 'Not verified' : `Top 10 hold ${top10.toFixed(1)}% (maximum ${thresholds.maxTop10HoldersPct}%)`
		});
		if (!holdersOk) {
			reasons.push(
				top10 === null || top10 === undefined
					? 'Top 10 holders could not be verified.'
					: `Top 10 holders own ${top10.toFixed(1)}% (above the ${thresholds.maxTop10HoldersPct}% maximum).`
			);
		}

		const devPct = checks?.devWalletPct;
		if (devPct !== null && devPct !== undefined) {
			const locked = checks?.devWalletLocked === true || devPct <= thresholds.maxDevWalletPct;
			const devOk = devPct <= thresholds.maxDevWalletPct || checks?.devWalletLocked === true;
			filterResults.push({
				rule: 'developer',
				ok: devOk,
				detail:
					devPct <= thresholds.maxDevWalletPct
						? `Developer wallet holds ${devPct.toFixed(1)}% (maximum ${thresholds.maxDevWalletPct}%)`
						: `Developer wallet holds ${devPct.toFixed(1)}% and is ${locked ? 'locked' : 'not locked'}`
			});
			if (!devOk) {
				reasons.push(
					`Developer wallet holds ${devPct.toFixed(1)}% (above the ${thresholds.maxDevWalletPct}% maximum) and is not locked.`
				);
			}
		} else if (!thresholds.allowUnverified) {
			reasons.push('Developer wallet could not be verified.');
			filterResults.push({ rule: 'developer', ok: false, detail: 'Not verified' });
		} else {
			filterResults.push({ rule: 'developer', ok: true, detail: 'Not verified (allowed by settings)' });
		}
	}

	return { passed: reasons.length === 0, reasons, filterResults };
}

export interface DiscoverNewTokensOptions {
	fetchFn: typeof fetch;
	tokens?: SolanaToken[];
	now?: number;
	thresholds?: HunterThresholds;
	whaleSignals?: WhaleSignal[];
	whales?: WhaleWallet[];
	hunterUseWhaleSignals?: boolean;
	sources?: NewTokenSource[];
	onChainChecker?: (candidate: NewTokenCandidate) => Promise<OnChainCheckResult>;
	maxChecks?: number;
}

/**
 * The Hunter's discovery: pump.fun (primary), Raydium, Jupiter and optionally whale buys,
 * deduplicated by mint, enriched with DexScreener and evaluated by the three hard filters.
 */
export async function discoverNewTokens(options: DiscoverNewTokensOptions): Promise<DiscoverNewTokensResult> {
	const {
		fetchFn,
		now = Date.now(),
		hunterUseWhaleSignals = false,
		sources = ['pump.fun', 'raydium', 'jupiter']
	} = options;
	const thresholds = options.thresholds ?? {
		minLiquidityUsd: 20_000,
		maxTop10HoldersPct: 40,
		maxDevWalletPct: 10,
		allowUnverified: false,
		minWhaleTxUsd: 5000,
		maxCandidatesPerScan: 5
	};
	const tokens = options.tokens ?? (await getSolanaMarkets(fetchFn, {})).tokens;
	const solPrice = tokens.find((token) => token.symbol.toUpperCase() === 'SOL')?.price ?? 180;
	const errors: SourceError[] = [];
	const raw: NewTokenCandidate[] = [];

	const wantPump = sources.includes('pump.fun');
	const wantRaydium = sources.includes('raydium');
	const wantJupiter = sources.includes('jupiter');
	const [pump, raydium, jupiter] = await Promise.all([
		wantPump
			? fetchPumpFunNewTokens(fetchFn, { solPrice, now })
			: Promise.resolve({ candidates: [] as NewTokenCandidate[], errors: [] as string[] }),
		wantRaydium
			? fetchRaydiumNewTokens(fetchFn, { now })
			: Promise.resolve({ candidates: [] as NewTokenCandidate[], error: undefined as string | undefined }),
		wantJupiter
			? fetchJupiterNewTokens(fetchFn, { tokens, now })
			: Promise.resolve({ candidates: [] as NewTokenCandidate[], error: undefined as string | undefined })
	]);
	for (const error of pump.errors) errors.push({ source: 'pump.fun', error });
	if (wantPump && pump.errors.length >= 2) {
		// Individual endpoint errors were recorded; the source continues with Raydium/Jupiter.
	}
	if (raydium.error) errors.push({ source: 'raydium', error: raydium.error });
	if (jupiter.error) errors.push({ source: 'jupiter', error: jupiter.error });
	raw.push(...pump.candidates, ...raydium.candidates, ...jupiter.candidates);

	// Deduplicate by mint, keeping pump.fun data when present as the primary source.
	const byMint = new Map<string, NewTokenCandidate>();
	for (const candidate of raw) {
		if (!candidate.mint) continue;
		const existing = byMint.get(candidate.mint);
		if (!existing) {
			byMint.set(candidate.mint, candidate);
		} else {
			// Fill missing fields from the other source without overwriting pump.fun identity/socials.
			existing.price = existing.price > 0 ? existing.price : candidate.price;
			existing.liquidityUsd = Math.max(existing.liquidityUsd, candidate.liquidityUsd);
			existing.marketCapUsd = Math.max(existing.marketCapUsd, candidate.marketCapUsd);
			existing.volume24hUsd = Math.max(existing.volume24hUsd, candidate.volume24hUsd);
			existing.poolAddress = existing.poolAddress ?? candidate.poolAddress;
			existing.createdAt = existing.createdAt ?? candidate.createdAt;
			existing.socials = { ...candidate.socials, ...existing.socials };
		}
	}

	if (hunterUseWhaleSignals) {
		const whaleCandidates = buildWhaleCandidates(options.whaleSignals ?? [], options.whales ?? [], {
			thresholds,
			tokens
		});
		for (const candidate of whaleCandidates) {
			const existing = byMint.get(candidate.mint);
			if (existing) {
				// Keep the token data but attach the whale lead context.
				existing.whale = existing.whale ?? candidate.whale;
				existing.source = existing.source === 'pump.fun' ? 'pump.fun' : existing.source;
			} else {
				byMint.set(candidate.mint, candidate);
			}
		}
	}

	const candidates = [...byMint.values()].map((candidate) => {
		if (candidate.ageMinutes === undefined && candidate.createdAt) {
			return { ...candidate, ageMinutes: Math.max(0, Math.round((now - candidate.createdAt) / 60_000)) };
		}
		return candidate;
	});
	if (candidates.length > 0) {
		const enriched = await enrichCandidatesWithDexScreener(fetchFn, candidates);
		if (enriched.error) {
			// Recorded as a source failure; discovery continues with the data already collected.
			errors.push({ source: 'dexscreener', error: enriched.error });
		}
	}

	const sorted = [...candidates].sort(
		(a, b) =>
			Number(b.source === 'whale') - Number(a.source === 'whale') ||
			b.volume24hUsd / Math.max(b.liquidityUsd, 1) - a.volume24hUsd / Math.max(a.liquidityUsd, 1) ||
			b.liquidityUsd - a.liquidityUsd
	);
	const toCheck = sorted.slice(0, Math.max(1, options.maxChecks ?? 20));
	const checker =
		options.onChainChecker ??
		((candidate: NewTokenCandidate) =>
			checkOnChain(fetchFn, {
				mint: candidate.mint,
				creator: candidate.creator,
				poolAddress: candidate.poolAddress,
				bondingCurveAddress: candidate.bondingCurveAddress,
				source: candidate.source
			}));
	const survivors: FilteredTokenCandidate[] = [];
	const rejected: RejectedTokenCandidate[] = [];
	for (const candidate of toCheck) {
		let checks: OnChainCheckResult | null = null;
		try {
			checks = await checker(candidate);
		} catch {
			checks = null;
		}
		const evaluation = evaluateHardFilters(candidate, checks, thresholds);
		if (evaluation.passed && checks) {
			survivors.push({ ...candidate, checks, filterResults: evaluation.filterResults });
		} else if (evaluation.passed) {
			// Only possible when allowUnverified is on; keep a not-verified check record.
			survivors.push({
				...candidate,
				checks: {
					available: false,
					source: 'none',
					top10HoldersPct: null,
					devWalletPct: null,
					devWalletLocked: null,
					holdersVerified: false,
					liquidityLocked: null,
					excludedAccounts: [],
					error: 'On-chain checks unavailable'
				},
				filterResults: evaluation.filterResults
			});
		} else {
			rejected.push({ candidate, reasons: evaluation.reasons, checks });
		}
	}
	const maxCandidates = Math.max(1, Math.round(thresholds.maxCandidatesPerScan));
	return {
		candidates: sorted,
		survivors: survivors.slice(0, maxCandidates),
		rejected,
		errors
	};
}
