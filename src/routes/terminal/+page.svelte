<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { List, Search, Star, Wallet, X } from '@lucide/svelte';
	import TopNav from '#lib/components/TopNav.svelte';
	import PositionList from '#lib/components/PositionList.svelte';
	import WatchlistPanel from '#lib/components/WatchlistPanel.svelte';
	import TokenSearch from '#lib/components/TokenSearch.svelte';
	import TokenHeader from '#lib/components/TokenHeader.svelte';
	import TradingChart from '#lib/components/TradingChart.svelte';
	import TradePanel from '#lib/components/TradePanel.svelte';
	import SelectedOrders from '#lib/components/SelectedOrders.svelte';
	import OrderBookAndTrades from '#lib/components/OrderBookAndTrades.svelte';
	import WalletModal from '#lib/components/WalletModal.svelte';
	import CashMoveModal from '#lib/components/dashboard/CashMoveModal.svelte';
	import { store } from '#lib/store.svelte.ts';
	import type { SolanaToken } from '#lib/types.ts';

	type LeftTab = 'positions' | 'watchlist';

	let leftTab = $state<LeftTab>('positions');
	let searchQuery = $state('');
	let browseMarkets = $state(false);
	let mobileDrawerOpen = $state(false);
	let fundModalOpen = $state(false);

	let tokenParam = $state<string | null>(null);
	let urlTokenResolved = $state(false);
	let userPicked = $state(false);
	let requestedMintResolution = $state(false);

	let searchActive = $derived(Boolean(searchQuery.trim()) || browseMarkets);
	let validWatchlistTokens = $derived(
		store.favorites
			.map((mint) => store.tokenByMint.get(mint))
			.filter((token): token is SolanaToken => Boolean(token))
	);
	let hasVisibleSelection = $derived(
		urlTokenResolved || userPicked || store.positions.length > 0 || validWatchlistTokens.length > 0
	);
	let mobileDrawerTitle = $derived(
		searchActive ? 'Search tokens' : leftTab === 'watchlist' ? 'Watchlist' : 'Positions'
	);

	function resolveTokenParam(value: string): SolanaToken | undefined {
		const trimmed = value.trim();
		if (!trimmed) return undefined;
		const exactMint = store.tokens.find((token) => token.mint === trimmed);
		if (exactMint) return exactMint;
		// A unique catalog symbol is also accepted as a convenience.
		const upper = trimmed.toUpperCase();
		const matches = store.tokens.filter((token) => token.symbol.toUpperCase() === upper);
		return matches.length === 1 ? matches[0] : undefined;
	}

	onMount(() => {
		store.init();
		const params = new URLSearchParams(window.location.search);
		tokenParam = params.get('token');
		if (tokenParam) {
			const token = resolveTokenParam(tokenParam);
			if (token) {
				store.selectMint(token.mint);
				urlTokenResolved = true;
			}
		}
	});

	$effect(() => {
		// Resolve a direct link once the market catalog contains the requested token.
		if (tokenParam && !urlTokenResolved) {
			const token = resolveTokenParam(tokenParam);
			if (token) {
				store.selectMint(token.mint);
				urlTokenResolved = true;
				return;
			}
			// A direct mint link may point to a Hunter-discovered token (e.g. pump.fun) that is
			// not in the catalog yet: resolve it through GET /api/tokens.
			if (!requestedMintResolution && tokenParam.trim().length >= 32) {
				requestedMintResolution = true;
				void store.resolveTokenMints([tokenParam.trim()]);
			}
		}
		if (urlTokenResolved || userPicked) return;
		// Selection rules: first open position, else first watchlist entry, else empty state.
		const firstPosition = store.positions[0];
		if (firstPosition) {
			if (store.selectedMint !== firstPosition.mint) store.selectMint(firstPosition.mint);
			return;
		}
		const firstWatchlist = store.favorites
			.map((mint) => store.tokenByMint.get(mint))
			.find((token): token is SolanaToken => Boolean(token));
		if (firstWatchlist && store.selectedMint !== firstWatchlist.mint) {
			store.selectMint(firstWatchlist.mint);
		}
	});

	async function focusVisibleSearch() {
		await tick();
		const inputs = [...document.querySelectorAll<HTMLInputElement>('.token-search-input')];
		inputs.find((input) => input.offsetParent !== null)?.focus();
	}

	async function startSearch() {
		if (typeof window !== 'undefined' && window.innerWidth < 1024) mobileDrawerOpen = true;
		browseMarkets = false;
		searchQuery = '';
		await focusVisibleSearch();
	}

	function handleTokenPicked() {
		userPicked = true;
		mobileDrawerOpen = false;
	}

	async function openMobilePanel(panel: LeftTab | 'search') {
		if (panel === 'search') {
			leftTab = 'positions';
			browseMarkets = false;
			searchQuery = '';
			mobileDrawerOpen = true;
			await focusVisibleSearch();
			return;
		}
		leftTab = panel;
		browseMarkets = false;
		searchQuery = '';
		mobileDrawerOpen = true;
	}

	function openMarkets() {
		browseMarkets = true;
		searchQuery = '';
		mobileDrawerOpen = true;
	}
</script>

