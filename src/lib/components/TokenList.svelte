<script lang="ts">
	import { Search, Star, TrendingUp } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { formatCompact, formatPercent, formatPrice } from '#lib/market.ts';
	import type { SolanaToken, TokenCategory } from '#lib/types.ts';

	let { onSelect }: { onSelect?: () => void } = $props();

	type CategoryFilter = 'ALL' | 'FAV' | TokenCategory;

	const PAGE_SIZE = 100;

	let query = $state('');
	let category = $state<CategoryFilter>('ALL');
	let visibleLimit = $state(PAGE_SIZE);

	const tabs: Array<{ key: CategoryFilter; label: string }> = [
		{ key: 'ALL', label: 'Semua' },
		{ key: 'FAV', label: 'Favorit' },
		{ key: 'L1', label: 'L1' },
		{ key: 'DeFi', label: 'DeFi' },
		{ key: 'Meme', label: 'Meme' },
		{ key: 'Oracle', label: 'Oracle' },
		{ key: 'Stable', label: 'Stable' },
		{ key: 'Lainnya', label: 'Lainnya' }
	];

	let filtered = $derived.by(() => {
		const q = query.trim().toLowerCase();
		return store.tokens
			.filter((token) => {
				if (category === 'FAV') {
					if (!store.favorites.includes(token.symbol)) return false;
				} else if (category !== 'ALL' && token.category !== category) {
					return false;
				}
				if (!q) return true;
				return (
					token.symbol.toLowerCase().includes(q) ||
					token.name.toLowerCase().includes(q) ||
					token.mint.toLowerCase().includes(q)
				);
			})
			.sort(
				(a, b) =>
					(b.marketCap || 0) - (a.marketCap || 0) ||
					(b.volume24h || 0) - (a.volume24h || 0) ||
					a.symbol.localeCompare(b.symbol)
			);
	});

	let visibleTokens = $derived(filtered.slice(0, visibleLimit));
	let remaining = $derived(Math.max(0, filtered.length - visibleTokens.length));

	function pickCategory(next: CategoryFilter) {
		category = next;
		visibleLimit = PAGE_SIZE;
	}

	function handleQueryInput(next: string) {
		query = next;
		visibleLimit = PAGE_SIZE;
	}

	function handlePick(token: SolanaToken) {
		store.selectToken(token.symbol);
		onSelect?.();
	}
</script>

