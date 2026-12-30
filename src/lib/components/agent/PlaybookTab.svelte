<script lang="ts">
	import {
		Sparkles,
		RefreshCw,
		Save,
		Plus,
		Trash2,
		CheckCircle2,
		XCircle,
		RotateCcw,
		History,
		BookOpen,
		TriangleAlert
	} from '@lucide/svelte';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { AGENT_LABELS, ALL_AGENT_IDS, getActivePlaybook } from '#lib/agent/defaults.ts';
	import { formatTimeAgo, formatUsdc } from '#lib/market.ts';
	import { formatDateTime } from '#lib/trading/display.ts';
	import type { AgentId, AgentPlaybookRule, IntrospectionReport } from '#lib/agent/types.ts';

	const TRADING_AGENTS: AgentId[] = ['supervisor', 'hunter', 'researcher', 'analyst', 'advocate'];

	let editable = $state<Record<AgentId, string[]>>({
		supervisor: [],
		hunter: [],
		researcher: [],
		analyst: [],
		advocate: [],
		coach: []
	});
	let note = $state('');
	let dirty = $state(false);
	let editError = $state<string | null>(null);
	let loadedVersion = -1;
	let saving = $derived(agentStore.playbookSaving || agentStore.introspecting);

	function loadActiveRules() {
		const book = agentStore.activePlaybook;
		const next = {} as Record<AgentId, string[]>;
		for (const agentId of ALL_AGENT_IDS) {
			next[agentId] = book.rules.filter((rule) => rule.targetAgent === agentId).map((rule) => rule.rule);
		}
		editable = next;
		note = '';
		editError = null;
		dirty = false;
	}

	$effect(() => {
		const version = agentStore.activePlaybookVersion;
		if (version !== loadedVersion) {
			loadedVersion = version;
			loadActiveRules();
		}
	});

	function markDirty() {
		dirty = true;
	}

	function addRule(agentId: AgentId) {
		if (editable[agentId].length >= 8) {
			editError = `${AGENT_LABELS[agentId]} already has the maximum of 8 active rules.`;
			return;
		}
		editable[agentId] = [...editable[agentId], ''];
		markDirty();
	}

	function removeRule(agentId: AgentId, index: number) {
		editable[agentId] = editable[agentId].filter((_, idx) => idx !== index);
		markDirty();
	}

	async function saveRules() {
		editError = null;
		const rules: AgentPlaybookRule[] = [];
		for (const agentId of ALL_AGENT_IDS) {
			const agentRules = editable[agentId].map((rule) => rule.trim()).filter(Boolean);
			if (agentRules.length > 8) {
				editError = `${AGENT_LABELS[agentId]} cannot have more than 8 active rules.`;
				return;
			}
			for (const rule of agentRules) rules.push({ targetAgent: agentId, rule });
		}
		if (rules.length === 0) {
			editError = 'Add at least one rule before saving.';
			return;
		}
		const ok = await agentStore.savePlaybookRules(rules, note.trim() || 'Manual playbook edit');
		if (ok) {
			dirty = false;
		}
	}

	let reports = $derived(
		[...agentStore.introspections].sort((a, b) => b.createdAt - a.createdAt)
	);
	let versions = $derived([...agentStore.playbooks].sort((a, b) => b.version - a.version));

	function reportStatusClass(report: IntrospectionReport): string {
		if (report.status === 'approved') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
		if (report.status === 'rejected') return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
		return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
	}

	function proposedRules(report: IntrospectionReport, agentId: AgentId): string[] {
		return report.playbookUpdates.filter((update) => update.targetAgent === agentId).map((update) => update.rule);
	}

	function affectedAgents(report: IntrospectionReport): AgentId[] {
		const set = new Set<AgentId>();
		for (const update of report.playbookUpdates) set.add(update.targetAgent);
		return ALL_AGENT_IDS.filter((agentId) => set.has(agentId));
	}

	function diffForAgent(report: IntrospectionReport, agentId: AgentId) {
		const proposed = proposedRules(report, agentId);
		if (proposed.length === 0) return null;
		const current = agentStore.activeRulesByAgent[agentId] ?? [];
		return {
			removed: current.filter((rule) => !proposed.includes(rule)),
			added: proposed.filter((rule) => !current.includes(rule)),
			unchanged: current.filter((rule) => proposed.includes(rule))
		};
	}

	function rulesByAgent(version: number): Array<{ agentId: AgentId; rules: string[] }> {
		const book = agentStore.playbooks.find((item) => item.version === version);
		if (!book) return [];
		return ALL_AGENT_IDS.map((agentId) => ({
			agentId,
			rules: book.rules.filter((rule) => rule.targetAgent === agentId).map((rule) => rule.rule)
		})).filter((item) => item.rules.length > 0);
	}

	function formatDateTimeOrNever(value: number | null): string {
		return value ? formatDateTime(value) : 'Never';
	}

