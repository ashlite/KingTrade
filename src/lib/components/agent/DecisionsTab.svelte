<script lang="ts">
	import { onMount, tick } from 'svelte';
	import {
		CheckCircle2,
		XCircle,
		Clock,
		ShieldCheck,
		ShieldAlert,
		ExternalLink,
		List,
		ArrowUpRight,
		RefreshCw
	} from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { AGENT_LABELS } from '#lib/agent/defaults.ts';
	import { formatTimeAgo, formatPrice, formatUsdc } from '#lib/market.ts';
	import { formatDateTime } from '#lib/trading/display.ts';
	import type { AgentDecision, PositionPlan, PositionReview } from '#lib/agent/types.ts';

	let { highlightDecisionId = null }: { highlightDecisionId?: string | null } = $props();

	type FilterKey = 'all' | 'pending' | 'executed' | 'blocked' | 'hold' | 'expired' | 'rejected' | 'advisory';
	let filter = $state<FilterKey>('all');

	const FILTERS: Array<{ key: FilterKey; label: string }> = [
		{ key: 'all', label: 'All' },
		{ key: 'pending', label: 'Waiting approval' },
		{ key: 'executed', label: 'Executed' },
		{ key: 'blocked', label: 'Refused' },
		{ key: 'hold', label: 'Hold' },
		{ key: 'rejected', label: 'Rejected' },
		{ key: 'advisory', label: 'Advisory' },
		{ key: 'expired', label: 'Expired' }
	];

	function statusKey(decision: AgentDecision): FilterKey {
		if (decision.approval === 'expired') return 'expired';
		if (decision.approval === 'pending') {
			if (decision.expiresAt && decision.expiresAt <= agentStore.nowMs) return 'expired';
			return 'pending';
		}
		if (decision.executionStatus === 'blocked') return 'blocked';
		if (decision.executionStatus === 'executed') return 'executed';
		if (decision.approval === 'rejected' || decision.action === 'REJECT') return 'rejected';
		if (decision.action === 'HOLD' || decision.executionStatus === 'hold') return 'hold';
		if (decision.approval === 'not-needed' && decision.executionStatus === 'dismissed') return 'advisory';
		return 'executed';
	}

	function statusLabel(decision: AgentDecision): string {
		const key = statusKey(decision);
		if (key === 'pending') return 'Waiting for approval';
		if (key === 'executed') return 'Executed';
		if (key === 'blocked') return 'Refused (mechanical validation)';
		if (key === 'hold') return 'Hold';
		if (key === 'rejected') return 'Rejected';
		if (key === 'expired') return 'Approval expired';
		return 'Advisory — no order';
	}

	function statusClass(decision: AgentDecision): string {
		const key = statusKey(decision);
		if (key === 'executed') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
		if (key === 'pending') return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
		if (key === 'blocked' || key === 'rejected') return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
		if (key === 'expired') return 'border-slate-600 bg-slate-800 text-slate-300';
		return 'border-sky-500/30 bg-sky-500/10 text-sky-300';
	}

	let decisions = $derived(
		[...agentStore.decisions]
			.sort((a, b) => b.createdAt - a.createdAt)
			.filter((decision) => filter === 'all' || statusKey(decision) === filter)
	);

	let plans = $derived([...agentStore.positionPlans].sort((a, b) => b.updatedAt - a.updatedAt));
	let unplannedReviews = $derived(
		agentStore.reviews.filter(
			(review) => !review.decisionId && !agentStore.positionPlans.some((plan) => plan.positionId === review.positionId)
		)
	);

	function countFor(key: FilterKey): number {
		if (key === 'all') return agentStore.decisions.length;
		return agentStore.decisions.filter((decision) => statusKey(decision) === key).length;
	}

	function formatCountdown(target: number | null | undefined): string {
		if (!target) return '-';
		const seconds = Math.max(0, Math.ceil((target - agentStore.nowMs) / 1000));
		if (seconds >= 60) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
		return `${seconds}s`;
	}

	function signalFor(signalId: string) {
		return agentStore.signals.find((signal) => signal.id === signalId);
	}

	function inputStance(signalId: string): string {
		const signal = signalFor(signalId);
		if (!signal) return 'border-slate-700 bg-slate-800/70 text-slate-300';
		const verdict = signal.verdict.toLowerCase();
		if (['buy', 'legit', 'no_objection', 'signal'].includes(verdict)) {
			return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
		}
		if (['avoid', 'danger', 'strong_objection', 'object', 'suspicious'].includes(verdict)) {
			return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
		}
		return 'border-slate-700 bg-slate-800/70 text-slate-300';
	}

	function priceForPlan(plan: PositionPlan): number {
		const position = store.positionById(plan.positionId);
		const mint = plan.mint ?? position?.mint ?? '';
		return store.priceByMint.get(mint) ?? position?.avgEntry ?? 0;
	}

	function distancePct(price: number, current: number): string {
		if (!(current > 0) || !(price > 0)) return '-';
		const pct = ((price / current) - 1) * 100;
		return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
	}

	function reviewsFor(positionId: string): PositionReview[] {
		return agentStore.reviews.filter((review) => review.positionId === positionId);
	}

	function reviewDecision(review: PositionReview): AgentDecision | undefined {
		return review.decisionId ? agentStore.decisions.find((decision) => decision.id === review.decisionId) : undefined;
	}

	function positionIdFor(decision: AgentDecision): string | undefined {
		return (
			decision.positionId ??
			agentStore.reviews.find((review) => review.decisionId === decision.id)?.positionId
		);
	}

	function planStepClass(status: string): string {
		if (status === 'taken') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
		if (status === 'triggered') return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
		if (status === 'cancelled') return 'border-slate-700 bg-slate-800/70 text-slate-400';
		return 'border-slate-700 bg-slate-800/70 text-slate-300';
	}

	async function scrollToHighlight() {
		if (!highlightDecisionId) return;
		await tick();
		setTimeout(() => {
			document
				.getElementById(`decision-${highlightDecisionId}`)
				?.scrollIntoView({ block: 'center', behavior: 'smooth' });
		}, 250);
	}

	onMount(() => {
		void scrollToHighlight();
	});

	$effect(() => {
		if (highlightDecisionId) void scrollToHighlight();
	});
