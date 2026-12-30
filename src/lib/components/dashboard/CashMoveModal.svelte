<script lang="ts">
	import { X } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { formatUsdc } from '#lib/market.ts';
	import { MAX_CASH_MOVE_USDC } from '#lib/trading/engine.ts';

	let {
		open,
		mode,
		onclose
	}: {
		open: boolean;
		mode: 'deposit' | 'withdraw';
		onclose: () => void;
	} = $props();

	let amountInput = $state('');
	let note = $state('');
	let error = $state<string | null>(null);

	$effect(() => {
		// Reset the form whenever the modal opens or its mode changes.
		if (open || mode) {
			amountInput = '';
			note = '';
			error = null;
		}
	});

	let amount = $derived(Number(amountInput));
	let validAmount = $derived(Number.isFinite(amount) && amount > 0);
	let resultingBalance = $derived(
		validAmount
			? Math.max(0, mode === 'deposit' ? store.usdcBalance + amount : store.usdcBalance - amount)
			: store.usdcBalance
	);

	function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		error = null;
		if (!validAmount) {
			error = 'Enter an amount greater than 0.';
			return;
		}
		if (amount > MAX_CASH_MOVE_USDC) {
			error = 'The maximum is 10,000 USDC per deposit or withdrawal.';
			return;
		}
		if (mode === 'withdraw' && amount > store.usdcBalance + 1e-6) {
			error = 'Amount exceeds your available USDC balance.';
			return;
		}
		const result =
			mode === 'deposit'
				? store.deposit(amount, note.trim() || undefined)
				: store.withdraw(amount, note.trim() || undefined);
		if (!result.ok) {
			error = result.message;
			return;
		}
		onclose();
	}
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && open && onclose()} />

{#if open}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<div class="absolute inset-0 bg-black/75 backdrop-blur-sm" role="presentation" onclick={onclose}></div>
		<div
			class="relative z-10 w-full max-w-md rounded-2xl border border-slate-800 bg-[#0b1017] p-5 shadow-2xl"
			role="dialog"
			aria-modal="true"
			aria-labelledby="cash-move-title"
		>
			<div class="mb-4 flex items-start justify-between gap-3">
				<div>
					<h2 id="cash-move-title" class="text-sm font-extrabold text-white">
						{mode === 'deposit' ? 'Deposit paper USDC' : 'Withdraw paper USDC'}
					</h2>
					<p class="mt-1 text-[11px] leading-relaxed text-slate-400">
						{mode === 'deposit'
							? 'Add virtual funds to your paper account. This does not count as trading profit.'
							: 'Move virtual funds out of your paper account. This does not count as trading loss.'}
					</p>
				</div>
				<button
					type="button"
					onclick={onclose}
					aria-label="Close cash movement dialog"
					class="cursor-pointer rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
				>
					<X class="h-4 w-4" />
				</button>
			</div>

			<form onsubmit={handleSubmit} class="space-y-3">
				<div>
					<label for="cash-amount" class="mb-1 flex items-center justify-between text-[10px] font-semibold text-slate-400">
						<span>Amount (USDC)</span>
						<span class="font-mono text-slate-500">Max {formatUsdc(MAX_CASH_MOVE_USDC)}</span>
					</label>
					<input
						id="cash-amount"
						type="number"
						step="any"
						min="0"
						max={MAX_CASH_MOVE_USDC}
						bind:value={amountInput}
						placeholder="0.00"
						class="h-10 w-full rounded-xl border border-slate-800 bg-[#06090e] px-3 font-mono text-sm font-bold text-white outline-none focus:border-emerald-500/60"
					/>
				</div>

				<div>
					<label for="cash-note" class="mb-1 block text-[10px] font-semibold text-slate-400">
						Note (optional)
					</label>
					<input
						id="cash-note"
						type="text"
						maxlength="160"
						bind:value={note}
						placeholder={mode === 'deposit' ? 'e.g. Monthly top-up' : 'e.g. Withdrawing profits'}
						class="h-9 w-full rounded-xl border border-slate-800 bg-[#06090e] px-3 text-xs text-slate-100 outline-none placeholder:text-slate-600 focus:border-emerald-500/60"
					/>
				</div>

				<div class="flex items-center justify-between rounded-xl border border-slate-800/80 bg-[#080d14] px-3 py-2.5 text-[11px]">
					<span class="text-slate-400">Resulting available balance</span>
					<span class="font-mono font-bold text-white">{formatUsdc(resultingBalance)}</span>
				</div>

				{#if error}
					<p class="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200" role="alert">
						{error}
					</p>
				{/if}

				<div class="flex items-center justify-end gap-2 pt-1">
					<button
						type="button"
						onclick={onclose}
						class="cursor-pointer rounded-lg border border-slate-700 px-3 py-2 text-[11px] font-semibold text-slate-300 transition hover:text-white"
					>
						Cancel
					</button>
					<button
						type="submit"
						class="solana-gradient-bg cursor-pointer rounded-lg px-4 py-2 text-[11px] font-extrabold text-[#06090e] transition hover:brightness-110"
					>
						{mode === 'deposit' ? 'Confirm deposit' : 'Confirm withdrawal'}
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}
