import type { AgentId, AgentPlaybookRule, AgentPlaybookVersion } from './types.ts';

export interface InitialPlaybookOptions {
	minConfidence?: number;
	maxPositionPct?: number;
	maxConcurrentPositions?: number;
	maxDailyLossPct?: number;
	maxSlippagePct?: number;
	createdAt?: number;
}

export const INITIAL_PLAYBOOK_VERSION = 1;

/**
 * Initial AI Trading Team playbook (version 1), derived from the five trading agents' roles.
 * Risk preferences live in these rules, not in hard-coded settings, so the Coach and the
 * user can edit them. Rules marked "code" are also enforced deterministically.
 */
export function createInitialPlaybook(options: InitialPlaybookOptions = {}): AgentPlaybookVersion {
	const minConfidence = Math.round(Number(options.minConfidence ?? 70));
	const maxPositionPct = Number(options.maxPositionPct ?? 10);
	const maxConcurrentPositions = Math.max(1, Math.round(Number(options.maxConcurrentPositions ?? 5)));
	const maxDailyLossPct = Number(options.maxDailyLossPct ?? 5);
	const maxSlippagePct = Number(options.maxSlippagePct ?? 1);
	const newTokenPct = Math.min(3, maxPositionPct);

	const rules: AgentPlaybookRule[] = [
		// Supervisor
		{
			targetAgent: 'supervisor',
			rule: 'Survival of the account comes first: when in doubt, reject the trade.'
		},
		{
			targetAgent: 'supervisor',
			rule: `Accept a signal only when its confidence is at least ${minConfidence} out of 100, it has a clear entry, a defined maximum loss and a reason you can state in one sentence.`
		},
		{
			targetAgent: 'supervisor',
			rule: 'Never increase risk to recover a loss; after a losing day lower the active capital instead of raising it, and never trade to win a loss back.'
		},
		{
			targetAgent: 'supervisor',
			rule: `Hold at most ${maxConcurrentPositions} positions at the same time.`
		},
		{
			targetAgent: 'supervisor',
			rule: `Risk at most ${maxPositionPct}% of equity in an established token and at most ${newTokenPct}% in a new token from the Hunter; a new token without a technical review gets the smallest position of all.`
		},
		{
			targetAgent: 'supervisor',
			rule: `Stop opening new positions for the rest of the day once the day's loss reaches ${maxDailyLossPct}% of equity; exits and reviews continue.`
		},
		{
			targetAgent: 'supervisor',
			rule: 'Use the active capital according to the market regime: all of it in risk-on, about 60% in neutral and about 25% in risk-off; in risk-off open no new tokens.'
		},
		{
			targetAgent: 'supervisor',
			rule: 'Treat a missing step as a reason to reject, not as an invitation to guess; when an agent keeps producing poor signals, pause it and record why.'
		},
		// Hunter
		{
			targetAgent: 'hunter',
			rule: 'Signal only tokens that passed all three hard filters (code: holders, liquidity, developer wallet); never argue around a failed filter.'
		},
		{
			targetAgent: 'hunter',
			rule: 'Prefer tokens with rising volume, a healthy volume-to-market-cap ratio and a growing number of holders.'
		},
		{
			targetAgent: 'hunter',
			rule: 'Do not chase: a token that has already moved sharply is a late entry, not an opportunity.'
		},
		{
			targetAgent: 'hunter',
			rule: 'Name the source of every signal (pump.fun, Raydium, Jupiter or a whale wallet) and the data behind it.'
		},
		{
			targetAgent: 'hunter',
			rule: 'Send only the best few candidates of each scan to the Researcher.'
		},
		{
			targetAgent: 'hunter',
			rule: 'A token bought by a tracked whale is a lead, not a recommendation; it gets the same checks as any other.'
		},
		{
			targetAgent: 'hunter',
			rule: 'Report what could not be verified as not verified.'
		},
		{
			targetAgent: 'hunter',
			rule: 'Do not signal the same token again within 60 minutes unless new information changes the picture.'
		},
		// Researcher
		{
			targetAgent: 'researcher',
			rule: 'A doxxed team with real, active social accounts is a positive sign; empty or copied profiles are a red flag.'
		},
		{
			targetAgent: 'researcher',
			rule: 'Separate facts from rumors and name the source of every claim.'
		},
		{
			targetAgent: 'researcher',
			rule: 'Look for hacks, rugs, exploits and delistings before anything else.'
		},
		{
			targetAgent: 'researcher',
			rule: 'Follow the current market narrative; a token that fits it needs less explanation than one that does not.'
		},
		{
			targetAgent: 'researcher',
			rule: 'A new token with no social presence and no news is unknown, and unknown is not good enough for a new token.'
		},
		{
			targetAgent: 'researcher',
			rule: 'Send bad news about a held token to the Supervisor at once; do not wait for a scheduled review.'
		},
		{
			targetAgent: 'researcher',
			rule: 'Hand a token to the Analyst only when the information would make you consider buying it.'
		},
		{
			targetAgent: 'researcher',
			rule: 'Never invent a verdict; when a source is unavailable, say which check could not be made.'
		},
		// Analyst
		{
			targetAgent: 'analyst',
			rule: 'Use only price, volume and indicator data; news and rumors are not reasons to buy.'
		},
		{
			targetAgent: 'analyst',
			rule: 'Confirm a setup on at least two timeframes before signaling it.'
		},
		{
			targetAgent: 'analyst',
			rule: 'Define the entry zone, the invalidation level and the take-profit steps before the trade, not after it.'
		},
		{
			targetAgent: 'analyst',
			rule: 'Prefer setups where price holds above VWAP on rising volume and RSI is not overbought.'
		},
		{
			targetAgent: 'analyst',
			rule: 'Wait for a pullback when price has already moved far from the entry zone; skipping a trade is acceptable.'
		},
		{
			targetAgent: 'analyst',
			rule: 'Never signal on simulated candles; say so when real candles are missing.'
		},
		{
			targetAgent: 'analyst',
			rule: 'Treat take-profit steps as a plan, not a promise: at each level, judge whether the trend still supports holding.'
		},
		{
			targetAgent: 'analyst',
			rule: 'A token without a clear setup is wait, and wait is a complete answer.'
		},
		// Advocate
		{
			targetAgent: 'advocate',
			rule: 'Assume every trade loses until the data proves otherwise; list the reasons not to trade first.'
		},
		{
			targetAgent: 'advocate',
			rule: `Object when the expected costs (slippage, fees, MEV exposure) are large compared with the expected profit, and when entering would need more than ${maxSlippagePct}% slippage.`
		},
		{
			targetAgent: 'advocate',
			rule: 'Object to any trade that adds to a position that is already down more than 5%, or that re-enters a token within 120 minutes of a losing close.'
		},
		{
			targetAgent: 'advocate',
			rule: 'Check how this token behaved in earlier positions; a repeated pattern is a warning.'
		},
		{
			targetAgent: 'advocate',
			rule: 'Place the virtual stop-loss where the setup is invalidated, not at a round number.'
		},
		{
			targetAgent: 'advocate',
			rule: 'After two team losses in a row, insist on the one-hour pause.'
		},
		{
			targetAgent: 'advocate',
			rule: 'Prefer missing a profitable trade over taking one with a hidden risk.'
		},
		{
			targetAgent: 'advocate',
			rule: 'State objections plainly, with their severity; do not soften them to be agreeable.'
		}
	];

	return {
		version: INITIAL_PLAYBOOK_VERSION,
		createdAt: options.createdAt ?? Date.now(),
		note: 'Initial AI Trading Team playbook (version 1) — derived from the five trading agents’ roles. Editable; revised by the Coach only when the user runs an introspection.',
		rules
	};
}

export const TRADING_AGENT_IDS: AgentId[] = ['supervisor', 'hunter', 'researcher', 'analyst', 'advocate'];
export const ALL_AGENT_IDS: AgentId[] = [...TRADING_AGENT_IDS, 'coach'];
