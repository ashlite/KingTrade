<script lang="ts">
	import { Crown, Wallet, Activity, RefreshCw, ShieldCheck, Bot, LineChart, History } from '@lucide/svelte';
	import { page } from '$app/state';
	import { store } from '#lib/store.svelte.ts';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { APP_VERSION } from '#lib/changelog.ts';
	import { openChangelog } from '#lib/changelog.svelte.ts';
	import { formatUsdc, shortenAddress } from '#lib/market.ts';

	let refreshing = $state(false);

	async function handleRefresh() {
		refreshing = true;
		await store.syncPricesFromApi();
		setTimeout(() => (refreshing = false), 500);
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
					<span>{store.feedStatus === 'live' ? 'Harga Live' : 'Simulasi Real-Time'}</span>
					<span class="text-slate-600">•</span>
					<span class="font-mono tabular-nums text-slate-300">{store.tps.toLocaleString()} TPS</span>
				</div>
			</div>
		</div>

		<!-- Primary Navigation -->
		<nav class="ml-1 flex items-center gap-1 rounded-lg border border-slate-800/80 bg-[#06090e] p-0.5">
			<a
				href="/"
				class="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold transition {page.url.pathname === '/'
					? 'bg-slate-800 text-white'
					: 'text-slate-400 hover:text-slate-200'}"
			>
				<LineChart class="h-3.5 w-3.5" />
				<span class="hidden sm:inline">Terminal</span>
			</a>
			<a
				href="/agent"
				class="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold transition {page.url.pathname.startsWith('/agent')
					? 'bg-purple-500/20 text-purple-200 ring-1 ring-purple-500/40'
					: 'text-slate-400 hover:text-slate-200'}"
			>
				<Bot class="h-3.5 w-3.5" />
				<span>AI Agent</span>
				{#if agentStore.autoTraderEnabled}
					<span class="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
				{/if}
			</a>
		</nav>

		<!-- Safe Paper Mode Pill -->
		<div
			class="hidden items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 xl:flex"
			title="Semua transaksi berjalan aman dengan saldo virtual Paper Trading"
		>
			<ShieldCheck class="h-3.5 w-3.5" />
			<span>Mode Paper Trading</span>
		</div>
	</div>

	<!-- Right Controls -->
	<div class="flex items-center gap-2 sm:gap-2.5">
		<!-- Equity Pill -->
		<div
			class="hidden flex-col items-end rounded-lg border border-slate-800/80 bg-[#0d131c] px-3 py-1 sm:flex"
		>
			<span class="text-[10px] font-medium tracking-wide text-slate-400 uppercase">Total Ekuitas</span>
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
			title="Lihat versi aplikasi & changelog"
			aria-label="Versi {APP_VERSION} — buka changelog aplikasi"
			class="flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0d131c] px-2.5 font-mono text-[11px] font-bold text-slate-300 transition hover:border-purple-500/45 hover:text-white"
		>
			<History class="h-3.5 w-3.5 text-purple-300" />
			<span>v{APP_VERSION}</span>
		</button>

		<!-- Live Status Mobile + Refresh -->
		<button
			onclick={handleRefresh}
			title="Sinkronkan harga terbaru"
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
				<span>Hubungkan Dompet</span>
			</button>
		{/if}
	</div>
</header>
