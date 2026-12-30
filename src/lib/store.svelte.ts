import { INITIAL_TOKENS } from './tokens';
import {
	normalizeTokenCategory,
	type OrderSide,
	type PriceFeedStatus,
	type PriorityTier,
	type SolanaToken,
	type Timeframe,
	type ToastMessage,
	type WalletState
} from './types';
import { formatPrice, formatQty, formatUsdc, shortenAddress } from './market';
import { apiFetch } from './api.ts';
import { CloudStateSync } from './cloudState.svelte.ts';
import { authStore } from './auth.svelte.ts';
import {
	DEFAULT_SOL_MINT,
	DEFAULT_SOL_PRICE,
	PRIORITY_FEE_SOL,
	SWAP_FEE_RATE as ENGINE_SWAP_FEE_RATE,
	availableTokenAmount,
	cancelLimitOrder,
	createFreshTradingState,
	deposit as engineDeposit,
	derivedTrades,
	executeMarketOrder as engineExecuteMarketOrder,
	findOpenPositionByMint,
	getClosedPositions,
	placeLimitOrder as enginePlaceLimitOrder,
	ratePosition as engineRatePosition,
	recordEquityPoint,
	resetAccount as engineResetAccount,
	setPositionNote as engineSetPositionNote,
	setTeamWatch as engineSetTeamWatch,
	withdraw as engineWithdraw
} from './trading/engine.ts';
import { computePortfolioMetrics } from './trading/metrics.ts';
import {
	isLegacyTradingState,
	isTradingStateV2,
	migrateTradingState,
	normalizeTradingStateV2
} from './trading/migrate.ts';
import type {
	CashMovement,
	DerivedTrade,
	EquityPoint,
	OpenOrder,
	OrderEvent,
	Position,
	PositionDecision,
	TradingError,
	TradingErrorCode,
	TradingStateV2
} from './trading/types.ts';

const STORAGE_KEY = 'king-trade-solana-v1';
const BACKUP_STORAGE_KEY = 'king-trade-solana-v1-backup';
const VALID_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

const INITIAL_STATE = createFreshTradingState({ now: Date.now() });

export const PRIORITY_FEES: Record<PriorityTier, { label: string; solFee: number; desc: string }> = {
	normal: { label: 'Normal', solFee: PRIORITY_FEE_SOL.normal, desc: '~0.4s confirmation' },
	fast: { label: 'Fast', solFee: PRIORITY_FEE_SOL.fast, desc: 'High priority' },
	turbo: { label: 'Turbo', solFee: PRIORITY_FEE_SOL.turbo, desc: 'Jito MEV execution' }
};

export const SWAP_FEE_RATE = ENGINE_SWAP_FEE_RATE;

export type StoreActionResult =
	| { ok: true; positionId?: string; orderId?: string; fillId?: string; closed?: boolean }
	| TradingError;

export type PositionView = Position & {
	/** Alias of remainingAmount kept for the existing terminal components. */
	amount: number;
	token?: SolanaToken;
	currentPrice: number;
	valueUsdc: number;
	unrealizedPnl: number;
	unrealizedPnlPct: number;
};

const ERROR_TITLES: Record<TradingErrorCode, string> = {
	INVALID_AMOUNT: 'Invalid amount',
	INVALID_PRICE: 'Invalid price',
	INVALID_ORDER: 'Invalid order',
	INVALID_RATING: 'Invalid rating',
	INVALID_COMMENT: 'Comment required',
	INVALID_CASH_AMOUNT: 'Invalid amount',
	CASH_LIMIT_EXCEEDED: 'Cash limit exceeded',
	INSUFFICIENT_USDC: 'Insufficient USDC balance',
	INSUFFICIENT_TOKEN: 'Insufficient token balance',
	POSITION_NOT_FOUND: 'No open position',
	POSITION_NOT_OPEN: 'Position is not open',
	POSITION_NOT_CLOSED: 'Rating unavailable',
	ORDER_NOT_FOUND: 'Order not found',
	ORDER_NOT_FILLABLE: 'Order cannot be filled'
};

class TradingStore {
	tokens = $state<SolanaToken[]>(INITIAL_TOKENS.map((token) => ({ ...token })));
	selectedMint = $state<string>(INITIAL_STATE.selectedMint);
	timeframe = $state<Timeframe>(INITIAL_STATE.timeframe);
	favorites = $state<string[]>([...INITIAL_STATE.favorites]);

	usdcBalance = $state<number>(INITIAL_STATE.usdcBalance);
	positionRecords = $state<Position[]>([]);
	openOrders = $state<OpenOrder[]>([]);
	cashMoves = $state<CashMovement[]>([...INITIAL_STATE.cashMoves]);
	orderEvents = $state<OrderEvent[]>([]);
	equityHistory = $state<EquityPoint[]>([]);

