<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { X, ExternalLink, ArrowUpRight, Eye, EyeOff, RefreshCw, Sparkles } from '@lucide/svelte';
	import DecisionCard from './DecisionCard.svelte';
	import RatingForm from '../RatingForm.svelte';
	import { store } from '#lib/store.svelte.ts';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { AGENT_LABELS } from '#lib/agent/defaults.ts';
	import { formatPrice, formatQty, formatUsdc } from '#lib/market.ts';
	import {
		formatDate,
		formatDateTime,
		formatDuration,
		shortMint,
		signedUsdc
	} from '#lib/trading/display.ts';
	import { priceForMint } from '#lib/trading/metrics.ts';
	import type { Position } from '#lib/trading/types.ts';

	let { position, onclose }: { position: Position; onclose: () => void } = $props();

	let token = $derived(store.tokenByMint.get(position.mint));
	let isOpen = $derived(position.status === 'open');
	let currentPrice = $derived(priceForMint(store.priceByMint, position.mint, position.avgEntry));
	let valueUsdc = $derived(isOpen ? position.remainingAmount * currentPrice : 0);
	let unrealizedPnl = $derived(isOpen ? valueUsdc - position.costBasis : 0);
	let unrealizedPct = $derived(
		isOpen && position.costBasis > 0 ? (unrealizedPnl / position.costBasis) * 100 : 0
	);
	let returnPct = $derived(
		position.investedUsdc > 0 ? (position.realizedPnlUsd / position.investedUsdc) * 100 : null
	);
	let duration = $derived(formatDuration(position.openedAt, position.closedAt ?? Date.now()));
	let fills = $derived([...position.fills].sort((a, b) => a.timestamp - b.timestamp));
	let plan = $derived(agentStore.positionPlans.find((item) => item.positionId === position.id));
	let reviews = $derived(agentStore.reviews.filter((item) => item.positionId === position.id));
	let watched = $derived(position.openedBy === 'agent' || position.teamWatch === true);
	let watchBusy = $derived(agentStore.busyPositionId === position.id);
	let isManualClose = $derived(
		position.status === 'closed' && position.closeDecision?.kind !== 'agent'
	);

	function distancePct(price: number): string {
		if (!(currentPrice > 0) || !(price > 0)) return '-';
		const pct = (price / currentPrice - 1) * 100;
		return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
	}

	function stepClass(status: string): string {
		if (status === 'taken') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
		if (status === 'triggered') return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
		if (status === 'cancelled') return 'border-slate-700 bg-slate-800/70 text-slate-400';
		return 'border-slate-700 bg-slate-800/70 text-slate-300';
	}

	async function toggleTeamWatch(enabled: boolean) {
		if (watchBusy) return;
		await agentStore.toggleTeamWatch(position.id, enabled);
	}

	async function askTeamReview() {
		if (watchBusy) return;
		await agentStore.reviewOpenPosition(position.id, 'manual-close');
	}

	function reviewDecision(review: { decisionId?: string }) {
		return review.decisionId
			? agentStore.decisions.find((item) => item.id === review.decisionId)
			: undefined;
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') onclose();
	}

	onMount(() => {
		document.addEventListener('keydown', handleKeydown);
	});
	onDestroy(() => {
		document.removeEventListener('keydown', handleKeydown);
	});
</script>

