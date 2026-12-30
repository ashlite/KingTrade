<script lang="ts">
	import {
		Bot,
		Radar,
		Search,
		LineChart,
		ShieldAlert,
		ShieldCheck,
		Sparkles,
		Play,
		RefreshCw,
		Power
	} from '@lucide/svelte';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { AGENT_LABELS } from '#lib/agent/defaults.ts';
	import { formatTimeAgo } from '#lib/market.ts';
	import type { AgentId } from '#lib/agent/types.ts';

	let {
		agentId,
		selected,
		onselect
	}: {
		agentId: AgentId;
		selected: boolean;
		onselect: () => void;
	} = $props();

	const AGENT_META: Record<
		AgentId,
		{ icon: typeof Bot; role: string; short: string; accent: string; runLabel: string }
	> = {
		supervisor: {
			icon: ShieldCheck,
			role: 'Portfolio manager, team leader and the only executor.',
			short: 'Very conservative; survival before profit.',
			accent: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
			runLabel: 'Market check'
		},
		hunter: {
			icon: Radar,
			role: 'Signals new tokens and opportunities.',
			short: 'Aggressive, on-chain data, distrusts marketing.',
			accent: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
			runLabel: 'Scan now'
		},
		researcher: {
			icon: Search,
			role: 'Checks social media, news and the market narrative.',
			short: 'Curious; separates facts from rumors.',
			accent: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
			runLabel: 'Trend scan'
		},
		analyst: {
			icon: LineChart,
			role: 'Signals tokens from technical indicators and builds the take-profit plan.',
			short: 'Only believes charts and real candle data.',
			accent: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
			runLabel: 'Watchlist scan'
		},
		advocate: {
			icon: ShieldAlert,
			role: "Searches for reasons not to trade; sets the virtual stop-loss.",
			short: 'Pessimistic; assumes every trade loses until data proves otherwise.',
			accent: 'border-orange-500/30 bg-orange-500/10 text-orange-300',
			runLabel: 'Advance proposals'
		},
		coach: {
			icon: Sparkles,
			role: 'Introspection and playbook maintenance, only on request.',
			short: 'Fair and evidence-driven; weighs your ratings.',
			accent: 'border-purple-500/30 bg-purple-500/10 text-purple-300',
			runLabel: 'Run introspection'
		}
	};

	let meta = $derived(AGENT_META[agentId]);
	let override = $derived(agentStore.overrideFor(agentId));
	let userEnabled = $derived(
		agentId === 'supervisor' ? agentStore.teamEnabled : agentStore.agents[agentId].enabled
	);
	let effective = $derived(agentStore.isAgentEnabled(agentId));
	let anyTeamRunning = $derived(Boolean(agentStore.runningAgent) || agentStore.introspecting);
	let runningThis = $derived(
		agentId === 'coach' ? agentStore.introspecting : agentStore.runningAgent === agentId
	);

	let last = $derived.by(() => {
		if (agentId === 'supervisor') {
			const decision = agentStore.decisions.find((item) => item.kind !== 'agent-toggle');
			if (decision) return { at: decision.createdAt, text: `${decision.action} ${decision.symbol}: ${decision.reasoning}` };
			if (agentStore.lastSupervisorMarketAt)
				return { at: agentStore.lastSupervisorMarketAt, text: `Market: ${agentStore.market.summary}` };
			return { at: null as number | null, text: 'No Supervisor run yet.' };
		}
		if (agentId === 'coach') {
			const report = agentStore.introspections[0];
			if (report)
				return {
					at: report.createdAt,
					text: `Reviewed ${report.summary.positionsReviewed} positions · win rate ${report.summary.winRatePct}% · ${report.summary.ratedPositions} rated`
				};
			return { at: agentStore.lastIntrospectionAt, text: 'No introspection has run yet.' };
		}
		const signal = agentStore.signals.find((item) => item.agent === agentId);
		if (signal) return { at: signal.createdAt, text: `${signal.verdict}: ${signal.summary}` };
		const stamps: Record<string, number | null> = {
			hunter: agentStore.lastHunterScanAt,
			researcher: agentStore.lastResearcherTrendAt,
			analyst: agentStore.lastAnalystScanAt,
			advocate: null
		};
		const at = stamps[agentId] ?? null;
		return { at, text: at ? 'Last scheduled run finished.' : 'No run yet.' };
	});

	function formatCountdown(target: number | null): string {
		if (!target) return '-';
		const totalSeconds = Math.max(0, Math.ceil((target - agentStore.nowMs) / 1000));
		if (totalSeconds >= 3600) return `${Math.floor(totalSeconds / 3600)}h ${Math.floor((totalSeconds % 3600) / 60)}m`;
		if (totalSeconds >= 60) return `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`;
		return `${totalSeconds}s`;
	}

	async function runNow() {
		if (agentId === 'coach') {
			await agentStore.runIntrospection();
			return;
		}
		await agentStore.runAgentNow(agentId);
	}
