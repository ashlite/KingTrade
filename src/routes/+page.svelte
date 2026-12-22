<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { X } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import TopNav from '#lib/components/TopNav.svelte';
	import TokenList from '#lib/components/TokenList.svelte';
	import TokenHeader from '#lib/components/TokenHeader.svelte';
	import TradingChart from '#lib/components/TradingChart.svelte';
	import OrderBookAndTrades from '#lib/components/OrderBookAndTrades.svelte';
	import TradePanel from '#lib/components/TradePanel.svelte';
	import PortfolioDock from '#lib/components/PortfolioDock.svelte';
	import WalletModal from '#lib/components/WalletModal.svelte';

	let mobileMarketsOpen = $state(false);

	onMount(() => {
		store.init();
	});

	onDestroy(() => {
		store.destroy();
	});
</script>

<div class="flex min-h-screen flex-col bg-[#06090e] text-slate-100 lg:h-screen lg:overflow-hidden">
	<TopNav />

	<!-- Main Terminal Grid -->
	<main
		class="grid flex-1 grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)_316px] lg:overflow-hidden xl:grid-cols-[270px_minmax(0,1fr)_332px]"
	>
		<!-- Left Sidebar: Solana Markets (Desktop) -->
		<div class="hidden border-r border-slate-800/80 lg:block lg:overflow-hidden">
			<TokenList />
		</div>

		<!-- Center Column: Token Header + Chart + Portfolio Dock -->
		<div class="flex min-w-0 flex-col lg:overflow-hidden">
			<TokenHeader onOpenMarkets={() => (mobileMarketsOpen = true)} />

			<div class="flex min-h-[380px] flex-1 flex-col lg:min-h-0">
				<div class="h-[400px] lg:h-[60%] lg:min-h-[300px]">
					<TradingChart />
				</div>
				<div class="lg:h-[40%] lg:min-h-[210px] lg:overflow-hidden">
					<PortfolioDock />
				</div>
			</div>
		</div>

		<!-- Right Column: Trade Execution + Order Book -->
		<div class="flex flex-col border-t border-slate-800/80 lg:overflow-y-auto lg:border-t-0 lg:border-l">
			<TradePanel />
			<div class="flex-1">
				<OrderBookAndTrades />
			</div>
		</div>
	</main>
</div>

<!-- Mobile Markets Drawer -->
{#if mobileMarketsOpen}
	<div class="fixed inset-0 z-40 flex lg:hidden">
		<div
			class="fixed inset-0 bg-black/70 backdrop-blur-sm"
			role="presentation"
			onclick={() => (mobileMarketsOpen = false)}
		></div>
		<div class="relative z-10 flex h-full w-80 max-w-[88vw] flex-col border-r border-slate-800 bg-[#0a0f16]">
			<div class="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
				<span class="text-xs font-bold text-white">Pilih Pair Solana</span>
				<button
					onclick={() => (mobileMarketsOpen = false)}
					class="cursor-pointer rounded p-1 text-slate-400 hover:text-white"
				>
					<X class="h-4 w-4" />
				</button>
			</div>
			<div class="flex-1 overflow-hidden">
				<TokenList onSelect={() => (mobileMarketsOpen = false)} />
			</div>
		</div>
	</div>
{/if}

<WalletModal />
