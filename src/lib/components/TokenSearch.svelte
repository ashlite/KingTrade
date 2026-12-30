<script lang="ts">
	import { Search, Star, ArrowLeft, LayoutGrid } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { formatCompact, formatPercent, formatPrice } from '#lib/market.ts';
	import { shortMint } from '#lib/trading/display.ts';
	import type { SolanaToken, TokenCategory } from '#lib/types.ts';

	let {
		query = $bindable(''),
		browse = $bindable(false),
		onSelect
	}: {
		query?: string;
		browse?: boolean;
		onSelect?: () => void;
	} = $props();

	type CategoryFilter = 'ALL' | 'FAV' | TokenCategory;
	const PAGE_SIZE = 100;
	let category = $state<CategoryFilter>('ALL');
	let visibleLimit = $state(PAGE_SIZE);

	const tabs: Array<{ key: CategoryFilter; label: string }> = [
		{ key: 'ALL', label: 'All' },
		{ key: 'FAV', label: 'Watchlist' },
		{ key: 'L1', label: 'L1' },
		{ key: 'DeFi', label: 'DeFi' },
		{ key: 'Meme', label: 'Meme' },
		{ key: 'Oracle', label: 'Oracle' },
		{ key: 'Stable', label: 'Stable' },
		{ key: 'Other', label: 'Other' }
	];

	let duplicateSymbols = $derived.by(() => {
		const counts = new Map<string, number>();
		for (const token of store.tokens) {
			counts.set(token.symbol, (counts.get(token.symbol) ?? 0) + 1);
		}
		return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([symbol]) => symbol));
	});

	let searchResults = $derived.by(() => {
		const q = query.trim().toLowerCase();
		if (!q) return [];
		return store.tokens
			.filter(
				(token) =>
					token.symbol.toLowerCase().includes(q) ||
					token.name.toLowerCase().includes(q) ||
					token.mint.toLowerCase().includes(q)
			)
			.sort(
				(a, b) =>
					(b.marketCap || 0) - (a.marketCap || 0) ||
					(b.volume24h || 0) - (a.volume24h || 0) ||
					a.symbol.localeCompare(b.symbol)
			)
			.slice(0, 80);
	});

	let browseTokens = $derived.by(() => {
		const filtered = store.tokens
			.filter((token) => {
				if (category === 'FAV') {
					if (!store.favorites.includes(token.mint)) return false;
				} else if (category !== 'ALL' && token.category !== category) {
					return false;
				}
				return true;
			})
			.sort(
				(a, b) =>
					(b.marketCap || 0) - (a.marketCap || 0) ||
					(b.volume24h || 0) - (a.volume24h || 0) ||
					a.symbol.localeCompare(b.symbol)
			);
		return filtered;
	});
	let visibleBrowse = $derived(browseTokens.slice(0, visibleLimit));
	let remaining = $derived(Math.max(0, browseTokens.length - visibleBrowse.length));

	function pickCategory(next: CategoryFilter) {
		category = next;
		visibleLimit = PAGE_SIZE;
	}

	function pickToken(token: SolanaToken) {
		store.selectMint(token.mint);
		query = '';
		browse = false;
		category = 'ALL';
		visibleLimit = PAGE_SIZE;
		onSelect?.();
	}

	function openBrowse() {
		query = '';
		browse = true;
		category = 'ALL';
		visibleLimit = PAGE_SIZE;
	}

	function closeBrowse() {
		browse = false;
		query = '';
	}

	function toggleFavorite(event: MouseEvent, token: SolanaToken) {
		event.stopPropagation();
		store.toggleFavorite(token.mint);
	}
</script>