	wallet = $state<WalletState>({
		connected: false,
		mode: 'paper',
		provider: null,
		address: null
	});

	walletModalOpen = $state<boolean>(false);
	limitPriceInput = $state<string | null>(null);
	feedStatus = $state<PriceFeedStatus>('connecting');
	lastSyncAt = $state<number | null>(null);
	tps = $state<number>(3840);
	toasts = $state<ToastMessage[]>([]);

	private tickTimer: ReturnType<typeof setInterval> | null = null;
	private syncTimer: ReturnType<typeof setInterval> | null = null;
	private hydrated = false;
	private marketsSyncing = false;
	private cloudSync: CloudStateSync | null = null;
	private bootstrapPromise: Promise<void> | null = null;
	private pendingLegacyRaw: Record<string, unknown> | null = null;
	private uid = 'local';
	private resolvedTokens = new Map<string, SolanaToken>();
	private resolvingMints = new Set<string>();
	private lastResolveAttempt = new Map<string, number>();
	private refreshResolvedInFlight = false;
	private lastResolvedRefreshAt = 0;

	tokenByMint = $derived(new Map(this.tokens.map((token) => [token.mint, token])));
	priceByMint = $derived(new Map(this.tokens.map((token) => [token.mint, token.price])));
	selectedToken = $derived(this.tokenByMint.get(this.selectedMint) ?? this.tokens[0]);
	solPrice = $derived(this.tokenByMint.get(DEFAULT_SOL_MINT)?.price ?? DEFAULT_SOL_PRICE);

	metrics = $derived(computePortfolioMetrics(this.currentState(), this.priceByMint));
	lockedUsdc = $derived(this.metrics.lockedUsdc);
	totalEquityUsdc = $derived(this.metrics.totalEquityUsdc);
	totalUnrealizedPnl = $derived(this.metrics.unrealizedPnl);
	totalRealizedPnl = $derived(this.metrics.realizedPnl);

	positions = $derived.by(() => {
		const rows: PositionView[] = [];
		for (const position of this.positionRecords) {
			if (position.status !== 'open' || position.remainingAmount <= 1e-8) continue;
			const token = this.tokenByMint.get(position.mint);
			const currentPrice = token?.price ?? position.avgEntry;
			const valueUsdc = position.remainingAmount * currentPrice;
			const unrealizedPnl = valueUsdc - position.costBasis;
			const unrealizedPnlPct =
				position.costBasis > 0 ? (unrealizedPnl / position.costBasis) * 100 : 0;
			rows.push({
				...position,
				amount: position.remainingAmount,
				token,
				currentPrice,
				valueUsdc,
				unrealizedPnl,
				unrealizedPnlPct
			});
		}
		return rows.sort((a, b) => b.valueUsdc - a.valueUsdc);
	});

	closedPositions = $derived(getClosedPositions({ positions: this.positionRecords }));
	trades = $derived<DerivedTrade[]>(derivedTrades({ positions: this.positionRecords }));

	positionById(positionId: string): Position | undefined {
		return this.positionRecords.find((position) => position.id === positionId);
	}

	init() {
		if (typeof window === 'undefined') return;
		if (this.hydrated) {
			if (!this.tickTimer) this.startLoops();
			return;
		}
		this.hydrated = true;
		this.uid = authStore.user?.uid ?? 'local';
		this.startLoops();
		this.bootstrapPromise = this.bootstrap();
	}

	private storageKey(): string {
		return `${STORAGE_KEY}:${this.uid}`;
	}

	private backupStorageKey(): string {
		return `${BACKUP_STORAGE_KEY}:${this.uid}`;
	}

	/** Current engine state built from the reactive store fields. */
	currentState(): TradingStateV2 {
		return {
			schemaVersion: 2,
			usdcBalance: this.usdcBalance,
			positions: this.positionRecords,
			openOrders: this.openOrders,
			cashMoves: this.cashMoves,
			orderEvents: this.orderEvents,
			equityHistory: this.equityHistory,
			favorites: this.favorites,
			selectedMint: this.selectedMint,
			timeframe: this.timeframe
		};
	}

	private applyTradingState(state: TradingStateV2): void {
		this.usdcBalance = state.usdcBalance;
		this.positionRecords = state.positions;
		this.openOrders = state.openOrders;
		this.cashMoves = state.cashMoves;
		this.orderEvents = state.orderEvents;
		this.equityHistory = state.equityHistory;
		this.favorites = state.favorites;
		this.selectedMint = state.selectedMint;
		this.timeframe = state.timeframe;
	}

