<script lang="ts">
	import { Activity, RefreshCw, Play } from '@lucide/svelte';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { AGENT_LABELS, ALL_AGENT_IDS } from '#lib/agent/defaults.ts';
	import { formatTimeAgo } from '#lib/market.ts';
	import { formatDateTime } from '#lib/trading/display.ts';
	import AgentCard from './AgentCard.svelte';
	import ActivityItem from './ActivityItem.svelte';
	import type { ActivityEntry } from './activity.ts';
	import type { AgentId, AgentSignal, AgentDecision } from '#lib/agent/types.ts';

	let selectedAgent = $state<AgentId>('supervisor');
	let activityLimit = $state(30);

	let running = $derived(agentStore.runningAgent);

	let recentSignals = $derived(
		selectedAgent === 'supervisor' || selectedAgent === 'coach'
			? []
			: agentStore.signals.filter((signal) => signal.agent === selectedAgent).slice(0, 12)
	);
	let recentDecisions = $derived(
		selectedAgent === 'supervisor' ? agentStore.decisions.slice(0, 14) : []
	);
	let recentReports = $derived(selectedAgent === 'coach' ? agentStore.introspections.slice(0, 8) : []);

	let activity = $derived.by(() => {
		const rows: ActivityEntry[] = [];
		for (const signal of agentStore.signals) rows.push({ kind: 'signal', at: signal.createdAt, signal });
		for (const decision of agentStore.decisions) rows.push({ kind: 'decision', at: decision.createdAt, decision });
		for (const entry of agentStore.filterLog) {
			rows.push({ kind: 'filter', at: entry.createdAt, symbol: entry.symbol, reasons: entry.reasons, source: entry.source });
		}
		return rows.sort((a, b) => b.at - a.at);
	});

	function signalVerdictClass(verdict: string): string {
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
</script>

<div class="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
	<div class="space-y-4">
		<section>
			<div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
				<div>
					<h2 class="text-sm font-bold text-white">The six agents</h2>
					<p class="mt-0.5 text-[11px] text-slate-500">
						Only the Supervisor can reach the paper-trading engine. Click a card to inspect its recent outputs.
					</p>
				</div>
				<span class="rounded-lg border border-slate-800 bg-[#080d14] px-2.5 py-1 font-mono text-[10px] text-slate-400">
					{agentStore.teamEnabled ? 'Team ON' : 'Team OFF'}
				</span>
			</div>

			<div class="grid gap-3 sm:grid-cols-2">
				{#each ALL_AGENT_IDS as agentId (agentId)}
					<AgentCard
						{agentId}
						selected={selectedAgent === agentId}
						onselect={() => (selectedAgent = agentId)}
					/>
				{/each}
			</div>
		</section>

		<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
			<div class="mb-2 flex items-center justify-between">
				<div class="flex items-center gap-2">
					<Activity class="h-4 w-4 text-purple-300" />
					<h2 class="text-sm font-bold text-white">Recent outputs — {AGENT_LABELS[selectedAgent]}</h2>
				</div>
				<span class="font-mono text-[10px] text-slate-500">
					{selectedAgent === 'supervisor'
						? recentDecisions.length
						: selectedAgent === 'coach'
							? recentReports.length
							: recentSignals.length} records
				</span>
			</div>

			{#if selectedAgent === 'supervisor'}
				{#if recentDecisions.length === 0}
					<p class="rounded-xl border border-dashed border-slate-800 p-4 text-[11px] text-slate-500">
						No Supervisor decisions yet. The market check and entry decisions will appear here.
					</p>
				{:else}
					<div class="space-y-2">
						{#each recentDecisions as decision (decision.id)}
							<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
								<div class="flex flex-wrap items-center justify-between gap-1.5">
									<div class="flex flex-wrap items-center gap-1.5">
										<span class="rounded border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
											{decision.action}
										</span>
										<span class="text-[11px] font-semibold text-slate-200">{decision.symbol}</span>
										<span class="rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase {signalVerdictClass(decision.executionStatus)}">
											{decision.executionStatus}
										</span>
										{#if decision.approval === 'pending'}
											<span class="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">
												approval pending
											</span>
										{/if}
									</div>
									<span class="font-mono text-[9px] text-slate-500">{formatTimeAgo(decision.createdAt)}</span>
								</div>
								<p class="mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-slate-300">{decision.reasoning}</p>
								<div class="mt-1 font-mono text-[9px] text-slate-500">
									{decision.kind} · confidence {decision.confidence} · {decision.source} · Playbook v{decision.playbookVersion}
								</div>
							</div>
						{/each}
					</div>
				{/if}
			{:else if selectedAgent === 'coach'}
				{#if recentReports.length === 0}
					<p class="rounded-xl border border-dashed border-slate-800 p-4 text-[11px] text-slate-500">
						No introspection reports yet. Run the Coach from the Playbook tab.
					</p>
				{:else}
					<div class="space-y-2">
						{#each recentReports as report (report.id)}
							<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
								<div class="flex flex-wrap items-center justify-between gap-1.5">
									<span class="text-[11px] font-bold text-white">Introspection {formatDateTime(report.createdAt)}</span>
									<span class="rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase {signalVerdictClass(report.status)}">
										{report.status.replace('_', ' ')}
									</span>
								</div>
								<p class="mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-slate-300">
									{report.summary.positionsReviewed} positions reviewed, realized PnL ${report.summary.realizedPnlUsd.toFixed(2)},
									win rate {report.summary.winRatePct}%, {report.summary.ratedPositions} rated.
								</p>
								<div class="mt-1 font-mono text-[9px] text-slate-500">
									{report.playbookUpdates.length} proposed rule change{report.playbookUpdates.length === 1 ? '' : 's'} · {report.model} · {report.source}
								</div>
							</div>
						{/each}
					</div>
				{/if}
			{:else if recentSignals.length === 0}
				<p class="rounded-xl border border-dashed border-slate-800 p-4 text-[11px] text-slate-500">
					No outputs from {AGENT_LABELS[selectedAgent]} yet. Signals appear here as scans and proposals run.
				</p>
			{:else}
				<div class="space-y-2">
					{#each recentSignals as signal (signal.id)}
						<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
							<div class="flex flex-wrap items-center justify-between gap-1.5">
								<div class="flex flex-wrap items-center gap-1.5">
									<span class="text-[11px] font-bold text-slate-100">{signal.symbol}</span>
									<span class="rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase {signalVerdictClass(signal.verdict)}">
										{signal.verdict}
									</span>
									<span class="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-semibold text-slate-400 uppercase">
										{signal.kind}
									</span>
									{#if signal.score !== undefined}
										<span class="font-mono text-[9px] text-slate-500">score {signal.score}</span>
									{/if}
								</div>
								<span class="font-mono text-[9px] text-slate-500">{formatTimeAgo(signal.createdAt)}</span>
							</div>
							<p class="mt-1.5 text-[11px] leading-relaxed text-slate-300">{signal.summary}</p>
							<div class="mt-1 font-mono text-[9px] text-slate-500">{signal.source} · {signal.model}</div>
						</div>
					{/each}
				</div>
			{/if}
		</section>
	</div>

	<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="mb-3 flex items-center justify-between">
			<div class="flex items-center gap-2">
				<Activity class="h-4 w-4 text-emerald-300" />
				<h2 class="text-sm font-bold text-white">Live activity feed</h2>
			</div>
			<span class="font-mono text-[10px] text-slate-500">{activity.length} events</span>
		</div>

		{#if activity.length === 0}
			<div class="rounded-xl border border-dashed border-slate-800 p-6 text-center">
				<p class="text-xs font-semibold text-slate-300">No team activity yet</p>
				<p class="mt-1 text-[11px] leading-relaxed text-slate-500">
					Switch the team on and the server scheduler will scan, research, debate and decide on its own — in
					simulation mode without an API key.
				</p>
				{#if agentStore.teamEnabled}
					<button
						type="button"
						disabled={Boolean(running)}
						onclick={() => void agentStore.runAgentNow('hunter')}
						class="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-purple-500/35 bg-purple-500/10 px-3 py-1.5 text-[10px] font-bold text-purple-200 transition hover:bg-purple-500/20 disabled:cursor-not-allowed disabled:opacity-50"
					>
						{#if running === 'hunter'}
							<RefreshCw class="h-3 w-3 animate-spin" />
						{:else}
							<Play class="h-3 w-3" />
						{/if}
						Run Hunter scan now
					</button>
				{/if}
			</div>
		{:else}
			<div class="space-y-2">
				{#each activity.slice(0, activityLimit) as entry, index (index)}
					<ActivityItem {entry} />
				{/each}
			</div>
			{#if activity.length > activityLimit}
				<button
					type="button"
					onclick={() => (activityLimit += 30)}
					class="mt-2 w-full cursor-pointer rounded-lg border border-slate-800 px-3 py-2 text-[10px] font-semibold text-slate-300 transition hover:bg-slate-800/50"
				>
					Show more activity
				</button>
			{/if}
		{/if}
	</section>
</div>