{#snippet sidebarContent()}
	<div class="flex h-full min-h-0 flex-col bg-[#0a0f16]">
		{#if !searchActive}
			<div class="flex items-center gap-1 border-b border-slate-800/80 p-2">
				<button
					type="button"
					onclick={() => (leftTab = 'positions')}
					aria-pressed={leftTab === 'positions'}
					class="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] font-bold transition {leftTab ===
					'positions'
						? 'bg-[#151e2c] text-white ring-1 ring-emerald-500/30'
						: 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}"
				>
					<List class="h-3.5 w-3.5" />
					Positions
					<span class="font-mono text-[10px] text-slate-500">({store.positions.length})</span>
				</button>
				<button
					type="button"
					onclick={() => (leftTab = 'watchlist')}
					aria-pressed={leftTab === 'watchlist'}
					class="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] font-bold transition {leftTab ===
					'watchlist'
						? 'bg-[#151e2c] text-white ring-1 ring-emerald-500/30'
						: 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}"
				>
					<Star class="h-3.5 w-3.5" />
					Watchlist
					<span class="font-mono text-[10px] text-slate-500">({validWatchlistTokens.length})</span>
				</button>
			</div>
		{/if}

		<TokenSearch bind:query={searchQuery} bind:browse={browseMarkets} onSelect={handleTokenPicked} />

		{#if !searchActive}
			{#if leftTab === 'positions'}
				<PositionList onSelect={handleTokenPicked} />
			{:else}
				<WatchlistPanel onSelect={handleTokenPicked} />
			{/if}
		{/if}
	</div>
{/snippet}

<div class="flex min-h-screen flex-col bg-[#06090e] text-slate-100 lg:h-screen lg:overflow-hidden">
	<TopNav />

	<!-- Mobile panel triggers -->
	<div class="flex items-center gap-1.5 border-b border-slate-800/80 bg-[#080d14] px-3 py-2 lg:hidden">
		<button
			type="button"
			onclick={() => openMobilePanel('positions')}
			class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0d131c] px-2.5 py-1.5 text-[11px] font-bold text-slate-200 transition hover:border-slate-700"
		>
			<List class="h-3.5 w-3.5" /> Positions
			<span class="font-mono text-[10px] text-slate-500">({store.positions.length})</span>
		</button>
		<button
			type="button"
			onclick={() => openMobilePanel('watchlist')}
			class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0d131c] px-2.5 py-1.5 text-[11px] font-bold text-slate-200 transition hover:border-slate-700"
		>
			<Star class="h-3.5 w-3.5" /> Watchlist
		</button>
		<button
			type="button"
			onclick={() => openMobilePanel('search')}
			class="ml-auto flex cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300 transition hover:bg-emerald-500/20"
		>
			<Search class="h-3.5 w-3.5" /> Search
		</button>
	</div>

	<main class="grid flex-1 grid-cols-1 lg:min-h-0 lg:grid-cols-[290px_minmax(0,1fr)_340px] xl:grid-cols-[310px_minmax(0,1fr)_360px]">
		<!-- Left sidebar (desktop) -->
		<aside class="hidden min-h-0 border-r border-slate-800/80 lg:flex lg:flex-col lg:overflow-hidden">
			{@render sidebarContent()}
		</aside>

		{#if hasVisibleSelection}
			<!-- Center column: token header + chart -->
			<section class="flex min-w-0 flex-col lg:min-h-0 lg:overflow-hidden">
				<TokenHeader onOpenMarkets={openMarkets} />
				<div class="min-h-[380px] flex-1 lg:min-h-0">
					<TradingChart />
				</div>
			</section>

			<!-- Right column: trade panel, selected open orders, order book -->
			<section class="flex min-w-0 flex-col border-t border-slate-800/80 lg:min-h-0 lg:overflow-y-auto lg:border-t-0 lg:border-l">
				<TradePanel />
				<SelectedOrders />
				<div class="flex-1">
					<OrderBookAndTrades />
				</div>
			</section>
		{:else}
			<section class="flex min-h-[460px] flex-col items-center justify-center gap-3 px-4 py-12 text-center lg:col-span-2">
				<div class="flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-500/25 bg-emerald-500/10">
					<Search class="h-5 w-5 text-emerald-300" />
				</div>
				<h1 class="text-base font-extrabold text-white">Find your next token</h1>
				<p class="max-w-md text-xs leading-relaxed text-slate-400">
					You have no open positions or watchlist tokens yet. Search the Solana market to open a paper
					trade, or fund your paper account first.
				</p>
				<div class="flex flex-wrap items-center justify-center gap-2">
					<button
						type="button"
						onclick={startSearch}
						class="solana-gradient-bg flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold text-[#06090e] transition hover:brightness-110"
					>
						<Search class="h-3.5 w-3.5" strokeWidth={2.5} /> Search a token
					</button>
					<button
						type="button"
						onclick={() => (fundModalOpen = true)}
						class="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-[#121924] px-4 py-2 text-xs font-bold text-slate-200 transition hover:border-slate-600 hover:text-white"
					>
						<Wallet class="h-3.5 w-3.5" /> Fund account
					</button>
				</div>
			</section>
		{/if}
	</main>

	<!-- Mobile sidebar drawer -->
	{#if mobileDrawerOpen}
		<div class="fixed inset-0 z-40 flex lg:hidden">
			<div
				class="fixed inset-0 bg-black/70 backdrop-blur-sm"
				role="presentation"
				onclick={() => (mobileDrawerOpen = false)}
			></div>
			<div class="relative z-10 flex h-full w-[330px] max-w-[90vw] flex-col border-r border-slate-800 bg-[#0a0f16] shadow-2xl">
				<div class="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
					<span class="text-xs font-bold text-white">{mobileDrawerTitle}</span>
					<button
						type="button"
						onclick={() => (mobileDrawerOpen = false)}
						aria-label="Close panel"
						class="cursor-pointer rounded p-1 text-slate-400 hover:text-white"
					>
						<X class="h-4 w-4" />
					</button>
				</div>
				<div class="min-h-0 flex-1 overflow-hidden">
					{@render sidebarContent()}
				</div>
			</div>
		</div>
	{/if}
</div>

<WalletModal />
<CashMoveModal open={fundModalOpen} mode="deposit" onclose={() => (fundModalOpen = false)} />
