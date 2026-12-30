<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { X, ExternalLink, ArrowUpRight } from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import DecisionCard from './DecisionCard.svelte';
	import RatingForm from '../RatingForm.svelte';
	import { store } from '#lib/store.svelte.ts';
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

	function openInTerminal() {
		store.selectMint(position.mint);
		void goto('/');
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
				<button
					type="button"
					onclick={openInTerminal}
					class="flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[10px] font-bold text-emerald-300 transition hover:bg-emerald-500/20"
				>
					Open in terminal <ArrowUpRight class="h-3 w-3" />
				</button>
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
			<button
				type="button"
				onclick={openInTerminal}
				class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-bold text-emerald-300 transition hover:bg-emerald-500/20"
			>
				Open in terminal <ExternalLink class="h-3.5 w-3.5" />
			</button>
		</footer>
	</div>
</div>
