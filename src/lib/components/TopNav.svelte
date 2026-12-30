<script lang="ts">
	import {
		Crown,
		Wallet,
		Activity,
		RefreshCw,
		ShieldCheck,
		Bot,
		LineChart,
		LayoutDashboard,
		History,
		Users,
		LogOut,
		ChevronDown,
		Cloud,
		CloudOff,
		LoaderCircle
	} from '@lucide/svelte';
	import { page } from '$app/state';
	import { store } from '#lib/store.svelte.ts';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { authStore } from '#lib/auth.svelte.ts';
	import { cloudSyncInfo } from '#lib/cloudState.svelte.ts';
	import { APP_VERSION } from '#lib/changelog.ts';
	import { openChangelog } from '#lib/changelog.svelte.ts';
	import { formatTimeAgo, formatUsdc, shortenAddress } from '#lib/market.ts';

	let refreshing = $state(false);
	let userMenuOpen = $state(false);
	let syncingNow = $state(false);

	let userInitial = $derived(
		(authStore.user?.displayName || authStore.user?.email || 'U').slice(0, 1).toUpperCase()
	);
	let usage = $derived(authStore.user?.usage ?? null);
	let limits = $derived(authStore.user?.limits ?? null);
	let runsPct = $derived(
		limits && usage && !authStore.isMaster
			? Math.min(100, Math.round((usage.aiRuns / Math.max(limits.dailyAiRuns, 1)) * 100))
			: 0
	);
	let costPct = $derived(
		limits && usage && !authStore.isMaster
			? Math.min(100, Math.round((usage.aiCostUsd / Math.max(limits.dailyAiCostUsd, 0.0001)) * 100))
			: 0
	);

	let syncEntries = $derived([cloudSyncInfo.trading, cloudSyncInfo.agent]);
	let syncBusy = $derived(
		syncEntries.some((entry) => entry.status === 'saving' || entry.status === 'syncing')
	);
	let syncError = $derived(syncEntries.some((entry) => entry.status === 'error'));
	let syncErrorDetail = $derived(
		cloudSyncInfo.trading.error ?? cloudSyncInfo.agent.error ?? null
	);
	let syncLabel = $derived.by(() => {
		if (syncingNow) return 'Syncing with cloud...';
		if (syncEntries.some((entry) => entry.status === 'saving')) return 'Saving to cloud...';
		if (syncEntries.some((entry) => entry.status === 'syncing')) return 'Loading cloud data...';
		if (syncError) return 'Sync failed — data is safe locally';
		const stamps = syncEntries
			.map((entry) => entry.lastSyncedAt)
			.filter((value): value is number => typeof value === 'number');
		if (stamps.length > 0) {
			return `Synced to cloud · ${formatTimeAgo(Math.max(...stamps))}`;
		}
		if (syncEntries.some((entry) => entry.status === 'synced')) return 'Synced to cloud';
		if (syncEntries.some((entry) => entry.status === 'idle')) return 'Cloud sync ready';
		return 'Connecting to cloud...';
	});

	async function handleRefresh() {
		refreshing = true;
		await store.syncPricesFromApi(true);
		setTimeout(() => (refreshing = false), 500);
	}

	async function handleCloudSync() {
		if (syncingNow) return;
		syncingNow = true;
		try {
			await Promise.all([store.syncCloudNow(), agentStore.syncCloudNow()]);
		} finally {
			setTimeout(() => (syncingNow = false), 400);
		}
	}
</script>

<header
	class="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-800/80 bg-[#090d14]/95 px-3 backdrop-blur-md lg:px-4"
