import type { DebateMessage, DebateRun } from '../agent/types.ts';
import type { AgentContribution, AgentDecisionSummary, PositionDecision } from './types.ts';

function compactText(value: unknown, maxLength: number): string {
	const text = String(value ?? '')
		.replace(/\s+/g, ' ')
		.trim();
	if (text.length <= maxLength) return text;
	return `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function stanceForContribution(message: DebateMessage): AgentContribution['stance'] {
	const stance = message.stance;
	if (message.module === 'debate_bull') {
		return stance === 'BULLISH' || stance === 'BUY' ? 'support' : stance === 'BEARISH' || stance === 'SELL' ? 'against' : 'neutral';
	}
	if (message.module === 'debate_bear') {
		return stance === 'BEARISH' || stance === 'SELL' || stance === 'CAUTIOUS' ? 'against' : 'neutral';
	}
	if (stance === 'BULLISH' || stance === 'BUY') return 'support';
	if (stance === 'BEARISH' || stance === 'SELL' || stance === 'CAUTIOUS') return 'against';
	return 'neutral';
}

/**
 * Legacy bridge (Phase 2): converts a Bull/Bear/Chair debate run into the compact
 * decision record stored on a position. The chair is the decision, the other
 * transcript messages (Bull, Bear and supporting modules) become contributions.
 */
export function debateRunToAgentDecisionSummary(
	run: DebateRun,
	kind: AgentDecisionSummary['kind'] = run.decision.action === 'SELL' ? 'exit' : 'entry'
): AgentDecisionSummary {
	const contributions: AgentContribution[] = run.transcript
		.filter((message) => message.module !== 'trading_chair')
		.map((message) => ({
			agent: message.module,
			role: message.label,
			stance: stanceForContribution(message),
			summary: compactText(message.summary, 420),
			keyPoints: Array.isArray(message.keyPoints)
				? message.keyPoints
						.filter((point) => typeof point === 'string' && point.trim())
						.slice(0, 4)
						.map((point) => compactText(point, 150))
				: [],
			...(message.model ? { model: message.model } : {})
		}));

	return {
		decisionId: run.runId,
		decisionMaker: 'trading_chair',
		kind,
		trigger: compactText(run.trigger.detail, 240),
		action: run.decision.action,
		confidence: Math.max(0, Math.min(100, Number(run.decision.confidence) || 0)),
		allocationPct: Number(run.decision.allocationPct) || 0,
		...(kind === 'exit' ? { closePct: 100 } : {}),
		reasoning: compactText(run.decision.reasoning, 1000),
		contributions,
		validated: Boolean(run.guardrails.passed),
		blockedReasons: Array.isArray(run.guardrails.blockedReasons)
			? run.guardrails.blockedReasons.slice(0, 5).map((reason) => compactText(reason, 180))
			: [],
		playbookVersion: Number(run.playbookVersion) || 1
	};
}

/** Converts a debate run into the PositionDecision passed to the trading engine. */
export function debateRunToPositionDecision(
	run: DebateRun,
	kind: AgentDecisionSummary['kind'] = run.decision.action === 'SELL' ? 'exit' : 'entry',
	capturedAt: number = Date.now(),
	note?: string
): PositionDecision {
	const cleanedNote = typeof note === 'string' ? note.trim() : '';
	return {
		kind: 'agent',
		decisionId: run.runId,
		agent: debateRunToAgentDecisionSummary(run, kind),
		capturedAt,
		...(cleanedNote ? { note: cleanedNote } : {})
	};
}
