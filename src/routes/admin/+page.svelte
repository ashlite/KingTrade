<script lang="ts">
	import { onMount } from 'svelte';
	import {
		Users,
		UserCheck,
		UserX,
		Clock,
		RefreshCw,
		Search,
		LoaderCircle,
		TriangleAlert,
		ShieldAlert,
		ShieldCheck,
		Bot,
		ArrowLeft,
		Sparkles
	} from '@lucide/svelte';
	import TopNav from '#lib/components/TopNav.svelte';
	import AdminUserCard from '#lib/components/AdminUserCard.svelte';
	import { authStore } from '#lib/auth.svelte.ts';
	import { apiFetch, readApiError } from '#lib/api.ts';
	import { APP_VERSION } from '#lib/changelog.ts';
	import type { AdminStats, AdminUsersResponse, UserProfile, UserStatus } from '#lib/auth/types.ts';

	type FilterKey = 'all' | UserStatus;

	let users = $state<UserProfile[]>([]);
	let today = $state('');
	let loading = $state(true);
	let refreshing = $state(false);
	let error = $state<string | null>(null);
	let filter = $state<FilterKey>('all');
	let query = $state('');

	let stats: AdminStats = $derived.by(() => {
		const result: AdminStats = {
			total: users.length,
			pending: 0,
			approved: 0,
			suspended: 0,
			aiRunsToday: 0,
			aiCostUsdToday: 0
		};
		for (const user of users) {
			result[user.status] += 1;
			result.aiRunsToday += user.usage.aiRuns;
			result.aiCostUsdToday += user.usage.aiCostUsd;
		}
		result.aiCostUsdToday = Number(result.aiCostUsdToday.toFixed(4));
		return result;
	});

	let filteredUsers = $derived.by(() => {
		const q = query.trim().toLowerCase();
		return users.filter((user) => {
			if (filter !== 'all' && user.status !== filter) return false;
			if (!q) return true;
			return [user.displayName, user.email, user.uid].some((value) =>
				(value ?? '').toLowerCase().includes(q)
			);
		});
	});

	const filters: Array<{ key: FilterKey; label: string; icon: typeof Users }> = [
		{ key: 'all', label: 'All', icon: Users },
		{ key: 'pending', label: 'Pending', icon: Clock },
		{ key: 'approved', label: 'Active', icon: UserCheck },
		{ key: 'suspended', label: 'Suspended', icon: UserX }
	];

	function filterCount(key: FilterKey): number {
		if (key === 'all') return stats.total;
		return stats[key];
	}

	async function loadUsers(manual = false) {
		if (manual) refreshing = true;
		else loading = true;
		error = null;
		try {
			const response = await apiFetch('/api/admin/users');
			if (!response.ok) {
				const err = await readApiError(response, 'Failed to load the user list.');
				error = err.error;
				return;
			}
			const data = (await response.json()) as AdminUsersResponse;
			users = data.users;
			today = data.today;
		} catch {
			error = 'Could not reach the server. Check your connection and try again.';
		} finally {
			loading = false;
			refreshing = false;
		}
	}

	function handleUpdated(updated: UserProfile) {
		users = users.map((user) => (user.uid === updated.uid ? updated : user));
	}

	onMount(() => {
		if (authStore.isAdmin) {
			void loadUsers();
		} else {
			loading = false;
		}
	});
</script>

