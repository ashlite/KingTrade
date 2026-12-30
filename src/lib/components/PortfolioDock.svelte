<script lang="ts">
	import { RotateCcw, X, ArrowUpRight } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import {
		formatPercent,
		formatPrice,
		formatQty,
		formatTimeAgo,
		formatUsdc,
		shortenAddress
	} from '#lib/market.ts';

	let activeTab = $state<'positions' | 'balances' | 'orders' | 'history'>('positions');
	let confirmReset = $state(false);

	let duplicateSymbols = $derived(
		new Set(
			store.positions
				.map((position) => position.symbol)
				.filter((symbol, index, list) => list.indexOf(symbol) !== index)
		)
	);

	function handleReset() {
		if (!confirmReset) {
			confirmReset = true;
			setTimeout(() => (confirmReset = false), 3000);
			return;
		}
		confirmReset = false;
		store.resetPortfolio();
	}
</script>

<section class="flex h-full min-h-[210px] flex-col border-t border-slate-800/80 bg-[#0a0f16]">
	<!-- Tabs Bar -->
	<div class="flex items-center justify-between gap-2 border-b border-slate-800/80 px-3">
		<div class="flex items-center gap-1 overflow-x-auto">
			<button
				onclick={() => (activeTab = 'positions')}
				class="cursor-pointer whitespace-nowrap border-b-2 px-2.5 py-2 text-[11px] font-bold transition {activeTab === 'positions'
					? 'border-purple-400 text-white'
					: 'border-transparent text-slate-500 hover:text-slate-300'}"
			>
				Positions <span class="ml-1 font-mono text-[10px] text-slate-400">({store.positions.length})</span>
			</button>
			<button
				onclick={() => (activeTab = 'balances')}
				class="cursor-pointer whitespace-nowrap border-b-2 px-2.5 py-2 text-[11px] font-bold transition {activeTab === 'balances'
					? 'border-purple-400 text-white'
					: 'border-transparent text-slate-500 hover:text-slate-300'}"
			>
				Asset Balances
			</button>
			<button
				onclick={() => (activeTab = 'orders')}
				class="cursor-pointer whitespace-nowrap border-b-2 px-2.5 py-2 text-[11px] font-bold transition {activeTab === 'orders'
					? 'border-purple-400 text-white'
					: 'border-transparent text-slate-500 hover:text-slate-300'}"
			>
				Open Orders
				<span class="ml-1 font-mono text-[10px] text-slate-400">({store.openOrders.length})</span>
			</button>
			<button
				onclick={() => (activeTab = 'history')}
				class="cursor-pointer whitespace-nowrap border-b-2 px-2.5 py-2 text-[11px] font-bold transition {activeTab === 'history'
					? 'border-purple-400 text-white'
					: 'border-transparent text-slate-500 hover:text-slate-300'}"
			>
				History <span class="ml-1 font-mono text-[10px] text-slate-400">({store.trades.length})</span>
			</button>
		</div>

		<button
			onclick={handleReset}
			class="flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-semibold transition {confirmReset
				? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
				: 'border-slate-800 bg-[#0d131c] text-slate-400 hover:border-slate-700 hover:text-white'}"
		>
			<RotateCcw class="h-3 w-3" />
			<span>{confirmReset ? 'Click again to reset' : 'Reset account'}</span>
		</button>
	</div>

	<!-- Content -->
	<div class="flex-1 overflow-auto">
		{#if activeTab === 'positions'}
			{#if store.positions.length === 0}
				<div class="flex h-36 flex-col items-center justify-center text-xs text-slate-500">
					<p>No active token positions yet.</p>
					<p class="mt-1 text-[11px] text-slate-600">Use the Buy panel on the right to open a Solana position.</p>
				</div>
			{:else}
				<table class="w-full min-w-[600px] text-left text-xs">
					<thead class="sticky top-0 bg-[#0c1118] text-[10px] tracking-wide text-slate-500 uppercase">
						<tr class="border-b border-slate-800/70">
							<th class="px-3 py-2 font-medium">Token</th>
							<th class="px-3 py-2 text-right font-medium">Amount</th>
							<th class="px-3 py-2 text-right font-medium">Avg Entry</th>
							<th class="px-3 py-2 text-right font-medium">Current Price</th>
							<th class="px-3 py-2 text-right font-medium">Value (USDC)</th>
							<th class="px-3 py-2 text-right font-medium">Unrealized PnL</th>
							<th class="px-3 py-2 text-right font-medium">Action</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-800/40 font-mono text-[11px] tabular-nums">
						{#each store.positions as pos (pos.id)}
							<tr class="transition hover:bg-[#0f1621]">
								<td class="px-3 py-2 font-sans">
									<button
										onclick={() => store.selectMint(pos.mint)}
										class="flex cursor-pointer items-center gap-2 text-left hover:text-emerald-300"
									>
										<div
											class="flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-bold text-[#06090e]"
											style="background: {pos.token?.accent ?? '#9945ff'}"
										>
											{pos.symbol.slice(0, 2)}
										</div>
										<span class="flex flex-col">
											<span class="font-bold text-slate-100">{pos.symbol}</span>
											{#if duplicateSymbols.has(pos.symbol)}
												<span class="font-mono text-[9px] font-normal text-slate-500">
													{pos.mint.slice(0, 4)}…{pos.mint.slice(-4)}
												</span>
											{/if}
										</span>
									</button>
								</td>
								<td class="px-3 py-2 text-right text-slate-200">{formatQty(pos.remainingAmount)}</td>
								<td class="px-3 py-2 text-right text-slate-400">{formatPrice(pos.avgEntry)}</td>
								<td class="px-3 py-2 text-right text-slate-200">{formatPrice(pos.currentPrice)}</td>
								<td class="px-3 py-2 text-right font-semibold text-white">
									{formatUsdc(pos.valueUsdc)}
								</td>
								<td
									class="px-3 py-2 text-right font-semibold {pos.unrealizedPnl >= 0
										? 'text-emerald-400'
										: 'text-rose-400'}"
								>
									{pos.unrealizedPnl >= 0 ? '+' : ''}{formatUsdc(pos.unrealizedPnl)}
									<span class="ml-1 text-[10px] opacity-80">
										({formatPercent(pos.unrealizedPnlPct)})
									</span>
								</td>
								<td class="px-3 py-2 text-right font-sans">
									<button
										onclick={() => store.closePosition(pos.mint)}
										class="cursor-pointer rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-300 transition hover:bg-rose-500/20"
									>
										Close 100%
									</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		{:else if activeTab === 'balances'}
			<div class="grid gap-2.5 p-3 sm:grid-cols-2 xl:grid-cols-4">
				<!-- USDC Card -->
				<div class="rounded-lg border border-slate-800/80 bg-[#0d131c] p-3">
					<div class="flex items-center justify-between">
						<span class="text-xs font-bold text-white">USDC</span>
						<span class="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-sky-300">
							Available Cash
						</span>
					</div>
					<div class="mt-2 font-mono text-base font-bold tabular-nums text-white">
						{formatUsdc(store.usdcBalance)}
					</div>
					<div class="mt-1 font-mono text-[10px] text-slate-500">
						{((store.usdcBalance / Math.max(store.totalEquityUsdc, 1)) * 100).toFixed(1)}% of the portfolio
					</div>
				</div>

				<!-- Token Cards -->
				{#each store.positions as pos (pos.id)}
					<button
						onclick={() => store.selectMint(pos.mint)}
						class="cursor-pointer rounded-lg border border-slate-800/80 bg-[#0d131c] p-3 text-left transition hover:border-slate-700"
					>
						<div class="flex items-center justify-between">
							<span class="flex items-center gap-2 text-xs font-bold text-white">
								{pos.symbol}
								{#if duplicateSymbols.has(pos.symbol)}
									<span class="font-mono text-[9px] font-normal text-slate-500">
										{pos.mint.slice(0, 4)}…{pos.mint.slice(-4)}
									</span>
								{/if}
							</span>
							<span
								class="font-mono text-[10px] font-semibold {pos.unrealizedPnl >= 0
									? 'text-emerald-400'
									: 'text-rose-400'}"
							>
								{formatPercent(pos.unrealizedPnlPct)}
							</span>
						</div>
						<div class="mt-2 font-mono text-base font-bold tabular-nums text-white">
							{formatQty(pos.remainingAmount)}
						</div>
						<div class="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
							<span>{formatUsdc(pos.valueUsdc)}</span>
							<span>{((pos.valueUsdc / Math.max(store.totalEquityUsdc, 1)) * 100).toFixed(1)}%</span>
						</div>
						<div class="mt-2 h-1 overflow-hidden rounded-full bg-slate-800">
							<div
								class="h-full rounded-full"
								style="width: {Math.min(100, (pos.valueUsdc / Math.max(store.totalEquityUsdc, 1)) * 100)}%; background: {pos.token?.accent ?? '#9945ff'}"
							></div>
						</div>
					</button>
				{/each}
			</div>
		{:else if activeTab === 'orders'}
			{#if store.openOrders.length === 0}
				<div class="flex h-36 flex-col items-center justify-center text-xs text-slate-500">
					No open Limit Orders.
				</div>
			{:else}
				<table class="w-full min-w-[540px] text-left text-xs">
					<thead class="sticky top-0 bg-[#0c1118] text-[10px] tracking-wide text-slate-500 uppercase">
						<tr class="border-b border-slate-800/70">
							<th class="px-3 py-2 font-medium">Time</th>
							<th class="px-3 py-2 font-medium">Pair</th>
							<th class="px-3 py-2 font-medium">Type</th>
							<th class="px-3 py-2 text-right font-medium">Target Price</th>
							<th class="px-3 py-2 text-right font-medium">Amount</th>
							<th class="px-3 py-2 text-right font-medium">Value (USDC)</th>
							<th class="px-3 py-2 text-right font-medium">Cancel</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-800/40 font-mono text-[11px] tabular-nums">
						{#each store.openOrders as ord (ord.id)}
							<tr class="hover:bg-[#0f1621]">
								<td class="px-3 py-2 text-slate-400">{formatTimeAgo(ord.createdAt)}</td>
								<td class="px-3 py-2 font-sans font-bold text-white">{ord.symbol}/USDC</td>
								<td class="px-3 py-2">
									<span
										class="rounded px-1.5 py-0.5 font-sans text-[10px] font-bold {ord.side === 'buy'
											? 'bg-emerald-500/15 text-emerald-400'
											: 'bg-rose-500/15 text-rose-400'}"
									>
										Limit {ord.side === 'buy' ? 'Buy' : 'Sell'}
									</span>
								</td>
								<td class="px-3 py-2 text-right text-amber-300">{formatPrice(ord.triggerPrice)}</td>
								<td class="px-3 py-2 text-right text-slate-200">{formatQty(ord.tokenAmount)}</td>
								<td class="px-3 py-2 text-right text-slate-200">{formatUsdc(ord.usdcValue)}</td>
								<td class="px-3 py-2 text-right">
									<button
										onclick={() => store.cancelOrder(ord.id)}
										class="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-700 px-2 py-0.5 font-sans text-[10px] text-slate-300 hover:border-rose-500/50 hover:text-rose-300"
									>
										<X class="h-3 w-3" /> Cancel
									</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		{:else}
			{#if store.trades.length === 0}
				<div class="flex h-36 flex-col items-center justify-center text-xs text-slate-500">
					No transaction history yet.
				</div>
			{:else}
				<table class="w-full min-w-[600px] text-left text-xs">
					<thead class="sticky top-0 bg-[#0c1118] text-[10px] tracking-wide text-slate-500 uppercase">
						<tr class="border-b border-slate-800/70">
							<th class="px-3 py-2 font-medium">Time</th>
							<th class="px-3 py-2 font-medium">Pair</th>
							<th class="px-3 py-2 font-medium">Side</th>
							<th class="px-3 py-2 text-right font-medium">Price</th>
							<th class="px-3 py-2 text-right font-medium">Amount</th>
							<th class="px-3 py-2 text-right font-medium">Value</th>
							<th class="px-3 py-2 text-right font-medium">Realized PnL</th>
							<th class="px-3 py-2 text-right font-medium">Tx</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-slate-800/40 font-mono text-[11px] tabular-nums">
						{#each store.trades as tr (tr.id)}
							<tr class="hover:bg-[#0f1621]">
								<td class="px-3 py-2 text-slate-400">{formatTimeAgo(tr.timestamp)}</td>
								<td class="px-3 py-2 font-sans font-bold text-white">{tr.symbol}/USDC</td>
								<td class="px-3 py-2">
									<span
										class="rounded px-1.5 py-0.5 font-sans text-[10px] font-bold {tr.side === 'buy'
											? 'bg-emerald-500/15 text-emerald-400'
											: 'bg-rose-500/15 text-rose-400'}"
									>
										{tr.side === 'buy' ? 'BUY' : 'SELL'}
									</span>
								</td>
								<td class="px-3 py-2 text-right text-slate-200">{formatPrice(tr.price)}</td>
								<td class="px-3 py-2 text-right text-slate-200">{formatQty(tr.tokenAmount)}</td>
								<td class="px-3 py-2 text-right text-slate-200">{formatUsdc(tr.usdcValue)}</td>
								<td class="px-3 py-2 text-right font-semibold">
									{#if tr.realizedPnl !== undefined}
										<span class={tr.realizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
											{tr.realizedPnl >= 0 ? '+' : ''}{formatUsdc(tr.realizedPnl)}
										</span>
									{:else}
										<span class="text-slate-600">—</span>
									{/if}
								</td>
								<td class="px-3 py-2 text-right text-[10px] text-slate-500">
									<span class="inline-flex items-center gap-0.5">
										{shortenAddress(tr.txSignature, 4, 4)}
										<ArrowUpRight class="h-2.5 w-2.5" />
									</span>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		{/if}
	</div>
</section>
