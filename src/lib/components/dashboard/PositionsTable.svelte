<script lang="ts">
	import RatingStars from '../RatingStars.svelte';
	import { store } from '#lib/store.svelte.ts';
	import { formatPrice, formatQty, formatUsdc } from '#lib/market.ts';
	import { formatDate, formatDuration, signedUsdc } from '#lib/trading/display.ts';
	import { priceForMint } from '#lib/trading/metrics.ts';
	import type { Position } from '#lib/trading/types.ts';

	let {
		mode,
		positions,
		onSelect,
		duplicates = new Set<string>()
	}: {
		mode: 'open' | 'closed';
		positions: Position[];
		onSelect: (positionId: string) => void;
		duplicates?: Set<string>;
	} = $props();

	let rows = $derived(
		positions.map((position) => {
			const currentPrice = priceForMint(store.priceByMint, position.mint, position.avgEntry);
			const valueUsdc = position.remainingAmount * currentPrice;
			const unrealizedPnl = valueUsdc - position.costBasis;
			const unrealizedPnlPct = position.costBasis > 0 ? (unrealizedPnl / position.costBasis) * 100 : 0;
			const returnPct =
				position.investedUsdc > 0 ? (position.realizedPnlUsd / position.investedUsdc) * 100 : null;
			return {
				position,
				currentPrice,
				valueUsdc,
				unrealizedPnl,
				unrealizedPnlPct,
				returnPct,
				duration:
					mode === 'closed'
						? formatDuration(position.openedAt, position.closedAt)
						: formatDuration(position.openedAt, Date.now())
			};
		})
	);

	function handleKeydown(event: KeyboardEvent, positionId: string) {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			onSelect(positionId);
		}
	}
</script>

