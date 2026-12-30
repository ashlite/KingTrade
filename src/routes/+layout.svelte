<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import './layout.css';
	import { X, CheckCircle2, AlertCircle, Info, Crown, LoaderCircle } from '@lucide/svelte';
	import { store } from '#lib/store.svelte.ts';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { authStore } from '#lib/auth.svelte.ts';
	import AuthScreen from '#lib/components/AuthScreen.svelte';
	import AccessStatusScreen from '#lib/components/AccessStatusScreen.svelte';
	import FirebaseSetupScreen from '#lib/components/FirebaseSetupScreen.svelte';
	import ChangelogModal from '#lib/components/ChangelogModal.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	onMount(() => {
		authStore.init();
	});

	// The trading & AI agent stores live in the root layout so state and cloud sync stay active
	// while navigating between pages. Automation itself runs on the server (scheduler/cron).
	$effect(() => {
		if (authStore.status === 'approved') {
			untrack(() => {
				store.init();
				agentStore.init();
				agentStore.ensureSchedulers();
			});
		} else if (authStore.status === 'unauthenticated' || authStore.status === 'suspended') {
			untrack(() => {
				agentStore.stopSchedulers();
				store.destroy();
			});
		}
	});
</script>

{#if authStore.status === 'approved'}
	{@render children()}
{:else if authStore.status === 'unauthenticated'}
	<AuthScreen />
{:else if authStore.status === 'pending' || authStore.status === 'suspended'}
	<AccessStatusScreen variant={authStore.status === 'suspended' ? 'suspended' : 'pending'} />
{:else if authStore.status === 'unconfigured' || authStore.status === 'error'}
	<FirebaseSetupScreen variant={authStore.status === 'error' ? 'error' : 'unconfigured'} />
{:else}
	<div class="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#06090e] text-slate-100">
		<div
			class="solana-gradient-bg flex h-12 w-12 items-center justify-center rounded-2xl shadow-lg shadow-purple-500/25"
		>
			<Crown class="h-6 w-6 text-[#06090e]" strokeWidth={2.5} />
		</div>
		<div class="flex items-center gap-2 text-xs font-semibold text-slate-400">
			<LoaderCircle class="h-4 w-4 animate-spin text-purple-300" />
			<span>Checking your session &amp; access status...</span>
		</div>
	</div>
{/if}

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
