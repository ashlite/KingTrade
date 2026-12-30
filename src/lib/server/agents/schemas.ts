import { ALL_AGENT_IDS } from '#lib/agent/defaults.ts';
import type { AgentId, MarketRegime } from '#lib/agent/types.ts';

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export interface HunterSignalOutput {
	mint: string;
	symbol: string;
	score: number;
	summary: string;
	catalyst: string;
	riskNote: string;
}

export interface HunterOutput {
	signals: HunterSignalOutput[];
}

export type ResearchVerdict = 'legit' | 'suspicious' | 'unknown' | 'danger';

export interface ResearchOutput {
	verdict: ResearchVerdict;
	doxxed: boolean;
	narrativeFit: 'fits' | 'neutral' | 'unrelated';
	summary: string;
	positives: string[];
	redFlags: string[];
	sources: string[];
	checksUnavailable: string[];
}

export interface AnalystTimeframeNote {
	timeframe: string;
	note: string;
}

export interface TakeProfitStep {
	price: number;
	closePct: number;
}

export type AnalystVerdict = 'buy' | 'wait' | 'avoid';

export interface AnalystOutput {
	verdict: AnalystVerdict;
	confidence: number;
	summary: string;
	timeframes: AnalystTimeframeNote[];
	entryZone: { low: number; high: number } | null;
	invalidationPrice: number | null;
	stopLossPct: number | null;
	takeProfitSteps: TakeProfitStep[];
	keyPoints: string[];
}

export interface AnalystPlanOutput {
	summary: string;
	takeProfitSteps: TakeProfitStep[];
}

export interface AdvocateObjection {
	severity: 'low' | 'medium' | 'high';
	point: string;
}

export type AdvocateVerdict = 'object' | 'no_objection' | 'strong_objection';

export interface AdvocateOutput {
	verdict: AdvocateVerdict;
	summary: string;
	objections: AdvocateObjection[];
	costEstimate: { slippagePct: number; feeUsd: number; mevRisk: string };
	averagingDown: boolean;
	historyPattern: string;
	stopLossPct: number;
	pauseRequested: boolean;
	keyPoints: string[];
}

export interface SupervisorEntryOutput {
	action: 'BUY' | 'REJECT';
	confidence: number;
	allocationPct?: number;
	reasoning: string;
	takeProfitSteps: TakeProfitStep[];
	stopLossPrice: number | null;
}

export interface SupervisorReviewOutput {
	action: 'PARTIAL_CLOSE' | 'SELL' | 'HOLD';
	confidence: number;
	closePct?: number;
	reasoning: string;
	trailTakeProfitSteps: TakeProfitStep[];
	newStopLossPrice: number | null;
}

export interface SupervisorEmergencyOutput {
	action: 'SELL' | 'HOLD';
	confidence: number;
	closePct?: number;
	reasoning: string;
}

export interface SupervisorMarketOutput {
	regime: MarketRegime;
	activeCapitalPct: number;
	summary: string;
	pauseAgents: Array<{ agent: AgentId; reason: string; untilMinutes: number | null }>;
}

export interface SupervisorPauseOutput {
	action: 'PAUSE' | 'NO_PAUSE';
	pauseMinutes: number;
	reasoning: string;
}

export interface CoachCalibration {
	agent: AgentId;
	label: string;
	note: string;
}

export interface CoachRatingInsight {
	positionId: string;
	stars: number;
	comment: string;
	note: string;
}

export interface CoachPlaybookUpdate {
	targetAgent: AgentId;
	rule: string;
}

export interface CoachOutput {
	summary: string;
	agentCalibration: CoachCalibration[];
	ratingInsights: CoachRatingInsight[];
	playbookUpdates: CoachPlaybookUpdate[];
}

export interface StopPlanOutput {
	stopLossPct: number;
	summary: string;
}

export interface CloseCommentOutput {
	comment: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown, max = 1200): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	if (!trimmed) return null;
	return trimmed.slice(0, max);
}

function finiteNumber(value: unknown): number | null {
	const parsed = typeof value === 'number' ? value : Number(value);
	return typeof value !== 'boolean' && Number.isFinite(parsed) ? parsed : null;
}

function numberInRange(value: unknown, min: number, max: number): number | null {
	const parsed = finiteNumber(value);
	if (parsed === null || parsed < min || parsed > max) return null;
	return parsed;
}

