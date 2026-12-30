<script lang="ts">
	import { ClipboardList, X } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { formatPrice, formatQty, formatUsdc } from '#lib/market.ts';
	import { formatDateTime } from '#lib/trading/display.ts';

	let token = $derived(store.selectedToken);
	let tokenOrders = $derived(store.openOrders.filter((order) => order.mint === token.mint));
	let otherOrdersCount = $derived(
		store.openOrders.filter((order) => order.mint !== token.mint).length
	);
</script>

<section class="border-b border-slate-800/80 bg-[#0c1118] p-3">
	<div class="mb-2 flex items-center justify-between gap-2">
		<h3 class="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-slate-300 uppercase">
			<ClipboardList class="h-3.5 w-3.5 text-sky-400" />
			Open orders · {token.symbol}
		</h3>
		<span class="font-mono text-[10px] text-slate-500">{tokenOrders.length}</span>
	</div>

	{#if tokenOrders.length === 0}
		<p class="rounded-lg border border-dashed border-slate-800 px-3 py-3 text-[11px] text-slate-500">
			No open orders for this token.
		</p>
	{:else}
		<div class="space-y-1.5">
			{#each tokenOrders as order (order.id)}
				<div class="flex items-start justify-between gap-2 rounded-lg border border-slate-800/70 bg-[#080d14] px-2.5 py-2">
					<div class="min-w-0">
						<div class="flex flex-wrap items-center gap-1.5">
							<span
								class="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase {order.side === 'buy'
									? 'bg-emerald-500/15 text-emerald-300'
									: 'bg-rose-500/15 text-rose-300'}"
							>
								Limit {order.side === 'buy' ? 'buy' : 'sell'}
							</span>
							<span class="font-mono text-[10px] font-semibold text-amber-300">
								{order.side === 'buy' ? '≤' : '≥'} {formatPrice(order.triggerPrice)}
							</span>
						</div>
						<div class="mt-1 font-mono text-[10px] text-slate-300">
							{formatQty(order.tokenAmount)} {order.symbol} · {formatUsdc(order.usdcValue)}
						</div>
						<div class="mt-0.5 font-mono text-[9px] text-slate-500">
							{formatDateTime(order.createdAt)}
						</div>
					</div>
					<button
						type="button"
						onclick={() => store.cancelOrder(order.id)}
						aria-label="Cancel {order.side} limit order for {order.symbol}"
						class="flex shrink-0 cursor-pointer items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[10px] font-semibold text-slate-300 transition hover:border-rose-500/50 hover:text-rose-300"
					>
						<X class="h-3 w-3" /> Cancel
					</button>
				</div>
			{/each}
		</div>
	{/if}

	<div class="mt-2 flex items-center justify-between gap-2 text-[10px] text-slate-500">
		<span>
			{#if otherOrdersCount > 0}
				{otherOrdersCount} order{otherOrdersCount === 1 ? '' : 's'} on other tokens
			{:else}
				Orders fill automatically on the server.
			{/if}
		</span>
		<a href="/" class="font-semibold text-emerald-300 transition hover:text-emerald-200">
			All orders on dashboard
		</a>
	</div>
</section>
