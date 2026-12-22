<script lang="ts">
	import { onMount, onDestroy, untrack } from 'svelte';
	import { store } from '#lib/store.svelte.ts';
	import {
		createTradeEntry,
		formatPriceRaw,
		formatQty,
		formatTimeAgo,
		generateOrderBook
	} from '#lib/market.ts';
	import type { TradeTapeEntry } from '#lib/types.ts';

	let activeTab = $state<'book' | 'trades'>('book');
	let recentTrades = $state<TradeTapeEntry[]>([]);
	let tapeTimer: ReturnType<typeof setInterval> | null = null;
	let lastSymbol = '';

	let token = $derived(store.selectedToken);
	let book = $derived(generateOrderBook(token.price, 8));

	function seedTrades(price: number) {
		const list: TradeTapeEntry[] = [];
		const now = Date.now();
		for (let i = 0; i < 18; i++) {
			const entry = createTradeEntry(price);
			entry.time = now - i * (1800 + Math.random() * 2400);
			list.push(entry);
		}
		recentTrades = list;
	}

	$effect(() => {
		const sym = store.selectedSymbol;
		if (sym !== lastSymbol) {
			lastSymbol = sym;
			untrack(() => {
				seedTrades(store.selectedToken.price);
			});
		}
	});

	onMount(() => {
		lastSymbol = store.selectedSymbol;
		seedTrades(store.selectedToken.price);
		tapeTimer = setInterval(() => {
			recentTrades = [createTradeEntry(store.selectedToken.price), ...recentTrades].slice(0, 22);
		}, 1600);
	});

	onDestroy(() => {
		if (tapeTimer) clearInterval(tapeTimer);
	});
</script>

<section class="flex h-full min-h-[260px] flex-col bg-[#0a0f16]">
	<!-- Tabs -->
	<div class="flex border-b border-slate-800/80 px-2 pt-1.5">
		<button
			onclick={() => (activeTab = 'book')}
			class="flex-1 cursor-pointer border-b-2 pb-2 text-[11px] font-bold transition {activeTab === 'book'
				? 'border-emerald-400 text-white'
				: 'border-transparent text-slate-500 hover:text-slate-300'}"
		>
			Order Book
		</button>
		<button
			onclick={() => (activeTab = 'trades')}
			class="flex-1 cursor-pointer border-b-2 pb-2 text-[11px] font-bold transition {activeTab === 'trades'
				? 'border-emerald-400 text-white'
				: 'border-transparent text-slate-500 hover:text-slate-300'}"
		>
			Transaksi
		</button>
	</div>

	{#if activeTab === 'book'}
		<!-- Headers -->
		<div class="grid grid-cols-3 px-3 py-1.5 text-[10px] font-medium text-slate-500">
			<span>Harga (USDC)</span>
			<span class="text-right">Jumlah ({token.symbol})</span>
			<span class="text-right">Total</span>
		</div>

		<div class="flex flex-1 flex-col justify-between overflow-hidden px-1 pb-1.5">
			<!-- Asks (Sells) -->
			<div class="flex flex-col gap-px">
				{#each book.asks as row (row.price)}
					<button
						onclick={() => store.setLimitPriceFromBook(row.price)}
						title="Klik untuk mengisi harga Limit"
						class="relative grid cursor-pointer grid-cols-3 items-center rounded-sm px-2 py-[3px] font-mono text-[11px] tabular-nums transition hover:bg-slate-800/60"
					>
						<div
							class="pointer-events-none absolute top-0 right-0 h-full rounded-sm bg-rose-500/12"
							style="width: {Math.min(100, row.depthPct)}%"
						></div>
						<span class="relative z-10 text-left font-medium text-rose-400">
							{formatPriceRaw(row.price)}
						</span>
						<span class="relative z-10 text-right text-slate-200">{formatQty(row.size)}</span>
						<span class="relative z-10 text-right text-slate-500">{formatQty(row.total)}</span>
					</button>
				{/each}
			</div>

			<!-- Mid / Spread Bar -->
			<div
				class="my-1.5 flex items-center justify-between rounded border border-slate-800/80 bg-[#0d131c] px-2.5 py-1"
			>
				<span
					class="font-mono text-xs font-bold tabular-nums {token.lastDirection === 'up'
						? 'text-emerald-400'
						: token.lastDirection === 'down'
							? 'text-rose-400'
							: 'text-white'}"
				>
					${formatPriceRaw(token.price)}
				</span>
				<span class="font-mono text-[10px] text-slate-500">
					Spread {book.spreadPct.toFixed(2)}%
				</span>
			</div>

			<!-- Bids (Buys) -->
			<div class="flex flex-col gap-px">
				{#each book.bids as row (row.price)}
					<button
						onclick={() => store.setLimitPriceFromBook(row.price)}
						title="Klik untuk mengisi harga Limit"
						class="relative grid cursor-pointer grid-cols-3 items-center rounded-sm px-2 py-[3px] font-mono text-[11px] tabular-nums transition hover:bg-slate-800/60"
					>
						<div
							class="pointer-events-none absolute top-0 right-0 h-full rounded-sm bg-emerald-500/12"
							style="width: {Math.min(100, row.depthPct)}%"
						></div>
						<span class="relative z-10 text-left font-medium text-emerald-400">
							{formatPriceRaw(row.price)}
						</span>
						<span class="relative z-10 text-right text-slate-200">{formatQty(row.size)}</span>
						<span class="relative z-10 text-right text-slate-500">{formatQty(row.total)}</span>
					</button>
				{/each}
			</div>
		</div>
	{:else}
		<!-- Trade Tape -->
		<div class="grid grid-cols-3 px-3 py-1.5 text-[10px] font-medium text-slate-500">
			<span>Harga</span>
			<span class="text-right">Jumlah</span>
			<span class="text-right">Waktu</span>
		</div>
		<div class="flex-1 overflow-y-auto px-1 pb-2">
			{#each recentTrades as entry (entry.id)}
				<div class="grid grid-cols-3 items-center rounded-sm px-2 py-[3px] font-mono text-[11px] tabular-nums hover:bg-slate-800/40">
					<span class={entry.side === 'buy' ? 'text-emerald-400' : 'text-rose-400'}>
						{formatPriceRaw(entry.price)}
					</span>
					<span class="text-right text-slate-200">{formatQty(entry.size)}</span>
					<span class="text-right text-[10px] text-slate-500">{formatTimeAgo(entry.time)}</span>
				</div>
			{/each}
		</div>
	{/if}
</section>