	/** Applies a schema v2 trading state returned by a server endpoint (does not mark it dirty). */
	applyRemoteSnapshot(raw: unknown): void {
		if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
		if (!isTradingStateV2(raw)) return;
		this.applyTradingState(normalizeTradingStateV2(raw));
		this.saveToStorage({ skipCloud: true });
		void this.resolveTokenMints(this.referencedMints());
	}

	/** Every mint the trading state refers to: positions, open orders, watchlist and selection. */
	referencedMints(): string[] {
		const mints = new Set<string>();
		for (const position of this.positionRecords) {
			if (position.mint) mints.add(position.mint);
		}
		for (const order of this.openOrders) {
			if (order.mint) mints.add(order.mint);
		}
		for (const mint of this.favorites) if (mint) mints.add(mint);
		if (this.selectedMint) mints.add(this.selectedMint);
		return [...mints];
	}

	private normalizeResolvedToken(raw: SolanaToken): SolanaToken | null {
		if (!raw || typeof raw !== 'object') return null;
		const mint = typeof raw.mint === 'string' ? raw.mint.trim() : '';
		if (!mint) return null;
		const price = Number(raw.price);
		if (!Number.isFinite(price) || price <= 0) return null;
		const existing = this.tokenByMint.get(mint);
		const prevPrice = existing?.price ?? price;
		return {
			symbol: String(raw.symbol || mint.slice(0, 4)).trim().toUpperCase().slice(0, 16),
			name: String(raw.name || raw.symbol || mint.slice(0, 6)).trim().slice(0, 80),
			mint,
			category: normalizeTokenCategory(raw.category) ?? 'Other',
			accent: raw.accent || existing?.accent || '#9945ff',
			decimals: Number.isFinite(Number(raw.decimals)) ? Number(raw.decimals) : 6,
			price,
			prevPrice,
			change24h: Number.isFinite(Number(raw.change24h)) ? Number(raw.change24h) : 0,
			high24h: Number(raw.high24h) > 0 ? Number(raw.high24h) : price,
			low24h: Number(raw.low24h) > 0 ? Number(raw.low24h) : price,
			volume24h: Number.isFinite(Number(raw.volume24h)) ? Number(raw.volume24h) : 0,
			liquidity: Number.isFinite(Number(raw.liquidity)) ? Number(raw.liquidity) : 0,
			marketCap: Number.isFinite(Number(raw.marketCap)) ? Number(raw.marketCap) : 0,
			lastDirection:
				existing && price > existing.price ? 'up' : existing && price < existing.price ? 'down' : 'flat'
		};
	}

	private mergeResolvedTokens(rawTokens: SolanaToken[]): void {
		if (rawTokens.length === 0) return;
		const byMint = new Map(this.tokens.map((token) => [token.mint, token]));
		let changed = false;
		for (const raw of rawTokens) {
			const token = this.normalizeResolvedToken(raw);
			if (!token) continue;
			const existing = byMint.get(token.mint);
			if (existing) {
				// Resolved (non-catalog) tokens are refreshed; catalog tokens keep the market price.
				if (!this.resolvedTokens.has(token.mint)) continue;
				byMint.set(token.mint, token);
				this.resolvedTokens.set(token.mint, token);
				changed = true;
				continue;
			}
			byMint.set(token.mint, token);
			this.resolvedTokens.set(token.mint, token);
			changed = true;
		}
		if (changed) this.tokens = [...byMint.values()];
	}

	/**
	 * Resolves mint addresses that are not in the catalog into token records through
	 * GET /api/tokens?mints=... so positions, orders, proposals and the watchlist can be
	 * shown, paper-traded and valued correctly (pump.fun bonding-curve tokens included).
	 */
	async resolveTokenMints(mints: string[]): Promise<void> {
		if (typeof window === 'undefined') return;
		const unique = [...new Set(mints.map((mint) => String(mint ?? '').trim()).filter(Boolean))];
		const now = Date.now();
		const toFetch = unique.filter((mint) => {
			if (this.tokenByMint.has(mint)) return false;
			if (this.resolvingMints.has(mint)) return false;
			const last = this.lastResolveAttempt.get(mint) ?? 0;
			return now - last > 15_000;
		});
		if (toFetch.length === 0) return;
		for (const mint of toFetch) {
			this.resolvingMints.add(mint);
			this.lastResolveAttempt.set(mint, now);
		}
		try {
			for (let offset = 0; offset < toFetch.length; offset += 50) {
				const batch = toFetch.slice(offset, offset + 50);
				try {
					const res = await apiFetch(`/api/tokens?mints=${encodeURIComponent(batch.join(','))}`);
					if (!res.ok) continue;
					const data = (await res.json()) as { tokens?: SolanaToken[] };
					if (Array.isArray(data.tokens)) this.mergeResolvedTokens(data.tokens);
				} catch {
					// Token resolution is best-effort; the position remains valued at its entry.
				}
			}
		} finally {
			for (const mint of toFetch) this.resolvingMints.delete(mint);
		}
	}

