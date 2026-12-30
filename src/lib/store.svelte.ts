import { INITIAL_TOKENS } from './tokens';
import {
	normalizeTokenCategory,
	type ExecutedTrade,
	type Holding,
	type OpenOrder,
	type OrderSide,
	type PriceFeedStatus,
	type PriorityTier,
	type SolanaToken,
	type Timeframe,
	type ToastMessage,
	type WalletState
} from './types';
import { formatPrice, formatQty, formatUsdc, generateFakeTxSignature, shortenAddress } from './market';
import { apiFetch } from './api.ts';
import { CloudStateSync } from './cloudState.svelte.ts';
import { authStore } from './auth.svelte.ts';

const STORAGE_KEY = 'king-trade-solana-v1';
const VALID_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

interface PersistedState {
	usdcBalance: number;
	holdings: Record<string, Holding>;
	openOrders: OpenOrder[];
	trades: ExecutedTrade[];
	favorites: string[];
	selectedSymbol: string;
	timeframe: Timeframe;
}

const DEFAULT_USDC = 10_000;
const DEFAULT_HOLDINGS: Record<string, Holding> = {
	SOL: { symbol: 'SOL', amount: 12.5, avgEntry: 176.4 },
	JUP: { symbol: 'JUP', amount: 850, avgEntry: 0.89 }
};

export const PRIORITY_FEES: Record<PriorityTier, { label: string; solFee: number; desc: string }> = {
	normal: { label: 'Normal', solFee: 0.00005, desc: '~0.4s confirmation' },
	fast: { label: 'Fast', solFee: 0.0005, desc: 'High priority' },
	turbo: { label: 'Turbo', solFee: 0.0025, desc: 'Jito MEV execution' }
};

export const SWAP_FEE_RATE = 0.001; // 0.10% platform/router fee

class TradingStore {
	tokens = $state<SolanaToken[]>(INITIAL_TOKENS.map((t) => ({ ...t })));
	selectedSymbol = $state<string>('SOL');
	timeframe = $state<Timeframe>('15m');
	favorites = $state<string[]>(['SOL', 'JUP', 'WIF', 'BONK']);

	usdcBalance = $state<number>(DEFAULT_USDC);
	holdings = $state<Record<string, Holding>>({ ...DEFAULT_HOLDINGS });
	openOrders = $state<OpenOrder[]>([]);
	trades = $state<ExecutedTrade[]>([]);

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
	private uid = 'local';

	tokenBySymbol = $derived(new Map(this.tokens.map((token) => [token.symbol, token])));

	selectedToken = $derived(
		this.tokenBySymbol.get(this.selectedSymbol) ?? this.tokens[0]
	);

	solPrice = $derived(this.tokenBySymbol.get('SOL')?.price ?? 184.62);

	positions = $derived(
		Object.values(this.holdings)
			.filter((h) => h.amount > 1e-8)
			.map((h) => {
				const token = this.tokenBySymbol.get(h.symbol);
				const currentPrice = token?.price ?? h.avgEntry;
				const valueUsdc = h.amount * currentPrice;
				const costBasis = h.amount * h.avgEntry;
				const unrealizedPnl = valueUsdc - costBasis;
				const unrealizedPnlPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : 0;
				return {
					...h,
					token,
					currentPrice,
					valueUsdc,
					costBasis,
					unrealizedPnl,
					unrealizedPnlPct
				};
			})
			.sort((a, b) => b.valueUsdc - a.valueUsdc)
	);

	lockedUsdc = $derived(
		this.openOrders.filter((o) => o.side === 'buy').reduce((sum, o) => sum + o.usdcValue, 0)
	);

	totalEquityUsdc = $derived(
		this.usdcBalance +
			this.lockedUsdc +
			this.positions.reduce((sum, p) => sum + p.valueUsdc, 0)
	);

	totalUnrealizedPnl = $derived(
		this.positions.reduce((sum, p) => sum + p.unrealizedPnl, 0)
	);

	totalRealizedPnl = $derived(
		this.trades.reduce((sum, t) => sum + (t.realizedPnl ?? 0), 0)
	);

