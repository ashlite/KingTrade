export type TokenCategory = 'L1' | 'DeFi' | 'Meme' | 'Oracle' | 'Stable';
export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';
export type OrderSide = 'buy' | 'sell';
export type OrderType = 'market' | 'limit';
export type PriorityTier = 'normal' | 'fast' | 'turbo';
export type PriceFeedStatus = 'connecting' | 'live' | 'simulated';

export interface SolanaToken {
	symbol: string;
	name: string;
	mint: string;
	coingeckoId: string;
	binanceSymbol?: string;
	category: TokenCategory;
	accent: string;
	decimals: number;
	price: number;
	prevPrice: number;
	change24h: number;
	high24h: number;
	low24h: number;
	volume24h: number;
	liquidity: number;
	marketCap: number;
	sparkline: number[];
	lastDirection: 'up' | 'down' | 'flat';
}

export interface CandlePoint {
	time: number; // Unix seconds
	open: number;
	high: number;
	low: number;
	close: number;
	volume: number;
}

export interface OrderBookRow {
	price: number;
	size: number;
	total: number;
	depthPct: number;
}

export interface TradeTapeEntry {
	id: string;
	price: number;
	size: number;
	side: OrderSide;
	time: number; // Unix ms
}

export interface Holding {
	symbol: string;
	amount: number;
	avgEntry: number;
}

export interface OpenOrder {
	id: string;
	symbol: string;
	side: OrderSide;
	triggerPrice: number;
	tokenAmount: number;
	usdcValue: number;
	createdAt: number;
	slippagePct: number;
}

export interface ExecutedTrade {
	id: string;
	symbol: string;
	side: OrderSide;
	orderType: OrderType;
	price: number;
	tokenAmount: number;
	usdcValue: number;
	feeUsdc: number;
	realizedPnl?: number;
	timestamp: number;
	txSignature: string;
}

export interface WalletState {
	connected: boolean;
	mode: 'paper' | 'wallet';
	provider: string | null;
	address: string | null;
}

export interface ToastMessage {
	id: string;
	type: 'success' | 'error' | 'info';
	title: string;
	detail?: string;
}
