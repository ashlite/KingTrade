<script lang="ts">
	import { onMount } from 'svelte';
	import {
		Bot,
		List,
		History,
		Sliders,
		Power,
		Clock,
		ShieldCheck,
		ShieldAlert,
		RefreshCw,
		TriangleAlert
	} from '@lucide/svelte';
	import TopNav from '#lib/components/TopNav.svelte';
	import TeamTab from '#lib/components/agent/TeamTab.svelte';
	import DecisionsTab from '#lib/components/agent/DecisionsTab.svelte';
	import PlaybookTab from '#lib/components/agent/PlaybookTab.svelte';
	import SettingsTab from '#lib/components/agent/SettingsTab.svelte';
	import { store } from '#lib/store.svelte.ts';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { authStore } from '#lib/auth.svelte.ts';
	import { formatTimeAgo } from '#lib/market.ts';
	import { formatDateTime } from '#lib/trading/display.ts';
	import type { AgentExecutionMode } from '#lib/agent/types.ts';

	type TabKey = 'team' | 'decisions' | 'playbook' | 'settings';

	let activeTab = $state<TabKey>('team');
	let highlightDecisionId = $state<string | null>(null);

	const TABS: Array<{ key: TabKey; label: string; icon: typeof Bot }> = [
		{ key: 'team', label: 'Team', icon: Bot },
		{ key: 'decisions', label: 'Decisions', icon: List },
		{ key: 'playbook', label: 'Playbook', icon: History },
		{ key: 'settings', label: 'Settings', icon: Sliders }
	];

	const MODES: Array<{ key: AgentExecutionMode; label: string; hint: string }> = [
		{ key: 'advisory', label: 'Advisory', hint: 'Report only — no order is placed' },
		{ key: 'semi-auto', label: 'Semi-auto', hint: 'Valid decisions wait for your approval (30-minute expiry)' },
		{ key: 'auto-paper', label: 'Auto-paper', hint: 'Valid decisions execute automatically in paper trading' }
	];

	let pendingReports = $derived(
		agentStore.introspections.filter((report) => report.status === 'pending_approval' && !report.legacy).length
	);
	let pendingDecisionCount = $derived(agentStore.pendingApprovals.length);

	let regimeClass = $derived(
		agentStore.market.regime === 'risk-on'
			? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
			: agentStore.market.regime === 'risk-off'
				? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
				: 'border-amber-500/30 bg-amber-500/10 text-amber-300'
	);

	let usage = $derived(authStore.user?.usage ?? null);
	let limits = $derived(authStore.user?.limits ?? null);

	function selectTab(tab: TabKey) {
		activeTab = tab;
		if (typeof window !== 'undefined') {
			const params = new URLSearchParams(window.location.search);
			params.set('tab', tab);
			if (tab !== 'decisions') {
				params.delete('decision');
				highlightDecisionId = null;
			}
			const query = params.toString();
			window.history.replaceState(null, '', query ? `/agent?${query}` : '/agent');
		}
	}

	function formatCountdown(target: number | null): string {
		if (!target) return '-';
		const seconds = Math.max(0, Math.ceil((target - agentStore.nowMs) / 1000));
		if (seconds >= 3600) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
		if (seconds >= 60) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
		return `${seconds}s`;
	}

	onMount(() => {
		store.init();
		agentStore.init();
		const params = new URLSearchParams(window.location.search);
		const tabParam = params.get('tab');
		const decisionParam = params.get('decision') ?? params.get('run');
		if (decisionParam) highlightDecisionId = decisionParam;
		if (tabParam === 'decisions' || tabParam === 'debate' || params.has('decision') || params.has('run')) {
			activeTab = 'decisions';
		} else if (tabParam === 'playbook' || tabParam === 'weekly') {
			activeTab = 'playbook';
		} else if (tabParam === 'settings') {
			activeTab = 'settings';
		} else {
			activeTab = 'team';
		}
	});
</script>