function textArray(value: unknown, maxItems = 8, maxLen = 300): string[] | null {
	if (!Array.isArray(value)) return null;
	const items: string[] = [];
	for (const entry of value) {
		const clean = text(entry, maxLen);
		if (!clean) return null;
		items.push(clean);
		if (items.length > maxItems) return null;
	}
	return items;
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: string[]): boolean {
	return Object.keys(obj).every((key) => allowed.includes(key));
}

function validateTakeProfitSteps(value: unknown, allowEmpty = true): TakeProfitStep[] | string {
	if (value === undefined && allowEmpty) return [];
	if (!Array.isArray(value)) return 'takeProfitSteps must be an array';
	if (value.length > 4) return 'takeProfitSteps cannot have more than 4 steps';
	if (!allowEmpty && value.length === 0) return 'takeProfitSteps cannot be empty';
	const steps: TakeProfitStep[] = [];
	let total = 0;
	for (const entry of value) {
		if (!isObject(entry)) return 'each take-profit step must be an object';
		if (!hasOnlyKeys(entry, ['price', 'closePct'])) return 'take-profit step has unknown fields';
		const price = numberInRange(entry.price, 1e-12, 1e15);
		const closePct = numberInRange(entry.closePct, 1, 100);
		if (price === null || closePct === null) return 'take-profit step needs a positive price and closePct 1-100';
		total += closePct;
		if (total > 100) return 'take-profit steps cannot close more than 100% in total';
		steps.push({ price, closePct });
	}
	return steps;
}

export function validateHunterOutput(raw: unknown): ValidationResult<HunterOutput> {
	if (!isObject(raw) || !hasOnlyKeys(raw, ['signals'])) return { ok: false, errors: ['expected {"signals": [...]}'] };
	if (!Array.isArray(raw.signals)) return { ok: false, errors: ['signals must be an array'] };
	if (raw.signals.length > 10) return { ok: false, errors: ['signals cannot have more than 10 entries'] };
	const signals: HunterSignalOutput[] = [];
	for (const entry of raw.signals) {
		if (!isObject(entry) || !hasOnlyKeys(entry, ['mint', 'symbol', 'score', 'summary', 'catalyst', 'riskNote'])) {
			return { ok: false, errors: ['each signal must have mint, symbol, score, summary, catalyst and riskNote only'] };
		}
		const mint = text(entry.mint, 80);
		const symbol = text(entry.symbol, 24);
		const score = numberInRange(entry.score, 0, 100);
		const summary = text(entry.summary, 800);
		const catalyst = text(entry.catalyst, 400);
		const riskNote = text(entry.riskNote, 400);
		if (!mint || !symbol || score === null || !summary || !catalyst || !riskNote) {
			return { ok: false, errors: ['signal fields are missing or out of range'] };
		}
		signals.push({ mint, symbol: symbol.toUpperCase(), score: Math.round(score), summary, catalyst, riskNote });
	}
	return { ok: true, value: { signals } };
}

export function validateResearchOutput(raw: unknown): ValidationResult<ResearchOutput> {
	const allowed = ['verdict', 'doxxed', 'narrativeFit', 'summary', 'positives', 'redFlags', 'sources', 'checksUnavailable'];
	if (!isObject(raw) || !hasOnlyKeys(raw, allowed)) {
		return { ok: false, errors: ['research report has missing or unknown fields'] };
	}
	const verdict = raw.verdict;
	if (verdict !== 'legit' && verdict !== 'suspicious' && verdict !== 'unknown' && verdict !== 'danger') {
		return { ok: false, errors: ['verdict must be legit, suspicious, unknown or danger'] };
	}
	if (typeof raw.doxxed !== 'boolean') return { ok: false, errors: ['doxxed must be true or false'] };
	if (raw.narrativeFit !== 'fits' && raw.narrativeFit !== 'neutral' && raw.narrativeFit !== 'unrelated') {
		return { ok: false, errors: ['narrativeFit must be fits, neutral or unrelated'] };
	}
	const summary = text(raw.summary, 1200);
	if (!summary) return { ok: false, errors: ['summary is required'] };
	const positives = textArray(raw.positives, 8, 300);
	const redFlags = textArray(raw.redFlags, 8, 300);
	const sources = textArray(raw.sources, 10, 400);
	const checksUnavailable = textArray(raw.checksUnavailable, 8, 200);
	if (!positives || !redFlags || !sources || !checksUnavailable) {
		return { ok: false, errors: ['positives, redFlags, sources and checksUnavailable must be string arrays'] };
	}
	return {
		ok: true,
		value: { verdict, doxxed: raw.doxxed, narrativeFit: raw.narrativeFit, summary, positives, redFlags, sources, checksUnavailable }
	};
}

