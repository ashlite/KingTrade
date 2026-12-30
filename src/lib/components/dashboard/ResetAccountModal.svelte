<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { RotateCcw, TriangleAlert, X, Trash2, ShieldCheck } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { agentStore } from '#lib/agent/store.svelte.ts';

	let {
		open,
		onclose,
		onreset
	}: {
		open: boolean;
		onclose: () => void;
		onreset?: () => void;
	} = $props();

	let resetting = $state(false);

	function confirmReset() {
		if (resetting) return;
		resetting = true;
		store.resetAccount();
		agentStore.resetForAccountReset();
		resetting = false;
		onreset?.();
		onclose();
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && open) onclose();
	}

	onMount(() => {
		document.addEventListener('keydown', handleKeydown);
	});
	onDestroy(() => {
		document.removeEventListener('keydown', handleKeydown);
	});
</script>

{#if open}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<div class="absolute inset-0 bg-black/75 backdrop-blur-sm" role="presentation" onclick={onclose}></div>
		<div
			class="relative z-10 w-full max-w-lg rounded-2xl border border-rose-500/25 bg-[#0b1017] p-5 shadow-2xl"
			role="alertdialog"
			aria-modal="true"
			aria-labelledby="reset-account-title"
		>
			<div class="flex items-start justify-between gap-3">
				<div class="flex items-start gap-2.5">
					<div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10">
						<TriangleAlert class="h-4.5 w-4.5 text-rose-300" />
					</div>
					<div>
						<h2 id="reset-account-title" class="text-sm font-extrabold text-white">Reset paper account?</h2>
						<p class="mt-1 text-[11px] leading-relaxed text-slate-400">
							This wipes your paper trading account and restores the initial playbook. It cannot be undone.
						</p>
					</div>
				</div>
				<button
					type="button"
					onclick={onclose}
					aria-label="Close reset dialog"
					class="cursor-pointer rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
				>
					<X class="h-4 w-4" />
				</button>
			</div>

			<div class="mt-4 grid gap-3 sm:grid-cols-2">
				<div class="rounded-xl border border-rose-500/20 bg-rose-500/5 p-3">
					<div class="mb-2 flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-rose-300 uppercase">
						<Trash2 class="h-3.5 w-3.5" /> Deleted
					</div>
					<ul class="space-y-1 text-[11px] leading-relaxed text-slate-300">
						<li>Open and closed positions, fills, closing comments and ratings</li>
						<li>Open orders and order events</li>
						<li>Cash ledger and equity history</li>
						<li>Playbook versions, introspection reports and pending revisions</li>
						<li>Team activity: signals, proposals, decisions, position plans and reviews</li>
					</ul>
				</div>
				<div class="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3">
					<div class="mb-2 flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-emerald-300 uppercase">
						<ShieldCheck class="h-3.5 w-3.5" /> Kept
					</div>
					<ul class="space-y-1 text-[11px] leading-relaxed text-slate-300">
						<li>Watchlist, selected token and timeframe</li>
						<li>AI settings: agent switches, models, schedules and execution mode</li>
						<li>LLM budget settings and introspection apply mode</li>
						<li>Whale list (used only when Use whale signals is on)</li>
					</ul>
				</div>
			</div>

			<div class="mt-4 rounded-xl border border-slate-800 bg-[#080d14] px-3 py-2.5 text-[11px] text-slate-400">
				The account restarts from <strong class="font-mono text-slate-200">10,000 USDC</strong> recorded as
				an initial deposit, the initial playbook (version 1) is restored with no older versions or introspection
				reports, and the AI Trading Team is switched off until you switch it on again.
			</div>

			<div class="mt-4 flex flex-wrap items-center justify-end gap-2">
				<button
					type="button"
					onclick={onclose}
					class="cursor-pointer rounded-lg border border-slate-700 px-3 py-2 text-[11px] font-semibold text-slate-300 transition hover:text-white"
				>
					Cancel
				</button>
				<button
					type="button"
					onclick={confirmReset}
					disabled={resetting}
					class="flex cursor-pointer items-center gap-1.5 rounded-lg bg-rose-500 px-4 py-2 text-[11px] font-extrabold text-white transition hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-60"
				>
					<RotateCcw class="h-3.5 w-3.5" />
					Reset account
				</button>
			</div>
		</div>
	</div>
{/if}