<div class="border-b border-slate-800/80 p-3">
	<div class="relative">
		<Search class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
		<input
			type="text"
			class="token-search-input h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] pr-2.5 pl-8 text-xs text-slate-100 placeholder-slate-500 transition outline-none focus:border-purple-500/60"
			placeholder="Search token, symbol or mint..."
			aria-label="Search tokens"
			bind:value={query}
			oninput={() => (visibleLimit = PAGE_SIZE)}
			spellcheck="false"
			autocomplete="off"
		/>
	</div>
	{#if !query.trim()}
		<div class="mt-2 flex items-center justify-between gap-2">
			<span class="text-[10px] text-slate-500">
				{browse ? 'Browse all markets' : 'Search token'}
			</span>
			{#if browse}
				<button
					type="button"
					onclick={closeBrowse}
					class="flex cursor-pointer items-center gap-1 text-[10px] font-semibold text-slate-400 transition hover:text-white"
				>
					<ArrowLeft class="h-3 w-3" /> Back
				</button>
			{:else}
				<button
					type="button"
					onclick={openBrowse}
					class="flex cursor-pointer items-center gap-1 text-[10px] font-semibold text-emerald-300 transition hover:text-emerald-200"
				>
					<LayoutGrid class="h-3 w-3" /> Browse all markets
				</button>
			{/if}
		</div>
	{/if}
</div>

{#if query.trim()}
	<div class="flex min-h-0 flex-1 flex-col">
		<div class="flex items-center justify-between px-3 py-2 text-[10px] text-slate-500">
			<span>{searchResults.length} result{searchResults.length === 1 ? '' : 's'}</span>
			<span>by market cap</span>
		</div>
		<div class="min-h-0 flex-1 overflow-y-auto">
			{#each searchResults as token (token.mint)}
				<button
					type="button"
					onclick={() => pickToken(token)}
					class="flex w-full cursor-pointer items-center justify-between gap-2 border-b border-slate-800/40 px-3 py-2.5 text-left transition hover:bg-[#0f1621]"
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
							<div class="mt-0.5 truncate text-[10px] text-slate-500">
								{token.name} · <span class="font-mono">{shortMint(token.mint)}</span>
							</div>
						</div>
					</div>
					<div class="shrink-0 text-right">
						<div class="font-mono text-[11px] font-semibold text-slate-200">{formatPrice(token.price)}</div>
						<div class="font-mono text-[10px] font-semibold {token.change24h >= 0 ? 'text-emerald-400' : 'text-rose-400'}">
							{formatPercent(token.change24h)}
						</div>
					</div>
				</button>
			{:else}
				<div class="px-4 py-10 text-center text-xs text-slate-500">
					No tokens found for "{query}".
				</div>
			{/each}
		</div>
		{#if !browse}
			<div class="border-t border-slate-800/60 p-2">
				<button
					type="button"
					onclick={openBrowse}
					class="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-800 bg-[#0d131c] px-3 py-2 text-[11px] font-semibold text-slate-300 transition hover:border-purple-500/40 hover:text-white"
				>
					<LayoutGrid class="h-3 w-3" /> Browse all markets
				</button>
			</div>
		{/if}
	</div>
{:else if browse}
	<div class="flex min-h-0 flex-1 flex-col">
		<div class="flex flex-wrap gap-1 border-b border-slate-800/60 px-3 py-2">
			{#each tabs as tab (tab.key)}
				<button
					type="button"
					onclick={() => pickCategory(tab.key)}
					aria-pressed={category === tab.key}
					class="cursor-pointer whitespace-nowrap rounded-md px-2 py-1 text-[10px] font-semibold transition {category === tab.key
						? 'bg-slate-800 text-white'
						: 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}"
				>
					{tab.label}
				</button>
			{/each}
		</div>
		<div class="flex items-center justify-between border-b border-slate-800/60 px-3 py-1.5 text-[10px] text-slate-500">
			<span>{browseTokens.length} token{browseTokens.length === 1 ? '' : 's'}</span>
			<span>Market cap ↓</span>
		</div>
		<div class="min-h-0 flex-1 overflow-y-auto">
			{#each visibleBrowse as token (token.mint)}
				<div
					role="button"
					tabindex="0"
					onclick={() => pickToken(token)}
					onkeydown={(event) => {
						if (event.key === 'Enter' || event.key === ' ') {
							event.preventDefault();
							pickToken(token);
						}
					}}
					class="group grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-slate-800/40 px-3 py-2.5 transition hover:bg-[#0f1621] focus-visible:bg-[#0f1621] focus-visible:outline-none {token.mint ===
					store.selectedMint
						? 'bg-[#121a26]'
						: ''}"
				>
					<div class="flex min-w-0 items-center gap-2">
						<button
							type="button"
							onclick={(event) => toggleFavorite(event, token)}
							aria-label="Toggle {token.symbol} in the watchlist"
							aria-pressed={store.favorites.includes(token.mint)}
							class="shrink-0 cursor-pointer p-0.5 transition {store.favorites.includes(token.mint)
								? 'text-amber-400'
								: 'text-slate-700 hover:text-slate-400'}"
						>
							<Star class="h-3 w-3" fill={store.favorites.includes(token.mint) ? 'currentColor' : 'none'} />
						</button>
						<div
							class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-[#06090e]"
							style="background: {token.accent}"
						>
							{token.symbol.slice(0, 2)}
						</div>
						<div class="min-w-0">
							<div class="flex items-center gap-1.5">
								<span class="truncate text-xs font-bold text-slate-100">{token.symbol}</span>
								<span class="shrink-0 rounded bg-slate-800/80 px-1 py-px text-[9px] text-slate-400">{token.category}</span>
								{#if duplicateSymbols.has(token.symbol)}
									<span class="shrink-0 rounded bg-slate-800 px-1 py-px font-mono text-[9px] text-slate-400">
										{shortMint(token.mint)}
									</span>
								{/if}
							</div>
							<div class="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-slate-500">
								<span class="truncate font-sans">{token.name}</span>
								<span>· {formatCompact(token.marketCap)}</span>
							</div>
						</div>
					</div>
					<div class="text-right">
						<div class="font-mono text-xs font-semibold tabular-nums text-slate-100">{formatPrice(token.price)}</div>
						<div class="mt-0.5 font-mono text-[10px] font-semibold {token.change24h >= 0 ? 'text-emerald-400' : 'text-rose-400'}">
							{formatPercent(token.change24h)}
						</div>
					</div>
				</div>
			{:else}
				<div class="px-4 py-10 text-center text-xs text-slate-500">No tokens in this category.</div>
			{/each}
			{#if remaining > 0}
				<div class="border-t border-slate-800/60 p-2">
					<button
						type="button"
						onclick={() => (visibleLimit += PAGE_SIZE)}
						class="w-full cursor-pointer rounded-lg border border-slate-800 bg-[#0d131c] px-3 py-2 text-[11px] font-semibold text-slate-300 transition hover:border-purple-500/40 hover:text-white"
					>
						Show more ({remaining} left)
					</button>
				</div>
			{/if}
		</div>
	</div>
{/if}
