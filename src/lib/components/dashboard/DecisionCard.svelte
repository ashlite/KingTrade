<script lang="ts">
	import { Bot, UserRound, CircleSlash, ExternalLink, ShieldCheck, ShieldAlert } from '@lucide/svelte';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { formatDateTime } from '#lib/trading/display.ts';
	import type { AgentContribution, PositionDecision } from '#lib/trading/types.ts';

	let {
		decision,
		title,
		migrated = false
	}: {
		decision?: PositionDecision;
		title: string;
		migrated?: boolean;
	} = $props();

	let summary = $derived(decision?.kind === 'agent' ? decision.agent : undefined);
	let decisionId = $derived(decision?.decisionId);
	let discussionAvailable = $derived(
		Boolean(decisionId && agentStore.decisions.some((item) => item.id === decisionId))
	);

	const stanceClasses: Record<AgentContribution['stance'], string> = {
		support: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
		against: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
		neutral: 'border-slate-700 bg-slate-800/70 text-slate-300',
		info: 'border-sky-500/30 bg-sky-500/10 text-sky-300'
	};

	const kindMeta = $derived.by(() => {
		if (!decision || decision.kind === 'none') {
			return { label: 'No reason recorded', badge: 'border-slate-700 bg-slate-800/70 text-slate-400', icon: CircleSlash };
		}
		if (decision.kind === 'agent') {
			return { label: 'AI decision', badge: 'border-purple-500/35 bg-purple-500/15 text-purple-200', icon: Bot };
		}
		return { label: 'Your trade', badge: 'border-sky-500/35 bg-sky-500/15 text-sky-200', icon: UserRound };
	});

	const reasonLabel = $derived.by(() => {
		if (decision?.reason === 'demo-seed') return 'Seeded demo holding';
		if (decision?.reason === 'limit-order') return 'Filled limit order';
		if (migrated) return 'Imported from history';
		if (decision?.reason === 'migrated') return 'Imported from history';
		return '';
	});
</script>

