<script lang="ts">
	import {
		Crown,
		KeyRound,
		TriangleAlert,
		RefreshCw,
		LogOut,
		History,
		Server,
		CircleCheck,
		CircleX,
		BookOpen
	} from '@lucide/svelte';
	import { authStore } from '#lib/auth.svelte.ts';
	import { APP_VERSION } from '#lib/changelog.ts';
	import { openChangelog } from '#lib/changelog.svelte.ts';

	let { variant }: { variant: 'unconfigured' | 'error' } = $props();

	let isUnconfigured = $derived(variant === 'unconfigured');
	let missingServer = $derived(authStore.serverConfigured === false);
</script>

<div
	class="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#06090e] p-4 text-slate-100"
>
	<div
		class="pointer-events-none absolute -top-24 left-1/2 h-80 w-80 -translate-x-1/2 rounded-full bg-amber-500/10 blur-3xl"
	></div>

	<div
		class="relative z-10 w-full max-w-2xl rounded-3xl border border-slate-800/80 bg-[#0b1017] p-6 shadow-2xl shadow-black/50 sm:p-8"
	>
		<div class="flex items-center gap-2.5">
			<div
				class="solana-gradient-bg flex h-8 w-8 items-center justify-center rounded-lg shadow-lg shadow-purple-500/20"
			>
				<Crown class="h-4 w-4 text-[#06090e]" strokeWidth={2.5} />
			</div>
			<span class="text-sm font-extrabold tracking-tight text-white">KING TRADE</span>
		</div>

		<div class="mt-5 flex items-start gap-3">
			<div
				class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border {isUnconfigured
					? 'border-amber-500/35 bg-amber-500/10'
					: 'border-rose-500/35 bg-rose-500/10'}"
			>
				{#if isUnconfigured}
					<KeyRound class="h-5 w-5 text-amber-300" />
				{:else}
					<TriangleAlert class="h-5 w-5 text-rose-300" />
				{/if}
			</div>
			<div>
				<h1 class="text-base font-extrabold tracking-tight text-white sm:text-lg">
					{isUnconfigured
						? 'Firebase is not configured'
						: 'Failed to verify the Firebase session'}
				</h1>
				<p class="mt-1 text-xs leading-relaxed text-slate-400">
					{#if isUnconfigured}
						This app is closed to the public and requires Firebase Authentication + Cloud
						Firestore. Fill in the environment variables below, then restart the server.
					{:else}
						{authStore.errorMessage || 'An error occurred while contacting the authentication service.'}
					{/if}
				</p>
			</div>
		</div>

		{#if isUnconfigured}
			<div class="mt-5 grid gap-3 sm:grid-cols-2">
				<!-- Client env -->
				<div class="rounded-xl border border-slate-800 bg-[#080d14] p-3.5">
					<div class="mb-2 flex items-center justify-between gap-2">
						<span class="text-[11px] font-bold text-white">1. Firebase Web (public)</span>
						{#if authStore.missingPublicEnv.length === 0}
							<span class="flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
								<CircleCheck class="h-3 w-3" /> Complete
							</span>
						{:else}
							<span class="flex items-center gap-1 text-[10px] font-semibold text-rose-300">
								<CircleX class="h-3 w-3" /> Incomplete
							</span>
						{/if}
					</div>
					<ul class="space-y-1 font-mono text-[10px] text-slate-300">
						{#each authStore.missingPublicEnv as name (name)}
							<li class="text-rose-300">✖ {name}</li>
						{:else}
							<li class="text-emerald-300">✔ All PUBLIC_FIREBASE_* variables are set</li>
						{/each}
					</ul>
				</div>

				<!-- Server env -->
				<div class="rounded-xl border border-slate-800 bg-[#080d14] p-3.5">
					<div class="mb-2 flex items-center justify-between gap-2">
						<span class="text-[11px] font-bold text-white">2. Firebase Admin (server)</span>
						{#if authStore.serverConfigured === true}
							<span class="flex items-center gap-1 text-[10px] font-semibold text-emerald-300">
								<CircleCheck class="h-3 w-3" /> Ready
							</span>
						{:else if authStore.serverConfigured === false}
							<span class="flex items-center gap-1 text-[10px] font-semibold text-rose-300">
								<CircleX class="h-3 w-3" /> Not ready
							</span>
						{:else}
							<span class="text-[10px] font-semibold text-slate-400">Checking...</span>
						{/if}
					</div>
					<ul class="space-y-1 font-mono text-[10px] text-slate-300">
						<li>FIREBASE_SERVICE_ACCOUNT_JSON</li>
						<li class="text-slate-500">or FIREBASE_SERVICE_ACCOUNT_BASE64</li>
						<li class="text-slate-500">or FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY</li>
					</ul>
					{#if authStore.serverConfigError}
						<p class="mt-2 text-[10px] leading-relaxed text-rose-300">{authStore.serverConfigError}</p>
					{/if}
				</div>
			</div>

			<div class="mt-3 rounded-xl border border-slate-800 bg-[#06090e] p-3.5">
				<div class="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold text-slate-200">
					<Server class="h-3.5 w-3.5 text-purple-300" />
					Example <code class="font-mono text-purple-300">.env</code> contents
				</div>
				<pre class="overflow-x-auto font-mono text-[10px] leading-relaxed text-slate-400">PUBLIC_FIREBASE_API_KEY=...
PUBLIC_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
PUBLIC_FIREBASE_PROJECT_ID=your-project
PUBLIC_FIREBASE_APP_ID=1:1234567890:web:abcdef

# Server secret (pick one format)
FIREBASE_SERVICE_ACCOUNT_JSON=&#123;"type":"service_account",...&#125;</pre>
				<div class="mt-2.5 flex items-start gap-2 text-[10px] leading-relaxed text-slate-400">
					<BookOpen class="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
					<span>
						The complete guide to project setup, Authentication, Firestore and the service account is in
						<code class="font-mono text-slate-200">docs/AUTH_FIREBASE.md</code>. Public env values
						are read at runtime, so there is no rebuild needed after changing <code class="font-mono text-slate-200">.env</code>
						(just restart the server).
					</span>
				</div>
			</div>
		{/if}

		<div class="mt-5 flex flex-wrap items-center gap-2">
			<button
				type="button"
				onclick={() => window.location.reload()}
				class="solana-gradient-bg flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl px-5 text-xs font-extrabold text-[#06090e] shadow-lg shadow-emerald-500/10 transition hover:brightness-110"
			>
				<RefreshCw class="h-3.5 w-3.5" strokeWidth={2.6} />
				<span>Reload &amp; Check Again</span>
			</button>
			{#if !isUnconfigured}
				<button
					type="button"
					onclick={() => authStore.signOutUser()}
					class="flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-[#121924] px-4 text-xs font-bold text-slate-300 transition hover:border-slate-600 hover:text-white"
				>
					<LogOut class="h-3.5 w-3.5" />
					<span>Sign out</span>
				</button>
			{/if}
			<button
				type="button"
				onclick={openChangelog}
				class="ml-auto flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-800 bg-[#0d131c] px-3 font-mono text-[11px] font-bold text-slate-300 transition hover:border-purple-500/45 hover:text-white"
			>
				<History class="h-3.5 w-3.5 text-purple-300" />
				v{APP_VERSION}
			</button>
		</div>
	</div>
</div>