	/** Refreshes prices for resolved (non-catalog) tokens on the market sync. */
	private async refreshResolvedTokens(): Promise<void> {
		if (this.refreshResolvedInFlight) return;
		const now = Date.now();
		if (now - this.lastResolvedRefreshAt < 45_000) return;
		const referenced = new Set(this.referencedMints());
		const mints = [...this.resolvedTokens.keys()].filter((mint) => referenced.has(mint));
		if (mints.length === 0) return;
		this.refreshResolvedInFlight = true;
		this.lastResolvedRefreshAt = now;
		try {
			for (let offset = 0; offset < mints.length; offset += 50) {
				const batch = mints.slice(offset, offset + 50);
				const res = await apiFetch(`/api/tokens?mints=${encodeURIComponent(batch.join(','))}`);
				if (!res.ok) continue;
				const data = (await res.json()) as { tokens?: SolanaToken[] };
				if (Array.isArray(data.tokens)) this.mergeResolvedTokens(data.tokens);
			}
		} catch {
			// Best-effort refresh; the previous resolved price is kept.
		} finally {
			this.refreshResolvedInFlight = false;
		}
	}

	destroy() {
		if (this.tickTimer) clearInterval(this.tickTimer);
		if (this.syncTimer) clearInterval(this.syncTimer);
		this.tickTimer = null;
		this.syncTimer = null;
	}

	/** Forces a trading state sync with the cloud (used by the manual sync button). */
	async syncCloudNow(): Promise<void> {
		if (!this.hydrated && typeof window !== 'undefined') this.init();
		await this.bootstrapPromise;
		await this.cloudSync?.whenReady();
		await this.cloudSync?.flush();
	}

	private async bootstrap(): Promise<void> {
		const raw = this.readLocalRaw();
		if (raw) {
			if (isTradingStateV2(raw)) {
				this.applyTradingState(normalizeTradingStateV2(raw));
			} else {
				if (isLegacyTradingState(raw)) this.backupLegacyState(raw);
				this.pendingLegacyRaw = raw;
			}
		}

		// Wait for the token catalog before migrating legacy symbols to mints so favorites resolve.
		await this.syncPricesFromApi();

		if (this.pendingLegacyRaw) {
			const legacy = this.pendingLegacyRaw;
			this.pendingLegacyRaw = null;
			const { state } = migrateTradingState(legacy, {
				tokens: this.tokens,
				now: Date.now()
			});
			this.applyTradingState(state);
			this.sampleEquityPoint(false);
			this.saveToStorage({ skipCloud: true });
		} else {
			const added = this.sampleEquityPoint(false);
			if (added) this.saveToStorage({ skipCloud: true });
		}
		void this.resolveTokenMints(this.referencedMints());

		this.cloudSync = new CloudStateSync({
			section: 'trading',
			namespace: this.uid,
			getPayload: () => this.serializeState() as unknown as Record<string, unknown>,
			applyPayload: (data) => this.applyRemoteState(data)
		});
		this.cloudSync.init();
	}

	private serializeState(): TradingStateV2 {
		return this.currentState();
	}

	private readLocalRaw(): Record<string, unknown> | null {
		try {
			const key = this.storageKey();
			let raw = localStorage.getItem(key);
			// One-time migration from the legacy global key to the signed-in account's cache.
			if (!raw) {
				const legacy = localStorage.getItem(STORAGE_KEY);
				if (legacy) {
					raw = legacy;
					localStorage.setItem(key, legacy);
					localStorage.removeItem(STORAGE_KEY);
				}
			}
			if (!raw) return null;
			const parsed = JSON.parse(raw) as unknown;
			if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
			return parsed as Record<string, unknown>;
		} catch {
			// Ignore corrupt localStorage
			return null;
		}
	}

	/** Keeps a copy of the v1 document before the first push of the migrated state. */
	private backupLegacyState(raw: Record<string, unknown>): void {
		if (typeof window === 'undefined') return;
		try {
			const key = this.backupStorageKey();
			if (!localStorage.getItem(key)) {
				localStorage.setItem(key, JSON.stringify(raw));
			}
		} catch {
			// Ignore quota errors
		}
	}

