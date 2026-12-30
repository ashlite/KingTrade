<script lang="ts">
	import { Star } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { formatPercent, formatPrice } from '#lib/market.ts';
	import { shortMint } from '#lib/trading/display.ts';
	import type { SolanaToken } from '#lib/types.ts';

	let { onSelect }: { onSelect?: () => void } = $props();

	let watchlistTokens = $derived(
		store.favorites
			.map((mint) => store.tokenByMint.get(mint))
			.filter((token): token is SolanaToken => Boolean(token))
	);

	let duplicateSymbols = $derived.by(() => {
		const counts = new Map<string, number>();
		for (const token of store.tokens) {
			counts.set(token.symbol, (counts.get(token.symbol) ?? 0) + 1);
		}
		return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([symbol]) => symbol));
	});

	function pick(token: SolanaToken) {
		store.selectMint(token.mint);
		onSelect?.();
	}
</script>

{#if watchlistTokens.length === 0}
	<div class="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-10 text-center">
		<p class="text-xs font-semibold text-slate-300">Your watchlist is empty</p>
		<p class="max-w-[220px] text-[11px] leading-relaxed text-slate-500">
			Star a token in search or Browse all markets to keep it close.
		</p>
	</div>
{:else}
	<div class="flex items-center justify-between px-3 py-2 text-[10px] text-slate-500">
		<span>{watchlistTokens.length} watchlist token{watchlistTokens.length === 1 ? '' : 's'}</span>
		<span>24h</span>
	</div>
	<div class="min-h-0 flex-1 overflow-y-auto">
		{#each watchlistTokens as token (token.mint)}
			<div
				class="flex items-center gap-1 border-b border-slate-800/40 px-2 transition hover:bg-[#0f1621] {token.mint ===
				store.selectedMint
					? 'bg-[#121a26]'
					: ''}"
			>
				<button
					type="button"
					onclick={() => store.toggleFavorite(token.mint)}
					aria-label="Remove {token.symbol} from the watchlist"
					aria-pressed={store.favorites.includes(token.mint)}
					class="shrink-0 cursor-pointer rounded p-1.5 text-amber-400 transition hover:bg-slate-800"
				>
					<Star class="h-3.5 w-3.5" fill="currentColor" />
				</button>
				<button
					type="button"
					onclick={() => pick(token)}
					aria-pressed={token.mint === store.selectedMint}
					class="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 py-2.5 pr-1 text-left focus-visible:outline-none {token.mint ===
					store.selectedMint
						? 'text-white'
						: ''}"
				>
					<div class="flex min-w-0 items-center gap-2">
						<div
							class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-[#06090e]"
							style="background: {token.accent}"
						>
							{token.symbol.slice(0, 2)}
						</div>
						<div class="min-w-0">
							<div class="flex items-center gap-1.5">
								<span class="truncate text-xs font-bold text-slate-100">{token.symbol}</span>
								{#if duplicateSymbols.has(token.symbol)}
									<span class="shrink-0 rounded bg-slate-800 px-1 py-px font-mono text-[9px] text-slate-400">
										{shortMint(token.mint)}
									</span>
								{/if}
							</div>
							<div class="mt-0.5 truncate text-[10px] text-slate-500">{token.name}</div>
						</div>
					</div>
					<div class="shrink-0 text-right">
						<div class="font-mono text-[11px] font-semibold text-slate-100">{formatPrice(token.price)}</div>
						<div class="mt-0.5 font-mono text-[10px] font-semibold {token.change24h >= 0 ? 'text-emerald-400' : 'text-rose-400'}">
							{formatPercent(token.change24h)}
						</div>
					</div>
				</button>
			</div>
		{/each}
	</div>
{/if}