</script>

<div class="space-y-4">
	<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="flex flex-wrap items-start justify-between gap-3">
			<div class="max-w-2xl">
				<div class="flex items-center gap-2">
					<Sparkles class="h-4 w-4 text-purple-300" />
					<h2 class="text-sm font-bold text-white">Coach introspection</h2>
				</div>
				<p class="mt-1 text-[11px] leading-relaxed text-slate-400">
					The Coach reviews every position closed after the previous introspection (all history the first time),
					weighs your star rating and comment next to the realized result and the process, calibrates each agent
					and proposes a playbook revision. There is no weekly schedule — it runs only when you ask.
				</p>
				<div class="mt-2 flex flex-wrap gap-2 text-[10px] text-slate-500">
					<span class="rounded border border-slate-800 bg-[#080d14] px-2 py-1">
						Last introspection: <strong class="font-semibold text-slate-300">{formatDateTimeOrNever(agentStore.lastIntrospectionAt)}</strong>
					</span>
					<span class="rounded border border-slate-800 bg-[#080d14] px-2 py-1">
						Apply mode: <strong class="font-semibold text-slate-300">{agentStore.introspectionApplyMode === 'auto-apply' ? 'Auto-apply' : 'Review and approve'}</strong>
					</span>
					{#if agentStore.todayLlmCostUsd > 0}
						<span class="rounded border border-slate-800 bg-[#080d14] px-2 py-1">
							Today's LLM cost: <strong class="font-semibold text-slate-300">${agentStore.todayLlmCostUsd.toFixed(4)}</strong>
						</span>
					{/if}
				</div>
			</div>
			<div class="flex flex-col items-end gap-1.5">
				<button
					type="button"
					disabled={saving || !agentStore.teamEnabled || !agentStore.agents.coach.enabled}
					onclick={() => void agentStore.runIntrospection()}
					class="flex cursor-pointer items-center gap-2 rounded-xl bg-purple-500 px-4 py-2.5 text-[11px] font-extrabold text-white shadow-lg shadow-purple-500/20 transition hover:bg-purple-400 disabled:cursor-not-allowed disabled:opacity-45"
				>
					{#if agentStore.introspecting}
						<RefreshCw class="h-3.5 w-3.5 animate-spin" />
					{:else}
						<Sparkles class="h-3.5 w-3.5" />
					{/if}
					Run introspection now
				</button>
				{#if !agentStore.teamEnabled}
					<span class="text-[10px] text-amber-300">Switch the team on first.</span>
				{:else if !agentStore.agents.coach.enabled}
					<span class="text-[10px] text-amber-300">The Coach is switched off in Settings.</span>
				{:else}
					<span class="text-[10px] text-slate-500">One long agent call · 1 AI action</span>
				{/if}
			</div>
		</div>

		{#if reports.length === 0}
			<div class="mt-4 rounded-xl border border-dashed border-slate-800 p-5 text-center">
				<BookOpen class="mx-auto h-5 w-5 text-slate-600" />
				<p class="mt-2 text-xs font-semibold text-slate-300">No introspection reports yet</p>
				<p class="mt-1 text-[11px] text-slate-500">
					Close a position and rate it from the dashboard, then click Run introspection now. The first run covers all history.
				</p>
			</div>
		{:else}
			<div class="mt-4 space-y-3">
				{#each reports as report (report.id)}
					<article class="rounded-2xl border border-slate-800/80 bg-[#080d14] p-3.5">
						<div class="flex flex-wrap items-start justify-between gap-2">
							<div>
								<div class="flex flex-wrap items-center gap-2">
									<h3 class="text-xs font-extrabold text-white">Introspection {formatDateTime(report.createdAt)}</h3>
									{#if report.legacy}
										<span class="rounded border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 text-[9px] font-semibold text-slate-400">
											Legacy report — read-only
										</span>
									{/if}
									<span class="rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase {reportStatusClass(report)}">
										{report.status === 'pending_approval' ? 'Waiting approval' : report.status}
									</span>
									<span class="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
										{report.source} · {report.model}
									</span>
								</div>
								<div class="mt-1 font-mono text-[9px] text-slate-500">
									Period {formatDateTime(report.from || null)} → {formatDateTime(report.to)} · {report.id}
								</div>
							</div>
							{#if report.status === 'pending_approval' && !report.legacy}
								<div class="flex flex-wrap gap-1.5">
									<button
										type="button"
										disabled={agentStore.playbookSaving}
										onclick={() => void agentStore.approveIntrospection(report.id)}
										class="flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-[10px] font-extrabold text-[#06090e] transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
									>
										<CheckCircle2 class="h-3 w-3" /> Approve revision (v{report.proposedPlaybookVersion})
									</button>
									<button
										type="button"
										disabled={agentStore.playbookSaving}
										onclick={() => void agentStore.rejectIntrospection(report.id)}
										class="flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[10px] font-bold text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
									>
										<XCircle class="h-3 w-3" /> Reject
									</button>
								</div>
							{:else if report.status === 'approved' && !report.legacy}
								<span class="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-bold text-emerald-300">
									Applied as Playbook v{report.proposedPlaybookVersion}
								</span>
							{/if}
						</div>

						{#if report.narrative}
							<p class="mt-3 rounded-lg border border-purple-500/20 bg-purple-500/[0.04] px-2.5 py-2 text-[10px] leading-relaxed text-slate-300">
								{report.narrative}
							</p>
						{/if}

						<div class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
							<div class="rounded-lg border border-slate-800/70 bg-[#0c121b] p-2">
								<div class="text-[9px] tracking-wider text-slate-500 uppercase">Reviewed</div>
								<div class="mt-0.5 font-mono text-xs font-bold text-white">{report.summary.positionsReviewed}</div>
							</div>
							<div class="rounded-lg border border-slate-800/70 bg-[#0c121b] p-2">
								<div class="text-[9px] tracking-wider text-slate-500 uppercase">Rated</div>
								<div class="mt-0.5 font-mono text-xs font-bold text-white">
									{report.summary.ratedPositions}
									{#if report.summary.averageRating !== null}
										<span class="ml-1 text-[10px] text-amber-300">★ {report.summary.averageRating.toFixed(2)}</span>
									{/if}
								</div>
							</div>
							<div class="rounded-lg border border-slate-800/70 bg-[#0c121b] p-2">
								<div class="text-[9px] tracking-wider text-slate-500 uppercase">Realized PnL</div>
								<div class="mt-0.5 font-mono text-xs font-bold {report.summary.realizedPnlUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'}">
									{formatUsdc(report.summary.realizedPnlUsd)}
								</div>
							</div>
							<div class="rounded-lg border border-slate-800/70 bg-[#0c121b] p-2">
								<div class="text-[9px] tracking-wider text-slate-500 uppercase">Win rate</div>
								<div class="mt-0.5 font-mono text-xs font-bold text-white">{report.summary.winRatePct}%</div>
							</div>
							<div class="rounded-lg border border-slate-800/70 bg-[#0c121b] p-2">
								<div class="text-[9px] tracking-wider text-slate-500 uppercase">Proposed version</div>
								<div class="mt-0.5 font-mono text-xs font-bold text-purple-300">v{report.proposedPlaybookVersion}</div>
							</div>
						</div>

						{#if report.summary.positionsReviewed === 0}
							<div class="mt-3 rounded-lg border border-slate-800 bg-[#0c121b] px-2.5 py-2 text-[10px] text-slate-400">
								No positions closed in this period. The boundary moved to {formatDateTime(report.to)}.
							</div>
						{/if}

						{#if report.byOrigin.length > 0}
							<div class="mt-3">
								<div class="mb-1.5 text-[9px] font-bold tracking-wider text-slate-500 uppercase">Results by origin</div>
								<div class="overflow-x-auto rounded-lg border border-slate-800/70">
									<table class="w-full text-left text-[10px]">
										<thead class="bg-[#0c121b] text-slate-500">
											<tr>
												<th class="px-2.5 py-1.5 font-semibold">Origin</th>
												<th class="px-2.5 py-1.5 text-right font-semibold">Positions</th>
												<th class="px-2.5 py-1.5 text-right font-semibold">Win rate</th>
												<th class="px-2.5 py-1.5 text-right font-semibold">Realized PnL</th>
											</tr>
										</thead>
										<tbody class="divide-y divide-slate-800/60">
											{#each report.byOrigin as row (row.origin)}
												<tr>
													<td class="px-2.5 py-1.5 font-semibold text-slate-200">{row.origin}</td>
													<td class="px-2.5 py-1.5 text-right font-mono text-slate-300">{row.positions}</td>
													<td class="px-2.5 py-1.5 text-right font-mono text-slate-300">{row.winRatePct}%</td>
													<td class="px-2.5 py-1.5 text-right font-mono {row.realizedPnlUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'}">
														{formatUsdc(row.realizedPnlUsd)}
													</td>
												</tr>
											{/each}
										</tbody>
									</table>
								</div>
							</div>
						{/if}

						{#if report.ratingInsights.length > 0}
							<div class="mt-3">
								<div class="mb-1.5 text-[9px] font-bold tracking-wider text-slate-500 uppercase">
									Your ratings and comments ({report.ratingInsights.length})
								</div>
								<div class="space-y-1.5">
									{#each report.ratingInsights as insight (insight.positionId)}
										<div class="rounded-lg border border-amber-500/20 bg-amber-500/[0.04] p-2.5">
											<div class="flex flex-wrap items-center justify-between gap-1.5">
												<span class="text-amber-300">
													{#each Array.from({ length: Math.max(1, Math.min(5, insight.stars)) }) as _, index (index)}
														★
													{/each}
													<span class="ml-1 font-mono text-[10px] text-amber-200">{insight.stars}/5</span>
												</span>
												<span class="font-mono text-[9px] text-slate-500">{insight.positionId}</span>
											</div>
											{#if insight.comment}
												<p class="mt-1 text-[10px] text-slate-300">"{insight.comment}"</p>
											{/if}
											<p class="mt-1 text-[10px] leading-relaxed text-amber-100/90">{insight.note}</p>
										</div>
									{/each}
								</div>
							</div>
						{:else}
							<p class="mt-3 rounded-lg border border-slate-800 bg-[#0c121b] px-2.5 py-2 text-[10px] text-slate-400">
								No reviewed position had a rating yet. Rate closed positions on the dashboard so the Coach can weigh your view next time.
							</p>
						{/if}

						{#if report.agentCalibration.length > 0}
							<div class="mt-3">
								<div class="mb-1.5 text-[9px] font-bold tracking-wider text-slate-500 uppercase">Agent calibration</div>
								<div class="grid gap-1.5 sm:grid-cols-2">
									{#each report.agentCalibration as item (item.agent)}
										<div class="rounded-lg border border-slate-800/70 bg-[#0c121b] p-2.5">
											<div class="text-[10px] font-bold text-slate-100">{item.label || AGENT_LABELS[item.agent]}</div>
											<p class="mt-0.5 text-[10px] leading-relaxed text-slate-400">{item.note}</p>
										</div>
									{/each}
								</div>
							</div>
						{/if}

						<div class="mt-3">
							<div class="mb-1.5 flex items-center justify-between">
								<span class="text-[9px] font-bold tracking-wider text-slate-500 uppercase">Proposed playbook revision</span>
								{#if report.playbookUpdates.length > 0}
									<span class="font-mono text-[9px] text-slate-500">
										{report.playbookUpdates.length} rule{report.playbookUpdates.length === 1 ? '' : 's'} across {affectedAgents(report).length} agent{affectedAgents(report).length === 1 ? '' : 's'}
									</span>
								{/if}
							</div>
							{#if affectedAgents(report).length === 0}
								<p class="text-[10px] text-slate-500">No rule changes proposed for this period.</p>
							{:else}
								<div class="space-y-2">
									{#each affectedAgents(report) as agentId (agentId)}
										<div class="rounded-lg border border-slate-800/70 bg-[#0c121b] p-2.5">
											<div class="flex flex-wrap items-center justify-between gap-1.5">
												<span class="text-[10px] font-bold text-white">{AGENT_LABELS[agentId]}</span>
												<span class="font-mono text-[9px] text-slate-500">
													v{agentStore.activePlaybookVersion} → v{report.proposedPlaybookVersion}
												</span>
											</div>
											{#if report.status === 'pending_approval'}
												<div class="mt-1.5 space-y-1">
													{#each diffForAgent(report, agentId)?.removed ?? [] as rule (rule)}
														<div class="flex gap-1.5 rounded border border-rose-500/20 bg-rose-500/[0.04] px-2 py-1 text-[10px] leading-relaxed text-rose-200">
															<span class="font-mono font-bold">−</span>
															<span class="line-through opacity-80">{rule}</span>
														</div>
													{/each}
													{#each diffForAgent(report, agentId)?.added ?? [] as rule (rule)}
														<div class="flex gap-1.5 rounded border border-emerald-500/20 bg-emerald-500/[0.04] px-2 py-1 text-[10px] leading-relaxed text-emerald-200">
															<span class="font-mono font-bold">+</span>
															<span>{rule}</span>
														</div>
													{/each}
													{#each diffForAgent(report, agentId)?.unchanged ?? [] as rule (rule)}
														<div class="flex gap-1.5 rounded border border-slate-800 px-2 py-1 text-[10px] leading-relaxed text-slate-400">
															<span class="font-mono">=</span>
															<span>{rule}</span>
														</div>
													{/each}
												</div>
											{:else}
												<ol class="mt-1.5 list-decimal space-y-0.5 pl-4 text-[10px] leading-relaxed text-slate-300">
													{#each proposedRules(report, agentId) as rule (rule)}
														<li>{rule}</li>
													{/each}
												</ol>
											{/if}
										</div>
									{/each}
								</div>
							{/if}
						</div>
					</article>
				{/each}
			</div>
		{/if}
	</section>

	<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="flex flex-wrap items-start justify-between gap-2">
			<div>
				<div class="flex flex-wrap items-center gap-2">
					<h2 class="text-sm font-bold text-white">Active playbook</h2>
					<span class="rounded bg-purple-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-purple-300">
						v{agentStore.activePlaybookVersion}
					</span>
					{#if agentStore.activePlaybookVersion === 1}
						<span class="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
							Initial playbook (version 1)
						</span>
					{/if}
				</div>
				<p class="mt-1 max-w-3xl text-[11px] leading-relaxed text-slate-400">
					{agentStore.activePlaybook.note}
				</p>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				{#if dirty}
					<span class="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-300">
						Unsaved changes
					</span>
				{/if}
				<button
					type="button"
					disabled={!dirty || saving}
					onclick={loadActiveRules}
					class="cursor-pointer rounded-lg border border-slate-700 px-3 py-1.5 text-[10px] font-semibold text-slate-300 transition hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
				>
					Discard edits
				</button>
				<button
					type="button"
					disabled={!dirty || saving}
					onclick={() => void saveRules()}
					class="flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-[10px] font-extrabold text-[#06090e] transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
				>
					{#if agentStore.playbookSaving}
						<RefreshCw class="h-3 w-3 animate-spin" />
					{:else}
						<Save class="h-3 w-3" />
					{/if}
					Save as new version
				</button>
			</div>
		</div>

		<p class="mt-2 rounded-lg border border-slate-800 bg-[#080d14] px-2.5 py-2 text-[10px] leading-relaxed text-slate-400">
			Risk preferences live here, not in settings: position sizes, number of positions, daily loss, confidence and slippage are rules the Coach can revise and you can edit. Up to 8 active rules per agent are injected into the agent's prompt on top of its role card. The Coach has no rules of its own in the initial playbook.
		</p>

		{#if editError}
			<div class="mt-2 flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/5 px-2.5 py-2 text-[10px] text-rose-200">
				<TriangleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0" /> {editError}
			</div>
		{/if}

		<div class="mt-3 grid gap-3 lg:grid-cols-2">
			{#each ALL_AGENT_IDS as agentId (agentId)}
				{#if agentId !== 'coach' || editable[agentId].length > 0 || agentStore.activePlaybook.rules.some((rule) => rule.targetAgent === 'coach')}
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-3">
						<div class="mb-2 flex items-center justify-between gap-2">
							<div>
								<h3 class="text-xs font-bold text-white">{AGENT_LABELS[agentId]}</h3>
								{#if agentId === 'coach'}
									<p class="text-[10px] text-slate-500">Optional rules; initial playbook has none for the Coach.</p>
								{:else}
									<p class="text-[10px] text-slate-500">{editable[agentId].length}/8 active rules</p>
								{/if}
							</div>
							<button
								type="button"
								disabled={editable[agentId].length >= 8}
								onclick={() => addRule(agentId)}
								class="flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 px-2 py-1 text-[9px] font-bold text-slate-300 transition hover:border-slate-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
							>
								<Plus class="h-3 w-3" /> Add rule
							</button>
						</div>
						{#if editable[agentId].length === 0}
							<p class="rounded-lg border border-dashed border-slate-800 px-2.5 py-2 text-[10px] text-slate-500">
								No rules for this agent{agentId === 'coach' ? ' (its behavior comes from the role card)' : ''}.
							</p>
						{:else}
							<div class="space-y-1.5">
								{#each editable[agentId] as _, index (index)}
									<div class="flex items-start gap-1.5">
										<span class="mt-2 w-4 shrink-0 text-right font-mono text-[9px] text-slate-600">{index + 1}</span>
										<textarea
											rows="2"
											maxlength="400"
											value={editable[agentId][index]}
											oninput={(event) => {
												const next = [...editable[agentId]];
												next[index] = event.currentTarget.value;
												editable[agentId] = next;
												markDirty();
											}}
											class="min-h-[42px] w-full flex-1 resize-y rounded-lg border border-slate-800 bg-[#06090e] px-2 py-1.5 text-[10px] leading-relaxed text-slate-200 outline-none focus:border-purple-500/60"
										></textarea>
										<button
											type="button"
											aria-label="Remove rule"
											onclick={() => removeRule(agentId, index)}
											class="mt-1 cursor-pointer rounded p-1 text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-300"
										>
											<Trash2 class="h-3 w-3" />
										</button>
									</div>
								{/each}
							</div>
						{/if}
					</div>
				{/if}
			{/each}
		</div>

		<div class="mt-3 flex flex-wrap items-end gap-2">
			<label class="min-w-[220px] flex-1">
				<span class="mb-1 block text-[9px] font-bold tracking-wider text-slate-500 uppercase">Version note (optional)</span>
				<input
					type="text"
					bind:value={note}
					maxlength="200"
					placeholder="Why are you changing the playbook?"
					class="w-full rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 text-[10px] text-slate-200 outline-none placeholder:text-slate-600 focus:border-purple-500/60"
				/>
			</label>
			<button
				type="button"
				disabled={!dirty || saving}
				onclick={() => void saveRules()}
				class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-[10px] font-bold text-emerald-300 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
			>
				<Save class="h-3 w-3" /> Save playbook rules
			</button>
		</div>
	</section>

	<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="mb-3 flex items-center gap-2">
			<History class="h-4 w-4 text-purple-300" />
			<h2 class="text-sm font-bold text-white">Version history</h2>
			<span class="font-mono text-[10px] text-slate-500">{versions.length} version{versions.length === 1 ? '' : 's'}</span>
		</div>
		<div class="space-y-2">
			{#each versions as version (version.version)}
				<div class="rounded-xl border p-3 {version.version === agentStore.activePlaybookVersion ? 'border-emerald-500/35 bg-emerald-500/[0.04]' : 'border-slate-800/80 bg-[#080d14]'}">
					<div class="flex flex-wrap items-start justify-between gap-2">
						<div class="min-w-0">
							<div class="flex flex-wrap items-center gap-2">
								<span class="font-mono text-xs font-extrabold text-white">v{version.version}</span>
								{#if version.version === agentStore.activePlaybookVersion}
									<span class="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-300">
										Active
									</span>
								{/if}
								{#if version.version === 1}
									<span class="rounded border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 text-[9px] text-slate-400">
										Initial playbook
									</span>
								{/if}
								<span class="font-mono text-[9px] text-slate-500">{formatDateTime(version.createdAt)}</span>
								<span class="font-mono text-[9px] text-slate-500">{version.rules.length} rules</span>
							</div>
							<p class="mt-1 text-[10px] leading-relaxed text-slate-400">{version.note}</p>
						</div>
						{#if version.version !== agentStore.activePlaybookVersion}
							<button
								type="button"
								disabled={saving}
								onclick={() => void agentStore.rollbackPlaybook(version.version)}
								class="flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-[10px] font-bold text-slate-300 transition hover:border-purple-500/40 hover:text-purple-200 disabled:cursor-not-allowed disabled:opacity-40"
							>
								<RotateCcw class="h-3 w-3" /> Roll back to v{version.version}
							</button>
						{/if}
					</div>
					<details class="mt-2">
						<summary class="cursor-pointer text-[10px] font-semibold text-slate-500 hover:text-slate-300">
							Show rules
						</summary>
						<div class="mt-2 space-y-2">
							{#each rulesByAgent(version.version) as group (group.agentId)}
								<div>
									<div class="text-[9px] font-bold tracking-wider text-slate-500 uppercase">{AGENT_LABELS[group.agentId]}</div>
									<ol class="mt-0.5 list-decimal space-y-0.5 pl-4 text-[10px] leading-relaxed text-slate-300">
										{#each group.rules as rule (rule)}
											<li>{rule}</li>
										{/each}
									</ol>
								</div>
							{/each}
						</div>
					</details>
				</div>
			{/each}
		</div>

		{#if agentStore.legacyPlaybooks && agentStore.legacyPlaybooks.length > 0}
			<div class="mt-3 rounded-xl border border-slate-800/80 bg-[#080d14] p-3">
				<div class="text-[10px] font-bold tracking-wider text-slate-500 uppercase">
					Archived legacy playbooks (read-only, never injected into prompts)
				</div>
				<div class="mt-1.5 space-y-1">
					{#each agentStore.legacyPlaybooks as legacy (legacy.version)}
						<div class="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
							<span class="font-mono">legacy v{legacy.version}</span>
							<span>{legacy.rules.length} rules · {formatDateTime(legacy.createdAt)}</span>
						</div>
					{/each}
				</div>
			</div>
		{/if}
	</section>
</div>