	/** Applies a cloud payload; returns true when a legacy payload was migrated and should be pushed back. */
	private applyRemoteState(data: Record<string, unknown>): boolean {
		if (isTradingStateV2(data)) {
			this.applyTradingState(normalizeTradingStateV2(data));
			this.sampleEquityPoint(false);
			this.saveToStorage({ skipCloud: true });
			void this.resolveTokenMints(this.referencedMints());
			return false;
		}
		this.backupLegacyState(data);
		const migrated = migrateTradingState(data, {
			tokens: this.tokens,
			now: Date.now()
		});
		this.applyTradingState(migrated.state);
		this.sampleEquityPoint(false);
		this.saveToStorage({ skipCloud: true });
		void this.resolveTokenMints(this.referencedMints());
		return true;
	}

	private sampleEquityPoint(force: boolean): boolean {
		const result = recordEquityPoint(this.currentState(), this.priceByMint, Date.now(), {
			force
		});
		if (!result.added) return false;
		this.applyTradingState(result.state);
		return true;
	}

	private saveToStorage(options: { skipCloud?: boolean } = {}) {
		if (typeof window === 'undefined') return;
		try {
			localStorage.setItem(this.storageKey(), JSON.stringify(this.serializeState()));
		} catch {
			// Ignore quota errors
		}
		if (!options.skipCloud) this.cloudSync?.markLocalChange();
	}

	private startLoops() {
		this.tickTimer = setInterval(() => {
			this.applyMicroTicks();
		}, 2000);

		this.syncTimer = setInterval(() => {
			void this.syncPricesFromApi();
		}, 60_000);
	}

	async syncPricesFromApi(force = false) {
		if (this.marketsSyncing) return;
		this.marketsSyncing = true;
		try {
			const res = await apiFetch(`/api/markets${force ? '?refresh=1' : ''}`);
			if (!res.ok) throw new Error('API error');
			const data = (await res.json()) as {
				source: 'live' | 'fallback';
				timestamp: number;
				fetchedAt?: number;
				tokens?: SolanaToken[];
			};
			if (!Array.isArray(data.tokens) || data.tokens.length === 0) {
				throw new Error('Empty market list');
			}

			const previousByMint = new Map(this.tokens.map((token) => [token.mint, token]));
			const nextTokens: SolanaToken[] = data.tokens.map((token) => {
				const previous = previousByMint.get(token.mint);
				const prevPrice = previous?.price ?? token.prevPrice ?? token.price;
				return {
					...token,
					category: normalizeTokenCategory(token.category) ?? 'Other',
					prevPrice,
					lastDirection:
						token.price > prevPrice ? 'up' : token.price < prevPrice ? 'down' : 'flat'
				};
			});
			// Keep resolved non-catalog tokens (e.g. pump.fun) alongside the catalog; if a
			// resolved token later appears in the catalog, the catalog record takes over.
			const catalogMints = new Set(nextTokens.map((token) => token.mint));
			for (const [mint, token] of [...this.resolvedTokens]) {
				if (catalogMints.has(mint)) {
					this.resolvedTokens.delete(mint);
					continue;
				}
				if (!nextTokens.some((item) => item.mint === mint)) nextTokens.push(token);
			}

			this.tokens = nextTokens;
			void this.resolveTokenMints(this.referencedMints());
			void this.refreshResolvedTokens();
			const legacyPending = this.pendingLegacyRaw !== null;
			let selectedChanged = false;
			if (!nextTokens.some((token) => token.mint === this.selectedMint)) {
				this.selectedMint =
					nextTokens.find((token) => token.mint === DEFAULT_SOL_MINT)?.mint ?? nextTokens[0].mint;
				selectedChanged = true;
			}
			this.feedStatus = data.source === 'live' ? 'live' : 'simulated';
			this.lastSyncAt = data.fetchedAt ?? data.timestamp ?? Date.now();
			// Paper limit orders are executed by the server scheduler/cron (no browser); CloudStateSync pulls the results.
			if (!legacyPending) {
				const added = this.sampleEquityPoint(false);
				if (selectedChanged || added) this.saveToStorage();
			}
		} catch {
			this.feedStatus = 'simulated';
		} finally {
			this.marketsSyncing = false;
		}
	}