export function validateAnalystOutput(raw: unknown): ValidationResult<AnalystOutput> {
	const allowed = [
		'verdict', 'confidence', 'summary', 'timeframes', 'entryZone', 'invalidationPrice',
		'stopLossPct', 'takeProfitSteps', 'keyPoints'
	];
	if (!isObject(raw) || !hasOnlyKeys(raw, allowed)) {
		return { ok: false, errors: ['analyst report has missing or unknown fields'] };
	}
	if (raw.verdict !== 'buy' && raw.verdict !== 'wait' && raw.verdict !== 'avoid') {
		return { ok: false, errors: ['verdict must be buy, wait or avoid'] };
	}
	const confidence = numberInRange(raw.confidence, 0, 100);
	const summary = text(raw.summary, 1200);
	if (confidence === null || !summary) return { ok: false, errors: ['confidence 0-100 and summary are required'] };
	if (!Array.isArray(raw.timeframes)) return { ok: false, errors: ['timeframes must be an array'] };
	if (raw.timeframes.length > 6) return { ok: false, errors: ['too many timeframe notes'] };
	const timeframes: AnalystTimeframeNote[] = [];
	for (const row of raw.timeframes) {
		if (!isObject(row) || !hasOnlyKeys(row, ['timeframe', 'note'])) {
			return { ok: false, errors: ['each timeframe note needs timeframe and note only'] };
		}
		const timeframe = text(row.timeframe, 8);
		const note = text(row.note, 400);
		if (!timeframe || !note) return { ok: false, errors: ['timeframe note fields are required'] };
		timeframes.push({ timeframe, note });
	}
	let entryZone: AnalystOutput['entryZone'] = null;
	if (raw.entryZone !== null && raw.entryZone !== undefined) {
		if (!isObject(raw.entryZone) || !hasOnlyKeys(raw.entryZone, ['low', 'high'])) {
			return { ok: false, errors: ['entryZone must be null or {low, high}'] };
		}
		const low = numberInRange(raw.entryZone.low, 1e-12, 1e15);
		const high = numberInRange(raw.entryZone.high, 1e-12, 1e15);
		if (low === null || high === null || high < low) return { ok: false, errors: ['entryZone low/high are invalid'] };
		entryZone = { low, high };
	}
	let invalidationPrice: number | null = null;
	if (raw.invalidationPrice !== null && raw.invalidationPrice !== undefined) {
		invalidationPrice = numberInRange(raw.invalidationPrice, 1e-12, 1e15);
		if (invalidationPrice === null) return { ok: false, errors: ['invalidationPrice must be a positive number or null'] };
	}
	let stopLossPct: number | null = null;
	if (raw.stopLossPct !== null && raw.stopLossPct !== undefined) {
		stopLossPct = numberInRange(raw.stopLossPct, 0.1, 95);
		if (stopLossPct === null) return { ok: false, errors: ['stopLossPct must be between 0.1 and 95 or null'] };
	}
	const steps = validateTakeProfitSteps(raw.takeProfitSteps, true);
	if (typeof steps === 'string') return { ok: false, errors: [steps] };
	const keyPoints = textArray(raw.keyPoints, 8, 300);
	if (!keyPoints) return { ok: false, errors: ['keyPoints must be a string array'] };
	if (raw.verdict === 'buy' && timeframes.length === 0) {
		return { ok: false, errors: ['a buy report needs at least one timeframe note'] };
	}
	return {
		ok: true,
		value: {
			verdict: raw.verdict,
			confidence: Math.round(confidence),
			summary,
			timeframes,
			entryZone,
			invalidationPrice,
			stopLossPct,
			takeProfitSteps: steps,
			keyPoints
		}
	};
}

