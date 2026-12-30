<script lang="ts">
	import { CircleSlash } from '@lucide/svelte';
	import { formatTimeAgo } from '#lib/market.ts';
	import { verdictClass, type ActivityEntry } from './activity.ts';

	let { entry }: { entry: ActivityEntry } = $props();

	let signal = $derived(entry.kind === 'signal' ? entry.signal : null);
	let decision = $derived(entry.kind === 'decision' ? entry.decision : null);
	let filter = $derived(entry.kind === 'filter' ? entry : null);
</script>

{#if signal}
	<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
		<div class="flex items-center justify-between gap-2">
			<div class="flex flex-wrap items-center gap-1.5">
				<span class="rounded bg-purple-500/15 px-1.5 py-0.5 text-[9px] font-bold text-purple-300 uppercase">
					{signal.agent}
				</span>
				<span class="text-[11px] font-bold text-slate-100">{signal.symbol}</span>
				<span class="rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase {verdictClass(signal.verdict)}">
					{signal.verdict}
				</span>
			</div>
			<span class="font-mono text-[9px] text-slate-500">{formatTimeAgo(signal.createdAt)}</span>
		</div>
		<p class="mt-1 line-clamp-3 text-[11px] leading-relaxed text-slate-300">{signal.summary}</p>
		<div class="mt-1 font-mono text-[9px] text-slate-500">{signal.kind} · {signal.source} · {signal.model}</div>
	</div>
{:else if decision}
	<div class="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.03] p-2.5">
		<div class="flex items-center justify-between gap-2">
			<div class="flex flex-wrap items-center gap-1.5">
				<span class="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300 uppercase">
					Supervisor
				</span>
				<span class="rounded border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
					{decision.action}
				</span>
				<span class="text-[11px] font-bold text-slate-100">{decision.symbol}</span>
				<span class="rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase {verdictClass(decision.executionStatus)}">
					{decision.executionStatus}
				</span>
			</div>
			<span class="font-mono text-[9px] text-slate-500">{formatTimeAgo(decision.createdAt)}</span>
		</div>
		<p class="mt-1 line-clamp-3 text-[11px] leading-relaxed text-slate-300">{decision.reasoning}</p>
		<div class="mt-1 font-mono text-[9px] text-slate-500">
			{decision.kind} · confidence {decision.confidence} · {decision.source}
		</div>
	</div>
{:else if filter}
	<div class="rounded-xl border border-rose-500/20 bg-rose-500/[0.03] p-2.5">
		<div class="flex items-center justify-between gap-2">
			<div class="flex flex-wrap items-center gap-1.5">
				<span class="flex items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-[9px] font-bold text-rose-300 uppercase">
					<CircleSlash class="h-3 w-3" /> Filter rejected
				</span>
				<span class="text-[11px] font-bold text-slate-100">{filter.symbol}</span>
				<span class="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] text-slate-400">{filter.source}</span>
			</div>
			<span class="font-mono text-[9px] text-slate-500">{formatTimeAgo(filter.at)}</span>
		</div>
		<ul class="mt-1 list-disc space-y-0.5 pl-4 text-[10px] leading-relaxed text-rose-200">
			{#each filter.reasons as reason (reason)}
				<li>{reason}</li>
			{/each}
		</ul>
		<div class="mt-1 font-mono text-[9px] text-slate-500">Rejected by code before any LLM call · no AI action spent</div>
	</div>
{/if}