<section class="rounded-xl border border-slate-800/80 bg-[#080d14] p-3.5">
	<div class="flex flex-wrap items-start justify-between gap-2">
		<div class="flex items-center gap-2">
			<kindMeta.icon class="h-4 w-4 text-slate-400" />
			<h3 class="text-xs font-bold text-white">{title}</h3>
		</div>
		<div class="flex flex-wrap items-center gap-1.5">
			{#if migrated}
				<span class="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-semibold text-slate-400">
					Imported from history
				</span>
			{/if}
			<span class="rounded-full border px-2 py-0.5 text-[9px] font-bold tracking-wide uppercase {kindMeta.badge}">
				{kindMeta.label}
			</span>
		</div>
	</div>

	{#if !decision}
		<p class="mt-2.5 text-xs text-slate-400">No reason recorded.</p>
	{:else if decision.kind === 'agent' && summary}
		<div class="mt-3 space-y-3">
			<div class="flex flex-wrap items-center gap-2">
				<span class="rounded-md border border-slate-700 bg-[#0c121b] px-2 py-0.5 font-mono text-[11px] font-extrabold text-white">
					{summary.action}
				</span>
				<span class="font-mono text-[10px] text-slate-400">Confidence {summary.confidence}/100</span>
				{#if summary.allocationPct !== undefined}
					<span class="font-mono text-[10px] text-slate-400">· Allocation {summary.allocationPct.toFixed(1)}%</span>
				{/if}
				{#if summary.closePct !== undefined}
					<span class="font-mono text-[10px] text-slate-400">· Close {summary.closePct}%</span>
				{/if}
				<span class="ml-auto rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-semibold text-slate-400">
					{summary.decisionMaker === 'supervisor' ? 'Supervisor' : 'Trading Chair (legacy)'}{summary.origin ? ` · ${summary.origin}` : ''} · Playbook v{summary.playbookVersion}
				</span>
			</div>

			{#if summary.trigger}
				<p class="text-[10px] text-slate-500">
					<span class="font-semibold text-slate-400">Trigger:</span> {summary.trigger}
				</p>
			{/if}

			<p class="text-xs leading-relaxed text-slate-300">{summary.reasoning}</p>

			{#if summary.blockedReasons.length > 0}
				<div class="flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/5 px-2.5 py-2 text-[10px] text-rose-200">
					<ShieldAlert class="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
					<div>
						<div class="font-semibold">Blocked reasons</div>
						<ul class="mt-0.5 list-disc space-y-0.5 pl-4">
							{#each summary.blockedReasons as reason (reason)}
								<li>{reason}</li>
							{/each}
						</ul>
					</div>
				</div>
			{:else if summary.validated}
				<p class="flex items-center gap-1.5 text-[10px] font-semibold text-emerald-300">
					<ShieldCheck class="h-3.5 w-3.5" /> Mechanical validation passed
				</p>
			{/if}

			{#if summary.contributions.length > 0}
				<div class="space-y-2">
					<div class="text-[9px] font-bold tracking-wider text-slate-500 uppercase">Agent contributions</div>
					{#each summary.contributions as contribution, index (index)}
						<div class="rounded-lg border border-slate-800/80 bg-[#0c121b] p-2.5">
							<div class="flex flex-wrap items-center justify-between gap-1.5">
								<div class="flex flex-wrap items-center gap-1.5">
									<span class="text-[11px] font-bold text-slate-100">{contribution.role || contribution.agent}</span>
									<span class="rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase {stanceClasses[contribution.stance]}">
										{contribution.stance}
									</span>
								</div>
								{#if contribution.model}
									<span class="font-mono text-[9px] text-purple-300">{contribution.model}</span>
								{/if}
							</div>
							<p class="mt-1.5 text-[11px] leading-relaxed text-slate-300">{contribution.summary}</p>
							{#if contribution.keyPoints.length > 0}
								<ul class="mt-1.5 list-disc space-y-0.5 pl-4 text-[10px] text-slate-400">
									{#each contribution.keyPoints as point (point)}
										<li>{point}</li>
									{/each}
								</ul>
							{/if}
						</div>
					{/each}
				</div>
			{/if}

			{#if decision.note}
				<div class="rounded-lg border border-slate-800 bg-[#0c121b] px-2.5 py-2 text-[11px] text-slate-300">
					<span class="mb-0.5 block text-[9px] font-bold tracking-wider text-slate-500 uppercase">Note</span>
					{decision.note}
				</div>
			{/if}

			<div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2">
				<span class="font-mono text-[9px] text-slate-500">{formatDateTime(decision.capturedAt)}</span>
				{#if decisionId}
					{#if discussionAvailable}
						<a
							href="/agent?tab=decisions&decision={encodeURIComponent(decisionId)}"
							class="flex items-center gap-1 text-[10px] font-bold text-purple-300 transition hover:text-purple-200"
						>
							View decision in AI Trading Team <ExternalLink class="h-3 w-3" />
						</a>
					{:else}
						<span class="text-[10px] text-slate-500">Full decision record no longer available</span>
					{/if}
				{/if}
			</div>
		</div>
	{:else}
		<div class="mt-2.5 space-y-2">
			{#if decision.note}
				<p class="text-xs leading-relaxed text-slate-300">{decision.note}</p>
			{:else if decision.kind === 'user'}
				<p class="text-xs text-slate-400">No note recorded.</p>
			{:else}
				<p class="text-xs text-slate-400">No reason recorded.</p>
			{/if}
			{#if reasonLabel && decision.kind === 'none'}
				<p class="text-[10px] text-slate-500">{reasonLabel}</p>
			{/if}
			<div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2">
				<span class="font-mono text-[9px] text-slate-500">{formatDateTime(decision.capturedAt)}</span>
				{#if decisionId}
					{#if discussionAvailable}
						<a
							href="/agent?tab=decisions&decision={encodeURIComponent(decisionId)}"
							class="flex items-center gap-1 text-[10px] font-bold text-purple-300 transition hover:text-purple-200"
						>
							View decision in AI Trading Team <ExternalLink class="h-3 w-3" />
						</a>
					{:else}
						<span class="text-[10px] text-slate-500">Full decision record no longer available</span>
					{/if}
				{/if}
			</div>
		</div>
	{/if}
</section>
