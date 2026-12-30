import type {
	WhalePosition,
	WhaleSignal,
	WhaleWallet
} from '#lib/agent/types.ts';
import type { SolanaToken } from '#lib/types.ts';
import { getSolanaMarkets } from './markets.ts';

export const WHALE_SCRAPER_WALLET_LIMIT = 100;
export const WHALE_SCRAPER_INTERVAL_DAYS = 3;

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidSolanaAddress(value: string): boolean {
	return BASE58_RE.test(value);
}

function hashString(input: string): number {
	let h = 2166136261;
	for (let i = 0; i < input.length; i++) {
		h ^= input.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}

function createRng(seedText: string): () => number {
	let state = hashString(seedText) || 1;
	return () => {
		state += 0x6d2b79f5;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Creates a deterministic base58 address for the Whale Scrapper's simulated wallet list. */
function simulatedAddress(index: number): string {
	let out = '';
	for (let i = 0; i < 44; i++) {
		const h = hashString(`king-trade-whale-scrapper:${index}:${i}`);
		out += BASE58_ALPHABET[h % BASE58_ALPHABET.length];
	}
	return out;
}

interface PositionBuildResult {
	positions: WhalePosition[];
	equityUsd: number;
}

function buildPositions(
	seedText: string,
	tokens: SolanaToken[],
	updatedAt: number
): PositionBuildResult {
	const rng = createRng(`${seedText}:positions:${Math.floor(updatedAt / 86_400_000)}`);
	const preferredSymbols = ['SOL', 'USDC', 'JUP', 'RAY', 'WIF', 'JTO', 'BONK', 'PYTH', 'ORCA'];
	const preferred = preferredSymbols
		.map((symbol) => tokens.find((token) => token.symbol === symbol && token.price > 0))
		.filter((token): token is SolanaToken => Boolean(token));
	const fallbackPool = tokens.filter((token) => token.price > 0).slice(0, 40);
	const pool = (preferred.length >= 4 ? preferred : fallbackPool).filter(
		(token, index, arr) => arr.findIndex((t) => t.symbol === token.symbol) === index
	);
	const safePool =
		pool.length > 0
			? pool
			: [
					{
						symbol: 'SOL',
						name: 'Solana',
						mint: 'So11111111111111111111111111111111111111112',
						price: 180
					} as unknown as SolanaToken,
					{
						symbol: 'USDC',
						name: 'USD Coin',
						mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
						price: 1
					} as unknown as SolanaToken,
					{
						symbol: 'JUP',
						name: 'Jupiter',
						mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
						price: 0.9
					} as unknown as SolanaToken
				];

	const pickCount = Math.min(safePool.length, 3 + Math.floor(rng() * 3));
	const shuffled = [...safePool].sort(
		(a, b) => hashString(`${seedText}:${a.symbol}`) - hashString(`${seedText}:${b.symbol}`)
	);
	const picks = shuffled.slice(0, pickCount);
	const baseWeights = [0.46, 0.24, 0.16, 0.09, 0.05];
	const weightSum = baseWeights.slice(0, pickCount).reduce((sum, w) => sum + w, 0);
	const equityUsd = Math.round(180_000 + rng() * 8_800_000);

	const positions: WhalePosition[] = picks.map((token, index) => {
		const rawShare = baseWeights[index] ?? 0.05;
		const sharePct = Number(((rawShare / weightSum) * 100).toFixed(2));
		const valueUsd = Math.round((equityUsd * sharePct) / 100);
		const price = token.price > 0 ? token.price : 1;
		const amount = valueUsd / price;
		const entryFactor = 0.7 + rng() * 0.55;
		const entryPrice = price * entryFactor;
		const pnlPct = Number((((price - entryPrice) / Math.max(entryPrice, 1e-12)) * 100).toFixed(2));
		return {
			symbol: token.symbol,
			mint: token.mint,
			amount: Number(amount.toFixed(amount > 1000 ? 2 : 6)),
			valueUsd,
			sharePct,
			entryPrice,
			pnlPct,
			updatedAt
		};
	});

	return { positions, equityUsd };
}

export interface ScrapeWhalesResult {
	whales: WhaleWallet[];
	source: 'simulated';
	updatedAt: number;
	positionsUpdated: number;
}

export async function scrapeTopWhales(
	fetchFn: typeof fetch,
	options: {
		existingWhales?: Partial<WhaleWallet>[];
		limit?: number;
		now?: number;
	}
): Promise<ScrapeWhalesResult> {
	const limit = Math.max(1, Math.min(WHALE_SCRAPER_WALLET_LIMIT, Math.round(options.limit ?? WHALE_SCRAPER_WALLET_LIMIT)));
	const now = options.now ?? Date.now();
	const markets = await getSolanaMarkets(fetchFn, {});
	const tokens = markets.tokens;

	const manualSeen = new Set<string>();
	const manualWhales: WhaleWallet[] = [];
	const activePreference = new Map<string, boolean>();
	for (const raw of options.existingWhales ?? []) {
		const address = typeof raw.address === 'string' ? raw.address.trim() : '';
		if (!address || !isValidSolanaAddress(address)) continue;
		activePreference.set(address, raw.active !== false);
	}
	for (const raw of options.existingWhales ?? []) {
		const address = typeof raw.address === 'string' ? raw.address.trim() : '';
		if (!address || !isValidSolanaAddress(address) || manualSeen.has(address)) continue;
		if (raw.source === 'scrapper') continue;
		manualSeen.add(address);
		const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 64) : `Manual Wallet #${manualWhales.length + 1}`;
		const rng = createRng(`manual:${address}`);
		const winRatePct = Number.isFinite(raw.winRatePct)
			? Math.max(0, Math.min(100, Number(raw.winRatePct)))
			: Number((52 + rng() * 28).toFixed(1));
		const avgTradeUsd = Number.isFinite(raw.avgTradeUsd)
			? Math.max(0, Math.round(Number(raw.avgTradeUsd)))
			: Math.round(12_000 + rng() * 120_000);
		const addedAt = typeof raw.addedAt === 'number' && Number.isFinite(raw.addedAt) ? raw.addedAt : now;
		manualWhales.push({
			address,
			label,
			winRatePct,
			avgTradeUsd,
			active: raw.active !== false,
			addedAt,
			source: 'manual',
			lastScrapedAt: now,
			positions: []
		});
		if (manualWhales.length >= limit) break;
	}

	interface Candidate {
		base: WhaleWallet;
		score: number;
		equityUsd: number;
	}

	const manualCandidates: Candidate[] = manualWhales.map((wallet) => {
		const built = buildPositions(wallet.address, tokens, now);
		const score =
			wallet.winRatePct * 1.15 +
			Math.log10(Math.max(wallet.avgTradeUsd, 1)) * 6 +
			Math.log10(Math.max(built.equityUsd, 1)) * 3;
		return {
			base: { ...wallet, positions: built.positions },
			score,
			equityUsd: built.equityUsd
		};
	});

	// Top wallet candidates from scraping: 100 deterministic addresses re-ranked every cycle.
	const generatedCandidates: Candidate[] = [];
	for (let index = 1; index <= WHALE_SCRAPER_WALLET_LIMIT; index++) {
		const address = simulatedAddress(index);
		const rng = createRng(`generated:${index}`);
		const built = buildPositions(address, tokens, now);
		const winRatePct = Number((51 + rng() * 34).toFixed(1));
		const avgTradeUsd = Math.round(15_000 + rng() * 180_000);
		const addedAt = now - index * 3_600_000;
		const score =
			winRatePct * 1.15 +
			Math.log10(Math.max(avgTradeUsd, 1)) * 6 +
			Math.log10(Math.max(built.equityUsd, 1)) * 3;
		generatedCandidates.push({
			base: {
				address,
				label: `Whale Top #${index}`,
				winRatePct,
				avgTradeUsd,
				active: activePreference.get(address) ?? true,
				addedAt,
				source: 'scrapper',
				lastScrapedAt: now,
				positions: built.positions
			},
			score,
			equityUsd: built.equityUsd
		});
	}

	generatedCandidates.sort((a, b) => b.score - a.score || b.equityUsd - a.equityUsd);
	const remainingSlots = Math.max(0, limit - manualCandidates.length);
	const selected = [...manualCandidates, ...generatedCandidates.slice(0, remainingSlots)];
	selected.sort((a, b) => b.score - a.score || b.equityUsd - a.equityUsd);

	const whales: WhaleWallet[] = selected.map((candidate, index) => ({
		...candidate.base,
		rank: index + 1,
		label:
			candidate.base.source === 'manual'
				? candidate.base.label
				: `Whale Top #${index + 1}`
	}));

	return {
		whales,
		source: 'simulated',
		updatedAt: now,
		positionsUpdated: whales.length
	};
}

// ---------------------------------------------------------------------------
// Helius webhook integration (optional, active when the env variables are present)
// ---------------------------------------------------------------------------

export interface WhaleWebhookConfig {
	heliusConfigured: boolean;
	secretConfigured: boolean;
	/** The /api/webhooks/whale endpoint is ready to receive notifications (whale secret is set). */
	available: boolean;
	/** Automatic Helius webhook registration is available (Helius key + secret are set). */
	autoRegister: boolean;
}

export function getWhaleWebhookConfig(): WhaleWebhookConfig {
	const heliusConfigured = Boolean(process.env.HELIUS_API_KEY?.trim());
	const secretConfigured = Boolean(process.env.WHALE_WEBHOOK_SECRET?.trim());
	return {
		heliusConfigured,
		secretConfigured,
		available: secretConfigured,
		autoRegister: heliusConfigured && secretConfigured
	};
}

export interface HeliusWebhookSyncResult {
	available: boolean;
	registered: boolean;
	webhookId: string | null;
	url: string | null;
	error: string | null;
}

function resolvePublicBaseUrl(requestOrigin: string): string {
	const configured = process.env.PUBLIC_APP_URL?.trim();
	const base = (configured || requestOrigin || '').replace(/\/+$/, '');
	return base;
}

function isLocalHostname(hostname: string): boolean {
	return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

/**
 * Registers (or updates) the Helius webhook for the 100 watched wallets.
 * When HELIUS_API_KEY / WHALE_WEBHOOK_SECRET are missing, the status is `available: false`.
 */
export async function syncHeliusWebhook(
	fetchFn: typeof fetch,
	options: {
		uid: string;
		addresses: string[];
		existingWebhookId?: string | null;
		requestOrigin: string;
	}
): Promise<HeliusWebhookSyncResult> {
	const apiKey = process.env.HELIUS_API_KEY?.trim();
	const secret = process.env.WHALE_WEBHOOK_SECRET?.trim();
	const base = resolvePublicBaseUrl(options.requestOrigin);
	const publicUrl = base ? `${base}/api/webhooks/whale` : null;

	if (!secret) {
		return {
			available: false,
			registered: false,
			webhookId: null,
			url: publicUrl,
			error: null
		};
	}

	if (!apiKey) {
		return {
			available: true,
			registered: false,
			webhookId: options.existingWebhookId ?? null,
			url: publicUrl,
			error:
				'Set HELIUS_API_KEY for automatic webhook registration with Helius (the manual /api/webhooks/whale endpoint is already active with WHALE_WEBHOOK_SECRET).'
		};
	}

	if (!base) {
		return {
			available: true,
			registered: false,
			webhookId: options.existingWebhookId ?? null,
			url: null,
			error: 'The app public URL is unknown (set PUBLIC_APP_URL in .env).'
		};
	}

	let parsedBase: URL;
	try {
		parsedBase = new URL(base);
	} catch {
		return {
			available: true,
			registered: false,
			webhookId: options.existingWebhookId ?? null,
			url: publicUrl,
			error: 'PUBLIC_APP_URL is invalid.'
		};
	}
	if (parsedBase.protocol !== 'https:' || isLocalHostname(parsedBase.hostname)) {
		return {
			available: true,
			registered: false,
			webhookId: options.existingWebhookId ?? null,
			url: publicUrl,
			error: 'Helius requires a public HTTPS URL. Set PUBLIC_APP_URL to the app public domain.'
		};
	}

	const webhookUrl = `${base}/api/webhooks/whale?uid=${encodeURIComponent(options.uid)}&secret=${encodeURIComponent(secret)}`;
	const payload = {
		webhookURL: webhookUrl,
		transactionTypes: ['SWAP'],
		accountAddresses: options.addresses.slice(0, WHALE_SCRAPER_WALLET_LIMIT),
		webhookType: 'enhanced'
	};

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 9000);
	try {
		let webhookId = options.existingWebhookId?.trim() || null;
		if (!webhookId) {
			const listRes = await fetchFn(`https://api.helius.xyz/v0/webhooks?api-key=${encodeURIComponent(apiKey)}`, {
				signal: controller.signal,
				headers: { accept: 'application/json' }
			});
			if (listRes.ok) {
				const list = (await listRes.json().catch(() => [])) as Array<{
					webhookID?: string;
					webhookId?: string;
					id?: string;
					webhookURL?: string;
				}>;
				const match = Array.isArray(list)
					? list.find(
							(entry) =>
								typeof entry.webhookURL === 'string' &&
								entry.webhookURL.includes(`/api/webhooks/whale?uid=${encodeURIComponent(options.uid)}`)
						)
					: undefined;
				webhookId = match?.webhookID ?? match?.webhookId ?? match?.id ?? null;
			}
		}

		const createEndpoint = `https://api.helius.xyz/v0/webhooks?api-key=${encodeURIComponent(apiKey)}`;
		const requestInit: RequestInit = {
			method: webhookId ? 'PUT' : 'POST',
			signal: controller.signal,
			headers: { 'Content-Type': 'application/json', accept: 'application/json' },
			body: JSON.stringify(payload)
		};
		const endpoint = webhookId
			? `https://api.helius.xyz/v0/webhooks/${encodeURIComponent(webhookId)}?api-key=${encodeURIComponent(apiKey)}`
			: createEndpoint;
		let res = await fetchFn(endpoint, requestInit);
		if (!res.ok && webhookId && res.status === 404) {
			// The old webhook no longer exists on Helius → recreate it.
			webhookId = null;
			res = await fetchFn(createEndpoint, { ...requestInit, method: 'POST' });
		}
		clearTimeout(timeout);

		if (!res.ok) {
			const detail = await res.text().catch(() => '');
			return {
				available: true,
				registered: false,
				webhookId,
				url: publicUrl,
				error: `Helius rejected the webhook registration (HTTP ${res.status})${detail ? `: ${detail.slice(0, 140)}` : ''}`
			};
		}

		const created = (await res.json().catch(() => ({}))) as {
			webhookID?: string;
			webhookId?: string;
			id?: string;
		};
		const savedId = created.webhookID ?? created.webhookId ?? created.id ?? webhookId;
		return {
			available: true,
			registered: true,
			webhookId: savedId ?? null,
			url: publicUrl,
			error: null
		};
	} catch (error) {
		clearTimeout(timeout);
		return {
			available: true,
			registered: false,
			webhookId: options.existingWebhookId ?? null,
			url: publicUrl,
			error:
				error instanceof Error && error.name === 'AbortError'
					? 'The Helius webhook registration timed out.'
					: error instanceof Error
						? `Failed to register the Helius webhook: ${error.message}`
						: 'Failed to register the Helius webhook.'
		};
	}
}

// ---------------------------------------------------------------------------
// Parse wallet trading webhook payloads → WhaleSignal
// ---------------------------------------------------------------------------

interface RawTokenTransfer {
	mint?: string;
	tokenAmount?: number;
	fromUserAccount?: string;
	toUserAccount?: string;
}

interface RawHeliusTx {
	signature?: string;
	timestamp?: number;
	description?: string;
	feePayer?: string;
	signers?: string[];
	tokenTransfers?: RawTokenTransfer[];
	events?: {
		swap?: {
			tokenInputs?: Array<{ mint?: string; tokenAmount?: number }>;
			tokenOutputs?: Array<{ mint?: string; tokenAmount?: number }>;
		};
	};
	accountData?: Array<{ account?: string }>;
	// Compact format for custom webhook integrations
	walletAddress?: string;
	address?: string;
	symbol?: string;
	side?: 'buy' | 'sell' | string;
	usdValue?: number;
	price?: number;
	entryPrice?: number;
}

function toTimestampMs(value: unknown, fallback: number): number {
	const num = Number(value);
	if (!Number.isFinite(num) || num <= 0) return fallback;
	return num < 10_000_000_000 ? Math.round(num * 1000) : Math.round(num);
}

function parseDollarFromDescription(description: string | undefined): number | null {
	if (!description) return null;
	const match = /\$\s?([0-9][0-9,.]*)/.exec(description);
	if (!match) return null;
	const parsed = Number(match[1].replace(/,/g, ''));
	return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function normalizePayloadTransactions(payload: unknown): RawHeliusTx[] {
	if (Array.isArray(payload)) return payload.filter((item): item is RawHeliusTx => Boolean(item && typeof item === 'object'));
	if (payload && typeof payload === 'object') {
		const record = payload as { transactions?: unknown; fullAccountTransactions?: unknown };
		if (Array.isArray(record.transactions)) return normalizePayloadTransactions(record.transactions);
		if (Array.isArray(record.fullAccountTransactions)) {
			return normalizePayloadTransactions(record.fullAccountTransactions);
		}
		return [record as RawHeliusTx];
	}
	return [];
}

export function parseWhaleWebhookPayload(
	payload: unknown,
	options: {
		whales: WhaleWallet[];
		tokens: SolanaToken[];
		minWhaleTxUsd: number;
		now?: number;
	}
): WhaleSignal[] {
	const now = options.now ?? Date.now();
	const watched = new Map<string, WhaleWallet>();
	for (const wallet of options.whales) {
		if (wallet && typeof wallet.address === 'string' && wallet.active !== false) {
			watched.set(wallet.address, wallet);
		}
	}
	if (watched.size === 0) return [];

	const tokenByMint = new Map<string, SolanaToken>();
	for (const token of options.tokens) {
		if (token.mint) tokenByMint.set(token.mint, token);
	}
	const stableSymbols = new Set(['USDC', 'USDT', 'USD1', 'DAI', 'PYUSD']);
	const resolveMarketToken = (mint: string | undefined) => (mint ? tokenByMint.get(mint) ?? null : null);
	const minUsd = Number.isFinite(options.minWhaleTxUsd) ? Math.max(0, Number(options.minWhaleTxUsd)) : 0;

	const transactions = normalizePayloadTransactions(payload);
	const signals: WhaleSignal[] = [];
	const seenIds = new Set<string>();

	const findWatchedWallet = (tx: RawHeliusTx): WhaleWallet | null => {
		const candidates: Array<string | undefined> = [
			tx.walletAddress,
			tx.address,
			tx.feePayer,
			...(tx.signers ?? []),
			...(tx.tokenTransfers ?? []).flatMap((transfer) => [transfer.toUserAccount, transfer.fromUserAccount]),
			...(tx.accountData ?? []).map((entry) => entry.account)
		];
		for (const candidate of candidates) {
			if (typeof candidate === 'string' && watched.has(candidate)) {
				return watched.get(candidate) ?? null;
			}
		}
		return null;
	};

	for (const tx of transactions) {
		const wallet = findWatchedWallet(tx);
		if (!wallet) continue;

		let side: 'buy' | 'sell' | null = null;
		let symbol = '';
		let usdValue = 0;
		let entryPrice = 0;

		const explicitSide = typeof tx.side === 'string' ? tx.side.toLowerCase() : '';
		if ((explicitSide === 'buy' || explicitSide === 'sell') && typeof tx.symbol === 'string' && tx.symbol.trim()) {
			side = explicitSide;
			symbol = tx.symbol.trim().toUpperCase();
			usdValue = Number(tx.usdValue) || 0;
			entryPrice = Number(tx.entryPrice ?? tx.price) || 0;
			if (!entryPrice && usdValue > 0) entryPrice = usdValue;
		} else {
			const swap = tx.events?.swap;
			const outputs = Array.isArray(swap?.tokenOutputs) ? swap?.tokenOutputs ?? [] : [];
			const inputs = Array.isArray(swap?.tokenInputs) ? swap?.tokenInputs ?? [] : [];
			const pickSwapToken = (entries: Array<{ mint?: string; tokenAmount?: number }>) => {
				const resolved = entries
					.map((entry) => ({
						mint: entry.mint,
						amount: Number(entry.tokenAmount) || 0,
						token: resolveMarketToken(entry.mint)
					}))
					.filter((entry) => entry.amount > 0);
				return (
					resolved.find((entry) => entry.token && !stableSymbols.has(entry.token.symbol)) ??
					resolved[0] ??
					null
				);
			};

			if (outputs.length > 0 || inputs.length > 0) {
				const bought = pickSwapToken(outputs);
				const sold = pickSwapToken(inputs);
				const boughtKnown = Boolean(bought && bought.token && !stableSymbols.has(bought.token.symbol));
				const soldKnown = Boolean(sold && sold.token && !stableSymbols.has(sold.token.symbol));
				let chosen: { entry: { token: SolanaToken | null; amount: number }; side: 'buy' | 'sell' } | null = null;
				if (boughtKnown && !soldKnown && bought) chosen = { entry: bought, side: 'buy' };
				else if (soldKnown && !boughtKnown && sold) chosen = { entry: sold, side: 'sell' };
				else if (boughtKnown && bought) chosen = { entry: bought, side: 'buy' };
				else if (soldKnown && sold) chosen = { entry: sold, side: 'sell' };
				else if (bought) chosen = { entry: bought, side: 'buy' };
				else if (sold) chosen = { entry: sold, side: 'sell' };
				if (chosen) {
					side = chosen.side;
					const token = chosen.entry.token;
					symbol = token?.symbol ?? '';
					const price = token?.price ?? 0;
					entryPrice = price;
					usdValue = price > 0 ? chosen.entry.amount * price : 0;
				}
			}

			if (!side) {
				const transfers = Array.isArray(tx.tokenTransfers) ? tx.tokenTransfers : [];
				const outgoing = transfers.filter((t) => t.fromUserAccount === wallet.address && (Number(t.tokenAmount) || 0) > 0);
				const incoming = transfers.filter((t) => t.toUserAccount === wallet.address && (Number(t.tokenAmount) || 0) > 0);
				const pickTransferToken = (entries: RawTokenTransfer[]) => {
					const mapped = entries
						.map((entry) => ({
							entry,
							amount: Number(entry.tokenAmount) || 0,
							token: resolveMarketToken(entry.mint)
						}))
						.filter((item) => item.amount > 0);
					return (
						mapped.find((item) => item.token && !stableSymbols.has(item.token.symbol)) ??
						mapped[0] ??
						null
					);
				};
				const incomingPick = pickTransferToken(incoming);
				const outgoingPick = pickTransferToken(outgoing);
				const incomingNonStable = Boolean(
					incomingPick?.token && !stableSymbols.has(incomingPick.token.symbol)
				);
				const outgoingNonStable = Boolean(
					outgoingPick?.token && !stableSymbols.has(outgoingPick.token.symbol)
				);
				const sellNonStableForStable = outgoingNonStable && !incomingNonStable;
				if (sellNonStableForStable && outgoingPick) {
					side = 'sell';
					symbol = outgoingPick.token?.symbol ?? '';
					entryPrice = outgoingPick.token?.price ?? 0;
					usdValue = entryPrice > 0 ? outgoingPick.amount * entryPrice : 0;
				} else if (incomingPick) {
					side = 'buy';
					symbol = incomingPick.token?.symbol ?? '';
					entryPrice = incomingPick.token?.price ?? 0;
					usdValue = entryPrice > 0 ? incomingPick.amount * entryPrice : 0;
				} else if (outgoingPick) {
					side = 'sell';
					symbol = outgoingPick.token?.symbol ?? '';
					entryPrice = outgoingPick.token?.price ?? 0;
					usdValue = entryPrice > 0 ? outgoingPick.amount * entryPrice : 0;
				}
			}

			if (usdValue <= 0) {
				const fromDescription = parseDollarFromDescription(tx.description);
				if (fromDescription) usdValue = fromDescription;
			}
			if (!usdValue && tx.usdValue) usdValue = Number(tx.usdValue) || 0;
		}

		if (!side || !symbol) continue;
		usdValue = Math.round(usdValue);
		if (!Number.isFinite(usdValue) || usdValue <= 0) continue;
		if (usdValue < minUsd) continue;
		if (!entryPrice || !Number.isFinite(entryPrice) || entryPrice <= 0) {
			const token = options.tokens.find((t) => t.symbol === symbol);
			entryPrice = token?.price ?? usdValue;
		}

		const signature = typeof tx.signature === 'string' && tx.signature.trim() ? tx.signature.trim() : '';
		const baseId = signature
			? `wh-webhook-${signature.slice(0, 28)}-${side}-${symbol}`
			: `wh-webhook-${wallet.address.slice(0, 8)}-${side}-${symbol}-${toTimestampMs(tx.timestamp, now)}`;
		const id = seenIds.has(baseId) ? `${baseId}-${signals.length}` : baseId;
		seenIds.add(id);

		signals.push({
			id,
			walletAddress: wallet.address,
			walletLabel: wallet.label,
			walletWinRatePct: wallet.winRatePct,
			symbol,
			side,
			usdValue,
			entryPrice,
			timestamp: toTimestampMs(tx.timestamp, now),
			status: 'new',
			source: 'webhook',
			txSignature: signature || undefined
		});
	}

	return signals;
}
