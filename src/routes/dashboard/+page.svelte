<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { RotateCcw } from '@lucide/svelte';
	import TopNav from '#lib/components/TopNav.svelte';
	import SummaryCards from '#lib/components/dashboard/SummaryCards.svelte';
	import EquityChart from '#lib/components/dashboard/EquityChart.svelte';
	import CashPanel from '#lib/components/dashboard/CashPanel.svelte';
	import PositionsTable from '#lib/components/dashboard/PositionsTable.svelte';
	import PositionDetail from '#lib/components/dashboard/PositionDetail.svelte';
	import TransactionsList from '#lib/components/dashboard/TransactionsList.svelte';
	import ResetAccountModal from '#lib/components/dashboard/ResetAccountModal.svelte';
	import { store } from '#lib/store.svelte.ts';

	let positionTab = $state<'open' | 'closed'>('open');
	let resetModalOpen = $state(false);

	let selectedId = $derived(page.url.searchParams.get('position'));
	let selectedPosition = $derived(selectedId ? (store.positionById(selectedId) ?? null) : null);
	let duplicateSymbols = $derived.by(() => {
		const symbols = [...store.positions, ...store.closedPositions].map((position) => position.symbol);
		return new Set(symbols.filter((symbol, index, list) => list.indexOf(symbol) !== index));
	});

	$effect(() => {
		if (selectedPosition?.status === 'closed') positionTab = 'closed';
	});

	onMount(() => {
		store.init();
	});

	function openPosition(positionId: string) {
		void goto(`/dashboard?position=${encodeURIComponent(positionId)}`, { replaceState: true });
	}

	function closePosition() {
		void goto('/dashboard', { replaceState: true });
	}

	function handleReset() {
		if (page.url.searchParams.has('position')) closePosition();
	}
</script>

<div class="flex min-h-screen flex-col bg-[#06090e] text-slate-100">
	<TopNav />

	<main class="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-3 py-4 lg:px-6">
		<section class="flex flex-wrap items-center justify-between gap-3">
			<div>
				<h1 class="text-lg font-extrabold tracking-tight text-white">Portfolio Dashboard</h1>
				<p class="mt-0.5 max-w-2xl text-xs leading-relaxed text-slate-400">
					Track your paper wallet’s performance and transactions, inspect the decision behind every
					position and rate closed trades.
				</p>
			</div>
			<button
				type="button"
				onclick={() => (resetModalOpen = true)}
				class="flex cursor-pointer items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] font-bold text-rose-300 transition hover:bg-rose-500/20"
			>
				<RotateCcw class="h-3.5 w-3.5" />
				Reset account
			</button>
		</section>

		<SummaryCards />

		<div class="grid gap-4 xl:grid-cols-[1.55fr_1fr]">
			<EquityChart />
			<CashPanel />
		</div>

		<section>
			<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
				<div class="flex items-center gap-1 rounded-xl border border-slate-800/80 bg-[#0a0f16] p-1">
					<button
						type="button"
						onclick={() => (positionTab = 'open')}
						aria-pressed={positionTab === 'open'}
						class="cursor-pointer whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-bold transition {positionTab === 'open'
							? 'bg-[#151e2c] text-white ring-1 ring-emerald-500/30'
							: 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}"
					>
						Open positions
						<span class="ml-1 font-mono text-[10px] text-slate-400">({store.positions.length})</span>
					</button>
					<button
						type="button"
						onclick={() => (positionTab = 'closed')}
						aria-pressed={positionTab === 'closed'}
						class="cursor-pointer whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-bold transition {positionTab === 'closed'
							? 'bg-[#151e2c] text-white ring-1 ring-emerald-500/30'
							: 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}"
					>
						Closed positions
						<span class="ml-1 font-mono text-[10px] text-slate-400">({store.closedPositions.length})</span>
					</button>
				</div>
				<span class="text-[10px] text-slate-500">
					{positionTab === 'open'
						? 'Click a row to inspect the position and its opening decision.'
						: 'Click a row to inspect the closing decision and rate the trade.'}
				</span>
			</div>

			{#if positionTab === 'open'}
				<PositionsTable
					mode="open"
					positions={store.positions}
					onSelect={openPosition}
					duplicates={duplicateSymbols}
				/>
			{:else}
				<PositionsTable
					mode="closed"
					positions={store.closedPositions}
					onSelect={openPosition}
					duplicates={duplicateSymbols}
				/>
			{/if}
		</section>

		<TransactionsList />
	</main>

	{#if selectedPosition}
		<PositionDetail position={selectedPosition} onclose={closePosition} />
	{/if}

	<ResetAccountModal
		open={resetModalOpen}
		onclose={() => (resetModalOpen = false)}
		onreset={handleReset}
	/>
</div>