	private applyMicroTicks() {
		this.tps = Math.max(2600, Math.min(5400, Math.round(this.tps + (Math.random() - 0.49) * 240)));

		// Only relevant tokens (selected, held, in open orders, and the top 40 by market cap)
		// are ticked so a list of thousands of tokens stays lightweight.
		const tracked = new Set<string>([this.selectedMint]);
		for (const position of this.positionRecords) {
			if (position.status === 'open') tracked.add(position.mint);
		}
		for (const order of this.openOrders) tracked.add(order.mint);
		const topCount = Math.min(40, this.tokens.length);
		for (let index = 0; index < topCount; index++) tracked.add(this.tokens[index].mint);

		for (const token of this.tokens) {
			if (!tracked.has(token.mint)) continue;
			const vol = token.category === 'Meme' ? 0.0028 : token.category === 'L1' ? 0.0014 : 0.002;
			const delta = (Math.random() - 0.495) * vol;
			const nextPrice = Math.max(token.price * 0.001, token.price * (1 + delta));
			token.prevPrice = token.price;
			token.price = nextPrice;
			token.lastDirection = nextPrice > token.prevPrice ? 'up' : nextPrice < token.prevPrice ? 'down' : 'flat';
			if (nextPrice > token.high24h) token.high24h = nextPrice;
			if (nextPrice < token.low24h) token.low24h = nextPrice;
		}
	}

	selectMint(mint: string) {
		if (this.tokens.some((token) => token.mint === mint)) {
			this.selectedMint = mint;
			this.limitPriceInput = null;
			this.saveToStorage();
		}
	}

	setTimeframe(tf: Timeframe) {
		if (!VALID_TIMEFRAMES.includes(tf)) return;
		this.timeframe = tf;
		this.saveToStorage();
	}

	toggleFavorite(mint: string) {
		if (this.favorites.includes(mint)) {
			this.favorites = this.favorites.filter((item) => item !== mint);
		} else {
			this.favorites = [...this.favorites, mint];
		}
		this.saveToStorage();
	}

	setLimitPriceFromBook(price: number) {
		this.limitPriceInput = String(price);
	}

	/** Resolves a token for legacy symbol-based features, preferring legacy/selected/held tokens. */
	tokenForSymbol(symbol: string): SolanaToken | undefined {
		const target = String(symbol ?? '').trim().toUpperCase();
		const matches = this.tokens.filter((token) => token.symbol.toUpperCase() === target);
		if (matches.length === 0) return undefined;
		if (matches.length === 1) return matches[0];
		const selected = matches.find((token) => token.mint === this.selectedMint);
		if (selected) return selected;
		for (const position of this.positionRecords) {
			if (position.status !== 'open') continue;
			const held = matches.find((token) => token.mint === position.mint);
			if (held) return held;
		}
		const legacy = matches.find((token) => token.coingeckoId || token.binanceSymbol);
		return legacy ?? matches[0];
	}

	openPositionForMint(mint: string): Position | undefined {
		return findOpenPositionByMint({ positions: this.positionRecords }, mint);
	}

	availableAmount(mint: string): number {
		return availableTokenAmount(this.currentState(), mint);
	}

	private fail(code: TradingErrorCode, title?: string, detail?: string, symbol?: string): TradingError {
		const message = detail ?? 'The action could not be completed.';
		let toastTitle = title ?? ERROR_TITLES[code];
		if (!title && code === 'INSUFFICIENT_TOKEN' && symbol) {
			toastTitle = `Insufficient ${symbol} balance`;
		}
		this.addToast('error', toastTitle, message);
		return { ok: false, code, message };
	}

	private failFromEngine(error: TradingError, symbol?: string): TradingError {
		if (error.code === 'INSUFFICIENT_TOKEN' && symbol) {
			const available = error.message;
			return this.fail(error.code, `Insufficient ${symbol} balance`, available, symbol);
		}
		return this.fail(error.code, undefined, error.message, symbol);
	}

	executeMarketOrder(
		mint: string,
		side: OrderSide,
		inputAmount: number,
		slippagePct: number,
		priority: PriorityTier,
		options: {
			note?: string;
			decision?: PositionDecision;
			decisionId?: string;
			actor?: 'user' | 'agent' | 'system';
			now?: number;
		} = {}
	): StoreActionResult {
		const token = this.tokenByMint.get(mint);
		if (!token) {
			return this.fail('INVALID_ORDER', 'Token not found', 'The selected token is not in the market catalog.');
		}
		const now = options.now ?? Date.now();
		const note = options.note?.trim() || undefined;
		const decision: PositionDecision = options.decision ?? {
			kind: 'user',
			...(note ? { note } : {}),
			...(options.decisionId ? { decisionId: options.decisionId } : {}),
			capturedAt: now
		};
		const result = engineExecuteMarketOrder(this.currentState(), {
			mint,
			symbol: token.symbol,
			side,
			inputAmount,
			price: token.price,
			slippagePct,
			priority,
			solPrice: this.solPrice,
			decision,
			actor: options.actor ?? 'user',
			prices: this.priceByMint,
			now
		});
		if (!result.ok) {
			return this.failFromEngine(result, token.symbol);
		}
		this.applyTradingState(result.state);
		this.saveToStorage();
		if (side === 'buy') {
			this.addToast(
				'success',
				`Bought ${token.symbol}`,
				`${formatQty(result.fill.tokenAmount)} ${token.symbol} @ ${formatPrice(result.fill.price)}`
			);
		} else {
			const pnl = result.fill.realizedPnl ?? 0;
			this.addToast(
				'success',
				`Sold ${token.symbol}`,
				`Received ${formatUsdc(result.fill.usdcValue)} (${pnl >= 0 ? '+' : ''}${formatUsdc(pnl)})`
			);
		}
		return {
			ok: true,
			positionId: result.positionId,
			fillId: result.fill.id,
			closed: result.closed
		};
	}

