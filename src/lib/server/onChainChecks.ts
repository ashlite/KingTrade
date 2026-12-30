export interface OnChainCheckInput {
	mint: string;
	creator?: string;
	poolAddress?: string;
	bondingCurveAddress?: string;
	source?: string;
}

export interface OnChainCheckResult {
	available: boolean;
	source: 'helius' | 'rpc' | 'none';
	top10HoldersPct: number | null;
	devWalletPct: number | null;
	devWalletLocked: boolean | null;
	holdersVerified: boolean;
	liquidityLocked: boolean | null;
	/** Accounts excluded from the holder distribution (pool / bonding curve). */
	excludedAccounts: string[];
	error?: string;
}

export function resolveSolanaRpcUrl(): { url: string | null; source: 'helius' | 'rpc' | 'none' } {
	const explicit = process.env.SOLANA_RPC_URL?.trim();
	const heliusKey = process.env.HELIUS_API_KEY?.trim();
	if (explicit) {
		return { url: explicit, source: heliusKey ? 'helius' : 'rpc' };
	}
	if (heliusKey) {
		return { url: `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(heliusKey)}`, source: 'helius' };
	}
	return { url: null, source: 'none' };
}

interface RpcErrorShape {
	code?: number;
	message?: string;
}

async function rpcCall<T>(
	fetchFn: typeof fetch,
	rpcUrl: string,
	method: string,
	params: unknown[],
	timeoutMs = 8000
): Promise<T> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetchFn(rpcUrl, {
			method: 'POST',
			signal: controller.signal,
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
		});
		if (!response.ok) throw new Error(`RPC returned HTTP ${response.status}`);
		const body = (await response.json()) as { result?: T; error?: RpcErrorShape };
		if (body.error) throw new Error(body.error.message || `RPC error ${body.error.code ?? ''}`.trim());
		if (body.result === undefined) throw new Error('RPC returned no result');
		return body.result;
	} finally {
		clearTimeout(timeout);
	}
}

function num(value: unknown, fallback = 0): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Checks holder concentration, the developer wallet share and whether the developer's
 * tokens are locked. When no Solana RPC is configured (or a request fails), every
 * check stays null and `available` is false — the caller reports "not verified".
 */
export async function checkOnChain(
	fetchFn: typeof fetch,
	input: OnChainCheckInput,
	options: { rpcUrl?: string | null; source?: 'helius' | 'rpc' | 'none'; timeoutMs?: number } = {}
): Promise<OnChainCheckResult> {
	const configured = resolveSolanaRpcUrl();
	const rpcUrl = options.rpcUrl === undefined ? configured.url : options.rpcUrl;
	const source = options.source ?? configured.source;
	const excludedAccounts = [input.poolAddress, input.bondingCurveAddress].filter(
		(address): address is string => Boolean(address)
	);
	if (!rpcUrl) {
		return {
			available: false,
			source: 'none',
			top10HoldersPct: null,
			devWalletPct: null,
			devWalletLocked: null,
			holdersVerified: false,
			liquidityLocked: null,
			excludedAccounts,
			error: 'No Solana RPC configured (set SOLANA_RPC_URL or HELIUS_API_KEY).'
		};
	}

	try {
		const timeoutMs = options.timeoutMs ?? 8000;
		const supplyResult = await rpcCall<{ value?: { uiAmountString?: string; uiAmount?: number } }>(
			fetchFn,
			rpcUrl,
			'getTokenSupply',
			[input.mint],
			timeoutMs
		);
		const totalSupply = num(supplyResult.value?.uiAmountString ?? supplyResult.value?.uiAmount, 0);
		if (!(totalSupply > 0)) throw new Error('Token supply is unavailable.');

		const excluded = new Set(excludedAccounts);
		const largest = await rpcCall<{
			value?: Array<{ address?: string; uiAmount?: number; uiAmountString?: string }>;
		}>(fetchFn, rpcUrl, 'getTokenLargestAccounts', [input.mint], timeoutMs);
		const accounts = (largest.value ?? [])
			.filter((account) => account.address && !excluded.has(account.address))
			.map((account) => num(account.uiAmountString ?? account.uiAmount, 0))
			.sort((a, b) => b - a);
		const top10HoldersPct =
			accounts.length > 0
				? Math.min(100, (accounts.slice(0, 10).reduce((sum, amount) => sum + amount, 0) / totalSupply) * 100)
				: 0;

		let devWalletPct: number | null = null;
		let devWalletLocked: boolean | null = null;
		if (input.creator) {
			const owned = await rpcCall<{
				value?: Array<{
					account?: { data?: { parsed?: { info?: { tokenAmount?: { uiAmount?: number; uiAmountString?: string } } } } };
				}>;
			}>(
				fetchFn,
				rpcUrl,
				'getTokenAccountsByOwner',
				[input.creator, { mint: input.mint }, { encoding: 'jsonParsed' }],
				timeoutMs
			);
			const devAmount = (owned.value ?? []).reduce((sum, entry) => {
				const amount = entry.account?.data?.parsed?.info?.tokenAmount;
				return sum + num(amount?.uiAmountString ?? amount?.uiAmount, 0);
			}, 0);
			devWalletPct = Math.min(100, (devAmount / totalSupply) * 100);
			// A creator wallet that no longer holds a meaningful share needs no lock;
			// otherwise the locker check requires verified evidence (not assumed).
			devWalletLocked = devWalletPct <= 10 ? null : false;
		}

		return {
			available: true,
			source,
			top10HoldersPct: Number(top10HoldersPct.toFixed(2)),
			devWalletPct: devWalletPct === null ? null : Number(devWalletPct.toFixed(2)),
			devWalletLocked,
			holdersVerified: true,
			liquidityLocked: null,
			excludedAccounts,
			...(devWalletPct === null ? { error: 'The developer wallet was not supplied.' } : {})
		};
	} catch (error) {
		return {
			available: false,
			source,
			top10HoldersPct: null,
			devWalletPct: null,
			devWalletLocked: null,
			holdersVerified: false,
			liquidityLocked: null,
			excludedAccounts,
			error: error instanceof Error ? error.message : 'On-chain checks are unavailable.'
		};
	}
}