<div class="fixed inset-0 z-50 flex justify-end">
	<div class="absolute inset-0 bg-black/70 backdrop-blur-sm" role="presentation" onclick={onclose}></div>
	<div
		class="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-slate-800 bg-[#0b1017] shadow-2xl"
		role="dialog"
		aria-modal="true"
		aria-labelledby="position-detail-title"
	>
		<header class="flex items-start justify-between gap-3 border-b border-slate-800/80 bg-[#080d14] p-4">
			<div class="flex min-w-0 items-center gap-3">
				<div
					class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-extrabold text-[#06090e]"
					style="background: {token?.accent ?? '#9945ff'}"
				>
					{position.symbol.slice(0, 2)}
				</div>
				<div class="min-w-0">
					<div class="flex flex-wrap items-center gap-2">
						<h2 id="position-detail-title" class="truncate text-sm font-extrabold text-white">
							{position.symbol} / USDC
						</h2>
						<span
							class="rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase {isOpen
								? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
								: 'border-slate-600 bg-slate-800 text-slate-300'}"
						>
							{position.status}
						</span>
						{#if position.migrated}
							<span class="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-semibold text-slate-400">
								Imported from history
							</span>
						{/if}
					</div>
					<div class="mt-0.5 truncate font-mono text-[10px] text-slate-500" title={position.mint}>
						{token?.name ?? position.symbol} · {shortMint(position.mint)}
					</div>
				</div>
			</div>
			<div class="flex shrink-0 items-center gap-1.5">
				<a
					href={`/terminal?token=${encodeURIComponent(position.mint)}`}
					class="flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[10px] font-bold text-emerald-300 transition hover:bg-emerald-500/20"
				>
					Open in terminal <ArrowUpRight class="h-3 w-3" />
				</a>
				<button
					type="button"
					onclick={onclose}
					aria-label="Close position detail"
					class="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
				>
					<X class="h-4 w-4" />
				</button>
			</div>
		</header>

		<div class="flex-1 space-y-4 overflow-y-auto p-4">
			<section class="grid grid-cols-2 gap-2 sm:grid-cols-3">
				{#if isOpen}
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Size</div>
						<div class="mt-1 font-mono text-xs font-bold text-white">{formatQty(position.remainingAmount)}</div>
					</div>
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Avg Entry</div>
						<div class="mt-1 font-mono text-xs font-bold text-white">{formatPrice(position.avgEntry)}</div>
					</div>
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Current Price</div>
						<div class="mt-1 font-mono text-xs font-bold text-white">{formatPrice(currentPrice)}</div>
					</div>
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Value</div>
						<div class="mt-1 font-mono text-xs font-bold text-white">{formatUsdc(valueUsdc)}</div>
					</div>
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Unrealized PnL</div>
						<div class="mt-1 font-mono text-xs font-bold {unrealizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}">
							{signedUsdc(unrealizedPnl)}
							<span class="ml-1 text-[10px] opacity-80">({unrealizedPct >= 0 ? '+' : ''}{unrealizedPct.toFixed(2)}%)</span>
						</div>
					</div>
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Fees</div>
						<div class="mt-1 font-mono text-xs font-bold text-slate-200">{formatUsdc(position.feesUsdc)}</div>
					</div>
				{:else}
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Invested</div>
						<div class="mt-1 font-mono text-xs font-bold text-white">{formatUsdc(position.investedUsdc)}</div>
					</div>
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Returned</div>
						<div class="mt-1 font-mono text-xs font-bold text-white">{formatUsdc(position.returnedUsdc)}</div>
					</div>
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Net PnL</div>
						<div class="mt-1 font-mono text-xs font-bold {position.realizedPnlUsd >= 0 ? 'text-emerald-300' : 'text-rose-300'}">
							{signedUsdc(position.realizedPnlUsd)}
						</div>
					</div>
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Return</div>
						<div class="mt-1 font-mono text-xs font-bold {returnPct === null ? 'text-slate-400' : returnPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}">
							{returnPct === null ? '—' : `${returnPct >= 0 ? '+' : ''}${returnPct.toFixed(2)}%`}
						</div>
					</div>
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Fees</div>
						<div class="mt-1 font-mono text-xs font-bold text-slate-200">{formatUsdc(position.feesUsdc)}</div>
					</div>
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Duration</div>
						<div class="mt-1 font-mono text-xs font-bold text-white">{duration}</div>
					</div>
				{/if}
				<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
					<div class="text-[9px] tracking-wider text-slate-500 uppercase">Opened</div>
					<div class="mt-1 font-mono text-[10px] font-semibold text-slate-200">{formatDateTime(position.openedAt)}</div>
					<div class="mt-0.5 text-[9px] text-slate-500">
						{position.openedBy === 'agent' ? 'By AI' : position.openedBy === 'system' ? 'By limit order' : 'By you'}
					</div>
				</div>
				{#if !isOpen}
					<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
						<div class="text-[9px] tracking-wider text-slate-500 uppercase">Closed</div>
						<div class="mt-1 font-mono text-[10px] font-semibold text-slate-200">{formatDateTime(position.closedAt)}</div>
						<div class="mt-0.5 text-[9px] text-slate-500">Held {duration}</div>
					</div>
				{/if}
			</section>

			<DecisionCard decision={position.openDecision} title="Opening decision" migrated={position.migrated} />

			{#if position.closeDecision}
				<DecisionCard decision={position.closeDecision} title="Closing decision" migrated={position.migrated} />
			{:else if isOpen}
				<p class="rounded-xl border border-dashed border-slate-800 px-3 py-2.5 text-[11px] text-slate-500">
					This position is still open — there is no closing record yet.
				</p>
			{/if}

			{#if isOpen}
				<section class="rounded-xl border border-slate-800/80 bg-[#080d14] p-3.5">
					<div class="flex flex-wrap items-start justify-between gap-2">
						<div>
							<div class="flex items-center gap-2">
								<h3 class="text-xs font-bold text-white">AI team watch and plan</h3>
								{#if watched}
									<span class="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold text-emerald-300">
										{position.openedBy === 'agent' ? 'Team position' : 'Team watch on'}
									</span>
								{:else}
									<span class="rounded-full border border-slate-700 bg-slate-800/70 px-2 py-0.5 text-[9px] font-semibold text-slate-400">
										Not watched
									</span>
								{/if}
							</div>
							<p class="mt-1 text-[10px] leading-relaxed text-slate-500">
								{#if position.openedBy === 'agent'}
									The team opened this position and watches its take-profit steps and virtual stop-loss automatically. The stop only starts a review — it never sells by itself.
								{:else if watched}
									The team watches this position: the Analyst plan and Advocate stop-loss trigger reviews, not automatic sales.
								{:else}
									Turn on the team watch to let the Analyst add take-profit steps and the Advocate add a virtual stop-loss. The plan is created on the next scheduler tick.
								{/if}
							</p>
						</div>
						{#if position.openedBy !== 'agent'}
							<button
								type="button"
								disabled={watchBusy}
								onclick={() => void toggleTeamWatch(!watched)}
								class="flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[10px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50 {watched
									? 'border-slate-600 bg-slate-800/70 text-slate-300 hover:text-white'
									: 'border-purple-500/35 bg-purple-500/10 text-purple-200 hover:bg-purple-500/20'}"
							>
								{#if watchBusy}
									<RefreshCw class="h-3 w-3 animate-spin" />
								{:else if watched}
									<EyeOff class="h-3 w-3" />
								{:else}
									<Eye class="h-3 w-3" />
								{/if}
								{watched ? 'Turn off team watch' : 'Let the team watch this position'}
							</button>
						{/if}
					</div>

					{#if watched && !plan}
						<p class="mt-2.5 rounded-lg border border-dashed border-slate-800 px-2.5 py-2 text-[10px] text-slate-500">
							No plan yet. It is created within one scheduler tick (Analyst take-profit steps + Advocate virtual stop-loss).
						</p>
					{/if}

					{#if plan}
						<div class="mt-3 space-y-2">
							<div>
								<div class="mb-1 text-[9px] font-bold tracking-wider text-slate-500 uppercase">Take-profit steps</div>
								{#if plan.takeProfitSteps.length === 0}
									<p class="text-[10px] text-slate-500">No take-profit steps on this plan.</p>
								{:else}
									<div class="space-y-1">
										{#each plan.takeProfitSteps as step (step.id)}
											<div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-[#0c121b] px-2.5 py-1.5 font-mono text-[10px]">
												<span class="text-slate-200">
													{formatPrice(step.price)}
													<span class="ml-1 text-slate-500">close {step.closePct}%</span>
													<span class="ml-1 text-slate-400">{distancePct(step.price)}</span>
												</span>
												<span class="rounded border px-1.5 py-0.5 text-[8px] font-bold uppercase {stepClass(step.status)}">
													{step.status}
												</span>
											</div>
										{/each}
									</div>
								{/if}
							</div>
							<div>
								<div class="mb-1 text-[9px] font-bold tracking-wider text-slate-500 uppercase">Virtual stop-loss</div>
								{#if plan.stopLoss}
									<div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/20 bg-rose-500/[0.04] px-2.5 py-1.5 font-mono text-[10px]">
										<span class="text-rose-200">
											{formatPrice(plan.stopLoss.price)}
											<span class="ml-1 text-slate-400">{distancePct(plan.stopLoss.price)}</span>
										</span>
										<span class="rounded border px-1.5 py-0.5 text-[8px] font-bold uppercase {stepClass(plan.stopLoss.status)}">
											{plan.stopLoss.status}
										</span>
									</div>
								{:else}
									<p class="text-[10px] text-slate-500">No virtual stop-loss attached.</p>
								{/if}
							</div>
						</div>
					{/if}

					<div class="mt-3 flex flex-wrap items-center gap-2">
						{#if watched}
							<button
								type="button"
								disabled={watchBusy}
								onclick={() => void askTeamReview()}
								class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-purple-500/30 bg-purple-500/10 px-2.5 py-1.5 text-[10px] font-bold text-purple-200 transition hover:bg-purple-500/20 disabled:cursor-not-allowed disabled:opacity-50"
							>
								{#if watchBusy}
									<RefreshCw class="h-3 w-3 animate-spin" />
								{:else}
									<Sparkles class="h-3 w-3" />
								{/if}
								Ask the team to review now
							</button>
						{/if}
						<a
							href="/agent?tab=decisions"
							class="text-[10px] font-bold text-purple-300 transition hover:text-purple-200"
						>
							Open plans and reviews in AI Trading Team
						</a>
					</div>
				</section>
			{/if}

			{#if reviews.length > 0}
				<section class="rounded-xl border border-slate-800/80 bg-[#080d14] p-3.5">
					<h3 class="text-xs font-bold text-white">Position reviews ({reviews.length})</h3>
					<div class="mt-2 space-y-2">
						{#each reviews as review (review.id)}
							<div class="rounded-lg border border-slate-800/70 bg-[#0c121b] p-2.5">
								<div class="flex flex-wrap items-center justify-between gap-1.5">
									<div class="flex flex-wrap items-center gap-1.5">
										<span class="rounded bg-slate-800/80 px-1.5 py-0.5 text-[9px] font-bold text-slate-300 uppercase">
											{review.trigger}
										</span>
										{#if reviewDecision(review)}
											<a
												href={`/agent?tab=decisions&decision=${encodeURIComponent(reviewDecision(review)?.id ?? '')}`}
												class="rounded border border-purple-500/30 bg-purple-500/10 px-1.5 py-0.5 text-[9px] font-bold text-purple-200"
											>
												{reviewDecision(review)?.action} · {reviewDecision(review)?.executionStatus}
											</a>
										{:else if review.decisionId}
											<span class="text-[9px] text-slate-500">Decision no longer stored</span>
										{:else}
											<span class="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">
												review in progress
											</span>
										{/if}
									</div>
									<span class="font-mono text-[9px] text-slate-500">{formatDateTime(review.createdAt)}</span>
								</div>
								{#if review.note}
									<p class="mt-1 text-[10px] text-slate-400">{review.note}</p>
								{/if}
								{#each review.participants as participant (participant.signalId)}
									<div class="mt-1 text-[10px] leading-relaxed text-slate-300">
										<span class="font-bold text-slate-100">{AGENT_LABELS[participant.agent] ?? participant.agent}:</span>
										{participant.summary}
									</div>
								{/each}
							</div>
						{/each}
					</div>
				</section>
			{/if}

			{#if position.aiCloseReview && position.aiCloseReview.length > 0}
				<section class="rounded-xl border border-purple-500/25 bg-purple-500/5 p-3.5">
					<h3 class="text-xs font-bold text-white">AI team comments on this close</h3>
					<div class="mt-2 space-y-2">
						{#each position.aiCloseReview as comment, index (index)}
							<div class="rounded-lg border border-slate-800/80 bg-[#080d14] p-2.5 text-[11px] text-slate-300">
								<div class="mb-1 flex items-center justify-between font-mono text-[9px] text-slate-500">
									<span class="font-bold uppercase text-purple-300">{comment.agent}</span>
									<span>{formatDateTime(comment.createdAt)}</span>
								</div>
								{comment.comment}
							</div>
						{/each}
					</div>
				</section>
			{/if}

			{#if position.status === 'closed'}
				<section class="rounded-xl border border-slate-800/80 bg-[#080d14] p-3.5">
					<div class="flex flex-wrap items-start justify-between gap-2">
						<div>
							<h3 class="text-xs font-bold text-white">Ask the AI team about this close</h3>
							<p class="mt-1 max-w-md text-[10px] leading-relaxed text-slate-500">
								{#if isManualClose}
									Get a short comment from the Analyst, the Researcher and the Supervisor. The comments are stored next to your rating and weighed by the Coach during introspection.
								{:else}
									This position was closed by the team; its closing decision is recorded above. You can still ask the team for a short comment stored next to your rating.
								{/if}
							</p>
						</div>
						<button
							type="button"
							disabled={watchBusy || !agentStore.teamEnabled}
							onclick={() => void agentStore.askTeamAboutClose(position.id)}
							title={!agentStore.teamEnabled ? 'Switch the AI Trading Team on first' : undefined}
							class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-purple-500/35 bg-purple-500/10 px-3 py-1.5 text-[10px] font-bold text-purple-200 transition hover:bg-purple-500/20 disabled:cursor-not-allowed disabled:opacity-45"
						>
							{#if watchBusy}
								<RefreshCw class="h-3 w-3 animate-spin" />
							{:else}
								<Sparkles class="h-3 w-3" />
							{/if}
							Ask the AI team
						</button>
					</div>
				</section>
			{/if}

			<section class="rounded-xl border border-slate-800/80 bg-[#080d14] p-3.5">
				<div class="flex items-center justify-between">
					<h3 class="text-xs font-bold text-white">Your rating</h3>
					<span class="text-[10px] text-slate-500">
						{isOpen ? 'Available after the position closes' : position.rating ? 'Saved' : 'Invitation to rate'}
					</span>
				</div>
				<div class="mt-2.5">
					{#if !isOpen}
						{#key position.id}
							<RatingForm {position} />
						{/key}
					{:else}
						<p class="rounded-xl border border-dashed border-slate-800 p-3 text-[11px] text-slate-500">
							Only closed positions can be rated. Once this position closes, you can score the decision
							from 1 to 5 stars with a comment.
						</p>
					{/if}
				</div>
			</section>

			<section class="rounded-xl border border-slate-800/80 bg-[#080d14] p-3.5">
				<div class="flex items-center justify-between">
					<h3 class="text-xs font-bold text-white">Fill timeline</h3>
					<span class="font-mono text-[10px] text-slate-500">{fills.length} fill{fills.length === 1 ? '' : 's'}</span>
				</div>
				{#if fills.length === 0}
					<p class="mt-2.5 text-[11px] text-slate-500">No fills were recorded for this position.</p>
				{:else}
					<div class="mt-2.5 space-y-2">
						{#each fills as fill (fill.id)}
							<div class="rounded-lg border border-slate-800/70 bg-[#0c121b] p-2.5">
								<div class="flex flex-wrap items-center justify-between gap-2">
									<div class="flex flex-wrap items-center gap-1.5">
										<span
											class="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase {fill.side === 'buy'
												? 'bg-emerald-500/15 text-emerald-300'
												: 'bg-rose-500/15 text-rose-300'}"
										>
											{fill.side}
										</span>
										<span class="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-semibold text-slate-400 uppercase">
											{fill.orderType}
										</span>
										<span class="text-[10px] text-slate-500">
											{fill.actor === 'agent' ? 'AI' : fill.actor === 'system' ? 'Limit order' : 'You'}
										</span>
									</div>
									<span class="font-mono text-[9px] text-slate-500">{formatDateTime(fill.timestamp)}</span>
								</div>
								<div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-slate-300">
									<span>{formatQty(fill.tokenAmount)} @ {formatPrice(fill.price)}</span>
									<span class="text-slate-400">{formatUsdc(fill.usdcValue)}</span>
									<span class="text-slate-500">fee {formatUsdc(fill.feeUsdc)}</span>
									{#if fill.realizedPnl !== undefined}
										<span class="font-semibold {fill.realizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}">
											PnL {signedUsdc(fill.realizedPnl)}
										</span>
									{/if}
								</div>
								{#if fill.decision.note}
									<div class="mt-1.5 text-[10px] text-slate-400">Note: {fill.decision.note}</div>
								{/if}
							</div>
						{/each}
					</div>
				{/if}
			</section>
		</div>

		<footer class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 bg-[#080d14] px-4 py-3">
			<span class="font-mono text-[9px] text-slate-500">Position {position.id}</span>
			<a
				href={`/terminal?token=${encodeURIComponent(position.mint)}`}
				class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-bold text-emerald-300 transition hover:bg-emerald-500/20"
			>
				Open in terminal <ExternalLink class="h-3.5 w-3.5" />
			</a>
		</footer>
	</div>
</div>
