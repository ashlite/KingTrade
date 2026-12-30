import type { OrderSide, OrderType, Timeframe } from '../types';

/** What an agent (or the user) contributed to a decision. */
export interface AgentContribution {
	/** Agent ID; legacy values include 'debate_bull', 'debate_bear' and 'trading_chair'. */
	agent: string;
	role: string;
	stance: 'support' | 'against' | 'neutral' | 'info';
	summary: string;
	keyPoints: string[];
	model?: string;
}

/** Compact record of the decision that opened or closed a position. */
export interface AgentDecisionSummary {
	decisionId: string;
	/** 'trading_chair' for decisions made before the AI team arrives in Phase 5. */
	decisionMaker: 'supervisor' | 'trading_chair';
	/** Proposal origin that led to this decision (hunter, whale, researcher, analyst). */
	origin?: string;
	kind: 'entry' | 'exit' | 'take-profit' | 'stop-loss' | 'emergency-exit';
	trigger: string;
	action: string;
	/** 0–100 */
	confidence: number;
	allocationPct?: number;
	closePct?: number;
	reasoning: string;
	contributions: AgentContribution[];
	/** The mechanical check passed: a well-formed instruction the account can fund. */
	validated: boolean;
	blockedReasons: string[];
	playbookVersion: number;
}

/** Why a position was opened (and, on the last exit, why it was closed). */
export interface PositionDecision {
	kind: 'agent' | 'user' | 'none';
	/** The user's own words (optional). */
	note?: string;
	/** Migration marker such as 'demo-seed', 'not-recorded' or 'migrated'. */
	reason?: string;
	/** Link to the full decision while it is still stored. */
	decisionId?: string;
	/** Only for kind === 'agent'. */
	agent?: AgentDecisionSummary;
	capturedAt: number;
}

/** One executed order that belongs to a position. */
export interface PositionFill {
	/** Trade id. */
	id: string;
	side: OrderSide;
	orderType: OrderType;
	price: number;
	tokenAmount: number;
	usdcValue: number;
	feeUsdc: number;
	/** Exits only. */
	realizedPnl?: number;
	timestamp: number;
	/** system = limit-order fill */
	actor: 'user' | 'agent' | 'system';
	decision: PositionDecision;
	txSignature: string;
}

/** Closed positions only. The date of the rating is part of the record. */
export interface PositionRating {
	stars: 1 | 2 | 3 | 4 | 5;
	/** Why this score. */
	comment: string;
	/** When the rating was first given. */
	ratedAt: number;
	/** Last change. */
	updatedAt: number;
}

/** Short comments from the team on a manual close (on request). */
export interface AiCloseComment {
	agent: 'analyst' | 'researcher' | 'supervisor';
	comment: string;
	createdAt: number;
}

export interface Position {
	/** Stable id: pos-… */
	id: string;
	/** Token identity. */
	mint: string;
	/** Display only. */
	symbol: string;
	status: 'open' | 'closed';
	openedAt: number;
	closedAt: number | null;
	/** Entries and exits in order. */
	fills: PositionFill[];
	/** > 0 while open */
	remainingAmount: number;
	/** Average entry of the remaining amount. */
	avgEntry: number;
	costBasis: number;
	/** Sum of entry usdcValue. */
	investedUsdc: number;
	/** Sum of exit usdcValue. */
	returnedUsdc: number;
	feesUsdc: number;
	/** Sum of exit realizedPnl. */
	realizedPnlUsd: number;
	openedBy: 'user' | 'agent' | 'system';
	/** Decision of the first entry. */
	openDecision: PositionDecision;
	/** Decision of the final exit. */
	closeDecision?: PositionDecision;
	/** Only when status === 'closed'. */
	rating?: PositionRating;
	/** The user asked the team to watch this position (Phase 5). */
	teamWatch?: boolean;
	/** Phase 5. */
	aiCloseReview?: AiCloseComment[];
	/** Imported from schema v1. */
	migrated?: boolean;
}

/** Paper USDC deposit or withdrawal. */
export interface CashMovement {
	id: string;
	type: 'deposit' | 'withdraw';
	/** 0 < amount ≤ 10,000 */
	amountUsdc: number;
	balanceAfter: number;
	note?: string;
	timestamp: number;
}

export interface OpenOrder {
	id: string;
	mint: string;
	side: OrderSide;
	triggerPrice: number;
	tokenAmount: number;
	usdcValue: number;
	createdAt: number;
	slippagePct: number;
	symbol: string;
	decision?: PositionDecision;
}

/** Placed / cancelled limit orders (fills live on positions). */
export interface OrderEvent {
	id: string;
	orderId: string;
	mint: string;
	side: OrderSide;
	type: 'placed' | 'cancelled';
	usdcValue: number;
	timestamp: number;
}

export interface EquityPoint {
	t: number;
	equity: number;
	performance: number;
}

export interface TradingStateV2 {
	schemaVersion: 2;
	usdcBalance: number;
	positions: Position[];
	openOrders: OpenOrder[];
	cashMoves: CashMovement[];
	orderEvents: OrderEvent[];
	equityHistory: EquityPoint[];
	/** Mint addresses (the watchlist). */
	favorites: string[];
	/** Replaces selectedSymbol. */
	selectedMint: string;
	timeframe: Timeframe;
}

export type PriceMap = Map<string, number> | Record<string, number>;

export type TradingErrorCode =
	| 'INVALID_AMOUNT'
	| 'INVALID_PRICE'
	| 'INVALID_ORDER'
	| 'INVALID_RATING'
	| 'INVALID_COMMENT'
	| 'INVALID_CASH_AMOUNT'
	| 'CASH_LIMIT_EXCEEDED'
	| 'INSUFFICIENT_USDC'
	| 'INSUFFICIENT_TOKEN'
	| 'POSITION_NOT_FOUND'
	| 'POSITION_NOT_OPEN'
	| 'POSITION_NOT_CLOSED'
	| 'ORDER_NOT_FOUND'
	| 'ORDER_NOT_FILLABLE';

export interface TradingError {
	ok: false;
	code: TradingErrorCode;
	message: string;
}

/** A fill flattened with its position identity (the derived trade history view). */
export interface DerivedTrade {
	id: string;
	positionId: string;
	mint: string;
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
	actor: 'user' | 'agent' | 'system';
	decision: PositionDecision;
}

/** A combined transaction row for the dashboard (Phase 3). */
export type DerivedTransaction =
	| ({ kind: 'fill' } & DerivedTrade)
	| {
			kind: 'order';
			id: string;
			timestamp: number;
			orderId: string;
			mint: string;
			side: OrderSide;
			type: 'placed' | 'cancelled';
			usdcValue: number;
	  }
	| ({
			kind: 'cash';
	  } & CashMovement);
