import type { AgentPlaybookRule, MarketRegime } from '#lib/agent/types.ts';
import type { IndicatorSnapshot } from '#lib/trading/indicators.ts';
import type { FilteredTokenCandidate } from '../newTokens.ts';
import type { MarketSnapshot } from '../marketContext.ts';
import type {
	AdvocateOutput,
	AnalystOutput,
	AnalystPlanOutput,
	HunterOutput,
	ResearchOutput,
	SupervisorEmergencyOutput,
	SupervisorEntryOutput,
	SupervisorMarketOutput,
	SupervisorPauseOutput,
	SupervisorReviewOutput
} from './schemas.ts';

export interface PlaybookNumbers {
	minConfidence: number;
	maxPositionPct: number;
	newTokenPct: number;
	maxConcurrentPositions: number;
	maxDailyLossPct: number;
	maxSlippagePct: number;
}

/** Reads the numeric guidance from the active playbook rules (used by simulation and prompts). */
export function parsePlaybookNumbers(rules: string[]): PlaybookNumbers {
	const text = rules.join('\n');
	const confidence = /confidence is at least (\d+(?:\.\d+)?)/i.exec(text);
	const sizes =
		/at most (\d+(?:\.\d+)?)% of equity in an established token and at most (\d+(?:\.\d+)?)% in a new token/i.exec(
			text
		);
	const positions = /at most (\d+) positions/i.exec(text);
	const dailyLoss = /loss reaches (\d+(?:\.\d+)?)%/i.exec(text);
	const slippage = /more than (\d+(?:\.\d+)?)% slippage/i.exec(text);
	return {
		minConfidence: confidence ? Number(confidence[1]) : 70,
		maxPositionPct: sizes ? Number(sizes[1]) : 10,
		newTokenPct: sizes ? Number(sizes[2]) : 3,
		maxConcurrentPositions: positions ? Math.round(Number(positions[1])) : 5,
		maxDailyLossPct: dailyLoss ? Number(dailyLoss[1]) : 5,
		maxSlippagePct: slippage ? Number(slippage[1]) : 1
	};
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function round(value: number, digits = 2): number {
	return Number(value.toFixed(digits));
}

export interface HunterSimInput {
	candidates: FilteredTokenCandidate[];
	maxSignals: number;
}

export function simulateHunter(input: HunterSimInput): HunterOutput {
	const maxSignals = Math.max(1, Math.round(input.maxSignals));
	const scored = input.candidates.map((candidate) => {
		const volumeLiquidity = candidate.volume24hUsd / Math.max(candidate.liquidityUsd, 1);
		const socialBonus =
			(candidate.socials?.twitter ? 4 : 0) +
			(candidate.socials?.telegram ? 3 : 0) +
			(candidate.socials?.website ? 3 : 0);
		const whaleBonus = candidate.whale ? 6 : 0;
		const agePenalty = candidate.ageMinutes !== undefined && candidate.ageMinutes < 15 ? 5 : 0;
		const score = Math.round(
			clamp(58 + Math.min(18, volumeLiquidity * 2.5) + socialBonus + whaleBonus - agePenalty, 35, 95)
		);
		const catalystParts = [
			`Liquidity $${Math.round(candidate.liquidityUsd).toLocaleString('en-US')}`,
			candidate.volume24hUsd > 0
				? `24h volume $${Math.round(candidate.volume24hUsd).toLocaleString('en-US')} (${volumeLiquidity.toFixed(2)}x liquidity)`
				: 'No 24h volume reported yet'
		];
		if (candidate.whale) {
			catalystParts.push(
				`Tracked whale ${candidate.whale.label} bought $${Math.round(candidate.whale.usdValue).toLocaleString('en-US')}`
			);
		}
		if (candidate.source === 'pump.fun') catalystParts.push(candidate.bondingCurve ? 'On the pump.fun bonding curve' : 'Graduated pump.fun token');
		const risks: string[] = [];
		if (candidate.ageMinutes !== undefined && candidate.ageMinutes < 60) risks.push(`Very young token (${candidate.ageMinutes} min old)`);
		if (!candidate.socials?.twitter && !candidate.socials?.telegram && !candidate.socials?.website) {
			risks.push('No social presence found');
		}
		if (volumeLiquidity > 20) risks.push('Unusually high volume relative to liquidity');
		if (candidate.bondingCurve) risks.push('Bonding-curve token without a graduated pool');
		if (risks.length === 0) risks.push('Normal new-token volatility');
		return {
			mint: candidate.mint,
			symbol: candidate.symbol.toUpperCase(),
			score,
			summary: `${candidate.symbol} scored ${score}/100 from the ${candidate.source} scan: ${catalystParts[0]}.`,
			catalyst: catalystParts.join('; ').slice(0, 380),
			riskNote: risks.join('; ').slice(0, 380)
		};
	});
	scored.sort((a, b) => b.score - a.score);
	return { signals: scored.slice(0, maxSignals) };
}

export function simulateResearcher(input: {
	candidate: { mint: string; symbol: string; name: string; creator?: string; socials?: { twitter?: string; telegram?: string; website?: string }; description?: string };
	search: { available: boolean; results: Array<{ title: string; url: string; snippet: string }> };
	news: Array<{ title: string; link: string; source: string; summary: string }>;
	badNews?: Array<{ title: string; link: string; source: string }>;
}): ResearchOutput {
	const { candidate } = input;
	const socials = [candidate.socials?.twitter, candidate.socials?.telegram, candidate.socials?.website].filter(Boolean);
	const positives: string[] = [];
	const redFlags: string[] = [];
	const sources: string[] = [];
	const checksUnavailable: string[] = [];
	if (socials.length > 0) positives.push(`${socials.length} social or website link${socials.length === 1 ? '' : 's'} on the token profile`);
	if (candidate.creator) positives.push(`Creator wallet is public (${candidate.creator.slice(0, 8)}...)`);
	if (candidate.description) positives.push('Token has a project description');
	if (candidate.socials?.twitter) sources.push(candidate.socials.twitter);
	if (candidate.socials?.website) sources.push(candidate.socials.website);
	if (!input.search.available) checksUnavailable.push('web search');
	for (const item of input.badNews ?? []) {
		redFlags.push(`Bad news: ${item.title}`);
		if (item.link) sources.push(item.link);
	}
	for (const item of input.search.results) {
		if (/hack|rug|scam|exploit|ponzi|fake/i.test(`${item.title} ${item.snippet}`)) {
			redFlags.push(`Search result mentions a risk: ${item.title}`);
		}
		if (item.url) sources.push(item.url);
	}
	for (const item of input.news.slice(0, 5)) {
		if (item.link) sources.push(item.link);
	}
	const topSources = [...new Set(sources)].slice(0, 6);
	let verdict: ResearchOutput['verdict'];
	if ((input.badNews ?? []).length > 0) {
		verdict = 'danger';
	} else if (redFlags.length > 0) {
		verdict = 'suspicious';
	} else if (socials.length > 0) {
		verdict = 'legit';
	} else {
		verdict = 'unknown';
	}
	const doxxed = Boolean(candidate.creator && socials.length >= 2);
	const summary =
		verdict === 'legit'
			? `${candidate.symbol} has ${socials.length} verified profile link${socials.length === 1 ? '' : 's'} and no red flags in the available sources.${checksUnavailable.length ? ` Unavailable: ${checksUnavailable.join(', ')}.` : ''}`
			: verdict === 'danger'
				? `${candidate.symbol} has dangerous news or risk flags: ${redFlags[0] ?? 'risk signal found'}.`
				: verdict === 'suspicious'
					? `${candidate.symbol} has red flags: ${redFlags.join('; ')}.`
					: `${candidate.symbol} has no social presence or news; unknown is not good enough for a new token.`;
	return {
		verdict,
		doxxed,
		narrativeFit: positives.length > 0 ? 'neutral' : 'unrelated',
		summary,
		positives: [...new Set(positives)].slice(0, 6),
		redFlags: [...new Set(redFlags)].slice(0, 6),
		sources: topSources,
		checksUnavailable
	};
}

export interface AnalystSimInput {
	symbol: string;
	price: number;
	timeframes: Array<{ timeframe: string; indicators: IndicatorSnapshot }>;
}

function timeframeLooksConstructive(indicator: IndicatorSnapshot): boolean {
	const aboveVwap = indicator.vwap !== null ? indicator.latestClose >= indicator.vwap * 0.999 : false;
	const risingMa = indicator.sma7 !== null && indicator.sma25 !== null ? indicator.sma7 >= indicator.sma25 : true;
	const rsiOk = indicator.rsi14 === null || indicator.rsi14 <= 75;
	return aboveVwap && risingMa && rsiOk;
}

export function simulateAnalyst(input: AnalystSimInput): AnalystOutput {
	const price = input.price > 0 ? input.price : (input.timeframes[0]?.indicators.latestClose ?? 0);
	let constructive = 0;
	const notes = input.timeframes.map(({ timeframe, indicators }) => {
		const good = timeframeLooksConstructive(indicators);
		if (good) constructive += 1;
		const parts = [
			`Close ${round(indicators.latestClose, 6)}`,
			indicators.vwap !== null ? `${indicators.latestClose >= indicators.vwap ? 'above' : 'below'} VWAP ${round(indicators.vwap, 6)}` : 'VWAP n/a',
			indicators.rsi14 !== null ? `RSI ${indicators.rsi14.toFixed(1)}` : 'RSI n/a',
			indicators.sma7 !== null && indicators.sma25 !== null ? `MA7 ${indicators.sma7 >= indicators.sma25 ? 'above' : 'below'} MA25` : 'MAs n/a'
		];
		return { timeframe, note: parts.join(', ') + (good ? ' — constructive.' : ' — no confirmation.') };
	});
	const primaryRsi = input.timeframes[0]?.indicators.rsi14 ?? null;
	const primaryChange = input.timeframes[0]?.indicators.changePct ?? 0;
	const overbought = primaryRsi !== null && primaryRsi > 80;
	const verdict: AnalystOutput['verdict'] =
		constructive >= Math.min(2, Math.max(1, input.timeframes.length)) && !overbought
			? 'buy'
			: overbought || (constructive === 0 && primaryChange < -3)
				? 'avoid'
				: 'wait';
	const confidence = verdict === 'buy' ? clamp(68 + constructive * 6 - (overbought ? 15 : 0), 55, 90) : 45;
	const stopLossPct = 6;
	const entryLow = price * 0.99;
	const entryHigh = price * 1.01;
	const steps =
		verdict === 'buy'
			? [
					{ price: round(price * 1.08, 8), closePct: 30 },
					{ price: round(price * 1.16, 8), closePct: 40 },
					{ price: round(price * 1.30, 8), closePct: 30 }
				]
			: [];
	return {
		verdict,
		confidence: Math.round(confidence),
		summary:
			verdict === 'buy'
				? `${input.symbol} shows a constructive setup on ${constructive} of ${input.timeframes.length} timeframes with RSI in a healthy range and price holding above VWAP.`
				: verdict === 'avoid'
					? `${input.symbol} is overbought or breaking down; avoid chasing.`
					: `${input.symbol} has no confirmed setup on at least two timeframes; wait.`,
		timeframes: notes,
		entryZone: verdict === 'buy' ? { low: round(entryLow, 8), high: round(entryHigh, 8) } : null,
		invalidationPrice: verdict === 'buy' ? round(price * (1 - stopLossPct / 100), 8) : null,
		stopLossPct: verdict === 'buy' ? stopLossPct : null,
		takeProfitSteps: steps,
		keyPoints: [
			`${constructive}/${input.timeframes.length} timeframes constructive`,
			primaryRsi !== null ? `RSI(14) ${primaryRsi.toFixed(1)}` : 'RSI unavailable',
			`24h/period change ${primaryChange.toFixed(2)}%`
		]
	};
}

export function simulateAnalystPlan(input: { price: number; symbol: string }): AnalystPlanOutput {
	const price = input.price;
	return {
		summary: `Multi-step take-profit plan for ${input.symbol} above the current price of ${round(price, 8)}.`,
		takeProfitSteps: [
			{ price: round(price * 1.08, 8), closePct: 30 },
			{ price: round(price * 1.16, 8), closePct: 40 },
			{ price: round(price * 1.30, 8), closePct: 30 }
		]
	};
}

export interface AdvocateSimInput {
	symbol: string;
	mint: string;
	price: number;
	liquidityUsd: number;
	orderSizeUsd: number;
	openPosition?: { avgEntry: number; realizedPnlUsd: number; status: string };
	recentClosedSameToken?: Array<{ closedAt: number | null; realizedPnlUsd: number }>;
	lossStreak: number;
	now: number;
	maxSlippagePct?: number;
}

export function simulateAdvocate(input: AdvocateSimInput): AdvocateOutput {
	const objections: AdvocateOutput['objections'] = [];
	let averagingDown = false;
	let historyPattern = 'No earlier position in this token.';
	const recentLoss = (input.recentClosedSameToken ?? []).find(
		(item) => item.realizedPnlUsd < 0 && item.closedAt && input.now - item.closedAt <= 120 * 60_000
	);
	if (recentLoss) {
		objections.push({ severity: 'high', point: 'This token was closed at a loss less than 120 minutes ago; re-entry is a revenge-trade pattern.' });
		historyPattern = 'A losing position in this token closed less than 120 minutes ago. That is a warning against re-entry.';
	}
	if (input.openPosition && input.openPosition.avgEntry > 0 && input.price < input.openPosition.avgEntry * 0.95) {
		averagingDown = true;
		objections.push({ severity: 'high', point: 'Adding to a position that is already down more than 5% is averaging down.' });
	}
	const liquidityRatio = input.orderSizeUsd > 0 ? input.liquidityUsd / Math.max(input.orderSizeUsd, 1) : 100;
	const slippagePct =
		input.liquidityUsd > 0 ? clamp((input.orderSizeUsd / input.liquidityUsd) * 100 * 0.4, 0.1, 25) : 5;
	const mevRisk = input.liquidityUsd >= 100_000 ? 'low' : input.liquidityUsd >= 20_000 ? 'medium' : 'high';
	const feeUsd = round(input.orderSizeUsd * 0.001 + 0.05, 2);
	if (slippagePct > (input.maxSlippagePct ?? 1)) {
		objections.push({
			severity: slippagePct > 3 ? 'high' : 'medium',
			point: `Estimated slippage of ${slippagePct.toFixed(2)}% is above the ${(input.maxSlippagePct ?? 1).toFixed(2)}% playbook limit.`
		});
	}
	if (input.liquidityUsd < 20_000) {
		objections.push({ severity: 'high', point: 'Pool liquidity is thin, so exiting could be hard.' });
	} else if (liquidityRatio < 10) {
		objections.push({ severity: 'medium', point: 'The order is large compared with the pool size (MEV exposure).' });
	}
	const pauseRequested = input.lossStreak >= 2;
	if (pauseRequested) {
		objections.push({ severity: 'high', point: 'Two team-closed positions in a row ended at a loss: request the one-hour pause.' });
	}
	const retest = (recentLoss ? 1 : 0) + (input.openPosition && input.openPosition.status === 'closed' ? 1 : 0);
	if (retest === 0 && historyPattern === 'No earlier position in this token.' && input.recentClosedSameToken?.length) {
		historyPattern = `Earlier positions in this token: ${input.recentClosedSameToken.length} (no recent loss).`;
	}
	const highCount = objections.filter((item) => item.severity === 'high').length;
	const verdict: AdvocateOutput['verdict'] =
		highCount > 0 ? 'strong_objection' : objections.length > 0 ? 'object' : 'no_objection';
	const stopLossPct = 6;
	return {
		verdict,
		summary:
			verdict === 'no_objection'
				? `${input.symbol}: no strong objection; liquidity $${Math.round(input.liquidityUsd).toLocaleString('en-US')} and estimated slippage ${slippagePct.toFixed(2)}% look acceptable.`
				: `${input.symbol} has ${objections.length} objection${objections.length === 1 ? '' : 's'}: ${objections[0]?.point ?? 'risk found'}`,
		objections: objections.slice(0, 6),
		costEstimate: { slippagePct: round(slippagePct, 2), feeUsd, mevRisk },
		averagingDown,
		historyPattern,
		stopLossPct,
		pauseRequested,
		keyPoints: [
			`Estimated slippage ${slippagePct.toFixed(2)}% · fees ~$${feeUsd}`,
			`MEV exposure: ${mevRisk}`,
			pauseRequested ? 'Loss streak: one-hour pause requested' : `Loss streak: ${input.lossStreak}`
		]
	};
}

export interface SupervisorEntrySimInput {
	origin: 'hunter' | 'whale' | 'researcher' | 'analyst';
	hunterScore?: number;
	researchVerdict?: string;
	analystVerdict?: string;
	analyst?: AnalystOutput | null;
	advocate?: AdvocateOutput | null;
	technicalReview: boolean;
	price: number;
	openPositions: number;
	dailyPnlPct: number;
	rules: string[];
}

export function simulateSupervisorEntry(input: SupervisorEntrySimInput): SupervisorEntryOutput {
	const numbers = parsePlaybookNumbers(input.rules);
	let confidence = 60;
	if (input.hunterScore !== undefined) confidence = input.hunterScore - 10;
	if (input.researchVerdict === 'legit') confidence += 12;
	if (input.analystVerdict === 'buy' && input.analyst) confidence = Math.max(confidence, input.analyst.confidence);
	if (input.advocate) {
		if (input.advocate.verdict === 'no_objection') confidence += 6;
		else if (input.advocate.verdict === 'object') confidence -= 10;
		else confidence -= 30;
	}
	confidence = Math.round(clamp(confidence, 0, 100));
	const reject = (reasoning: string, alloc?: number): SupervisorEntryOutput => ({
		action: 'REJECT',
		confidence,
		...(alloc !== undefined ? { allocationPct: alloc } : {}),
		reasoning,
		takeProfitSteps: [],
		stopLossPrice: null
	});
	if (input.advocate?.verdict === 'strong_objection') {
		return reject(`Rejected: the Advocate raised a strong objection (${input.advocate.objections[0]?.point ?? 'hidden risk'}). Survival of the account comes first.`);
	}
	if (input.openPositions >= numbers.maxConcurrentPositions) {
		return reject(`Rejected: the playbook allows at most ${numbers.maxConcurrentPositions} open positions.`);
	}
	if (input.dailyPnlPct <= -numbers.maxDailyLossPct) {
		return reject(`Rejected: the day's loss has reached the ${numbers.maxDailyLossPct}% limit; no new positions today.`);
	}
	if (confidence < numbers.minConfidence) {
		return reject(`Rejected: confidence ${confidence} is below the playbook's minimum of ${numbers.minConfidence}.`);
	}
	const isNewToken = input.origin === 'hunter' || input.origin === 'whale';
	let allocationPct: number;
	if (isNewToken) {
		allocationPct = input.technicalReview ? numbers.newTokenPct : Math.min(numbers.newTokenPct, Math.max(0.5, numbers.newTokenPct / 2));
	} else {
		allocationPct = numbers.maxPositionPct;
	}
	allocationPct = round(allocationPct, 2);
	const stopLossPct = input.advocate?.stopLossPct ?? input.analyst?.stopLossPct ?? 6;
	const takeProfitSteps = input.analyst?.takeProfitSteps ?? [];
	const stopLossPrice = round(input.price * (1 - stopLossPct / 100), 8);
	const parts = [
		`Accepted ${input.origin} signal for ${input.origin === 'hunter' || input.origin === 'whale' ? 'a new token' : 'an established token'} at ${allocationPct}% of equity.`,
		input.technicalReview ? 'Technical setup confirmed by the Analyst.' : 'No technical review (Analyst stage skipped); smallest position size per the playbook.',
		input.researchVerdict ? `Research verdict: ${input.researchVerdict}.` : ''
	].filter(Boolean);
	return {
		action: 'BUY',
		confidence,
		allocationPct,
		reasoning: parts.join(' '),
		takeProfitSteps,
		stopLossPrice
	};
}

export function simulateSupervisorReview(input: {
	trigger: 'take-profit' | 'stop-loss' | 'bad-news' | 'manual-close';
	stepClosePct?: number;
	hasBadNews?: boolean;
}): SupervisorReviewOutput {
	if (input.trigger === 'bad-news' || input.hasBadNews) {
		return {
			action: 'SELL',
			confidence: 88,
			closePct: 100,
			reasoning: 'Bad news found on a watched position: exit immediately to protect the account.',
			trailTakeProfitSteps: [],
			newStopLossPrice: null
		};
	}
	if (input.trigger === 'take-profit') {
		const closePct = clamp(Number(input.stepClosePct ?? 30), 1, 99);
		return {
			action: 'PARTIAL_CLOSE',
			confidence: 78,
			closePct,
			reasoning: `The take-profit level was reached with no bad news or objection; close ${closePct}% and let the rest run.`,
			trailTakeProfitSteps: [],
			newStopLossPrice: null
		};
	}
	if (input.trigger === 'stop-loss') {
		return {
			action: 'HOLD',
			confidence: 55,
			reasoning: 'The virtual stop-loss level was reached. No confirmed bad news was found, so this is a discussion, not an automatic sale; hold for now and let the user or a later review decide.',
			trailTakeProfitSteps: [],
			newStopLossPrice: null
		};
	}
	return {
		action: 'HOLD',
		confidence: 60,
		reasoning: 'The position was reviewed on request; the trend does not justify a change right now.',
		trailTakeProfitSteps: [],
		newStopLossPrice: null
	};
}

export function simulateSupervisorEmergency(input: {
	symbol: string;
	headline?: string;
}): SupervisorEmergencyOutput {
	return {
		action: 'SELL',
		confidence: 90,
		closePct: 100,
		reasoning: `Emergency exit for ${input.symbol}: the Researcher reported bad news${input.headline ? ` (${input.headline})` : ''}. Close the watched position immediately.`
	};
}

export function simulateSupervisorMarket(input: {
	snapshot: MarketSnapshot;
	rules: string[];
	supervisorMarketMinutes: number;
}): SupervisorMarketOutput {
	const regime: MarketRegime = input.snapshot.suggestedRegime;
	const activeCapitalPct = regime === 'risk-on' ? 100 : regime === 'neutral' ? 60 : 25;
	const pauseAgents: SupervisorMarketOutput['pauseAgents'] =
		regime === 'risk-off'
			? [
					{
						agent: 'hunter',
						reason: 'Market regime is risk-off: no new tokens while the market is falling or volatile.',
						untilMinutes: Math.max(30, Math.round(input.supervisorMarketMinutes))
					}
				]
			: [];
	return {
		regime,
		activeCapitalPct,
		summary: `${input.snapshot.summary} Regime set to ${regime}; active capital ${activeCapitalPct}%.${regime === 'risk-off' ? ' No new tokens while risk-off.' : ''}`,
		pauseAgents
	};
}

export function simulateSupervisorPause(input: { lossStreak: number; alreadyPaused: boolean }): SupervisorPauseOutput {
	if (input.lossStreak >= 2 && !input.alreadyPaused) {
		return {
			action: 'PAUSE',
			pauseMinutes: 60,
			reasoning: `Two team-closed positions lost in a row (current streak: ${input.lossStreak}). Pause new entries for 60 minutes to avoid revenge trading; exits and reviews continue.`
		};
	}
	return {
		action: 'NO_PAUSE',
		pauseMinutes: 0,
		reasoning: input.alreadyPaused
			? 'A pause is already active.'
			: `The loss streak is ${input.lossStreak}; no pause is needed.`
	};
}

export function proposalOriginLabel(origin: string): string {
	switch (origin) {
		case 'hunter':
			return 'Hunter (new token)';
		case 'whale':
			return 'Hunter (whale lead)';
		case 'researcher':
			return 'Researcher (established token)';
		case 'analyst':
			return 'Analyst (established token)';
		default:
			return origin;
	}
}

export function playbookRulesForAgent(rules: AgentPlaybookRule[], agent: string): string[] {
	return rules.filter((rule) => rule.targetAgent === agent).map((rule) => rule.rule);
}
