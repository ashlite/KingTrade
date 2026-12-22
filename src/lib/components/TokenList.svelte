<script lang="ts">
	import { Search, Star, TrendingUp } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { formatCompact, formatPercent, formatPrice } from '#lib/market.ts';
	import type { SolanaToken } from '#lib/types.ts';

	let { onSelect }: { onSelect?: () => void } = $props();

	let query = $state('');
	let category = $state<'ALL' | 'FAV' | 'L1' | 'DeFi' | 'Meme' | 'Oracle'>('ALL');

	const tabs: Array<{ key: typeof category; label: string }> = [
		{ key: 'ALL', label: 'Semua' },
		{ key: 'FAV', label: 'Favorit' },
		{ key: 'DeFi', label: 'DeFi' },
		{ key: 'Meme', label: 'Meme' },
		{ key: 'L1', label: 'L1' }
	];

	let filtered = $derived(
		store.tokens.filter((t) => {
			if (category === 'FAV' && !store.favorites.includes(t.symbol)) return false;
			if (category !== 'ALL' && category !== 'FAV' && t.category !== category) return false;
			if (query.trim()) {
				const q = query.toLowerCase();
				return (
					t.symbol.toLowerCase().includes(q) ||
					t.name.toLowerCase().includes(q) ||
					t.mint.toLowerCase().includes(q)
				);
			}
			return true;
		})
	);

	function sparkPath(points: number[]): string {
		if (points.length < 2) return '';
		const min = Math.min(...points);
		const max = Math.max(...points);
		const range = Math.max(max - min, 1e-12);
		const w = 44;
		const h = 16;
		return points
			.map((p, i) => {
				const x = (i / (points.length - 1)) * w;
				const y = h - ((p - min) / range) * (h - 2) - 1;
				return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
			})
			.join(' ');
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
			<span class="font-mono text-[10px] text-slate-500">{filtered.length} Pair</span>
		</div>

		<div class="relative">
			<Search class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
			<input
				type="text"
				bind:value={query}
				placeholder="Cari SOL, JUP, mint..."
				class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] pr-2.5 pl-8 text-xs text-slate-100 placeholder-slate-500 transition outline-none focus:border-purple-500/60"
			/>
		</div>

		<!-- Filter chips -->
		<div class="mt-2.5 flex gap-1 overflow-x-auto pb-0.5">
			{#each tabs as tab (tab.key)}
				<button
					onclick={() => (category = tab.key)}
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
		class="grid grid-cols-[1fr_auto] border-b border-slate-800/60 px-3 py-1.5 text-[10px] font-medium tracking-wide text-slate-500 uppercase"
	>
		<span>Token / Vol 24j</span>
		<span class="text-right">Harga / 24j</span>
	</div>

	<!-- Token rows -->
	<div class="flex-1 overflow-y-auto">
		{#each filtered as token (token.symbol)}
			<div
				role="button"
				tabindex="0"
				onclick={() => handlePick(token)}
				onkeydown={(e) => e.key === 'Enter' && handlePick(token)}
				class="group relative grid cursor-pointer grid-cols-[1fr_auto] items-center gap-2 border-b border-slate-800/40 px-3 py-2.5 transition {token.symbol === store.selectedSymbol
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
						onclick={(e) => {
							e.stopPropagation();
							store.toggleFavorite(token.symbol);
						}}
						aria-label="Toggle favorit {token.symbol}"
						class="shrink-0 cursor-pointer p-0.5 transition {store.favorites.includes(token.symbol)
							? 'text-amber-400'
							: 'text-slate-700 hover:text-slate-400'}"
					>
						<Star class="h-3 w-3" fill={store.favorites.includes(token.symbol) ? 'currentColor' : 'none'} />
					</button>

					<div
						class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold text-[#06090e] shadow-inner"
						style="background: radial-gradient(circle at 30% 30%, {token.accent}, {token.accent}99)"
					>
						{token.symbol.slice(0, 2)}
					</div>

					<div class="min-w-0">
						<div class="flex items-center gap-1.5">
							<span class="truncate text-xs font-bold text-slate-100">{token.symbol}</span>
							<span class="rounded bg-slate-800/80 px-1 py-px text-[9px] font-medium text-slate-400">
								{token.category}
							</span>
						</div>
						<div class="mt-0.5 font-mono text-[10px] text-slate-500">
							{formatCompact(token.volume24h)}
						</div>
					</div>
				</div>

				<div class="flex items-center gap-2">
					<!-- Sparkline -->
					<svg width="44" height="16" class="hidden shrink-0 xl:block" aria-hidden="true">
						<path
							d={sparkPath(token.sparkline)}
							fill="none"
							stroke={token.change24h >= 0 ? '#10b981' : '#f43f5e'}
							stroke-width="1.4"
							stroke-linecap="round"
							stroke-linejoin="round"
						/>
					</svg>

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
			</div>
		{:else}
			<div class="px-4 py-10 text-center text-xs text-slate-500">
				Tidak ada token ditemukan untuk "{query}".
			</div>
		{/each}
	</div>
</aside>
