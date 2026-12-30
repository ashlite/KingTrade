<script lang="ts">
	import { Copy, Check, ExternalLink, Star, ChevronDown } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { formatCompact, formatPercent, formatPrice, shortenAddress } from '#lib/market.ts';

	let { onOpenMarkets }: { onOpenMarkets?: () => void } = $props();

	let copied = $state(false);
	let token = $derived(store.selectedToken);
	let isFav = $derived(store.favorites.includes(token.symbol));
	let isUp = $derived(token.change24h >= 0);

	async function copyMint() {
		try {
			await navigator.clipboard.writeText(token.mint);
			copied = true;
			store.addToast('info', 'Mint address copied', shortenAddress(token.mint, 6, 6));
			setTimeout(() => (copied = false), 1500);
		} catch {
			// Ignore clipboard permission errors
		}
	}
</script>

<div
	class="flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5 border-b border-slate-800/80 bg-[#0a0f16] px-3.5 py-2.5"
>
	<!-- Token Identity + Price -->
	<div class="flex flex-wrap items-center gap-3 sm:gap-4">
		<div class="flex items-center gap-2.5">
			<div class="flex items-center gap-2.5 rounded-lg pr-1">
				<button
					type="button"
					onclick={() => onOpenMarkets?.()}
					class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-xs font-extrabold text-[#06090e] shadow-md lg:pointer-events-none"
					style="background: radial-gradient(circle at 30% 30%, {token.accent}, {token.accent}99)"
					aria-label="Select a Solana pair"
				>
					{token.symbol.slice(0, 2)}
				</button>
				<div class="text-left">
					<button
						type="button"
						onclick={() => onOpenMarkets?.()}
						class="flex cursor-pointer items-center gap-1.5 lg:pointer-events-none"
					>
						<h1 class="text-base font-extrabold tracking-tight text-white">
							{token.symbol}<span class="font-medium text-slate-500"> / USDC</span>
						</h1>
						<ChevronDown class="h-3.5 w-3.5 text-slate-400 lg:hidden" />
					</button>
					<div class="flex items-center gap-1.5 text-[11px] text-slate-400">
						<span>{token.name}</span>
						<span class="text-slate-700">•</span>
						<button
							type="button"
							onclick={copyMint}
							title="Copy the Solana mint address"
							class="flex cursor-pointer items-center gap-1 font-mono text-[10px] text-slate-500 transition hover:text-slate-200"
						>
							{shortenAddress(token.mint, 4, 4)}
							{#if copied}
								<Check class="h-2.5 w-2.5 text-emerald-400" />
							{:else}
								<Copy class="h-2.5 w-2.5" />
							{/if}
						</button>
					</div>
				</div>
			</div>

			<button
				onclick={() => store.toggleFavorite(token.symbol)}
				aria-label="Toggle {token.symbol} in the watchlist"
				class="hidden cursor-pointer rounded-md p-1.5 transition hover:bg-slate-800 sm:flex {isFav
					? 'text-amber-400'
					: 'text-slate-600 hover:text-slate-300'}"
			>
				<Star class="h-4 w-4" fill={isFav ? 'currentColor' : 'none'} />
			</button>
		</div>

		<!-- Divider -->
		<div class="hidden h-7 w-px bg-slate-800 sm:block"></div>

		<!-- Live Price -->
		<div>
			<div
				class="font-mono text-xl font-bold tracking-tight tabular-nums {token.lastDirection === 'up'
					? 'text-emerald-300'
					: token.lastDirection === 'down'
						? 'text-rose-300'
						: 'text-white'}"
			>
				{formatPrice(token.price)}
			</div>
			<div class="flex items-center gap-1.5">
				<span
					class="font-mono text-[11px] font-semibold tabular-nums {isUp
						? 'text-emerald-400'
						: 'text-rose-400'}"
				>
					{formatPercent(token.change24h)} (24h)
				</span>
			</div>
		</div>
	</div>

	<!-- Key Stats -->
	<div class="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px]">
		<div>
			<div class="text-[10px] text-slate-500">24h High</div>
			<div class="font-mono font-semibold tabular-nums text-slate-200">
				{formatPrice(token.high24h)}
			</div>
		</div>
		<div>
			<div class="text-[10px] text-slate-500">24h Low</div>
			<div class="font-mono font-semibold tabular-nums text-slate-200">
				{formatPrice(token.low24h)}
			</div>
		</div>
		<div>
			<div class="text-[10px] text-slate-500">24h Volume</div>
			<div class="font-mono font-semibold tabular-nums text-slate-200">
				{formatCompact(token.volume24h)}
			</div>
		</div>
		<div class="hidden sm:block">
			<div class="text-[10px] text-slate-500">Liquidity</div>
			<div class="font-mono font-semibold tabular-nums text-slate-200">
				{formatCompact(token.liquidity)}
			</div>
		</div>
		<div class="hidden xl:block">
			<div class="text-[10px] text-slate-500">Market Cap</div>
			<div class="font-mono font-semibold tabular-nums text-slate-200">
				{formatCompact(token.marketCap)}
			</div>
		</div>

		<a
			href={`https://solscan.io/token/${token.mint}`}
			target="_blank"
			rel="noopener noreferrer"
			class="hidden items-center gap-1 rounded-md border border-slate-800 bg-[#0d131c] px-2 py-1 text-[10px] font-medium text-slate-400 transition hover:border-slate-700 hover:text-white md:flex"
		>
			<span>Solscan</span>
			<ExternalLink class="h-2.5 w-2.5" />
		</a>
	</div>
</div>