>
	<!-- Brand -->
	<div class="flex items-center gap-3">
		<div class="flex items-center gap-2.5">
			<div
				class="solana-gradient-bg flex h-8 w-8 items-center justify-center rounded-lg shadow-lg shadow-purple-500/20"
			>
				<Crown class="h-4.5 w-4.5 text-[#06090e]" strokeWidth={2.5} />
			</div>
			<div class="leading-none">
				<div class="flex items-center gap-1.5">
					<span class="text-sm font-extrabold tracking-tight text-white">KING TRADE</span>
					<span
						class="hidden rounded bg-purple-500/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-purple-300 uppercase sm:inline-block"
					>
						SOLANA
					</span>
				</div>
				<div class="mt-0.5 hidden items-center gap-1.5 text-[10px] text-slate-400 sm:flex">
					<span
						class="h-1.5 w-1.5 rounded-full {store.feedStatus === 'live'
							? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
							: 'bg-amber-400'}"
					></span>
					<span>{store.feedStatus === 'live' ? 'Live Prices' : 'Real-Time Simulation'}</span>
					<span class="text-slate-600">•</span>
					<span class="font-mono tabular-nums text-slate-300">{store.tps.toLocaleString()} TPS</span>
				</div>
			</div>
		</div>

		<!-- Primary Navigation -->
		<nav class="ml-1 flex items-center gap-1 rounded-lg border border-slate-800/80 bg-[#06090e] p-0.5">
			<a
				href="/"
				title="Portfolio Dashboard"
				aria-label="Portfolio Dashboard"
				class="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold transition {page.url.pathname === '/'
					? 'bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/35'
					: 'text-slate-400 hover:text-slate-200'}"
			>
				<LayoutDashboard class="h-3.5 w-3.5" />
				<span class="hidden sm:inline">Dashboard</span>
			</a>
			<a
				href="/terminal"
				title="Trading Terminal"
				aria-label="Trading Terminal"
				class="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold transition {page.url.pathname.startsWith('/terminal')
					? 'bg-slate-800 text-white'
					: 'text-slate-400 hover:text-slate-200'}"
			>
				<LineChart class="h-3.5 w-3.5" />
				<span class="hidden sm:inline">Terminal</span>
			</a>
			<a
				href="/agent"
				title="AI Trading Team"
				aria-label="AI Trading Team"
				class="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold transition {page.url.pathname.startsWith('/agent')
					? 'bg-purple-500/20 text-purple-200 ring-1 ring-purple-500/40'
					: 'text-slate-400 hover:text-slate-200'}"
			>
				<Bot class="h-3.5 w-3.5" />
				<span class="hidden sm:inline">AI Trading Team</span>
				{#if agentStore.pendingApprovals.length > 0}
					<span
						class="rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9px] text-amber-200"
						title="Decisions waiting for approval"
					>
						{agentStore.pendingApprovals.length}
					</span>
				{/if}
				{#if agentStore.teamEnabled}
					<span class="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
				{/if}
			</a>
			{#if authStore.isAdmin}
				<a
					href="/admin"
					class="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold transition {page.url.pathname.startsWith('/admin')
						? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
						: 'text-slate-400 hover:text-slate-200'}"
				>
					<Users class="h-3.5 w-3.5" />
					<span>Admin</span>
				</a>
			{/if}
		</nav>

		<!-- Safe Paper Mode Pill -->
		<div
			class="hidden items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 xl:flex"
			title="All transactions run safely with a virtual Paper Trading balance"
		>
			<ShieldCheck class="h-3.5 w-3.5" />
			<span>Paper Trading Mode</span>
		</div>
	</div>

	<!-- Right Controls -->
	<div class="flex items-center gap-2 sm:gap-2.5">
		<!-- Equity Pill -->
		<div
			class="hidden flex-col items-end rounded-lg border border-slate-800/80 bg-[#0d131c] px-3 py-1 sm:flex"
		>
			<span class="text-[10px] font-medium tracking-wide text-slate-400 uppercase">Total Equity</span>
			<div class="flex items-baseline gap-2">
				<span class="font-mono text-xs font-bold tabular-nums text-white">
					{formatUsdc(store.totalEquityUsdc)}
				</span>
				<span
					class="font-mono text-[10px] font-semibold tabular-nums {store.totalUnrealizedPnl >= 0
						? 'text-emerald-400'
						: 'text-rose-400'}"
				>
					{store.totalUnrealizedPnl >= 0 ? '+' : ''}{formatUsdc(store.totalUnrealizedPnl)}
				</span>
			</div>
		</div>

		<!-- Version & Changelog -->
		<button
			onclick={openChangelog}
			title="Open the app version & changelog"
			aria-label="Version {APP_VERSION} — open the app changelog"
			class="flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0d131c] px-2 font-mono text-[11px] font-bold text-slate-300 transition hover:border-purple-500/45 hover:text-white sm:px-2.5"
		>
			<History class="h-3.5 w-3.5 text-purple-300" />
			<span class="hidden sm:inline">v{APP_VERSION}</span>
		</button>

		<!-- Live Status Mobile + Refresh -->
		<button
			onclick={handleRefresh}
			title="Sync the latest prices"
			class="flex h-8.5 w-8.5 cursor-pointer items-center justify-center rounded-lg border border-slate-800 bg-[#0d131c] text-slate-400 transition hover:border-slate-700 hover:text-slate-100"
		>
			<RefreshCw class="h-3.5 w-3.5 {refreshing ? 'animate-spin text-emerald-400' : ''}" />
		</button>

		<!-- Connect Wallet -->
		{#if store.wallet.connected && store.wallet.address}
			<button
				onclick={() => (store.walletModalOpen = true)}
				class="flex h-8.5 cursor-pointer items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
			>
				<Activity class="h-3.5 w-3.5" />
				<span class="hidden sm:inline">{store.wallet.provider}</span>
				<span class="font-mono tabular-nums text-white">{shortenAddress(store.wallet.address, 4, 4)}</span>
			</button>
		{:else}
			<button
				onclick={() => (store.walletModalOpen = true)}
				class="solana-gradient-bg flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold text-[#06090e] shadow-md shadow-emerald-500/10 transition hover:brightness-110 active:scale-[0.98]"
			>
				<Wallet class="h-3.5 w-3.5" strokeWidth={2.5} />
				<span>Connect Wallet</span>
			</button>
		{/if}

		<!-- User Menu -->
		<div class="relative">
			<button
				type="button"
				onclick={() => (userMenuOpen = !userMenuOpen)}
				aria-expanded={userMenuOpen}
				aria-haspopup="menu"
				title="Account menu"
				class="flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0d131c] pr-2 pl-1 text-slate-300 transition hover:border-purple-500/45 hover:text-white"
			>
				{#if authStore.user?.photoURL}
					<img
						src={authStore.user.photoURL}
						alt=""
						class="h-6.5 w-6.5 rounded-md object-cover"
						referrerpolicy="no-referrer"
					/>
				{:else}
					<span
						class="solana-gradient-bg flex h-6.5 w-6.5 items-center justify-center rounded-md text-[11px] font-extrabold text-[#06090e]"
					>
						{userInitial}
					</span>
				{/if}
				<ChevronDown class="h-3 w-3 text-slate-400 transition {userMenuOpen ? 'rotate-180' : ''}" />
			</button>

			{#if userMenuOpen}
				<div
					class="fixed inset-0 z-30"
					role="presentation"
					onclick={() => (userMenuOpen = false)}
				></div>
				<div
					class="absolute right-0 z-40 mt-2 w-72 overflow-hidden rounded-xl border border-slate-800 bg-[#0d131c] shadow-2xl shadow-black/60"
					role="menu"
				>
					<div class="border-b border-slate-800/80 p-3.5">
						<div class="flex items-center gap-2.5">
							{#if authStore.user?.photoURL}
								<img
									src={authStore.user.photoURL}
									alt=""
									class="h-9 w-9 rounded-lg object-cover"
									referrerpolicy="no-referrer"
								/>
							{:else}
								<span
									class="solana-gradient-bg flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-extrabold text-[#06090e]"
								>
									{userInitial}
								</span>
							{/if}
							<div class="min-w-0 flex-1">
								<div class="truncate text-xs font-bold text-white">
									{authStore.user?.displayName ?? 'User'}
								</div>
								<div class="truncate font-mono text-[10px] text-slate-400">
									{authStore.user?.email ?? ''}
								</div>
							</div>
						</div>
						<div class="mt-2.5 flex flex-wrap items-center gap-1.5">
							{#if authStore.isMaster}
								<span
									class="rounded bg-purple-500/15 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-purple-300 uppercase"
								>
									Master Admin
								</span>
							{:else}
								<span
									class="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-slate-300 uppercase"
								>
									User
								</span>
							{/if}
							<span
								class="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-emerald-300 uppercase"
							>
								Active
							</span>
						</div>
					</div>

					<div class="flex items-center justify-between gap-2 border-b border-slate-800/80 px-3.5 py-2.5">
						<div
							class="flex min-w-0 items-center gap-1.5 text-[10px] {syncError
								? 'text-amber-300'
								: 'text-slate-400'}"
							title={syncErrorDetail ?? syncLabel}
						>
							{#if syncingNow || syncBusy}
								<LoaderCircle class="h-3.5 w-3.5 shrink-0 animate-spin text-purple-300" />
							{:else if syncError}
								<CloudOff class="h-3.5 w-3.5 shrink-0 text-amber-400" />
							{:else}
								<Cloud class="h-3.5 w-3.5 shrink-0 text-emerald-400" />
							{/if}
							<span class="truncate">{syncLabel}</span>
						</div>
						<button
							type="button"
							onclick={handleCloudSync}
							disabled={syncingNow}
							title="Sync data to the cloud now"
							aria-label="Sync data to the cloud now"
							class="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md border border-slate-800 bg-[#080d14] text-slate-400 transition hover:border-purple-500/45 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
						>
							<RefreshCw class="h-3 w-3 {syncingNow ? 'animate-spin' : ''}" />
						</button>
					</div>

					<div class="space-y-2.5 border-b border-slate-800/80 p-3.5">
						{#if authStore.isMaster}
							<div class="flex items-center gap-2 text-[11px] text-slate-300">
								<ShieldCheck class="h-3.5 w-3.5 shrink-0 text-purple-300" />
								<span>Full access with no AI quota limits</span>
							</div>
						{:else if usage && limits}
							<div>
								<div class="mb-1 flex items-center justify-between text-[10px]">
									<span class="text-slate-400">AI actions today</span>
									<span class="font-mono font-bold text-slate-200">
										{usage.aiRuns}/{limits.dailyAiRuns}
									</span>
								</div>
								<div class="h-1.5 overflow-hidden rounded-full bg-slate-800">
									<div
										class="h-full rounded-full {runsPct >= 100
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
									<span class="text-slate-400">AI cost today</span>
									<span class="font-mono font-bold text-slate-200">
										${usage.aiCostUsd.toFixed(4)} / ${limits.dailyAiCostUsd.toFixed(2)}
									</span>
								</div>
								<div class="h-1.5 overflow-hidden rounded-full bg-slate-800">
									<div
										class="h-full rounded-full {costPct >= 100
											? 'bg-rose-400'
											: costPct >= 75
												? 'bg-amber-400'
												: 'bg-purple-400'}"
										style="width: {costPct}%"
									></div>
								</div>
							</div>
							<div class="text-[10px] text-slate-500">Quota resets at 00:00 WIB</div>
						{/if}
					</div>

					<div class="p-1.5">
						{#if authStore.isAdmin}
							<a
								href="/admin"
								role="menuitem"
								onclick={() => (userMenuOpen = false)}
								class="flex items-center gap-2 rounded-lg px-2.5 py-2 text-[11px] font-bold text-slate-300 transition hover:bg-slate-800 hover:text-white"
							>
								<Users class="h-3.5 w-3.5 text-amber-300" />
								Admin Panel
							</a>
						{/if}
						<button
							type="button"
							role="menuitem"
							onclick={() => authStore.signOutUser()}
							class="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] font-bold text-rose-300 transition hover:bg-rose-500/10 hover:text-rose-200"
						>
							<LogOut class="h-3.5 w-3.5" />
							Sign out
						</button>
					</div>
				</div>
			{/if}
		</div>
	</div>
</header>