	init() {
		if (typeof window === 'undefined') return;
		if (this.hydrated) {
			if (!this.tickTimer) this.startLoops();
			return;
		}
		this.hydrated = true;
		this.uid = authStore.user?.uid ?? 'local';
		this.loadFromStorage();
		this.cloudSync = new CloudStateSync({
			section: 'trading',
			namespace: this.uid,
			getPayload: () => this.serializeState() as unknown as Record<string, unknown>,
			applyPayload: (data) => this.applyRemoteState(data)
		});
		this.cloudSync.init();
		this.syncPricesFromApi();
		this.startLoops();
	}

	private storageKey(): string {
		return `${STORAGE_KEY}:${this.uid}`;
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
		await this.cloudSync?.whenReady();
		await this.cloudSync?.flush();
	}

	private serializeState(): PersistedState {
		return {
			usdcBalance: this.usdcBalance,
			holdings: this.holdings,
			openOrders: this.openOrders,
			trades: this.trades.slice(0, 100),
			favorites: this.favorites,
			selectedSymbol: this.selectedSymbol,
			timeframe: this.timeframe
		};
	}

	private applyPersistedData(parsed: Partial<PersistedState>): void {
		if (typeof parsed.usdcBalance === 'number' && Number.isFinite(parsed.usdcBalance)) {
			this.usdcBalance = parsed.usdcBalance;
		}
		if (parsed.holdings && typeof parsed.holdings === 'object' && !Array.isArray(parsed.holdings)) {
			this.holdings = parsed.holdings;
		}
		if (Array.isArray(parsed.openOrders)) {
			this.openOrders = parsed.openOrders;
		}
		if (Array.isArray(parsed.trades)) {
			this.trades = parsed.trades;
		}
		if (Array.isArray(parsed.favorites)) {
			this.favorites = parsed.favorites.filter((item): item is string => typeof item === 'string');
		}
		if (typeof parsed.selectedSymbol === 'string' && parsed.selectedSymbol.trim()) {
			this.selectedSymbol = parsed.selectedSymbol;
		}
		if (parsed.timeframe && VALID_TIMEFRAMES.includes(parsed.timeframe)) {
			this.timeframe = parsed.timeframe;
		}
	}

	private applyRemoteState(data: Record<string, unknown>): void {
		this.applyPersistedData(data as Partial<PersistedState>);
		this.saveToStorage({ skipCloud: true });
	}

	private loadFromStorage() {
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
			if (!raw) return;
			const parsed = JSON.parse(raw) as Partial<PersistedState>;
			this.applyPersistedData(parsed);
		} catch {
			// Ignore corrupt localStorage
		}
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
			this.syncPricesFromApi();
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

			const previousBySymbol = new Map(this.tokens.map((token) => [token.symbol, token]));
			const nextTokens: SolanaToken[] = data.tokens.map((token) => {
				const previous = previousBySymbol.get(token.symbol);
				const prevPrice = previous?.price ?? token.prevPrice ?? token.price;
				return {
					...token,
					category: normalizeTokenCategory(token.category) ?? 'Other',
					prevPrice,
					lastDirection:
						token.price > prevPrice ? 'up' : token.price < prevPrice ? 'down' : 'flat'
				};
			});

			this.tokens = nextTokens;
			if (!nextTokens.some((token) => token.symbol === this.selectedSymbol)) {
				this.selectedSymbol =
					nextTokens.find((token) => token.symbol === 'SOL')?.symbol ?? nextTokens[0].symbol;
				this.saveToStorage();
			}
			this.feedStatus = data.source === 'live' ? 'live' : 'simulated';
			this.lastSyncAt = data.fetchedAt ?? data.timestamp ?? Date.now();
			// Paper limit orders are executed by the server scheduler/cron (no browser); CloudStateSync pulls the results.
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
		const tracked = new Set<string>([this.selectedSymbol]);
		for (const holding of Object.values(this.holdings)) tracked.add(holding.symbol);
		for (const order of this.openOrders) tracked.add(order.symbol);
		const topCount = Math.min(40, this.tokens.length);
		for (let index = 0; index < topCount; index++) tracked.add(this.tokens[index].symbol);