<aside class="flex h-full flex-col bg-[#0a0f16]">
	<!-- Header + Search -->
	<div class="border-b border-slate-800/80 p-3">
		<div class="mb-2.5 flex items-center justify-between">
			<div class="flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-200 uppercase">
				<TrendingUp class="h-3.5 w-3.5 text-emerald-400" />
				<span>Pasar Solana</span>
			</div>
			<span
				class="font-mono text-[10px] text-slate-500"
				title="Diurutkan berdasarkan market cap terbesar"
			>
				{filtered.length} Pair
			</span>
		</div>

		<div class="relative">
			<Search class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
			<input
				type="text"
				value={query}
				oninput={(e) => handleQueryInput(e.currentTarget.value)}
				placeholder="Cari simbol, nama, mint..."
				class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] pr-2.5 pl-8 text-xs text-slate-100 placeholder-slate-500 transition outline-none focus:border-purple-500/60"
			/>
		</div>

		<!-- Filter chips -->
		<div class="mt-2.5 flex flex-wrap gap-1">
			{#each tabs as tab (tab.key)}
				<button
					type="button"
					onclick={() => pickCategory(tab.key)}
					class="cursor-pointer whitespace-nowrap rounded-md px-2 py-1 text-[10px] font-semibold transition {category ===
					tab.key
						? 'bg-slate-800 text-white'
						: 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}"
				>
					{tab.label}
				</button>
			{/each}
		</div>
	</div>

	<!-- Column headers -->
	<div
		class="grid grid-cols-[minmax(0,1fr)_auto] border-b border-slate-800/60 px-3 py-1.5 text-[10px] font-medium tracking-wide text-slate-500 uppercase"
	>
		<span title="Diurutkan berdasarkan market cap terbesar">Token / Kap. Pasar</span>
		<span class="text-right">Harga / 24j</span>
	</div>

	<!-- Token rows -->
	<div class="flex-1 overflow-y-auto">
		{#each visibleTokens as token (token.mint)}
			<div
				role="button"
				tabindex="0"
				title="{token.symbol} — {token.name}"
				onclick={() => handlePick(token)}
				onkeydown={(e) => e.key === 'Enter' && handlePick(token)}
				class="group relative grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-slate-800/40 px-3 py-2.5 transition {token.symbol ===
				store.selectedSymbol
					? 'bg-[#121a26]'
					: 'hover:bg-[#0f1621]'} {token.lastDirection === 'up'
					? 'animate-flash-up'
					: token.lastDirection === 'down'
						? 'animate-flash-down'
						: ''}"
			>
				{#if token.symbol === store.selectedSymbol}
					<span class="solana-gradient-bg absolute top-0 left-0 h-full w-0.5"></span>
				{/if}

				<div class="flex min-w-0 items-center gap-2">
					<button
						type="button"
						onclick={(e) => {
							e.stopPropagation();
							store.toggleFavorite(token.symbol);
						}}
						aria-label="Toggle favorit {token.symbol}"
						class="shrink-0 cursor-pointer p-0.5 transition {store.favorites.includes(token.symbol)
							? 'text-amber-400'
							: 'text-slate-700 hover:text-slate-400'}"
					>
						<Star
							class="h-3 w-3"
							fill={store.favorites.includes(token.symbol) ? 'currentColor' : 'none'}
						/>
					</button>

					<div
						class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-[#06090e] shadow-inner"
						style="background: radial-gradient(circle at 30% 30%, {token.accent}, {token.accent}99)"
					>
						{token.symbol.slice(0, 2)}
					</div>

					<div class="min-w-0 flex-1">
						<div class="flex items-center gap-1.5">
							<span class="truncate text-xs font-bold text-slate-100">{token.symbol}</span>
							<span
								class="shrink-0 rounded bg-slate-800/80 px-1 py-px text-[9px] font-medium text-slate-400"
							>
								{token.category}
							</span>
						</div>
						<div
							class="mt-0.5 font-mono text-[10px] text-slate-500"
							title="Volume 24j: {formatCompact(token.volume24h)}"
						>
							{formatCompact(token.marketCap)}
						</div>
					</div>
				</div>

				<div class="text-right">
					<div
						class="font-mono text-xs font-semibold tabular-nums {token.lastDirection === 'up'
							? 'text-emerald-300'
							: token.lastDirection === 'down'
								? 'text-rose-300'
								: 'text-slate-100'}"
					>
						{formatPrice(token.price)}
					</div>
					<div
						class="mt-0.5 font-mono text-[10px] font-semibold tabular-nums {token.change24h >= 0
							? 'text-emerald-400'
							: 'text-rose-400'}"
					>
						{formatPercent(token.change24h)}
					</div>
				</div>
			</div>
		{:else}
			<div class="px-4 py-10 text-center text-xs text-slate-500">
				{query.trim()
					? `Tidak ada token ditemukan untuk "${query}".`
					: 'Belum ada token di kategori ini.'}
			</div>
		{/each}

		{#if remaining > 0}
			<div class="border-t border-slate-800/60 p-2">
				<button
					type="button"
					onclick={() => (visibleLimit += PAGE_SIZE)}
					class="w-full cursor-pointer rounded-lg border border-slate-800 bg-[#0d131c] px-3 py-2 text-[11px] font-semibold text-slate-300 transition hover:border-purple-500/40 hover:text-white"
				>
					Tampilkan lebih banyak ({remaining} lagi)
				</button>
			</div>
		{/if}
	</div>
</aside>
