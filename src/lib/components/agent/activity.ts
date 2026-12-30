import type { AgentDecision, AgentSignal } from '#lib/agent/types.ts';

export type ActivityEntry =
	| { kind: 'signal'; at: number; signal: AgentSignal }
	| { kind: 'decision'; at: number; decision: AgentDecision }
	| { kind: 'filter'; at: number; symbol: string; reasons: string[]; source: string };

export function verdictClass(verdict: string): string {
	const v = verdict.toLowerCase();
	if (['buy', 'legit', 'no_objection', 'signal', 'executed', 'approved'].some((item) => v.includes(item))) {
		return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
	}
	if (['avoid', 'danger', 'strong_objection', 'blocked', 'rejected', 'object', 'suspicious'].some((item) => v.includes(item))) {
		return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
	}
	if (['skipped', 'wait', 'unknown', 'hold', 'paused', 'expired', 'dismissed'].some((item) => v.includes(item))) {
		return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
	}
	return 'border-slate-700 bg-slate-800/70 text-slate-300';
}