export function validateAnalystPlanOutput(raw: unknown): ValidationResult<AnalystPlanOutput> {
	if (!isObject(raw) || !hasOnlyKeys(raw, ['summary', 'takeProfitSteps'])) {
		return { ok: false, errors: ['expected {"summary": "...", "takeProfitSteps": [...]}'] };
	}
	const summary = text(raw.summary, 800);
	const steps = validateTakeProfitSteps(raw.takeProfitSteps, true);
	if (!summary) return { ok: false, errors: ['summary is required'] };
	if (typeof steps === 'string') return { ok: false, errors: [steps] };
	return { ok: true, value: { summary, takeProfitSteps: steps } };
}

export function validateAdvocateOutput(raw: unknown): ValidationResult<AdvocateOutput> {
	const allowed = [
		'verdict', 'summary', 'objections', 'costEstimate', 'averagingDown', 'historyPattern',
		'stopLossPct', 'pauseRequested', 'keyPoints'
	];
	if (!isObject(raw) || !hasOnlyKeys(raw, allowed)) {
		return { ok: false, errors: ['advocate report has missing or unknown fields'] };
	}
	if (raw.verdict !== 'object' && raw.verdict !== 'no_objection' && raw.verdict !== 'strong_objection') {
		return { ok: false, errors: ['verdict must be object, no_objection or strong_objection'] };
	}
	const summary = text(raw.summary, 1200);
	if (!summary) return { ok: false, errors: ['summary is required'] };
	if (!Array.isArray(raw.objections) || raw.objections.length > 8) {
		return { ok: false, errors: ['objections must be an array of at most 8 entries'] };
	}
	const objections: AdvocateObjection[] = [];
	for (const entry of raw.objections) {
		if (!isObject(entry) || !hasOnlyKeys(entry, ['severity', 'point'])) {
			return { ok: false, errors: ['each objection needs severity and point only'] };
		}
		if (entry.severity !== 'low' && entry.severity !== 'medium' && entry.severity !== 'high') {
			return { ok: false, errors: ['objection severity must be low, medium or high'] };
		}
		const point = text(entry.point, 400);
		if (!point) return { ok: false, errors: ['objection point is required'] };
		objections.push({ severity: entry.severity, point });
	}
	if (!isObject(raw.costEstimate) || !hasOnlyKeys(raw.costEstimate, ['slippagePct', 'feeUsd', 'mevRisk'])) {
		return { ok: false, errors: ['costEstimate must have slippagePct, feeUsd and mevRisk only'] };
	}
	const slippagePct = numberInRange(raw.costEstimate.slippagePct, 0, 100);
	const feeUsd = numberInRange(raw.costEstimate.feeUsd, 0, 1e9);
	const mevRisk = text(raw.costEstimate.mevRisk, 200);
	if (slippagePct === null || feeUsd === null || !mevRisk) {
		return { ok: false, errors: ['costEstimate values are invalid'] };
	}
	if (typeof raw.averagingDown !== 'boolean' || typeof raw.pauseRequested !== 'boolean') {
		return { ok: false, errors: ['averagingDown and pauseRequested must be booleans'] };
	}
	const historyPattern = text(raw.historyPattern, 500);
	const stopLossPct = numberInRange(raw.stopLossPct, 0.1, 95);
	const keyPoints = textArray(raw.keyPoints, 8, 300);
	if (!historyPattern || stopLossPct === null || !keyPoints) {
		return { ok: false, errors: ['historyPattern, stopLossPct and keyPoints are required'] };
	}
	return {
		ok: true,
		value: {
			verdict: raw.verdict,
			summary,
			objections,
			costEstimate: { slippagePct, feeUsd, mevRisk },
			averagingDown: raw.averagingDown,
			historyPattern,
			stopLossPct,
			pauseRequested: raw.pauseRequested,
			keyPoints
		}
	};
}