{#if positions.length === 0}
	<div class="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-800 bg-[#0b1017] px-4 py-12 text-center">
		{#if mode === 'open'}
			<h3 class="text-sm font-bold text-white">No open positions yet</h3>
			<p class="max-w-md text-xs leading-relaxed text-slate-400">
				Search for a token in the Terminal to place your first paper trade. Open positions, live PnL and
				their details will appear here.
			</p>
			<a
				href="/terminal"
				class="mt-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-bold text-emerald-300 transition hover:bg-emerald-500/20"
			>
				Go to Terminal
			</a>
		{:else}
			<h3 class="text-sm font-bold text-white">No closed positions yet</h3>
			<p class="max-w-md text-xs leading-relaxed text-slate-400">
				Once you close a position (or the AI does), it will appear here with its PnL, duration and rating.
			</p>
		{/if}
	</div>
{:else}
	<div class="overflow-x-auto rounded-2xl border border-slate-800/80 bg-[#0b1017]">
		<table class="w-full min-w-[720px] text-left text-xs">
			<thead class="border-b border-slate-800/70 bg-[#080d14] text-[10px] tracking-wide text-slate-500 uppercase">
				<tr>
					<th class="px-4 py-2.5 font-semibold">Token</th>
					{#if mode === 'open'}
						<th class="px-4 py-2.5 text-right font-semibold">Size</th>
						<th class="px-4 py-2.5 text-right font-semibold">Avg Entry</th>
						<th class="px-4 py-2.5 text-right font-semibold">Current Price</th>
						<th class="px-4 py-2.5 text-right font-semibold">Value</th>
						<th class="px-4 py-2.5 text-right font-semibold">Unrealized PnL</th>
						<th class="px-4 py-2.5 text-right font-semibold">Opened</th>
					{:else}
						<th class="px-4 py-2.5 text-right font-semibold">Net PnL</th>
						<th class="px-4 py-2.5 text-right font-semibold">Return</th>
						<th class="px-4 py-2.5 text-right font-semibold">Duration</th>
						<th class="px-4 py-2.5 font-semibold">Rating</th>
						<th class="px-4 py-2.5 text-right font-semibold">Closed</th>
					{/if}
				</tr>
			</thead>
			<tbody class="divide-y divide-slate-800/50">
				{#each rows as row (row.position.id)}
					<tr
						role="button"
						tabindex="0"
						onclick={() => onSelect(row.position.id)}
						onkeydown={(event) => handleKeydown(event, row.position.id)}
						class="cursor-pointer align-middle transition hover:bg-[#111a26] focus-visible:bg-[#111a26] focus-visible:outline-none"
					>
						<td class="px-4 py-3">
							<div class="flex items-center gap-2.5">
								<div
									class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-[#06090e]"
									style="background: {store.tokenByMint.get(row.position.mint)?.accent ?? '#9945ff'}"
								>
									{row.position.symbol.slice(0, 2)}
								</div>
								<div class="min-w-0">
									<div class="flex flex-wrap items-center gap-1.5">
										<span class="font-bold text-slate-100">{row.position.symbol}</span>
										{#if row.position.migrated}
											<span class="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-semibold text-slate-400">
												Imported from history
											</span>
										{/if}
										{#if row.position.openedBy === 'agent' || row.position.closeDecision?.kind === 'agent'}
											<span class="rounded bg-purple-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-purple-300">
												AI
											</span>
										{/if}
									</div>
									<div class="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-slate-500">
										<span>{store.tokenByMint.get(row.position.mint)?.name ?? row.position.symbol}</span>
										{#if duplicates.has(row.position.symbol)}
											<span class="text-slate-600">·</span>
											<span>{row.position.mint.slice(0, 4)}…{row.position.mint.slice(-4)}</span>
										{/if}
									</div>
								</div>
							</div>
						</td>

						{#if mode === 'open'}
							<td class="px-4 py-3 text-right font-mono tabular-nums text-slate-200">
								{formatQty(row.position.remainingAmount)}
							</td>
							<td class="px-4 py-3 text-right font-mono tabular-nums text-slate-400">
								{formatPrice(row.position.avgEntry)}
							</td>
							<td class="px-4 py-3 text-right font-mono tabular-nums text-slate-200">
								{formatPrice(row.currentPrice)}
							</td>
							<td class="px-4 py-3 text-right font-mono font-semibold tabular-nums text-white">
								{formatUsdc(row.valueUsdc)}
							</td>
							<td class="px-4 py-3 text-right font-mono font-semibold tabular-nums {row.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}">
								{signedUsdc(row.unrealizedPnl)}
								<span class="ml-1 text-[10px] opacity-80">
									({row.unrealizedPnlPct >= 0 ? '+' : ''}{row.unrealizedPnlPct.toFixed(2)}%)
								</span>
							</td>
							<td class="px-4 py-3 text-right font-mono text-[10px] text-slate-400">
								{formatDate(row.position.openedAt)}
							</td>
						{:else}
							<td class="px-4 py-3 text-right font-mono font-semibold tabular-nums {row.position.realizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}">
								{signedUsdc(row.position.realizedPnlUsd)}
							</td>
							<td class="px-4 py-3 text-right font-mono tabular-nums {row.returnPct === null ? 'text-slate-500' : row.returnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}">
								{row.returnPct === null ? '—' : `${row.returnPct >= 0 ? '+' : ''}${row.returnPct.toFixed(2)}%`}
							</td>
							<td class="px-4 py-3 text-right font-mono text-slate-300">{row.duration}</td>
							<td class="px-4 py-3">
								{#if row.position.rating}
									<div class="flex items-center gap-2">
										<RatingStars value={row.position.rating.stars} size="sm" label="Rating" />
										<span class="text-[10px] text-slate-500">{formatDate(row.position.rating.ratedAt)}</span>
									</div>
								{:else}
									<span class="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
										Not rated · Rate
									</span>
								{/if}
							</td>
							<td class="px-4 py-3 text-right font-mono text-[10px] text-slate-400">
								{formatDate(row.position.closedAt)}
							</td>
						{/if}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}