		for (const token of this.tokens) {
			if (!tracked.has(token.symbol)) continue;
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

	private recordTrade(entry: Omit<ExecutedTrade, 'id' | 'timestamp' | 'txSignature'>) {
		const trade: ExecutedTrade = {
			...entry,
			id: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
			timestamp: Date.now(),
			txSignature: generateFakeTxSignature()
		};
		this.trades = [trade, ...this.trades].slice(0, 100);
	}

	selectToken(symbol: string) {
		if (this.tokens.some((t) => t.symbol === symbol)) {
			this.selectedSymbol = symbol;
			this.limitPriceInput = null;
			this.saveToStorage();
		}
	}

	setTimeframe(tf: Timeframe) {
		this.timeframe = tf;
		this.saveToStorage();
	}

	toggleFavorite(symbol: string) {
		if (this.favorites.includes(symbol)) {
			this.favorites = this.favorites.filter((s) => s !== symbol);
		} else {
			this.favorites = [...this.favorites, symbol];
		}
		this.saveToStorage();
	}

	setLimitPriceFromBook(price: number) {
		this.limitPriceInput = String(price);
	}

	executeMarketOrder(
		symbol: string,
		side: OrderSide,
		inputAmount: number,
		slippagePct: number,
		priority: PriorityTier
	): boolean {
		const token = this.tokens.find((t) => t.symbol === symbol);
		if (!token || !Number.isFinite(inputAmount) || inputAmount <= 0) {
			this.addToast('error', 'Invalid amount', 'Enter an order value greater than 0.');
			return false;
		}

		// Tiny realistic slippage impact simulation
		const slippageFactor = (Math.min(slippagePct, 5) * 0.12) / 100;
		const execPrice = side === 'buy' ? token.price * (1 + slippageFactor) : token.price * (1 - slippageFactor);
		const priorityFeeUsdc = PRIORITY_FEES[priority].solFee * this.solPrice;

		if (side === 'buy') {
			const usdcSpend = inputAmount;
			if (usdcSpend > this.usdcBalance + 1e-6) {
				this.addToast('error', 'Insufficient USDC balance', `Available: ${formatUsdc(this.usdcBalance)}`);
				return false;
			}
			const swapFee = usdcSpend * SWAP_FEE_RATE;
			const totalFee = swapFee + priorityFeeUsdc;
			const netForTokens = Math.max(0, usdcSpend - totalFee);
			const receivedQty = netForTokens / execPrice;

			this.usdcBalance = Math.max(0, this.usdcBalance - usdcSpend);
			const existing = this.holdings[symbol];
			if (existing && existing.amount > 0) {
				const totalCost = existing.amount * existing.avgEntry + usdcSpend;
				const totalQty = existing.amount + receivedQty;
				this.holdings[symbol] = {
					symbol,
					amount: totalQty,
					avgEntry: totalCost / totalQty
				};
			} else {
				this.holdings[symbol] = {
					symbol,
					amount: receivedQty,
					avgEntry: execPrice
				};
			}

			this.recordTrade({
				symbol,
				side: 'buy',
				orderType: 'market',
				price: execPrice,
				tokenAmount: receivedQty,
				usdcValue: usdcSpend,
				feeUsdc: totalFee
			});
			this.saveToStorage();
			this.addToast(
				'success',
				`Bought ${symbol}`,
				`${formatQty(receivedQty)} ${symbol} @ ${formatPrice(execPrice)}`
			);
			return true;
		} else {
			const sellQty = inputAmount;
			const existing = this.holdings[symbol];
			if (!existing || sellQty > existing.amount + 1e-8) {
				this.addToast(
					'error',
					`Insufficient ${symbol} balance`,
					`Available: ${formatQty(existing?.amount ?? 0)} ${symbol}`
				);
				return false;
			}

			const actualSellQty = Math.min(sellQty, existing.amount);
			const grossUsdc = actualSellQty * execPrice;
			const totalFee = grossUsdc * SWAP_FEE_RATE + priorityFeeUsdc;
			const netUsdc = Math.max(0, grossUsdc - totalFee);
			const realizedPnl = netUsdc - actualSellQty * existing.avgEntry;

			const remainingQty = existing.amount - actualSellQty;
			if (remainingQty <= 1e-8) {
				const next = { ...this.holdings };
				delete next[symbol];
				this.holdings = next;
			} else {
				this.holdings[symbol] = { ...existing, amount: remainingQty };
			}
			this.usdcBalance += netUsdc;

			this.recordTrade({
				symbol,
				side: 'sell',
				orderType: 'market',
				price: execPrice,
				tokenAmount: actualSellQty,
				usdcValue: netUsdc,
				feeUsdc: totalFee,
				realizedPnl
			});
			this.saveToStorage();
			this.addToast(
				'success',
				`Sold ${symbol}`,
				`Received ${formatUsdc(netUsdc)} (${realizedPnl >= 0 ? '+' : ''}${formatUsdc(realizedPnl)})`
			);
			return true;
		}
	}

	placeLimitOrder(
		symbol: string,
		side: OrderSide,
		triggerPrice: number,
		amount: number,
		slippagePct: number
	): boolean {
		const token = this.tokens.find((t) => t.symbol === symbol);
		if (!token || triggerPrice <= 0 || amount <= 0) {
			this.addToast('error', 'Invalid order', 'Check the limit price and order amount.');
			return false;
		}

		if (side === 'buy') {
			const usdcValue = amount;
			if (usdcValue > this.usdcBalance + 1e-6) {
				this.addToast('error', 'Insufficient USDC balance', `Available: ${formatUsdc(this.usdcBalance)}`);
				return false;
			}
			this.usdcBalance = Math.max(0, this.usdcBalance - usdcValue);
			const tokenAmount = usdcValue / triggerPrice;
			this.openOrders = [
				{
					id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
					symbol,
					side,
					triggerPrice,
					tokenAmount,
					usdcValue,
					createdAt: Date.now(),
					slippagePct
				},
				...this.openOrders
			];
			this.saveToStorage();
			this.addToast(
				'info',
				`Buy Limit ${symbol} Placed`,
				`${formatUsdc(usdcValue)} when the price is ≤ ${formatPrice(triggerPrice)}`
			);
			return true;
		} else {
			const existing = this.holdings[symbol];
			if (!existing || amount > existing.amount + 1e-8) {
				this.addToast('error', `Insufficient ${symbol} balance`);
				return false;
			}
			const sellQty = Math.min(amount, existing.amount);
			const remaining = existing.amount - sellQty;
			if (remaining <= 1e-8) {
				const next = { ...this.holdings };
				delete next[symbol];
				this.holdings = next;
			} else {
				this.holdings[symbol] = { ...existing, amount: remaining };
			}
			const usdcValue = sellQty * triggerPrice;
			this.openOrders = [
				{
					id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
					symbol,
					side,
					triggerPrice,
					tokenAmount: sellQty,
					usdcValue,
					createdAt: Date.now(),
					slippagePct
				},
				...this.openOrders
			];
			this.saveToStorage();
			this.addToast(
				'info',
				`Sell Limit ${symbol} Placed`,
				`${formatQty(sellQty)} ${symbol} when the price is ≥ ${formatPrice(triggerPrice)}`
			);
			return true;
		}
	}

	cancelOrder(orderId: string) {
		const order = this.openOrders.find((o) => o.id === orderId);
		if (!order) return;

		if (order.side === 'buy') {
			this.usdcBalance += order.usdcValue;
		} else {
			const existing = this.holdings[order.symbol];
			if (existing) {
				this.holdings[order.symbol] = {
					...existing,
					amount: existing.amount + order.tokenAmount
				};
			} else {
				this.holdings[order.symbol] = {
					symbol: order.symbol,
					amount: order.tokenAmount,
					avgEntry: order.triggerPrice
				};
			}
		}

		this.openOrders = this.openOrders.filter((o) => o.id !== orderId);
		this.saveToStorage();
		this.addToast('info', 'Order cancelled', `The ${order.symbol} funds were returned to your balance.`);
	}

	closePosition(symbol: string) {
		const existing = this.holdings[symbol];
		if (!existing || existing.amount <= 0) return;
		this.executeMarketOrder(symbol, 'sell', existing.amount, 0.5, 'normal');
	}

	resetPortfolio() {
		this.usdcBalance = DEFAULT_USDC;
		this.holdings = {
			SOL: { ...DEFAULT_HOLDINGS.SOL },
			JUP: { ...DEFAULT_HOLDINGS.JUP }
		};
		this.openOrders = [];
		this.trades = [];
		this.saveToStorage();
		this.addToast('info', 'Demo portfolio reset', 'Balance restored to 10,000 USDC, 12.5 SOL and 850 JUP.');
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