export function validateSupervisorEntry(raw: unknown): ValidationResult<SupervisorEntryOutput> {
	const allowed = ['action', 'confidence', 'allocationPct', 'reasoning', 'takeProfitSteps', 'stopLossPrice'];
	if (!isObject(raw) || !hasOnlyKeys(raw, allowed)) {
		return { ok: false, errors: ['supervisor entry decision has missing or unknown fields'] };
	}
	if (raw.action !== 'BUY' && raw.action !== 'REJECT') {
		return { ok: false, errors: ['action must be BUY or REJECT'] };
	}
	const confidence = numberInRange(raw.confidence, 0, 100);
	const reasoning = text(raw.reasoning, 2000);
	if (confidence === null || !reasoning) return { ok: false, errors: ['confidence 0-100 and reasoning are required'] };
	let allocationPct: number | undefined;
	if (raw.action === 'BUY') {
		const alloc = numberInRange(raw.allocationPct, 0.01, 100);
		if (alloc === null) return { ok: false, errors: ['BUY requires allocationPct between 0.01 and 100'] };
		allocationPct = alloc;
	} else if (raw.allocationPct !== undefined && raw.allocationPct !== null) {
		const alloc = numberInRange(raw.allocationPct, 0, 100);
		if (alloc === null) return { ok: false, errors: ['allocationPct is invalid'] };
		allocationPct = alloc;
	}
	const steps = validateTakeProfitSteps(raw.takeProfitSteps, true);
	if (typeof steps === 'string') return { ok: false, errors: [steps] };
	let stopLossPrice: number | null = null;
	if (raw.stopLossPrice !== undefined && raw.stopLossPrice !== null) {
		stopLossPrice = numberInRange(raw.stopLossPrice, 1e-12, 1e15);
		if (stopLossPrice === null) return { ok: false, errors: ['stopLossPrice must be positive or null'] };
	}
	return {
		ok: true,
		value: { action: raw.action, confidence: Math.round(confidence), ...(allocationPct !== undefined ? { allocationPct } : {}), reasoning, takeProfitSteps: steps, stopLossPrice }
	};
}

export function validateSupervisorReview(raw: unknown): ValidationResult<SupervisorReviewOutput> {
	const allowed = ['action', 'confidence', 'closePct', 'reasoning', 'trailTakeProfitSteps', 'newStopLossPrice'];
	if (!isObject(raw) || !hasOnlyKeys(raw, allowed)) {
		return { ok: false, errors: ['supervisor review decision has missing or unknown fields'] };
	}
	if (raw.action !== 'PARTIAL_CLOSE' && raw.action !== 'SELL' && raw.action !== 'HOLD') {
		return { ok: false, errors: ['action must be PARTIAL_CLOSE, SELL or HOLD'] };
	}
	const confidence = numberInRange(raw.confidence, 0, 100);
	const reasoning = text(raw.reasoning, 2000);
	if (confidence === null || !reasoning) return { ok: false, errors: ['confidence 0-100 and reasoning are required'] };
	let closePct: number | undefined;
	if (raw.action === 'PARTIAL_CLOSE') {
		const pct = numberInRange(raw.closePct, 0.1, 99.9);
		if (pct === null) return { ok: false, errors: ['PARTIAL_CLOSE requires closePct between 0.1 and 99.9'] };
		closePct = pct;
	} else if (raw.action === 'SELL') {
		closePct = 100;
	} else if (raw.closePct !== undefined && raw.closePct !== null) {
		const pct = numberInRange(raw.closePct, 0, 100);
		if (pct === null) return { ok: false, errors: ['closePct is invalid'] };
		closePct = pct;
	}
	const trailRaw = raw.trailTakeProfitSteps ?? [];
	const trail = validateTakeProfitSteps(trailRaw, true);
	if (typeof trail === 'string') return { ok: false, errors: [trail] };
	let newStopLossPrice: number | null = null;
	if (raw.newStopLossPrice !== undefined && raw.newStopLossPrice !== null) {
		newStopLossPrice = numberInRange(raw.newStopLossPrice, 1e-12, 1e15);
		if (newStopLossPrice === null) return { ok: false, errors: ['newStopLossPrice must be positive or null'] };
	}
	return {
		ok: true,
		value: {
			action: raw.action,
			confidence: Math.round(confidence),
			...(closePct !== undefined ? { closePct } : {}),
			reasoning,
			trailTakeProfitSteps: trail,
			newStopLossPrice
		}
	};
}

