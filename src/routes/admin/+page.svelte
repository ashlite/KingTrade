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
		{ key: 'all', label: 'Semua', icon: Users },
		{ key: 'pending', label: 'Menunggu', icon: Clock },
		{ key: 'approved', label: 'Aktif', icon: UserCheck },
		{ key: 'suspended', label: 'Ditangguhkan', icon: UserX }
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
				const err = await readApiError(response, 'Gagal memuat daftar pengguna.');
				error = err.error;
				return;
			}
			const data = (await response.json()) as AdminUsersResponse;
			users = data.users;
			today = data.today;
		} catch {
			error = 'Tidak dapat menghubungi server. Periksa koneksi lalu coba lagi.';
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
							Manajemen Pengguna &amp; Akses
						</h1>
						<span class="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
							Admin Master
						</span>
					</div>
					<p class="mt-0.5 text-xs text-slate-400">
						Setujui pengguna baru dan atur batas kuota AI harian. Data pengguna tersimpan di Cloud
						Firestore.
					</p>
				</div>
			</div>

			<div class="flex items-center gap-2">
				<span
					class="hidden rounded-lg border border-slate-800 bg-[#070b11] px-3 py-1.5 font-mono text-[10px] text-slate-400 sm:inline-block"
				>
					Hari ini (WIB): {today || '—'}
				</span>
				{#if authStore.isAdmin}
					<button
						type="button"
						onclick={() => loadUsers(true)}
						disabled={refreshing || loading}
						class="flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-800 bg-[#0d131c] px-3 text-xs font-bold text-slate-300 transition hover:border-slate-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
					>
						<RefreshCw class="h-3.5 w-3.5 {refreshing ? 'animate-spin text-emerald-400' : ''}" />
						<span>Muat Ulang</span>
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
				<h2 class="text-sm font-extrabold text-white">Akses khusus Admin Master</h2>
				<p class="max-w-md text-xs leading-relaxed text-slate-400">
					Halaman ini hanya dapat dibuka oleh Admin Master (pengguna pertama yang masuk). Hubungi
					Admin Master bila Anda memerlukan perubahan akses atau limit kuota.
				</p>
				<a
					href="/"
					class="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-[#121924] px-4 py-2 text-xs font-bold text-slate-200 transition hover:border-slate-600 hover:text-white"
				>
					<ArrowLeft class="h-3.5 w-3.5" />
					Kembali ke Terminal
				</a>
			</section>
		{:else}
			<!-- Banner Admin Master -->
			<section
				class="flex items-start gap-2.5 rounded-2xl border border-purple-500/25 bg-gradient-to-r from-purple-500/10 via-[#0b1017] to-emerald-500/5 p-3.5"
			>
				<ShieldCheck class="mt-0.5 h-4 w-4 shrink-0 text-purple-300" />
				<p class="text-[11px] leading-relaxed text-slate-300">
					Anda adalah <strong class="text-purple-200">Admin Master</strong> — pengguna pertama yang
					memasuki aplikasi ini dan tidak dapat ditangguhkan. Akun baru berstatus
					<strong class="text-amber-300">Menunggu</strong> hingga Anda menyetujuinya, dan Anda dapat
					mengatur limit <strong class="text-slate-100">aksi AI</strong> serta
					<strong class="text-slate-100">estimasi biaya OpenRouter</strong> harian per pengguna.
					Kuota direset setiap pukul 00:00 WIB.
				</p>
			</section>

			<!-- Statistik -->
			<section class="grid grid-cols-2 gap-3 lg:grid-cols-5">
				<div class="rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5">
					<div class="flex items-center justify-between">
						<span class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">Total Pengguna</span>
						<Users class="h-3.5 w-3.5 text-slate-400" />
					</div>
					<div class="mt-1.5 font-mono text-xl font-extrabold text-white">{stats.total}</div>
					<div class="mt-0.5 text-[10px] text-slate-500">Terdaftar di Firestore</div>
				</div>
				<div class="rounded-xl border border-amber-500/25 bg-[#0b1017] p-3.5">
					<div class="flex items-center justify-between">
						<span class="text-[10px] font-semibold tracking-wider text-amber-300/80 uppercase">Menunggu</span>
						<Clock class="h-3.5 w-3.5 text-amber-300" />
					</div>
					<div class="mt-1.5 font-mono text-xl font-extrabold text-amber-200">{stats.pending}</div>
					<div class="mt-0.5 text-[10px] text-slate-500">Perlu persetujuan</div>
				</div>
				<div class="rounded-xl border border-emerald-500/25 bg-[#0b1017] p-3.5">
					<div class="flex items-center justify-between">
						<span class="text-[10px] font-semibold tracking-wider text-emerald-300/80 uppercase">Aktif</span>
						<UserCheck class="h-3.5 w-3.5 text-emerald-300" />
					</div>
					<div class="mt-1.5 font-mono text-xl font-extrabold text-emerald-200">{stats.approved}</div>
					<div class="mt-0.5 text-[10px] text-slate-500">Dapat mengakses aplikasi</div>
				</div>
				<div class="rounded-xl border border-rose-500/25 bg-[#0b1017] p-3.5">
					<div class="flex items-center justify-between">
						<span class="text-[10px] font-semibold tracking-wider text-rose-300/80 uppercase">Ditangguhkan</span>
						<UserX class="h-3.5 w-3.5 text-rose-300" />
					</div>
					<div class="mt-1.5 font-mono text-xl font-extrabold text-rose-200">{stats.suspended}</div>
					<div class="mt-0.5 text-[10px] text-slate-500">Akses dicabut sementara</div>
				</div>
				<div class="col-span-2 rounded-xl border border-slate-800/80 bg-[#0b1017] p-3.5 lg:col-span-1">
					<div class="flex items-center justify-between">
						<span class="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">AI Hari Ini</span>
						<Bot class="h-3.5 w-3.5 text-purple-300" />
					</div>
					<div class="mt-1.5 font-mono text-xl font-extrabold text-white">{stats.aiRunsToday}</div>
					<div class="mt-0.5 text-[10px] text-slate-500">
						aksi • est. ${stats.aiCostUsdToday.toFixed(4)}
					</div>
				</div>
			</section>

			<!-- Filter & Pencarian -->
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
						placeholder="Cari nama, email, atau UID..."
						aria-label="Cari pengguna"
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
						Coba Lagi
					</button>
				</div>
			{/if}

			{#if loading && users.length === 0}
				<div
					class="flex items-center justify-center gap-2 rounded-2xl border border-slate-800/80 bg-[#0b1017] px-4 py-12 text-xs font-semibold text-slate-400"
				>
					<LoaderCircle class="h-4 w-4 animate-spin text-purple-300" />
					<span>Memuat daftar pengguna dari Firestore...</span>
				</div>
			{:else if filteredUsers.length === 0}
				<div
					class="flex flex-col items-center justify-center gap-2 rounded-2xl border border-slate-800/80 bg-[#0b1017] px-4 py-12 text-center"
				>
					<Sparkles class="h-6 w-6 text-slate-500" />
					<h2 class="text-sm font-bold text-white">Tidak ada pengguna yang cocok</h2>
					<p class="max-w-sm text-xs text-slate-400">
						{query.trim()
							? 'Coba kata kunci lain atau ubah filter status.'
							: 'Belum ada pengguna pada filter ini.'}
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
				<span>Data pengguna &amp; pemakaian AI tersimpan di Cloud Firestore (koleksi users).</span>
				<span class="font-mono">King Trade v{APP_VERSION} • Admin Master</span>
			</footer>
		{/if}
	</main>
</div>
