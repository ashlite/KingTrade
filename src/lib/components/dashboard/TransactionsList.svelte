<script lang="ts">
	import { Filter, ListFilter } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { formatPrice, formatQty, formatUsdc } from '#lib/market.ts';
	import { formatDateTime, shortMint, signedUsdc } from '#lib/trading/display.ts';
	import { derivedTransactions } from '#lib/trading/engine.ts';

	type KindFilter = 'all' | 'fill' | 'order' | 'cash';

	let kindFilter = $state<KindFilter>('all');
	let tokenFilter = $state<string>('all');

	let transactions = $derived(derivedTransactions(store.currentState()));

	let symbolByMint = $derived.by(() => {
		const map = new Map<string, string>();
		for (const position of [...store.positions, ...store.closedPositions]) {
			map.set(position.mint, position.symbol);
		}
		for (const token of store.tokens) {
			if (!map.has(token.mint)) map.set(token.mint, token.symbol);
		}
		return map;
	});

	let tokenOptions = $derived.by(() => {
		const mints = new Set<string>();
		for (const row of transactions) {
			if (row.kind !== 'cash') mints.add(row.mint);
		}
		return [...mints]
			.map((mint) => ({ mint, symbol: symbolByMint.get(mint) ?? shortMint(mint) }))
			.sort((a, b) => a.symbol.localeCompare(b.symbol));
	});

	let filtered = $derived(
		transactions.filter((row) => {
			if (kindFilter !== 'all' && row.kind !== kindFilter) return false;
			if (tokenFilter !== 'all') {
				if (row.kind === 'cash') return false;
				if (row.mint !== tokenFilter) return false;
			}
			return true;
		})
	);

	const kindOptions: Array<{ key: KindFilter; label: string }> = [
		{ key: 'all', label: 'All' },
		{ key: 'fill', label: 'Fills' },
		{ key: 'order', label: 'Limit orders' },
		{ key: 'cash', label: 'Deposits & withdrawals' }
	];
</script>

<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
	<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
		<div>
			<h2 class="flex items-center gap-2 text-sm font-bold text-white">
				<ListFilter class="h-4 w-4 text-sky-400" />
				Transactions
			</h2>
			<p class="mt-0.5 text-[11px] text-slate-400">
				Fills, limit-order events and paper cash movements in one place.
			</p>
		</div>
		<div class="flex flex-wrap items-center gap-2">
			<div class="flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-[#06090e] p-0.5">
				{#each kindOptions as option (option.key)}
					<button
						type="button"
						onclick={() => (kindFilter = option.key)}
						aria-pressed={kindFilter === option.key}
						class="cursor-pointer rounded-md px-2.5 py-1 text-[10px] font-bold transition {kindFilter === option.key
							? 'bg-slate-800 text-white'
							: 'text-slate-400 hover:text-slate-200'}"
					>
						{option.label}
					</button>
				{/each}
			</div>
			<label class="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 text-[10px] text-slate-400">
				<Filter class="h-3 w-3" />
				<span class="sr-only">Filter by token</span>
				<select
					bind:value={tokenFilter}
					class="cursor-pointer bg-transparent text-[10px] font-semibold text-slate-200 outline-none"
				>
					<option value="all">All tokens</option>
					{#each tokenOptions as option (option.mint)}
						<option value={option.mint}>{option.symbol}</option>
					{/each}
				</select>
			</label>
		</div>
	</div>

	{#if filtered.length === 0}
		<div class="rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center text-xs text-slate-500">
			No transactions match these filters.
		</div>
	{:else}
		<div class="overflow-x-auto">
			<table class="w-full min-w-[760px] text-left text-xs">
				<thead class="border-b border-slate-800/70 text-[10px] tracking-wide text-slate-500 uppercase">
					<tr>
						<th class="px-2 py-2 font-semibold">Time</th>
						<th class="px-2 py-2 font-semibold">Type</th>
						<th class="px-2 py-2 font-semibold">Token</th>
						<th class="px-2 py-2 font-semibold">Details</th>
						<th class="px-2 py-2 text-right font-semibold">Value</th>
						<th class="px-2 py-2 text-right font-semibold">PnL / Note</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-slate-800/40">
					{#each filtered as row (`${row.kind}-${row.id}`)}
						<tr class="transition hover:bg-[#0f1621]">
							<td class="whitespace-nowrap px-2 py-2.5 font-mono text-[10px] text-slate-400">
								{formatDateTime(row.timestamp)}
							</td>

							{#if row.kind === 'fill'}
								<td class="px-2 py-2.5">
									<span
										class="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase {row.side === 'buy'
											? 'bg-emerald-500/15 text-emerald-300'
											: 'bg-rose-500/15 text-rose-300'}"
									>
										{row.side} fill
									</span>
								</td>
								<td class="px-2 py-2.5 font-bold text-slate-100">{row.symbol}</td>
								<td class="px-2 py-2.5 font-mono text-[10px] text-slate-300">
									{formatQty(row.tokenAmount)} @ {formatPrice(row.price)}
									<span class="text-slate-500">· {row.orderType} · {row.actor === 'agent' ? 'AI' : row.actor === 'system' ? 'limit order' : 'you'}</span>
									<span class="text-slate-500">· fee {formatUsdc(row.feeUsdc)}</span>
								</td>
								<td class="whitespace-nowrap px-2 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-100">
									{formatUsdc(row.usdcValue)}
								</td>
								<td class="px-2 py-2.5 text-right font-mono text-[10px]">
									{#if row.realizedPnl !== undefined}
										<span class="font-semibold {row.realizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}">
											{signedUsdc(row.realizedPnl)}
										</span>
									{:else if row.decision.note}
										<span class="font-sans text-slate-400">{row.decision.note}</span>
									{:else}
										<span class="text-slate-600">—</span>
									{/if}
								</td>
							{:else if row.kind === 'order'}
								<td class="px-2 py-2.5">
									<span class="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold text-slate-300 uppercase">
										Limit {row.type}
									</span>
								</td>
								<td class="px-2 py-2.5 font-bold text-slate-100">
									{symbolByMint.get(row.mint) ?? shortMint(row.mint)}
								</td>
								<td class="px-2 py-2.5 text-[10px] text-slate-400">
									{row.side === 'buy' ? 'Buy' : 'Sell'} limit order {row.type}
								</td>
								<td class="whitespace-nowrap px-2 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-100">
									{formatUsdc(row.usdcValue)}
								</td>
								<td class="px-2 py-2.5 text-right text-slate-600">—</td>
							{:else}
								<td class="px-2 py-2.5">
									<span
										class="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase {row.type === 'deposit'
											? 'bg-emerald-500/15 text-emerald-300'
											: 'bg-rose-500/15 text-rose-300'}"
									>
										{row.type === 'deposit' ? 'Deposit' : 'Withdrawal'}
									</span>
								</td>
								<td class="px-2 py-2.5 text-slate-500">USDC</td>
								<td class="px-2 py-2.5 font-mono text-[10px] text-slate-400">
									Balance after: {formatUsdc(row.balanceAfter)}
								</td>
								<td class="whitespace-nowrap px-2 py-2.5 text-right font-mono font-semibold tabular-nums {row.type === 'deposit' ? 'text-emerald-300' : 'text-rose-300'}">
									{row.type === 'deposit' ? '+' : '-'}{formatUsdc(row.amountUsdc)}
								</td>
								<td class="px-2 py-2.5 text-right font-sans text-[10px] text-slate-400">
									{row.note ?? '—'}
								</td>
							{/if}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>