export function validateSupervisorEmergency(raw: unknown): ValidationResult<SupervisorEmergencyOutput> {
	const allowed = ['action', 'confidence', 'closePct', 'reasoning'];
	if (!isObject(raw) || !hasOnlyKeys(raw, allowed)) {
		return { ok: false, errors: ['supervisor emergency decision has missing or unknown fields'] };
	}
	if (raw.action !== 'SELL' && raw.action !== 'HOLD') {
		return { ok: false, errors: ['action must be SELL or HOLD'] };
	}
	const confidence = numberInRange(raw.confidence, 0, 100);
	const reasoning = text(raw.reasoning, 2000);
	if (confidence === null || !reasoning) return { ok: false, errors: ['confidence 0-100 and reasoning are required'] };
	let closePct: number | undefined;
	if (raw.action === 'SELL') {
		closePct = 100;
	} else if (raw.closePct !== undefined && raw.closePct !== null) {
		closePct = numberInRange(raw.closePct, 0, 100) ?? undefined;
	}
	return { ok: true, value: { action: raw.action, confidence: Math.round(confidence), ...(closePct !== undefined ? { closePct } : {}), reasoning } };
}

export function validateSupervisorMarket(raw: unknown): ValidationResult<SupervisorMarketOutput> {
	const allowed = ['regime', 'activeCapitalPct', 'summary', 'pauseAgents'];
	if (!isObject(raw) || !hasOnlyKeys(raw, allowed)) {
		return { ok: false, errors: ['supervisor market check has missing or unknown fields'] };
	}
	if (raw.regime !== 'risk-on' && raw.regime !== 'neutral' && raw.regime !== 'risk-off') {
		return { ok: false, errors: ['regime must be risk-on, neutral or risk-off'] };
	}
	const activeCapitalPct = numberInRange(raw.activeCapitalPct, 0, 100);
	const summary = text(raw.summary, 1500);
	if (activeCapitalPct === null || !summary) {
		return { ok: false, errors: ['activeCapitalPct 0-100 and summary are required'] };
	}
	const pauseAgents: SupervisorMarketOutput['pauseAgents'] = [];
	const rawPauses = raw.pauseAgents ?? [];
	if (!Array.isArray(rawPauses) || rawPauses.length > 4) {
		return { ok: false, errors: ['pauseAgents must be an array of at most 4 entries'] };
	}
	for (const entry of rawPauses) {
		if (!isObject(entry) || !hasOnlyKeys(entry, ['agent', 'reason', 'untilMinutes'])) {
			return { ok: false, errors: ['pauseAgents entry has missing or unknown fields'] };
		}
		if (!ALL_AGENT_IDS.includes(entry.agent as AgentId) || entry.agent === 'supervisor' || entry.agent === 'coach') {
			return { ok: false, errors: ['the Supervisor cannot pause itself or the Coach'] };
		}
		const reason = text(entry.reason, 300);
		if (!reason) return { ok: false, errors: ['a pause reason is required'] };
		let untilMinutes: number | null = null;
		if (entry.untilMinutes !== undefined && entry.untilMinutes !== null) {
			const minutes = numberInRange(entry.untilMinutes, 1, 1440);
			if (minutes === null) return { ok: false, errors: ['untilMinutes must be 1-1440 or null'] };
			untilMinutes = Math.round(minutes);
		}
		pauseAgents.push({ agent: entry.agent as AgentId, reason, untilMinutes });
	}
	return { ok: true, value: { regime: raw.regime, activeCapitalPct, summary, pauseAgents } };
}

export function validateSupervisorPause(raw: unknown): ValidationResult<SupervisorPauseOutput> {
	const allowed = ['action', 'pauseMinutes', 'reasoning'];
	if (!isObject(raw) || !hasOnlyKeys(raw, allowed)) {
		return { ok: false, errors: ['supervisor pause decision has missing or unknown fields'] };
	}
	if (raw.action !== 'PAUSE' && raw.action !== 'NO_PAUSE') {
		return { ok: false, errors: ['action must be PAUSE or NO_PAUSE'] };
	}
	const pauseMinutes =
		raw.action === 'PAUSE' ? numberInRange(raw.pauseMinutes, 1, 240) : numberInRange(raw.pauseMinutes ?? 0, 0, 240);
	const reasoning = text(raw.reasoning, 1200);
	if (pauseMinutes === null || !reasoning) return { ok: false, errors: ['pauseMinutes and reasoning are required'] };
	return { ok: true, value: { action: raw.action, pauseMinutes: Math.round(pauseMinutes), reasoning } };
}