<div class="flex min-h-screen flex-col bg-[#06090e] text-slate-100">
	<TopNav />

	<main class="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-3 py-4 lg:px-6">
		<!-- Header -->
		<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
			<div class="flex flex-wrap items-start justify-between gap-3">
				<div class="flex items-start gap-3">
					<div class="solana-gradient-bg flex h-10 w-10 shrink-0 items-center justify-center rounded-xl shadow-lg shadow-purple-500/20">
						<Bot class="h-5 w-5 text-[#06090e]" strokeWidth={2.4} />
					</div>
					<div>
						<div class="flex flex-wrap items-center gap-2">
							<h1 class="text-base font-extrabold tracking-tight text-white">AI Trading Team</h1>
							<span class="rounded bg-purple-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-purple-300">
								Playbook v{agentStore.activePlaybookVersion}
							</span>
							<span
								class="rounded-full px-2 py-0.5 text-[10px] font-semibold {agentStore.openRouterConfigured
									? 'bg-emerald-500/15 text-emerald-300'
									: 'bg-amber-500/15 text-amber-300'}"
							>
								{agentStore.openRouterConfigured ? 'Live mode' : 'Simulation mode (no API key)'}
							</span>
							<span class="rounded-full border border-sky-500/25 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
								Paper trading only
							</span>
						</div>
						<p class="mt-0.5 max-w-3xl text-[11px] leading-relaxed text-slate-400">
							Six agents, one executor: the Hunter finds new tokens, the Researcher checks them, the Analyst reads
							real charts, the Advocate argues against, the Supervisor decides and the Coach maintains the playbook.
						</p>
					</div>
				</div>

				<div class="flex flex-wrap items-center gap-2">
					<button
						type="button"
						onclick={() => agentStore.setTeamEnabled(!agentStore.teamEnabled)}
						class="flex cursor-pointer items-center gap-2 rounded-xl border px-3.5 py-2 text-[11px] font-extrabold transition {agentStore.teamEnabled
							? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
							: 'border-slate-700 bg-[#080d14] text-slate-300 hover:border-slate-600 hover:text-white'}"
					>
						<Power class="h-3.5 w-3.5" />
						{agentStore.teamEnabled ? 'Team ON' : 'Team OFF'}
						<span
							class="relative ml-1 h-4 w-8 rounded-full border transition {agentStore.teamEnabled
								? 'border-emerald-500/40 bg-emerald-500/30'
								: 'border-slate-700 bg-slate-800'}"
						>
							<span
								class="absolute top-0.5 h-2.5 w-2.5 rounded-full transition-all {agentStore.teamEnabled
									? 'left-4 bg-emerald-300'
									: 'left-0.5 bg-slate-400'}"
							></span>
						</span>
					</button>
					{#if pendingDecisionCount > 0}
						<button
							type="button"
							onclick={() => selectTab('decisions')}
							class="flex cursor-pointer items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] font-bold text-amber-200 transition hover:bg-amber-500/20"
						>
							<ShieldAlert class="h-3.5 w-3.5" />
							{pendingDecisionCount} waiting approval
						</button>
					{/if}
				</div>
			</div>

			<div class="mt-3 grid gap-2.5 lg:grid-cols-[auto_minmax(0,1fr)_auto]">
				<div class="flex w-fit shrink-0 flex-nowrap items-center gap-1 rounded-xl border border-slate-800 bg-[#080d14] p-1">
					{#each MODES as mode (mode.key)}
						<button
							type="button"
							title={mode.hint}
							onclick={() => agentStore.setExecutionMode(mode.key)}
							aria-pressed={agentStore.executionMode === mode.key}
							class="cursor-pointer whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[10px] font-bold transition {agentStore.executionMode === mode.key
								? 'bg-[#151e2c] text-white ring-1 ring-purple-500/40'
								: 'text-slate-400 hover:text-slate-200'}"
						>
							{mode.label}
						</button>
					{/each}
				</div>

				<div class="flex min-w-0 items-center gap-2 overflow-hidden rounded-xl border border-slate-800 bg-[#080d14] px-3 py-2">
					<span class="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold whitespace-nowrap uppercase {regimeClass}">
						Market: {agentStore.market.regime}
					</span>
					<span class="shrink-0 font-mono text-[10px] whitespace-nowrap text-slate-300">
						Active capital {agentStore.market.activeCapitalPct}%
					</span>
					<span class="min-w-0 flex-1 truncate text-[10px] text-slate-500" title={agentStore.market.summary}>
						{agentStore.market.summary}
					</span>
					<span class="hidden shrink-0 font-mono text-[9px] whitespace-nowrap text-slate-600 sm:inline">
						{agentStore.market.checkedAt ? formatTimeAgo(agentStore.market.checkedAt) : 'not checked yet'}
					</span>
				</div>

				<div class="flex shrink-0 flex-wrap items-center justify-end gap-2 rounded-xl border border-slate-800 bg-[#080d14] px-3 py-2 text-right">
					{#if authStore.isMaster}
						<div>
							<div class="text-[9px] tracking-wider text-slate-500 uppercase">Daily AI quota</div>
							<div class="font-mono text-[10px] font-bold text-emerald-300">Master Admin — unlimited</div>
						</div>
					{:else if usage && limits}
						<div>
							<div class="text-[9px] tracking-wider text-slate-500 uppercase">Daily AI quota</div>
							<div class="font-mono text-[10px] font-bold text-white">
								{usage.aiRuns}/{limits.dailyAiRuns} actions
							</div>
						</div>
						<div class="border-l border-slate-800 pl-2">
							<div class="text-[9px] tracking-wider text-slate-500 uppercase">Today's cost</div>
							<div class="font-mono text-[10px] font-bold text-white">
								${usage.aiCostUsd.toFixed(4)}
								<span class="text-slate-500">/ ${limits.dailyAiCostUsd.toFixed(2)}</span>
							</div>
						</div>
					{:else}
						<div>
							<div class="text-[9px] tracking-wider text-slate-500 uppercase">Daily AI quota</div>
							<div class="font-mono text-[10px] font-bold text-slate-300">Local session</div>
						</div>
					{/if}
					<div class="border-l border-slate-800 pl-2">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">LLM budget today</div>
						<div class="font-mono text-[10px] font-bold {agentStore.llmBudget.maxDailyCostUsd > 0 && agentStore.todayLlmCostUsd >= agentStore.llmBudget.maxDailyCostUsd ? 'text-rose-300' : 'text-slate-200'}">
							${agentStore.todayLlmCostUsd.toFixed(4)}
							<span class="text-slate-500">/ ${agentStore.llmBudget.maxDailyCostUsd.toFixed(2)}</span>
						</div>
					</div>
				</div>
			</div>

			{#if agentStore.tradingPausedNow}
				<div class="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-[11px] text-rose-200">
					<Clock class="h-4 w-4 shrink-0 text-rose-300" />
					<div class="min-w-0 flex-1">
						<span class="font-bold">New entries paused — {formatCountdown(agentStore.tradingPausedUntil)} remaining.</span>
						<span class="block text-[10px] text-rose-200/80">
							{agentStore.pauseReason ?? 'The Supervisor paused new entries after a loss streak.'} Reviews and exits still run.
						</span>
					</div>
				</div>
			{:else if !agentStore.teamEnabled}
				<div class="mt-2.5 flex items-center gap-2 rounded-xl border border-slate-800 bg-[#080d14] px-3 py-2 text-[10px] text-slate-400">
					<TriangleAlert class="h-3.5 w-3.5 shrink-0 text-amber-300" />
					The team is switched off: no scans, proposals, reviews or executions run. Turn it on when you are ready — nothing
					executes without the execution mode you choose.
				</div>
			{:else if agentStore.pendingApprovals.length > 0}
				<div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-3 py-2 text-[10px] text-amber-200">
					<span class="flex items-center gap-1.5">
						<ShieldCheck class="h-3.5 w-3.5" />
						{agentStore.pendingApprovals.length} decision{agentStore.pendingApprovals.length === 1 ? '' : 's'} waiting for your approval in semi-auto mode.
					</span>
					<button
						type="button"
						onclick={() => selectTab('decisions')}
						class="cursor-pointer rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[10px] font-bold text-amber-200 transition hover:bg-amber-500/20"
					>
						Review decisions
					</button>
				</div>
			{/if}
		</section>

		<!-- Tabs -->
		<div class="flex flex-wrap items-center justify-between gap-2">
			<div class="flex flex-wrap items-center gap-1 rounded-xl border border-slate-800/80 bg-[#0a0f16] p-1">
				{#each TABS as tab (tab.key)}
					<button
						type="button"
						onclick={() => selectTab(tab.key)}
						aria-pressed={activeTab === tab.key}
						class="flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition {activeTab === tab.key
							? 'bg-[#151e2c] text-white ring-1 ring-purple-500/40'
							: 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}"
					>
						<tab.icon class="h-3.5 w-3.5" />
						{tab.label}
						{#if tab.key === 'decisions' && agentStore.decisions.length > 0}
							<span class="rounded-full bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
								{agentStore.decisions.length}
							</span>
						{/if}
						{#if tab.key === 'decisions' && pendingDecisionCount > 0}
							<span class="rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-amber-200">
								{pendingDecisionCount}
							</span>
						{/if}
						{#if tab.key === 'playbook' && pendingReports > 0}
							<span class="rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-amber-200">
								{pendingReports}
							</span>
						{/if}
					</button>
				{/each}
			</div>
			<div class="flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
				{#if agentStore.modelsRefreshing}
					<span class="flex items-center gap-1"><RefreshCw class="h-3 w-3 animate-spin" /> Loading models...</span>
				{/if}
				<span>Last team state: {agentStore.serverAutomation.lastRunAt ? formatDateTime(agentStore.serverAutomation.lastRunAt) : '—'}</span>
			</div>
		</div>

		{#if activeTab === 'team'}
			<TeamTab />
		{:else if activeTab === 'decisions'}
			<DecisionsTab {highlightDecisionId} />
		{:else if activeTab === 'playbook'}
			<PlaybookTab />
		{:else}
			<SettingsTab />
		{/if}
	</main>
</div>