</script>

<div class="space-y-4">
	<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
			<div>
				<h2 class="text-sm font-bold text-white">Supervisor decisions</h2>
				<p class="mt-0.5 text-[11px] text-slate-500">
					Every decision records each agent's contribution, the mechanical validation and the execution outcome.
					No risk limit is applied in code — only a malformed or unfundable instruction is refused.
				</p>
			</div>
			<div class="flex flex-wrap gap-1.5">
				{#each FILTERS as item (item.key)}
					<button
						type="button"
						onclick={() => (filter = item.key)}
						aria-pressed={filter === item.key}
						class="cursor-pointer rounded-lg border px-2.5 py-1 text-[10px] font-bold transition {filter === item.key
							? 'border-purple-500/40 bg-purple-500/15 text-purple-200'
							: 'border-slate-800 bg-[#080d14] text-slate-400 hover:text-slate-200'}"
					>
						{item.label}
						<span class="ml-1 font-mono text-[9px] opacity-70">{countFor(item.key)}</span>
					</button>
				{/each}
			</div>
		</div>

		{#if decisions.length === 0}
			<div class="rounded-xl border border-dashed border-slate-800 p-6 text-center">
				<List class="mx-auto h-5 w-5 text-slate-600" />
				<p class="mt-2 text-xs font-semibold text-slate-300">No decisions in this view</p>
				<p class="mt-1 text-[11px] text-slate-500">
					Decisions are recorded by the Supervisor when proposals reach the last stage, when a position is reviewed or when the market regime is set.
				</p>
			</div>
		{:else}
			<div class="space-y-3">
				{#each decisions as decision (decision.id)}
					<article
						id={`decision-${decision.id}`}
						class="rounded-2xl border p-3.5 transition {highlightDecisionId === decision.id
							? 'border-purple-500/60 bg-[#10131d] shadow-lg shadow-purple-500/10'
							: 'border-slate-800/80 bg-[#080d14]'}"
					>
						<div class="flex flex-wrap items-start justify-between gap-2">
							<div class="flex flex-wrap items-center gap-2">
								<span class="rounded-md border border-slate-700 bg-[#0c121b] px-2 py-0.5 font-mono text-xs font-extrabold text-white">
									{decision.action}
								</span>
								<div>
									<div class="flex flex-wrap items-center gap-1.5">
										<h3 class="text-xs font-extrabold text-white">{decision.symbol}</h3>
										<span class="rounded bg-slate-800/80 px-1.5 py-0.5 text-[9px] font-semibold text-slate-400 uppercase">
											{decision.kind}
										</span>
										<span class="rounded bg-slate-800/80 px-1.5 py-0.5 text-[9px] font-semibold text-slate-400">
											{decision.source}
										</span>
									</div>
									<div class="mt-0.5 font-mono text-[9px] text-slate-500">
										{formatDateTime(decision.createdAt)} · confidence {decision.confidence}/100
										{#if decision.allocationPct !== undefined}
											· allocation {decision.allocationPct.toFixed(2)}%
										{/if}
										{#if decision.closePct !== undefined}
											· close {decision.closePct}%
										{/if}
										· Playbook v{decision.playbookVersion}
									</div>
								</div>
							</div>
							<div class="flex flex-wrap items-center gap-1.5">
								<span class="rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase {statusClass(decision)}">
									{statusLabel(decision)}
								</span>
								{#if statusKey(decision) === 'pending'}
									<span class="flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[9px] font-semibold text-amber-200">
										<Clock class="h-3 w-3" /> {formatCountdown(decision.expiresAt)}
									</span>
								{/if}
							</div>
						</div>

						<p class="mt-2.5 text-xs leading-relaxed text-slate-300">{decision.reasoning}</p>

						{#if statusKey(decision) === 'pending'}
							<div class="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.04] p-2.5">
								<span class="text-[10px] text-amber-200">
									Semi-auto mode: nothing executes before your approval. Approval expires 30 minutes after the decision.
								</span>
								<div class="ml-auto flex flex-wrap gap-1.5">
									<button
										type="button"
										disabled={Boolean(agentStore.busyDecisionId)}
										onclick={() => void agentStore.approveDecision(decision.id)}
										class="flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-[10px] font-extrabold text-[#06090e] transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
									>
										{#if agentStore.busyDecisionId === decision.id}
											<RefreshCw class="h-3 w-3 animate-spin" />
										{:else}
											<CheckCircle2 class="h-3 w-3" />
										{/if}
										Approve and execute
									</button>
									<button
										type="button"
										disabled={Boolean(agentStore.busyDecisionId)}
										onclick={() => void agentStore.rejectDecision(decision.id)}
										class="flex cursor-pointer items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[10px] font-bold text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
									>
										<XCircle class="h-3 w-3" /> Reject
									</button>
								</div>
							</div>
						{/if}

						{#if decision.validation.ok}
							<p class="mt-2.5 flex items-center gap-1.5 text-[10px] font-semibold text-emerald-300">
								<ShieldCheck class="h-3.5 w-3.5" /> Mechanical validation passed (well-formed instruction the account can fund)
							</p>
						{:else}
							<div class="mt-2.5 flex items-start gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/5 px-2.5 py-2 text-[10px] text-rose-200">
								<ShieldAlert class="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
								<div>
									<div class="font-semibold">Refused — logged reason{decision.validation.reasons.length === 1 ? '' : 's'}</div>
									<ul class="mt-0.5 list-disc space-y-0.5 pl-4">
										{#each decision.validation.reasons as reason (reason)}
											<li>{reason}</li>
										{/each}
									</ul>
								</div>
							</div>
						{/if}

						{#if decision.plan && (decision.plan.takeProfitSteps.length > 0 || decision.plan.stopLossPrice !== undefined)}
							<div class="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0c121b] px-2.5 py-2 text-[10px] text-slate-300">
								<span class="text-[9px] font-bold tracking-wider text-slate-500 uppercase">Plan</span>
								{#each decision.plan.takeProfitSteps as step, index (index)}
									<span class="rounded border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 font-mono">
										TP {formatPrice(step.price)} · {step.closePct}%
									</span>
								{/each}
								{#if decision.plan.stopLossPrice !== undefined}
									<span class="rounded border border-rose-500/25 bg-rose-500/10 px-1.5 py-0.5 font-mono text-rose-200">
										Stop {formatPrice(decision.plan.stopLossPrice)}
									</span>
								{/if}
							</div>
						{/if}

						{#if decision.inputs.length > 0}
							<div class="mt-3">
								<div class="mb-1.5 text-[9px] font-bold tracking-wider text-slate-500 uppercase">
									Inputs from the team ({decision.inputs.length})
								</div>
								<div class="space-y-1.5">
									{#each decision.inputs as input, index (index)}
										<div class="rounded-lg border border-slate-800/70 bg-[#0c121b] p-2.5">
											<div class="flex flex-wrap items-center justify-between gap-1.5">
												<div class="flex flex-wrap items-center gap-1.5">
													<span class="text-[10px] font-bold text-slate-100">{AGENT_LABELS[input.agent] ?? input.agent}</span>
													{#if signalFor(input.signalId)}
														<span class="rounded border px-1.5 py-0.5 text-[8px] font-bold uppercase {inputStance(input.signalId)}">
															{signalFor(input.signalId)?.verdict}
														</span>
														<span class="font-mono text-[8px] text-slate-500">{signalFor(input.signalId)?.model}</span>
													{/if}
												</div>
												<span class="font-mono text-[8px] text-slate-600">{input.signalId}</span>
											</div>
											<p class="mt-1 text-[10px] leading-relaxed text-slate-300">{input.summary}</p>
										</div>
									{/each}
								</div>
							</div>
						{/if}

						<div class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2.5">
							<span class="font-mono text-[9px] text-slate-500">
								{decision.usage.calls} LLM call{decision.usage.calls === 1 ? '' : 's'} · est. ${decision.usage.estimatedCostUsd.toFixed(4)}
							</span>
							<div class="flex flex-wrap items-center gap-2">
								{#if decision.mint}
									<a
										href={`/terminal?token=${encodeURIComponent(decision.mint)}`}
										class="flex items-center gap-1 text-[10px] font-bold text-emerald-300 transition hover:text-emerald-200"
									>
										Open terminal <ArrowUpRight class="h-3 w-3" />
									</a>
								{/if}
								{#if positionIdFor(decision)}
									<a
										href={`/?position=${encodeURIComponent(positionIdFor(decision) ?? '')}`}
										class="flex items-center gap-1 text-[10px] font-bold text-purple-300 transition hover:text-purple-200"
									>
										Open position on dashboard <ExternalLink class="h-3 w-3" />
									</a>
								{/if}
							</div>
						</div>
					</article>
				{/each}
			</div>
		{/if}
	</section>

	<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
			<div>
				<h2 class="text-sm font-bold text-white">Watched positions, plans and reviews</h2>
				<p class="mt-0.5 text-[11px] text-slate-500">
					Take-profit steps and the virtual stop-loss only start a review. The Supervisor decides partial close, full close or a higher trail; the stop never sells by itself.
				</p>
			</div>
			<span class="font-mono text-[10px] text-slate-500">{plans.length} plan{plans.length === 1 ? '' : 's'}</span>
		</div>

		{#if plans.length === 0 && unplannedReviews.length === 0}
			<div class="rounded-xl border border-dashed border-slate-800 p-6 text-center">
				<p class="text-xs font-semibold text-slate-300">No watched positions yet</p>
				<p class="mt-1 text-[11px] text-slate-500">
					Team positions get a plan automatically. On a position you opened, use "Let the team watch this position" on the dashboard or in the terminal.
				</p>
			</div>
		{:else}
			<div class="grid gap-3 lg:grid-cols-2">
				{#each plans as plan (plan.positionId)}
					<div class="rounded-2xl border border-slate-800/80 bg-[#080d14] p-3.5">
						<div class="flex flex-wrap items-start justify-between gap-2">
							<div>
								<div class="flex flex-wrap items-center gap-1.5">
									<h3 class="text-xs font-extrabold text-white">{plan.symbol}</h3>
									<span class="rounded border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 text-[9px] font-semibold text-slate-300 uppercase">
										{plan.origin === 'team' ? 'Team position' : 'Opt-in watch'}
									</span>
									{#if store.positionById(plan.positionId)}
										<span
											class="rounded-full border px-2 py-0.5 text-[9px] font-semibold uppercase {store.positionById(plan.positionId)?.status === 'open'
												? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
												: 'border-slate-600 bg-slate-800 text-slate-300'}"
										>
											{store.positionById(plan.positionId)?.status}
										</span>
									{/if}
								</div>
								<div class="mt-1 font-mono text-[10px] text-slate-400">
									Current {formatPrice(priceForPlan(plan))}
									{#if store.positionById(plan.positionId) && store.positionById(plan.positionId)?.status === 'open'}
										· {formatUsdc((store.positionById(plan.positionId)?.remainingAmount ?? 0) * priceForPlan(plan))} remaining
									{/if}
								</div>
							</div>
							<a
								href={`/?position=${encodeURIComponent(plan.positionId)}`}
								class="flex items-center gap-1 rounded-lg border border-purple-500/30 bg-purple-500/10 px-2.5 py-1.5 text-[10px] font-bold text-purple-200 transition hover:bg-purple-500/20"
							>
								Dashboard <ExternalLink class="h-3 w-3" />
							</a>
						</div>

						<div class="mt-3 space-y-1.5">
							<div class="text-[9px] font-bold tracking-wider text-slate-500 uppercase">Take-profit steps</div>
							{#if plan.takeProfitSteps.length === 0}
								<p class="text-[10px] text-slate-500">No take-profit steps attached to this plan.</p>
							{:else}
								{#each plan.takeProfitSteps as step (step.id)}
									<div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-[#0c121b] px-2.5 py-1.5">
										<div class="flex items-center gap-2 font-mono text-[10px]">
											<span class="text-slate-200">{formatPrice(step.price)}</span>
											<span class="text-slate-500">close {step.closePct}%</span>
											<span class="text-slate-400">{distancePct(step.price, priceForPlan(plan))}</span>
										</div>
										<span class="rounded border px-1.5 py-0.5 text-[8px] font-bold uppercase {planStepClass(step.status)}">
											{step.status}
										</span>
									</div>
								{/each}
							{/if}
						</div>

						<div class="mt-2.5">
							<div class="text-[9px] font-bold tracking-wider text-slate-500 uppercase">Virtual stop-loss</div>
							{#if plan.stopLoss}
								<div class="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/20 bg-rose-500/[0.04] px-2.5 py-1.5">
									<div class="flex items-center gap-2 font-mono text-[10px]">
										<span class="text-rose-200">{formatPrice(plan.stopLoss.price)}</span>
										<span class="text-slate-400">{distancePct(plan.stopLoss.price, priceForPlan(plan))}</span>
									</div>
									<span class="rounded border px-1.5 py-0.5 text-[8px] font-bold uppercase {planStepClass(plan.stopLoss.status)}">
										{plan.stopLoss.status}
									</span>
								</div>
							{:else}
								<p class="mt-1 text-[10px] text-slate-500">No virtual stop-loss attached yet.</p>
							{/if}
						</div>

						<div class="mt-3">
							<div class="mb-1.5 text-[9px] font-bold tracking-wider text-slate-500 uppercase">Reviews</div>
							{#if reviewsFor(plan.positionId).length === 0}
								<p class="text-[10px] text-slate-500">No review yet. A trigger starts one on the next scheduler tick.</p>
							{:else}
								<div class="space-y-1.5">
									{#each reviewsFor(plan.positionId).slice(0, 5) as review (review.id)}
										<div class="rounded-lg border border-slate-800/70 bg-[#0c121b] p-2.5">
											<div class="flex flex-wrap items-center justify-between gap-1.5">
												<div class="flex flex-wrap items-center gap-1.5">
													<span class="rounded bg-slate-800/80 px-1.5 py-0.5 text-[9px] font-bold text-slate-300 uppercase">
														{review.trigger}
													</span>
													<span class="text-[10px] text-slate-500">
														{review.participants.length} participant{review.participants.length === 1 ? '' : 's'}
													</span>
													{#if review.decisionId}
														{#if reviewDecision(review)}
															<a
																href={`/agent?tab=decisions&decision=${encodeURIComponent(reviewDecision(review)?.id ?? '')}`}
																class="rounded border border-purple-500/30 bg-purple-500/10 px-1.5 py-0.5 text-[9px] font-bold text-purple-200"
															>
																{reviewDecision(review)?.action} · {reviewDecision(review)?.executionStatus}
															</a>
														{:else}
															<span class="text-[9px] text-slate-500">Decision no longer stored</span>
														{/if}
													{:else}
														<span class="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">
															review in progress
														</span>
													{/if}
												</div>
												<span class="font-mono text-[9px] text-slate-500">{formatTimeAgo(review.createdAt)}</span>
											</div>
											{#if review.note}
												<p class="mt-1 text-[10px] text-slate-400">{review.note}</p>
											{/if}
											{#if review.participants.length > 0}
												<div class="mt-1 space-y-1">
													{#each review.participants as participant (participant.signalId)}
														<div class="text-[10px] leading-relaxed text-slate-300">
															<span class="font-bold text-slate-100">{AGENT_LABELS[participant.agent] ?? participant.agent}:</span>
															{participant.summary}
														</div>
													{/each}
												</div>
											{/if}
										</div>
									{/each}
								</div>
							{/if}
						</div>
					</div>
				{/each}
			</div>
		{/if}

		{#if unplannedReviews.length > 0}
			<div class="mt-3 rounded-xl border border-amber-500/20 bg-amber-500/[0.03] p-3">
				<div class="text-[10px] font-bold tracking-wider text-amber-300 uppercase">Other reviews</div>
				<div class="mt-2 space-y-1.5">
					{#each unplannedReviews as review (review.id)}
						<div class="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-300">
							<span>
								<span class="font-bold text-white">{review.symbol}</span> · {review.trigger} · {review.decisionId ? 'decided' : 'in progress'}
							</span>
							<span class="font-mono text-[9px] text-slate-500">{formatTimeAgo(review.createdAt)}</span>
						</div>
					{/each}
				</div>
			</div>
		{/if}
	</section>
</div>
