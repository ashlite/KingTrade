<script lang="ts">
	import {
		Crown,
		Hourglass,
		Ban,
		RefreshCw,
		LogOut,
		LoaderCircle,
		Mail,
		History,
		ShieldCheck
	} from '@lucide/svelte';
	import { authStore } from '#lib/auth.svelte.ts';
	import { APP_VERSION } from '#lib/changelog.ts';
	import { openChangelog } from '#lib/changelog.svelte.ts';

	let { variant }: { variant: 'pending' | 'suspended' } = $props();

	let isPending = $derived(variant === 'pending');
</script>

<div
	class="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#06090e] p-4 text-slate-100"
>
	<div
		class="pointer-events-none absolute -top-24 left-1/2 h-80 w-80 -translate-x-1/2 rounded-full blur-3xl {isPending
			? 'bg-amber-500/15'
			: 'bg-rose-500/15'}"
	></div>

	<div
		class="relative z-10 w-full max-w-lg rounded-3xl border border-slate-800/80 bg-[#0b1017] p-6 text-center shadow-2xl shadow-black/50 sm:p-8"
	>
		<div class="mb-4 flex items-center justify-center gap-2.5">
			<div
				class="solana-gradient-bg flex h-8 w-8 items-center justify-center rounded-lg shadow-lg shadow-purple-500/20"
			>
				<Crown class="h-4 w-4 text-[#06090e]" strokeWidth={2.5} />
			</div>
			<span class="text-sm font-extrabold tracking-tight text-white">KING TRADE</span>
		</div>

		<div
			class="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border {isPending
				? 'border-amber-500/35 bg-amber-500/10'
				: 'border-rose-500/35 bg-rose-500/10'}"
		>
			{#if isPending}
				<Hourglass class="h-7 w-7 text-amber-300" />
			{:else}
				<Ban class="h-7 w-7 text-rose-300" />
			{/if}
		</div>

		<h1 class="mt-4 text-lg font-extrabold tracking-tight text-white sm:text-xl">
			{isPending ? 'Waiting for Master Admin Approval' : 'Your Access Is Suspended'}
		</h1>
		<p class="mx-auto mt-2 max-w-md text-xs leading-relaxed text-slate-400">
			{#if isPending}
				Your account is registered, but this app is closed to the public. The Master Admin needs to
				approve your access before the terminal and the AI Trading Room can be used. This page
				updates automatically once you are approved.
			{:else}
				Your King Trade account access has been suspended by the Master Admin. Contact the Master
				Admin to restore access. You can re-check your status on this page at any time.
			{/if}
		</p>

		{#if authStore.user}
			<div class="mt-5 rounded-xl border border-slate-800 bg-[#080d14] p-3.5 text-left">
				<div class="flex items-center gap-2.5">
					<div
						class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-[#0d131c] text-xs font-extrabold text-purple-200"
					>
						{(authStore.user.displayName || authStore.user.email || 'U').slice(0, 1).toUpperCase()}
					</div>
					<div class="min-w-0 flex-1">
						<div class="truncate text-xs font-bold text-white">{authStore.user.displayName}</div>
						<div class="mt-0.5 flex items-center gap-1 truncate font-mono text-[10px] text-slate-400">
							<Mail class="h-3 w-3 shrink-0" />
							<span class="truncate">{authStore.user.email}</span>
						</div>
					</div>
					<span
						class="rounded-full border px-2 py-0.5 text-[9px] font-bold tracking-wider uppercase {isPending
							? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
							: 'border-rose-500/30 bg-rose-500/10 text-rose-300'}"
					>
						{isPending ? 'Pending' : 'Suspended'}
					</span>
				</div>
			</div>
		{/if}

		{#if authStore.errorMessage}
			<div
				class="mt-3 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-left text-[11px] leading-relaxed text-rose-200"
				role="alert"
			>
				{authStore.errorMessage}
			</div>
		{/if}

		<div class="mt-5 flex flex-col gap-2 sm:flex-row">
			<button
				type="button"
				onclick={() => authStore.refreshProfile()}
				disabled={authStore.refreshing}
				class="solana-gradient-bg flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl text-xs font-extrabold text-[#06090e] shadow-lg shadow-emerald-500/10 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
			>
				{#if authStore.refreshing}
					<LoaderCircle class="h-4 w-4 animate-spin" />
					<span>Checking status...</span>
				{:else}
					<RefreshCw class="h-3.5 w-3.5" strokeWidth={2.6} />
					<span>Check Status Now</span>
				{/if}
			</button>
			<button
				type="button"
				onclick={() => authStore.signOutUser()}
				disabled={authStore.actionPending}
				class="flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-[#121924] px-4 text-xs font-bold text-slate-300 transition hover:border-slate-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
			>
				<LogOut class="h-3.5 w-3.5" />
				<span>Sign out</span>
			</button>
		</div>

		<div
			class="mt-4 flex items-center justify-center gap-1.5 text-[10px] text-slate-500"
		>
			<ShieldCheck class="h-3 w-3 text-emerald-400" />
			<span>Status is checked automatically every 20 seconds</span>
		</div>

		<div class="mt-5 flex items-center justify-between border-t border-slate-800/80 pt-4">
			<span class="text-[10px] text-slate-500">Need help? Contact the Master Admin.</span>
			<button
				type="button"
				onclick={openChangelog}
				class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0d131c] px-2.5 py-1 font-mono text-[10px] font-bold text-slate-300 transition hover:border-purple-500/45 hover:text-white"
			>
				<History class="h-3 w-3 text-purple-300" />
				v{APP_VERSION}
			</button>
		</div>
	</div>
</div>
