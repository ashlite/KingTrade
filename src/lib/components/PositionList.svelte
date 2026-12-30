<script lang="ts">
	import { Eye, EyeOff, RefreshCw } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { formatPrice, formatQty, formatUsdc } from '#lib/market.ts';
	import { shortMint, signedUsdc } from '#lib/trading/display.ts';

	let { onSelect }: { onSelect?: () => void } = $props();

	let duplicateSymbols = $derived.by(() => {
		const symbols = store.positions.map((position) => position.symbol);
		return new Set(symbols.filter((symbol, index, list) => list.indexOf(symbol) !== index));
	});

	function pick(mint: string) {
		store.selectMint(mint);
		onSelect?.();
	}

	function handleRowKeydown(event: KeyboardEvent, mint: string) {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			pick(mint);
		}
	}

	async function toggleWatch(event: MouseEvent, positionId: string, enabled: boolean) {
		event.stopPropagation();
		await agentStore.toggleTeamWatch(positionId, enabled);
	}
</script>

{#if store.positions.length === 0}
	<div class="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-10 text-center">
		<p class="text-xs font-semibold text-slate-300">No open positions</p>
		<p class="max-w-[220px] text-[11px] leading-relaxed text-slate-500">
			Search a token or pick one from your watchlist to open your first paper position.
		</p>
	</div>
{:else}
	<div class="flex items-center justify-between px-3 py-2 text-[10px] text-slate-500">
		<span>{store.positions.length} open position{store.positions.length === 1 ? '' : 's'}</span>
		<span>Live PnL</span>
	</div>
	<div class="min-h-0 flex-1 overflow-y-auto">
		{#each store.positions as position (position.id)}
			<div
				role="button"
				tabindex="0"
				onclick={() => pick(position.mint)}
				onkeydown={(event) => handleRowKeydown(event, position.mint)}
				aria-pressed={position.mint === store.selectedMint}
				class="w-full cursor-pointer border-b border-slate-800/40 px-3 py-2.5 text-left transition hover:bg-[#0f1621] focus-visible:bg-[#0f1621] focus-visible:outline-none {position.mint ===
				store.selectedMint
					? 'bg-[#121a26] ring-1 ring-inset ring-emerald-500/25'
					: ''}"
			>
				<div class="flex items-center justify-between gap-2">
					<div class="flex min-w-0 items-center gap-2">
						<div
							class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-[#06090e]"
							style="background: {position.token?.accent ?? '#9945ff'}"
						>
							{position.symbol.slice(0, 2)}
						</div>
						<div class="min-w-0">
							<div class="flex items-center gap-1.5">
								<span class="truncate text-xs font-bold text-slate-100">{position.symbol}</span>
								{#if duplicateSymbols.has(position.symbol)}
									<span class="shrink-0 rounded bg-slate-800 px-1 py-px font-mono text-[9px] text-slate-400">
										{shortMint(position.mint)}
									</span>
								{/if}
								{#if position.openedBy === 'agent'}
									<span
										class="shrink-0 text-purple-300"
										title="Opened and watched by the AI team"
									>
										<Eye class="h-3 w-3" />
									</span>
								{:else}
									<button
										type="button"
										disabled={Boolean(agentStore.busyPositionId)}
										onclick={(event) => void toggleWatch(event, position.id, !position.teamWatch)}
										aria-label={position.teamWatch ? 'Turn off team watch' : 'Let the team watch this position'}
										title={position.teamWatch ? 'Team watch on — click to turn off' : 'Let the team watch this position'}
										class="shrink-0 cursor-pointer rounded p-0.5 transition disabled:cursor-not-allowed disabled:opacity-40 {position.teamWatch
											? 'text-emerald-300 hover:bg-emerald-500/10'
											: 'text-slate-500 hover:bg-slate-800 hover:text-slate-200'}"
									>
										{#if agentStore.busyPositionId === position.id}
											<RefreshCw class="h-3 w-3 animate-spin" />
										{:else if position.teamWatch}
											<Eye class="h-3 w-3" />
										{:else}
											<EyeOff class="h-3 w-3" />
										{/if}
									</button>
								{/if}
							</div>
							<div class="mt-0.5 font-mono text-[10px] text-slate-500">
								{formatQty(position.remainingAmount)} · {formatPrice(position.avgEntry)}
							</div>
						</div>
					</div>
					<div class="shrink-0 text-right">
						<div class="font-mono text-[11px] font-semibold text-white">{formatUsdc(position.valueUsdc)}</div>
						<div class="mt-0.5 font-mono text-[10px] font-semibold {position.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}">
							{signedUsdc(position.unrealizedPnl)}
							<span class="ml-1 opacity-80">({position.unrealizedPnlPct >= 0 ? '+' : ''}{position.unrealizedPnlPct.toFixed(1)}%)</span>
						</div>
					</div>
				</div>
			</div>
		{/each}
	</div>
{/if}