	placeLimitOrder(
		mint: string,
		side: OrderSide,
		triggerPrice: number,
		amount: number,
		slippagePct: number,
		options: {
			note?: string;
			decision?: PositionDecision;
			decisionId?: string;
			now?: number;
		} = {}
	): StoreActionResult {
		const token = this.tokenByMint.get(mint);
		if (!token) {
			return this.fail('INVALID_ORDER', 'Token not found', 'The selected token is not in the market catalog.');
		}
		const now = options.now ?? Date.now();
		const note = options.note?.trim() || undefined;
		const decision: PositionDecision = options.decision ?? {
			kind: 'user',
			...(note ? { note } : {}),
			...(options.decisionId ? { decisionId: options.decisionId } : {}),
			capturedAt: now
		};
		const result = enginePlaceLimitOrder(this.currentState(), {
			mint,
			symbol: token.symbol,
			side,
			triggerPrice,
			amount,
			slippagePct,
			decision,
			now
		});
		if (!result.ok) {
			const detail =
				result.code === 'INSUFFICIENT_USDC' || result.code === 'INSUFFICIENT_TOKEN'
					? `Available: ${
							result.code === 'INSUFFICIENT_USDC'
								? formatUsdc(this.usdcBalance)
								: `${formatQty(this.availableAmount(mint))} ${token.symbol}`
						}`
					: result.message;
			return this.fail(result.code, undefined, detail, token.symbol);
		}
		this.applyTradingState(result.state);
		this.saveToStorage();
		if (side === 'buy') {
			this.addToast(
				'info',
				`Buy Limit ${token.symbol} Placed`,
				`${formatUsdc(result.order.usdcValue)} when the price is ≤ ${formatPrice(result.order.triggerPrice)}`
			);
		} else {
			this.addToast(
				'info',
				`Sell Limit ${token.symbol} Placed`,
				`${formatQty(result.order.tokenAmount)} ${token.symbol} when the price is ≥ ${formatPrice(result.order.triggerPrice)}`
			);
		}
		return { ok: true, orderId: result.order.id };
	}

	cancelOrder(orderId: string): StoreActionResult {
		const result = cancelLimitOrder(this.currentState(), orderId, { now: Date.now() });
		if (!result.ok) return this.failFromEngine(result);
		this.applyTradingState(result.state);
		this.saveToStorage();
		this.addToast(
			'info',
			'Order cancelled',
			result.order.side === 'buy'
				? `The ${result.order.symbol} funds were returned to your balance.`
				: `The ${result.order.symbol} sell reservation was released.`
		);
		return { ok: true, orderId };
	}

	closePosition(mint: string, note?: string): StoreActionResult {
		const quantity = this.availableAmount(mint);
		const token = this.tokenByMint.get(mint);
		if (!(quantity > 0) || !token) {
			return this.fail('POSITION_NOT_FOUND', 'No open position', 'There is no available position to close.');
		}
		return this.executeMarketOrder(mint, 'sell', quantity, 0.5, 'normal', { note });
	}

	/** Resets the paper account (Phase 3 resets the AI playbook from the dashboard). */
	resetAccount(): void {
		const state = engineResetAccount(this.currentState(), { now: Date.now() });
		this.applyTradingState(state);
		this.saveToStorage();
		this.addToast(
			'info',
			'Portfolio reset',
			'Balance restored to 10,000 USDC with no open positions.'
		);
	}

	resetPortfolio(): void {
		this.resetAccount();
	}

	deposit(amountUsdc: number, note?: string): StoreActionResult {
		const result = engineDeposit(this.currentState(), {
			amountUsdc,
			note,
			prices: this.priceByMint,
			now: Date.now()
		});
		if (!result.ok) return this.failFromEngine(result);
		this.applyTradingState(result.state);
		this.saveToStorage();
		this.addToast(
			'success',
			'Deposit complete',
			`${formatUsdc(result.movement.amountUsdc)} added. Balance: ${formatUsdc(result.movement.balanceAfter)}`
		);
		return { ok: true };
	}