export function validateStopPlanOutput(raw: unknown): ValidationResult<StopPlanOutput> {
	if (!isObject(raw) || !hasOnlyKeys(raw, ['stopLossPct', 'summary'])) {
		return { ok: false, errors: ['expected {"stopLossPct": number, "summary": "..."}'] };
	}
	const stopLossPct = numberInRange(raw.stopLossPct, 0.1, 95);
	const summary = text(raw.summary, 600);
	if (stopLossPct === null || !summary) {
		return { ok: false, errors: ['stopLossPct 0.1-95 and summary are required'] };
	}
	return { ok: true, value: { stopLossPct, summary } };
}

export function validateCloseComment(raw: unknown): ValidationResult<CloseCommentOutput> {
	if (!isObject(raw) || !hasOnlyKeys(raw, ['comment'])) {
		return { ok: false, errors: ['expected {"comment": "..."}'] };
	}
	const comment = text(raw.comment, 600);
	if (!comment) return { ok: false, errors: ['comment is required'] };
	return { ok: true, value: { comment } };
}

export function validateCoachOutput(raw: unknown): ValidationResult<CoachOutput> {
	const allowed = ['summary', 'agentCalibration', 'ratingInsights', 'playbookUpdates'];
	if (!isObject(raw) || !hasOnlyKeys(raw, allowed)) {
		return { ok: false, errors: ['introspection report has missing or unknown fields'] };
	}
	const summary = text(raw.summary, 3000);
	if (!summary) return { ok: false, errors: ['summary is required'] };
	if (!Array.isArray(raw.agentCalibration) || raw.agentCalibration.length > 10) {
		return { ok: false, errors: ['agentCalibration must be an array of at most 10 entries'] };
	}
	const agentCalibration: CoachCalibration[] = [];
	for (const entry of raw.agentCalibration) {
		if (!isObject(entry) || !hasOnlyKeys(entry, ['agent', 'label', 'note'])) {
			return { ok: false, errors: ['agentCalibration entry is invalid'] };
		}
		if (!ALL_AGENT_IDS.includes(entry.agent as AgentId)) return { ok: false, errors: ['unknown agent in agentCalibration'] };
		const label = text(entry.label, 80);
		const note = text(entry.note, 800);
		if (!label || !note) return { ok: false, errors: ['agentCalibration label and note are required'] };
		agentCalibration.push({ agent: entry.agent as AgentId, label, note });
	}
	if (!Array.isArray(raw.ratingInsights) || raw.ratingInsights.length > 40) {
		return { ok: false, errors: ['ratingInsights must be an array of at most 40 entries'] };
	}
	const ratingInsights: CoachRatingInsight[] = [];
	for (const entry of raw.ratingInsights) {
		if (!isObject(entry) || !hasOnlyKeys(entry, ['positionId', 'stars', 'comment', 'note'])) {
			return { ok: false, errors: ['ratingInsights entry is invalid'] };
		}
		const positionId = text(entry.positionId, 80);
		const stars = numberInRange(entry.stars, 1, 5);
		const comment = typeof entry.comment === 'string' ? entry.comment.slice(0, 1000) : '';
		const note = text(entry.note, 600);
		if (!positionId || stars === null || !note) return { ok: false, errors: ['ratingInsights fields are invalid'] };
		ratingInsights.push({ positionId, stars: Math.round(stars), comment, note });
	}
	if (!Array.isArray(raw.playbookUpdates) || raw.playbookUpdates.length > 40) {
		return { ok: false, errors: ['playbookUpdates must be an array of at most 40 entries'] };
	}
	const playbookUpdates: CoachPlaybookUpdate[] = [];
	const counts = new Map<AgentId, number>();
	for (const entry of raw.playbookUpdates) {
		if (!isObject(entry) || !hasOnlyKeys(entry, ['targetAgent', 'rule'])) {
			return { ok: false, errors: ['playbookUpdates entry is invalid'] };
		}
		if (!ALL_AGENT_IDS.includes(entry.targetAgent as AgentId)) {
			return { ok: false, errors: ['unknown targetAgent in playbookUpdates'] };
		}
		const rule = text(entry.rule, 400);
		if (!rule) return { ok: false, errors: ['playbook rule text is required'] };
		const target = entry.targetAgent as AgentId;
		const count = (counts.get(target) ?? 0) + 1;
		if (count > 8) return { ok: false, errors: [`more than 8 rules proposed for ${target}`] };
		counts.set(target, count);
		playbookUpdates.push({ targetAgent: target, rule });
	}
	return { ok: true, value: { summary, agentCalibration, ratingInsights, playbookUpdates } };
}
