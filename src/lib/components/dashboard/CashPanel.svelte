<script lang="ts">
	import { Plus, Minus, Wallet } from '@lucide/svelte';
	import CashMoveModal from './CashMoveModal.svelte';
	import { store } from '#lib/store.svelte.ts';
	import { formatUsdc } from '#lib/market.ts';
	import { formatDateTime } from '#lib/trading/display.ts';

	let modalOpen = $state(false);
	let modalMode = $state<'deposit' | 'withdraw'>('deposit');

	let ledger = $derived([...store.cashMoves].sort((a, b) => b.timestamp - a.timestamp));

	function openModal(mode: 'deposit' | 'withdraw') {
		modalMode = mode;
		modalOpen = true;
	}
</script>

<section class="flex flex-col rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
	<div class="flex items-start justify-between gap-3">
		<div>
			<div class="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
				<Wallet class="h-3.5 w-3.5 text-emerald-400" />
				Cash
			</div>
			<div class="mt-1 font-mono text-2xl font-extrabold tabular-nums text-white">
				{formatUsdc(store.usdcBalance)}
			</div>
			<div class="mt-0.5 text-[10px] text-slate-500">
				Available USDC • locked in buy orders {formatUsdc(store.lockedUsdc)}
			</div>
		</div>
	</div>

	<div class="mt-3 grid grid-cols-2 gap-2">
		<button
			type="button"
			onclick={() => openModal('deposit')}
			class="flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-emerald-500 text-[11px] font-extrabold text-[#06090e] shadow-lg shadow-emerald-500/15 transition hover:bg-emerald-400"
		>
			<Plus class="h-3.5 w-3.5" strokeWidth={2.6} /> Deposit
		</button>
		<button
			type="button"
			onclick={() => openModal('withdraw')}
			class="flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-[#121924] text-[11px] font-bold text-slate-200 transition hover:border-slate-600 hover:text-white"
		>
			<Minus class="h-3.5 w-3.5" strokeWidth={2.6} /> Withdraw
		</button>
	</div>

	<div class="mt-4 flex items-center justify-between">
		<h3 class="text-[10px] font-bold tracking-wider text-slate-400 uppercase">Cash ledger</h3>
		<span class="font-mono text-[10px] text-slate-500">{ledger.length} movement{ledger.length === 1 ? '' : 's'}</span>
	</div>

	<div class="mt-2 max-h-64 min-h-24 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
		{#if ledger.length === 0}
			<p class="rounded-xl border border-dashed border-slate-800 px-3 py-6 text-center text-[11px] text-slate-500">
				No cash movements yet.
			</p>
		{:else}
			{#each ledger as move (move.id)}
				<div class="flex items-start justify-between gap-2 rounded-lg border border-slate-800/70 bg-[#080d14] px-2.5 py-2">
					<div class="min-w-0">
						<div class="flex flex-wrap items-center gap-1.5">
							<span
								class="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase {move.type === 'deposit'
									? 'bg-emerald-500/15 text-emerald-300'
									: 'bg-rose-500/15 text-rose-300'}"
							>
								{move.type}
							</span>
							<span class="font-mono text-[11px] font-bold tabular-nums {move.type === 'deposit' ? 'text-emerald-300' : 'text-rose-300'}">
								{move.type === 'deposit' ? '+' : '-'}{formatUsdc(move.amountUsdc)}
							</span>
						</div>
						{#if move.note}
							<div class="mt-0.5 truncate text-[10px] text-slate-400">{move.note}</div>
						{/if}
						<div class="mt-0.5 font-mono text-[9px] text-slate-500">{formatDateTime(move.timestamp)}</div>
					</div>
					<div class="shrink-0 text-right font-mono text-[10px] text-slate-400">
						{formatUsdc(move.balanceAfter)}
						<div class="text-[9px] text-slate-600">balance</div>
					</div>
				</div>
			{/each}
		{/if}
	</div>

	<div class="mt-3 rounded-lg border border-slate-800/70 bg-[#070b11] px-2.5 py-2 text-[10px] leading-relaxed text-slate-500">
		Up to 10,000 USDC per deposit or withdrawal. Cash movements never count as performance.
	</div>
</section>

<CashMoveModal open={modalOpen} mode={modalMode} onclose={() => (modalOpen = false)} />