</script>

<div
	role="button"
	tabindex="0"
	onclick={onselect}
	onkeydown={(event) => {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			onselect();
		}
	}}
	class="cursor-pointer rounded-2xl border p-3.5 transition {selected
		? 'border-purple-500/50 bg-[#10131d] shadow-lg shadow-purple-500/5'
		: 'border-slate-800/80 bg-[#0b1017] hover:border-slate-700'}"
>
	<div class="flex items-start justify-between gap-2">
		<div class="flex min-w-0 items-center gap-2.5">
			<div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border {meta.accent}">
				<meta.icon class="h-4.5 w-4.5" />
			</div>
			<div class="min-w-0">
				<div class="flex flex-wrap items-center gap-1.5">
					<h3 class="text-xs font-extrabold text-white">{AGENT_LABELS[agentId]}</h3>
					<span class="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[9px] text-slate-400">{agentId}</span>
				</div>
				<p class="mt-0.5 truncate text-[10px] text-slate-500">{meta.short}</p>
			</div>
		</div>
		{#if agentId !== 'supervisor'}
			<button
				type="button"
				role="switch"
				aria-checked={userEnabled}
				aria-label="Switch {AGENT_LABELS[agentId]} on or off"
				onclick={(event) => {
					event.stopPropagation();
					agentStore.setAgentEnabled(agentId, !userEnabled);
				}}
				class="relative h-5 w-9 shrink-0 cursor-pointer rounded-full border transition {userEnabled
					? 'border-emerald-500/40 bg-emerald-500/30'
					: 'border-slate-700 bg-slate-800'}"
			>
				<span
					class="absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all {userEnabled
						? 'left-4 bg-emerald-300'
						: 'left-0.5 bg-slate-400'}"
				></span>
			</button>
		{:else}
			<span
				class="flex items-center gap-1 rounded-full border border-slate-700 bg-slate-800/70 px-2 py-0.5 text-[9px] font-semibold text-slate-300"
				title="The Supervisor has no separate switch; it follows the team switch."
			>
				<Power class="h-3 w-3" /> Team switch
			</span>
		{/if}
	</div>

	<p class="mt-2.5 text-[11px] leading-relaxed text-slate-400">{meta.role}</p>

	<div class="mt-2.5 flex flex-wrap items-center gap-1.5">
		<span
			class="rounded-full border px-2 py-0.5 text-[9px] font-semibold uppercase {effective
				? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
				: 'border-slate-700 bg-slate-800/70 text-slate-400'}"
		>
			{effective ? 'Active' : !agentStore.teamEnabled ? 'Team off' : !userEnabled ? 'Switched off' : 'Paused'}
		</span>
		{#if override}
			<span class="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[9px] font-semibold text-amber-300">
				Supervisor paused{override.until ? ` until ${formatCountdown(override.until)}` : ''}
			</span>
		{/if}
		<span class="rounded bg-slate-800/70 px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
			{agentStore.moduleConfigs[agentId].model}
		</span>
	</div>

	{#if override}
		<div class="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-2.5 py-2 text-[10px] text-amber-200">
			<div><span class="font-semibold">Reason:</span> {override.reason}</div>
			<button
				type="button"
				onclick={(event) => {
					event.stopPropagation();
					agentStore.clearAgentPause(agentId);
				}}
				class="mt-1.5 cursor-pointer rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-200 transition hover:bg-amber-500/20"
			>
				Clear pause (user switch)
			</button>
		</div>
	{/if}

	<div class="mt-2.5 rounded-lg border border-slate-800/70 bg-[#080d14] p-2.5">
		<div class="flex items-center justify-between text-[9px] tracking-wide text-slate-500 uppercase">
			<span>Last run</span>
			<span class="font-mono normal-case">{last.at ? formatTimeAgo(last.at) : 'never'}</span>
		</div>
		<p class="mt-1 line-clamp-2 text-[10px] leading-relaxed text-slate-300">{last.text}</p>
	</div>

	<div class="mt-2.5 flex items-center justify-between gap-2">
		<button
			type="button"
			disabled={anyTeamRunning || !agentStore.teamEnabled || !effective}
			onclick={(event) => {
				event.stopPropagation();
				void runNow();
			}}
			class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-purple-500/35 bg-purple-500/10 px-2.5 py-1.5 text-[10px] font-bold text-purple-200 transition hover:bg-purple-500/20 disabled:cursor-not-allowed disabled:opacity-40"
		>
			{#if runningThis}
				<RefreshCw class="h-3 w-3 animate-spin" />
			{:else}
				<Play class="h-3 w-3" />
			{/if}
			{meta.runLabel}
		</button>
		<span class="text-[10px] text-slate-500">
			{agentStore.moduleConfigs[agentId].fallback
				? `Fallback ${agentStore.moduleConfigs[agentId].fallback.split('/').pop()}`
				: ''}
		</span>
	</div>
</div>
