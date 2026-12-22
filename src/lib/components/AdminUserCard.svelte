<script lang="ts">
	import {
		UserCheck,
		Save,
		LoaderCircle,
		TriangleAlert,
		ShieldCheck,
		Bot,
		Ban
	} from '@lucide/svelte';
	import { apiFetch, readApiError } from '#lib/api.ts';
	import { store } from '#lib/store.svelte.ts';
	import type { UserProfile } from '#lib/auth/types.ts';

	let {
		user,
		onUpdated
	}: {
		user: UserProfile;
		onUpdated: (updated: UserProfile) => void;
	} = $props();

	let runsDraft = $state('');
	let costDraft = $state('');
	let savingLimits = $state(false);
	let changingStatus = $state(false);
	let localError = $state<string | null>(null);

	$effect(() => {
		runsDraft = String(user.limits.dailyAiRuns);
		costDraft = String(user.limits.dailyAiCostUsd);
	});

	let isMaster = $derived(user.isMaster);
	let usage = $derived(user.usage);
	let runsPct = $derived(
		Math.min(100, Math.round((usage.aiRuns / Math.max(user.limits.dailyAiRuns, 1)) * 100))
	);
	let costPct = $derived(
		Math.min(100, Math.round((usage.aiCostUsd / Math.max(user.limits.dailyAiCostUsd, 0.0001)) * 100))
	);
	let runsExhausted = $derived(!isMaster && usage.aiRuns >= user.limits.dailyAiRuns);
	let costExhausted = $derived(!isMaster && usage.aiCostUsd >= user.limits.dailyAiCostUsd);
	let dirty = $derived(
		!isMaster &&
			(Number(runsDraft) !== user.limits.dailyAiRuns ||
				Number(costDraft) !== user.limits.dailyAiCostUsd)
	);
	let userInitial = $derived((user.displayName || user.email || 'U').slice(0, 1).toUpperCase());

	const statusMeta = $derived(
		user.status === 'approved'
			? { label: 'Aktif', badge: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' }
			: user.status === 'suspended'
				? { label: 'Ditangguhkan', badge: 'border-rose-500/30 bg-rose-500/10 text-rose-300' }
				: { label: 'Menunggu', badge: 'border-amber-500/30 bg-amber-500/10 text-amber-300' }
	);

	function formatDate(timestamp: number | null): string {
		if (!timestamp) return '—';
		return new Date(timestamp).toLocaleDateString('id-ID', {
			day: '2-digit',
			month: 'short',
			year: 'numeric'
		});
	}

	function formatDateTime(timestamp: number | null): string {
		if (!timestamp) return '—';
		return new Date(timestamp).toLocaleString('id-ID', {
			day: '2-digit',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	async function sendPatch(body: Record<string, unknown>): Promise<UserProfile | null> {
		localError = null;
		try {
			const response = await apiFetch(`/api/admin/users/${encodeURIComponent(user.uid)}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body)
			});
			if (!response.ok) {
				const err = await readApiError(response, 'Gagal memperbarui pengguna.');
				localError = err.error;
				store.addToast('error', 'Gagal memperbarui pengguna', err.error);
				return null;
			}
			const data = (await response.json()) as { user: UserProfile };
			onUpdated(data.user);
			return data.user;
		} catch {
			localError = 'Tidak dapat menghubungi server.';
			store.addToast('error', 'Gagal memperbarui pengguna', 'Tidak dapat menghubungi server.');
			return null;
		}
	}

	async function approveAccess() {
		changingStatus = true;
		const updated = await sendPatch({ status: 'approved' });
		changingStatus = false;
		if (updated) {
			store.addToast('success', 'Akses disetujui', `${updated.email || updated.displayName} kini dapat menggunakan aplikasi.`);
		}
	}

	async function suspendAccess() {
		changingStatus = true;
		const updated = await sendPatch({ status: 'suspended' });
		changingStatus = false;
		if (updated) {
			store.addToast('info', 'Akses ditangguhkan', `${updated.email || updated.displayName} tidak dapat lagi mengakses API aplikasi.`);
		}
	}

	async function saveLimits() {
		localError = null;
		const runsText = runsDraft.trim();
		const costText = costDraft.trim();
		if (runsText === '' || costText === '') {
			localError = 'Kedua limit wajib diisi.';
			return;
		}
		const runs = Number(runsText);
		const cost = Number(costText);
		if (!Number.isInteger(runs) || runs < 0) {
			localError = 'Limit aksi AI harus berupa bilangan bulat minimal 0.';
			return;
		}
		if (!Number.isFinite(cost) || cost < 0) {
			localError = 'Limit biaya AI harus berupa angka minimal 0.';
			return;
		}
		savingLimits = true;
		const updated = await sendPatch({ limits: { dailyAiRuns: runs, dailyAiCostUsd: cost } });
		savingLimits = false;
		if (updated) {
			store.addToast(
				'success',
				'Limit kuota diperbarui',
				`${updated.email || updated.displayName}: ${updated.limits.dailyAiRuns} aksi AI/hari • $${updated.limits.dailyAiCostUsd.toFixed(2)}/hari.`
			);
		}
	}
</script>

<article
	class="rounded-2xl border p-4 transition {user.status === 'pending'
		? 'border-amber-500/30 bg-[#0b1017]'
		: user.status === 'suspended'
			? 'border-rose-500/25 bg-[#0b1017]'
			: 'border-slate-800/80 bg-[#0b1017]'}"
>
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div class="flex min-w-0 items-center gap-3">
			{#if user.photoURL}
				<img
					src={user.photoURL}
					alt=""
					class="h-10 w-10 shrink-0 rounded-xl object-cover"
					referrerpolicy="no-referrer"
				/>
			{:else}
				<div
					class="solana-gradient-bg flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-[#06090e]"
				>
					{userInitial}
				</div>
			{/if}
			<div class="min-w-0">
				<div class="flex flex-wrap items-center gap-2">
					<span class="truncate text-sm font-bold text-white">{user.displayName}</span>
					{#if isMaster}
						<span
							class="rounded border border-purple-500/35 bg-purple-500/10 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-purple-300 uppercase"
						>
							Admin Master
						</span>
					{/if}
					<span class="rounded-full border px-2 py-0.5 text-[9px] font-bold tracking-wider uppercase {statusMeta.badge}">
						{statusMeta.label}
					</span>
				</div>
				<div class="mt-0.5 truncate font-mono text-[11px] text-slate-400">{user.email || '—'}</div>
				<div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-500">
					<span>Terdaftar {formatDate(user.createdAt)}</span>
					<span>•</span>
					<span>Login terakhir {formatDateTime(user.lastLoginAt)}</span>
					{#if user.approvedAt && user.status === 'approved' && !isMaster}
						<span>•</span>
						<span>Disetujui {formatDate(user.approvedAt)}</span>
					{/if}
				</div>
			</div>
		</div>

		<div class="flex items-center gap-2">
			{#if isMaster}
				<span
					class="flex items-center gap-1.5 rounded-lg border border-purple-500/30 bg-purple-500/10 px-2.5 py-1.5 text-[10px] font-bold text-purple-200"
				>
					<ShieldCheck class="h-3.5 w-3.5" />
					Akun dilindungi
				</span>
			{:else if user.status === 'approved'}
				<button
					type="button"
					onclick={suspendAccess}
					disabled={changingStatus}
					class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] font-bold text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-60"
				>
					{#if changingStatus}
						<LoaderCircle class="h-3.5 w-3.5 animate-spin" />
					{:else}
						<Ban class="h-3.5 w-3.5" />
					{/if}
					Tangguhkan
				</button>
			{:else}
				<button
					type="button"
					onclick={approveAccess}
					disabled={changingStatus}
					class="solana-gradient-bg flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-extrabold text-[#06090e] shadow-md shadow-emerald-500/10 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
				>
					{#if changingStatus}
						<LoaderCircle class="h-3.5 w-3.5 animate-spin" />
					{:else}
						<UserCheck class="h-3.5 w-3.5" strokeWidth={2.5} />
					{/if}
					{user.status === 'suspended' ? 'Aktifkan Kembali' : 'Setujui Akses'}
				</button>
			{/if}
		</div>
	</div>

	<div class="mt-4 grid gap-3 lg:grid-cols-2">
		<!-- Pemakaian hari ini -->
		<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-3.5">
			<div class="mb-2.5 flex items-center justify-between">
				<span class="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
					<Bot class="h-3.5 w-3.5 text-purple-300" />
					Pemakaian AI Hari Ini
				</span>
				<span class="font-mono text-[10px] text-slate-500">{usage.date}</span>
			</div>

			{#if isMaster}
				<div class="flex items-center gap-2 text-[11px] text-slate-300">
					<ShieldCheck class="h-4 w-4 text-purple-300" />
					<span>Admin Master memiliki akses penuh tanpa batas kuota AI.</span>
				</div>
				<div class="mt-1.5 font-mono text-[10px] text-slate-500">
					{usage.aiRuns} aksi • ${usage.aiCostUsd.toFixed(4)} tercatat hari ini
				</div>
			{:else}
				<div class="space-y-2.5">
					<div>
						<div class="mb-1 flex items-center justify-between text-[10px]">
							<span class="text-slate-400">Aksi AI</span>
							<span class="font-mono font-bold {runsExhausted ? 'text-rose-300' : 'text-slate-200'}">
								{usage.aiRuns}/{user.limits.dailyAiRuns}
							</span>
						</div>
						<div class="h-1.5 overflow-hidden rounded-full bg-slate-800">
							<div
								class="h-full rounded-full {runsExhausted
									? 'bg-rose-400'
									: runsPct >= 75
										? 'bg-amber-400'
										: 'bg-emerald-400'}"
								style="width: {runsPct}%"
							></div>
						</div>
					</div>
					<div>
						<div class="mb-1 flex items-center justify-between text-[10px]">
							<span class="text-slate-400">Estimasi Biaya OpenRouter</span>
							<span class="font-mono font-bold {costExhausted ? 'text-rose-300' : 'text-slate-200'}">
								${usage.aiCostUsd.toFixed(4)}/${user.limits.dailyAiCostUsd.toFixed(2)}
							</span>
						</div>
						<div class="h-1.5 overflow-hidden rounded-full bg-slate-800">
							<div
								class="h-full rounded-full {costExhausted
									? 'bg-rose-400'
									: costPct >= 75
										? 'bg-amber-400'
										: 'bg-purple-400'}"
								style="width: {costPct}%"
							></div>
						</div>
					</div>
				</div>
				{#if runsExhausted || costExhausted}
					<div class="mt-2.5 flex items-center gap-1.5 text-[10px] font-semibold text-rose-300">
						<TriangleAlert class="h-3.5 w-3.5" />
						<span>Kuota hari ini habis — pengguna tidak dapat menjalankan aksi AI baru.</span>
					</div>
				{/if}
			{/if}
		</div>

		<!-- Pengaturan limit -->
		<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-3.5">
			<div class="mb-2.5 flex items-center justify-between">
				<span class="text-[10px] font-bold tracking-wider text-slate-400 uppercase">
					Limit Harian (Reset 00:00 WIB)
				</span>
				{#if isMaster}
					<span class="font-mono text-[10px] text-purple-300">Tanpa batas</span>
				{/if}
			</div>

			{#if isMaster}
				<p class="text-[11px] leading-relaxed text-slate-400">
					Status dan limit Admin Master tidak dapat diubah dari panel untuk mencegah terkuncinya
					sistem. Pengguna ini selalu memiliki akses penuh.
				</p>
			{:else}
				<div class="grid gap-2.5 sm:grid-cols-2">
					<div>
						<label for="runs-{user.uid}" class="mb-1 block text-[10px] font-semibold text-slate-400">
							Maks. aksi AI / hari
						</label>
						<input
							id="runs-{user.uid}"
							type="number"
							min="0"
							step="1"
							bind:value={runsDraft}
							class="h-8.5 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2.5 font-mono text-[11px] text-white focus:border-purple-500/60 focus:outline-none"
						/>
					</div>
					<div>
						<label for="cost-{user.uid}" class="mb-1 block text-[10px] font-semibold text-slate-400">
							Maks. biaya AI / hari (USD)
						</label>
						<input
							id="cost-{user.uid}"
							type="number"
							min="0"
							step="0.01"
							bind:value={costDraft}
							class="h-8.5 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2.5 font-mono text-[11px] text-white focus:border-purple-500/60 focus:outline-none"
						/>
					</div>
				</div>
				<div class="mt-2.5 flex items-center justify-between gap-2">
					<span class="text-[10px] text-slate-500">
						{#if dirty}
							Ada perubahan limit yang belum disimpan.
						{:else}
							Maks. 0 = memblokir aksi AI pengguna.
						{/if}
					</span>
					<button
						type="button"
						onclick={saveLimits}
						disabled={!dirty || savingLimits}
						class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-purple-500/35 bg-purple-500/15 px-3 py-1.5 text-[11px] font-bold text-purple-200 transition hover:bg-purple-500/25 disabled:cursor-not-allowed disabled:opacity-45"
					>
						{#if savingLimits}
							<LoaderCircle class="h-3.5 w-3.5 animate-spin" />
						{:else}
							<Save class="h-3.5 w-3.5" />
						{/if}
						Simpan Limit
					</button>
				</div>
			{/if}
		</div>
	</div>

	{#if localError}
		<div
			class="mt-3 flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 p-2.5 text-[11px] text-rose-200"
			role="alert"
		>
			<TriangleAlert class="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
			<span>{localError}</span>
		</div>
	{/if}
</article>