<div class="flex min-h-screen flex-col bg-[#06090e] text-slate-100">
	<TopNav />

	<main class="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 px-3 py-4 lg:px-6">
		<!-- Hero Control Bar -->
		<section
			class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4"
		>
			<div class="flex items-center gap-3">
				<div
					class="solana-gradient-bg flex h-10 w-10 items-center justify-center rounded-xl shadow-lg shadow-purple-500/20"
				>
					<Users class="h-5 w-5 text-[#06090e]" strokeWidth={2.4} />
				</div>
				<div>
					<div class="flex flex-wrap items-center gap-2">
						<h1 class="text-base font-extrabold tracking-tight text-white">
							User &amp; Access Management
						</h1>
						<span class="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
							Master Admin
						</span>
					</div>
					<p class="mt-0.5 text-xs text-slate-400">
						Approve new users and set daily AI quota limits. User data is stored in Cloud
						Firestore.
					</p>
				</div>
			</div>

			<div class="flex items-center gap-2">
				<span
					class="hidden rounded-lg border border-slate-800 bg-[#070b11] px-3 py-1.5 font-mono text-[10px] text-slate-400 sm:inline-block"
				>
					Today (WIB): {today || '—'}
				</span>
				{#if authStore.isAdmin}
					<button
						type="button"
						onclick={() => loadUsers(true)}
						disabled={refreshing || loading}
						class="flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-800 bg-[#0d131c] px-3 text-xs font-bold text-slate-300 transition hover:border-slate-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
					>
						<RefreshCw class="h-3.5 w-3.5 {refreshing ? 'animate-spin text-emerald-400' : ''}" />
						<span>Reload</span>
					</button>
				{/if}
			</div>
		</section>

		{#if !authStore.isAdmin}
			<section
				class="flex flex-col items-center justify-center gap-3 rounded-2xl border border-rose-500/25 bg-[#0b1017] px-4 py-12 text-center"
			>
				<div
					class="flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-500/30 bg-rose-500/10"
				>
					<ShieldAlert class="h-6 w-6 text-rose-300" />
				</div>
				<h2 class="text-sm font-extrabold text-white">Master Admin access only</h2>
				<p class="max-w-md text-xs leading-relaxed text-slate-400">
					This page can only be opened by the Master Admin (the first user to sign in). Contact the
					Master Admin if you need access or quota limit changes.
				</p>
				<a
					href="/"
					class="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-[#121924] px-4 py-2 text-xs font-bold text-slate-200 transition hover:border-slate-600 hover:text-white"
				>
					<ArrowLeft class="h-3.5 w-3.5" />
					Back to Terminal
				</a>
			</section>
		{:else}
			<!-- Master Admin banner -->
			<section
				class="flex items-start gap-2.5 rounded-2xl border border-purple-500/25 bg-gradient-to-r from-purple-500/10 via-[#0b1017] to-emerald-500/5 p-3.5"
			>
				<ShieldCheck class="mt-0.5 h-4 w-4 shrink-0 text-purple-300" />
				<p class="text-[11px] leading-relaxed text-slate-300">
					You are the <strong class="text-purple-200">Master Admin</strong> — the first user to
					enter this app, and you cannot be suspended. New accounts stay
					<strong class="text-amber-300">Pending</strong> until you approve them, and you can set the
					daily <strong class="text-slate-100">AI action</strong> and
					<strong class="text-slate-100">estimated OpenRouter cost</strong> limits per user.
					Quota resets every day at 00:00 WIB.
				</p>
			</section>

			<!-- Stats -->
			<section class="grid grid-cols-2 gap-3 lg:grid-cols-5">
				<div class="rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5">
					<div class="flex items-center justify-between">
						<span class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">Total Users</span>
						<Users class="h-3.5 w-3.5 text-slate-400" />
					</div>
					<div class="mt-1.5 font-mono text-xl font-extrabold text-white">{stats.total}</div>
					<div class="mt-0.5 text-[10px] text-slate-500">Registered in Firestore</div>
				</div>
				<div class="rounded-xl border border-amber-500/25 bg-[#0b1017] p-3.5">
					<div class="flex items-center justify-between">
						<span class="text-[10px] font-semibold tracking-wider text-amber-300/80 uppercase">Pending</span>
						<Clock class="h-3.5 w-3.5 text-amber-300" />
					</div>
					<div class="mt-1.5 font-mono text-xl font-extrabold text-amber-200">{stats.pending}</div>
					<div class="mt-0.5 text-[10px] text-slate-500">Need approval</div>
				</div>
				<div class="rounded-xl border border-emerald-500/25 bg-[#0b1017] p-3.5">
					<div class="flex items-center justify-between">
						<span class="text-[10px] font-semibold tracking-wider text-emerald-300/80 uppercase">Active</span>
						<UserCheck class="h-3.5 w-3.5 text-emerald-300" />
					</div>
					<div class="mt-1.5 font-mono text-xl font-extrabold text-emerald-200">{stats.approved}</div>
					<div class="mt-0.5 text-[10px] text-slate-500">Can access the app</div>
				</div>
				<div class="rounded-xl border border-rose-500/25 bg-[#0b1017] p-3.5">
					<div class="flex items-center justify-between">
						<span class="text-[10px] font-semibold tracking-wider text-rose-300/80 uppercase">Suspended</span>
						<UserX class="h-3.5 w-3.5 text-rose-300" />
					</div>
					<div class="mt-1.5 font-mono text-xl font-extrabold text-rose-200">{stats.suspended}</div>
					<div class="mt-0.5 text-[10px] text-slate-500">Access temporarily revoked</div>
				</div>
				<div class="col-span-2 rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5 lg:col-span-1">
					<div class="flex items-center justify-between">
						<span class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">AI Today</span>
						<Bot class="h-3.5 w-3.5 text-purple-300" />
					</div>
					<div class="mt-1.5 font-mono text-xl font-extrabold text-white">{stats.aiRunsToday}</div>
					<div class="mt-0.5 text-[10px] text-slate-500">
						actions • est. ${stats.aiCostUsdToday.toFixed(4)}
					</div>
				</div>
			</section>

			<!-- Filters & search -->
			<section class="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
				<div class="flex flex-wrap items-center gap-1.5">
					{#each filters as item (item.key)}
						{const Icon = $derived(item.icon)}
						<button
							type="button"
							onclick={() => (filter = item.key)}
							class="flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition {filter === item.key
								? 'border-purple-500/45 bg-purple-500/20 text-purple-100'
								: 'border-slate-800 bg-[#0b1017] text-slate-400 hover:border-slate-700 hover:text-slate-200'}"
						>
							<Icon class="h-3.5 w-3.5" />
							<span>{item.label}</span>
							<span class="rounded bg-slate-800/80 px-1.5 py-px font-mono text-[10px] text-slate-300">
								{filterCount(item.key)}
							</span>
						</button>
					{/each}
				</div>
				<div class="relative w-full sm:w-64">
					<Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
					<input
						type="search"
						bind:value={query}
						placeholder="Search name, email or UID..."
						aria-label="Search users"
						class="h-9 w-full rounded-xl border border-slate-800 bg-[#0b1017] pr-3 pl-9 text-xs text-slate-100 placeholder:text-slate-600 focus:border-purple-500/60 focus:outline-none"
					/>
				</div>
			</section>

			{#if error}
				<div
					class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-[11px] text-rose-200"
					role="alert"
				>
					<div class="flex items-center gap-2">
						<TriangleAlert class="h-4 w-4 shrink-0 text-rose-400" />
						<span>{error}</span>
					</div>
					<button
						type="button"
						onclick={() => loadUsers(true)}
						class="cursor-pointer rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] font-bold text-rose-200 hover:bg-rose-500/20"
					>
						Try Again
					</button>
				</div>
			{/if}

			{#if loading && users.length === 0}
				<div
					class="flex items-center justify-center gap-2 rounded-2xl border border-slate-800/80 bg-[#0b1017] px-4 py-12 text-xs font-semibold text-slate-400"
				>
					<LoaderCircle class="h-4 w-4 animate-spin text-purple-300" />
					<span>Loading the user list from Firestore...</span>
				</div>
			{:else if filteredUsers.length === 0}
				<div
					class="flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-800/80 bg-[#0b1017] px-4 py-12 text-center"
				>
					<Sparkles class="h-6 w-6 text-slate-500" />
					<h2 class="text-sm font-bold text-white">No matching users</h2>
					<p class="max-w-sm text-xs text-slate-400">
						{query.trim()
							? 'Try another keyword or change the status filter.'
							: 'There are no users in this filter yet.'}
					</p>
				</div>
			{:else}
				<section class="space-y-3">
					{#each filteredUsers as user (user.uid)}
						<AdminUserCard {user} onUpdated={handleUpdated} />
					{/each}
				</section>
			{/if}

			<footer
				class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-3 pb-2 text-[10px] text-slate-500"
			>
				<span>User data &amp; AI usage are stored in Cloud Firestore (users collection).</span>
				<span class="font-mono">King Trade v{APP_VERSION} • Master Admin</span>
			</footer>
		{/if}
	</main>
</div>
