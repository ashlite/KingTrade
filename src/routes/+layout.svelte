<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import { X, CheckCircle2, AlertCircle, Info } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import ChangelogModal from '#lib/components/ChangelogModal.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

{@render children()}

<!-- Global Toast Notifications -->
{#if store.toasts.length > 0}
	<div class="pointer-events-none fixed right-3 bottom-3 z-50 flex w-80 max-w-[calc(100vw-1.5rem)] flex-col gap-2">
		{#each store.toasts as toast (toast.id)}
			<div
				class="pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-[#0d131c]/95 p-3 shadow-xl backdrop-blur-md {toast.type === 'success'
					? 'border-emerald-500/40'
					: toast.type === 'error'
						? 'border-rose-500/40'
						: 'border-slate-700'}"
			>
				{#if toast.type === 'success'}
					<CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
				{:else if toast.type === 'error'}
					<AlertCircle class="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
				{:else}
					<Info class="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
				{/if}
				<div class="min-w-0 flex-1">
					<div class="text-xs font-bold text-white">{toast.title}</div>
					{#if toast.detail}
						<div class="mt-0.5 font-mono text-[10px] text-slate-400">{toast.detail}</div>
					{/if}
				</div>
				<button
					onclick={() => store.dismissToast(toast.id)}
					class="cursor-pointer text-slate-500 hover:text-slate-200"
				>
					<X class="h-3.5 w-3.5" />
				</button>
			</div>
		{/each}
	</div>
{/if}

<ChangelogModal />