	withdraw(amountUsdc: number, note?: string): StoreActionResult {
		const result = engineWithdraw(this.currentState(), {
			amountUsdc,
			note,
			prices: this.priceByMint,
			now: Date.now()
		});
		if (!result.ok) return this.failFromEngine(result);
		this.applyTradingState(result.state);
		this.saveToStorage();
		this.addToast(
			'success',
			'Withdrawal complete',
			`${formatUsdc(result.movement.amountUsdc)} withdrawn. Balance: ${formatUsdc(result.movement.balanceAfter)}`
		);
		return { ok: true };
	}

	ratePosition(positionId: string, stars: 1 | 2 | 3 | 4 | 5, comment: string): StoreActionResult {
		const result = engineRatePosition(this.currentState(), {
			positionId,
			stars,
			comment,
			now: Date.now()
		});
		if (!result.ok) return this.failFromEngine(result);
		this.applyTradingState(result.state);
		this.saveToStorage();
		this.addToast('success', 'Rating saved', `${stars} star${stars === 1 ? '' : 's'} recorded.`);
		return { ok: true, positionId };
	}

	setPositionNote(positionId: string, scope: 'open' | 'close', note: string | undefined): StoreActionResult {
		const result = engineSetPositionNote(this.currentState(), positionId, scope, note, {
			now: Date.now()
		});
		if (!result.ok) return this.failFromEngine(result);
		this.applyTradingState(result.state);
		this.saveToStorage();
		return { ok: true, positionId };
	}

	setTeamWatch(positionId: string, enabled: boolean): StoreActionResult {
		const result = engineSetTeamWatch(this.currentState(), positionId, enabled);
		if (!result.ok) return this.failFromEngine(result);
		this.applyTradingState(result.state);
		this.saveToStorage();
		return { ok: true, positionId };
	}

	async connectWallet(providerName: 'Phantom' | 'Solflare' | 'Backpack' | 'Demo') {
		if (providerName === 'Demo') {
			this.wallet = {
				connected: true,
				mode: 'paper',
				provider: 'Paper Trader',
				address: 'KiNg7xQ4mR9vB2tY6nP8wL3cD5hJ1sA4eF9uG2kT8vM'
			};
			this.walletModalOpen = false;
			this.addToast('success', 'Paper Trading Mode Active', 'Safe to simulate without risking real funds.');
			return;
		}

		const w = window as unknown as {
			solana?: { isPhantom?: boolean; connect: () => Promise<{ publicKey: { toString: () => string } }> };
			phantom?: { solana?: { connect: () => Promise<{ publicKey: { toString: () => string } }> } };
			solflare?: { connect: () => Promise<boolean>; publicKey?: { toString: () => string } };
			backpack?: { solana?: { connect: () => Promise<{ publicKey: { toString: () => string } }> } };
		};

		try {
			let address = '';
			if (providerName === 'Phantom') {
				const provider = w.phantom?.solana ?? (w.solana?.isPhantom ? w.solana : null);
				if (!provider) {
					this.addToast('error', 'Phantom is not installed', 'Install the Phantom extension or use Demo Mode.');
					return;
				}
				const resp = await provider.connect();
				address = resp.publicKey.toString();
			} else if (providerName === 'Solflare') {
				if (!w.solflare) {
					this.addToast('error', 'Solflare is not installed', 'Install the Solflare extension or use Demo Mode.');
					return;
				}
				await w.solflare.connect();
				address = w.solflare.publicKey?.toString() ?? '';
			} else if (providerName === 'Backpack') {
				if (!w.backpack?.solana) {
					this.addToast('error', 'Backpack is not installed', 'Install the Backpack extension or use Demo Mode.');
					return;
				}
				const resp = await w.backpack.solana.connect();
				address = resp.publicKey.toString();
			}

			if (address) {
				this.wallet = {
					connected: true,
					mode: 'wallet',
					provider: providerName,
					address
				};
				this.walletModalOpen = false;
				this.addToast('success', `${providerName} Connected`, shortenAddress(address, 5, 5));
			}
		} catch {
			this.addToast('error', 'Connection cancelled', `Failed to connect ${providerName}.`);
		}
	}

	disconnectWallet() {
		this.wallet = {
			connected: false,
			mode: 'paper',
			provider: null,
			address: null
		};
		this.addToast('info', 'Wallet disconnected');
	}

	addToast(type: ToastMessage['type'], title: string, detail?: string) {
		const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		this.toasts = [{ id, type, title, detail }, ...this.toasts].slice(0, 4);
		setTimeout(() => {
			this.toasts = this.toasts.filter((t) => t.id !== id);
		}, 3800);
	}

	dismissToast(id: string) {
		this.toasts = this.toasts.filter((t) => t.id !== id);
	}
}

export const store = new TradingStore();
