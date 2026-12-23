<script lang="ts">
	import { onMount } from 'svelte';
	import {
		Bot,
		Radar,
		Wallet,
		MessageSquare,
		History,
		Sliders,
		Play,
		ShieldCheck,
		ShieldAlert,
		Plus,
		Trash2,
		CheckCircle2,
		XCircle,
		RotateCcw,
		Power,
		Waves,
		Sparkles,
		RefreshCw
	} from '@lucide/svelte';
	import TopNav from '#lib/components/TopNav.svelte';
	import ModelSelect from '#lib/components/ModelSelect.svelte';
	import { store } from '#lib/store.svelte.ts';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import { authStore } from '#lib/auth.svelte.ts';
	import {
		AGENT_MODULES,
		DISCOVERY_INTENSITY_OPTIONS,
		SAMPLE_WALLETS,
		WHALE_SCRAPER_INTERVAL_DAYS,
		WHALE_SCRAPER_WALLET_LIMIT
	} from '#lib/agent/defaults.ts';
	import { formatCompact, formatPercent, formatPrice, formatTimeAgo, formatUsdc, shortenAddress } from '#lib/market.ts';
	import type { AgentExecutionMode, DiscoveryIntensity, RoutingPreset } from '#lib/agent/types.ts';

	type TabKey = 'opportunities' | 'wallet' | 'debate' | 'weekly' | 'settings';
	let activeTab = $state<TabKey>('opportunities');

	let walletInput = $state(SAMPLE_WALLETS[0].address);
	let newWhaleAddr = $state('');
	let newWhaleLabel = $state('');
	let debateSymbol = $state('SOL');
	const WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

	let activeRun = $derived(agentStore.debateRuns[0] ?? null);
	let activeWhalesCount = $derived(agentStore.whales.filter((wallet) => wallet.active).length);
	let manualWhalesCount = $derived(
		agentStore.whales.filter((wallet) => wallet.source === 'manual').length
	);

	const tabs: Array<{ key: TabKey; label: string; icon: typeof Radar }> = [
		{ key: 'opportunities', label: 'Peluang', icon: Radar },
		{ key: 'wallet', label: 'Analisa Wallet', icon: Wallet },
		{ key: 'debate', label: 'Diskusi & Eksekusi', icon: MessageSquare },
		{ key: 'weekly', label: 'Introspeksi Mingguan', icon: History },
		{ key: 'settings', label: 'Model & Guardrails', icon: Sliders }
	];

	function addWhaleSubmit(e: SubmitEvent) {
		e.preventDefault();
		if (agentStore.addWhale(newWhaleAddr, newWhaleLabel)) {
			newWhaleAddr = '';
			newWhaleLabel = '';
		}
	}

	async function startDebateFromToken(symbol: string) {
		debateSymbol = symbol;
		activeTab = 'debate';
		await agentStore.runDebate(symbol);
	}

	function stanceBadgeClass(stance: string): string {
		if (stance === 'BULLISH' || stance === 'BUY') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
		if (stance === 'BEARISH' || stance === 'SELL') return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
		if (stance === 'CAUTIOUS' || stance === 'HOLD') return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
		return 'bg-slate-800 text-slate-300 border-slate-700';
	}

	function formatCountdown(target: number | null): string {
		if (!target) return '—';
		const diffMs = Math.max(0, target - agentStore.nowMs);
		const totalSeconds = Math.ceil(diffMs / 1000);
		if (totalSeconds >= 3600) {
			const hours = Math.floor(totalSeconds / 3600);
			const minutes = Math.floor((totalSeconds % 3600) / 60);
			return `${hours}j ${minutes}m`;
		}
		if (totalSeconds >= 60) {
			const minutes = Math.floor(totalSeconds / 60);
			const seconds = totalSeconds % 60;
			return `${minutes}m ${seconds}s`;
		}
		return `${totalSeconds}s`;
	}

	onMount(() => {
		store.init();
		agentStore.init();
		debateSymbol = store.selectedSymbol;
	});
</script>

<div class="flex min-h-screen flex-col bg-[#06090e] text-slate-100">
	<TopNav />

	<main class="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-3 py-4 lg:px-6">
		<!-- Hero Control Bar -->
		<section
			class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4"
		>
			<div class="flex items-center gap-3">
				<div class="solana-gradient-bg flex h-10 w-10 items-center justify-center rounded-xl shadow-lg shadow-purple-500/20">
					<Bot class="h-5 w-5 text-[#06090e]" strokeWidth={2.4} />
				</div>
				<div>
					<div class="flex flex-wrap items-center gap-2">
						<h1 class="text-base font-extrabold tracking-tight text-white">
							AI Trading Room
						</h1>
						<span class="rounded bg-purple-500/15 px-2 py-0.5 text-[10px] font-bold text-purple-300">
							Playbook v{agentStore.activePlaybook.version}
						</span>
						<span
							class="rounded-full px-2 py-0.5 text-[10px] font-semibold {agentStore.openRouterConfigured
								? 'bg-emerald-500/15 text-emerald-300'
								: 'bg-amber-500/15 text-amber-300'}"
						>
							{agentStore.openRouterConfigured ? 'OpenRouter Live' : 'Mode Simulasi (No API Key)'}
						</span>
					</div>
					<p class="mt-0.5 text-xs text-slate-400">
						10 modul OpenRouter • Discovery → Debat Multi-Agen → Guardrails & Auto-Paper → Introspeksi Mingguan
					</p>
				</div>
			</div>

			<div class="flex flex-wrap items-center gap-2.5">
				{#if !authStore.isMaster && authStore.user}
					<div
						class="rounded-lg border border-slate-800 bg-[#070b11] px-3 py-1.5 text-right"
						title="Kuota aksi AI harian yang diberikan Admin Master (reset 00:00 WIB)"
					>
						<div class="text-[10px] text-slate-500 uppercase">Kuota AI Harian</div>
						<div class="font-mono text-xs font-bold text-white">
							{authStore.user.usage.aiRuns}<span class="text-slate-500">/{authStore.user.limits.dailyAiRuns} aksi</span>
						</div>
					</div>
				{/if}
				<div class="rounded-lg border border-slate-800 bg-[#070b11] px-3 py-1.5 text-right">
					<div class="text-[10px] text-slate-500 uppercase">Biaya LLM Hari Ini</div>
					<div class="font-mono text-xs font-bold text-white">
						${agentStore.dailyLlmCostUsd.toFixed(4)}
						<span class="text-slate-500">/ ${agentStore.guardrails.maxDailyCostUsd.toFixed(2)}</span>
					</div>
				</div>

				{#if agentStore.autoTraderEnabled}
					<div
						class="rounded-lg border border-slate-800 bg-[#070b11] px-3 py-1.5 text-right"
						title={agentStore.autoDiscoveryStatus.detail}
					>
						<div class="text-[10px] text-slate-500 uppercase">Auto-Discovery</div>
						<div
							class="font-mono text-[11px] font-bold {agentStore.autoDiscoveryStatus.state === 'active'
								? 'text-emerald-300'
								: agentStore.autoDiscoveryStatus.state === 'running'
									? 'text-purple-300'
									: 'text-amber-300'}"
						>
							{#if agentStore.autoDiscoveryStatus.state === 'running'}
								Berjalan...
							{:else if agentStore.autoDiscoveryStatus.state === 'active'}
								{#if agentStore.autoDiscoveryStatus.nextAt}
									Berikutnya {formatCountdown(agentStore.autoDiscoveryStatus.nextAt)}
								{:else}
									{agentStore.autoDiscoveryStatus.label}
								{/if}
							{:else}
								{agentStore.autoDiscoveryStatus.label}
							{/if}
						</div>
					</div>
				{/if}

				<button
					onclick={() => agentStore.toggleAutoTrader()}
					class="flex h-9 cursor-pointer items-center gap-2 rounded-xl border px-3.5 text-xs font-bold transition {agentStore.autoTraderEnabled
						? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 shadow-lg shadow-emerald-500/10'
						: 'border-slate-700 bg-[#121924] text-slate-300 hover:border-slate-600'}"
				>
					<Power class="h-3.5 w-3.5" />
					<span>Auto-Trader: {agentStore.autoTraderEnabled ? 'ON' : 'OFF'}</span>
				</button>
			</div>
		</section>

		<!-- Sub-navigation Tabs -->
		<nav class="flex gap-1.5 overflow-x-auto rounded-xl border border-slate-800/80 bg-[#0a0f16] p-1">
			{#each tabs as t (t.key)}
				<button
					onclick={() => (activeTab = t.key)}
					class="flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-bold transition {activeTab === t.key
						? 'bg-[#151e2c] text-white ring-1 ring-purple-500/35'
						: 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}"
				>
					<t.icon class="h-3.5 w-3.5 {activeTab === t.key ? 'text-emerald-400' : 'text-slate-500'}" />
					<span>{t.label}</span>
				</button>
			{/each}
		</nav>

		<!-- TAB 1: PELUANG -->
		{#if activeTab === 'opportunities'}
			<div class="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
				<!-- Daily Opportunity Scanner -->
				<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
					<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
						<div>
							<h2 class="flex items-center gap-2 text-sm font-bold text-white">
								<Sparkles class="h-4 w-4 text-emerald-400" />
								Top Opportunities Harian
							</h2>
							<p class="text-[11px] text-slate-400">
								Model: <span class="font-mono text-purple-300">{agentStore.moduleConfigs.opportunity_scanner.model}</span>
							</p>
						</div>
						<button
							onclick={() => agentStore.runOpportunityScan()}
							disabled={agentStore.scanning}
							class="solana-gradient-bg flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold text-[#06090e] transition hover:brightness-110 disabled:opacity-50"
						>
							<Radar class="h-3.5 w-3.5 {agentStore.scanning ? 'animate-spin' : ''}" />
							<span>{agentStore.scanning ? 'Memindai...' : 'Scan Sekarang'}</span>
						</button>
					</div>

					{#if agentStore.opportunities.length === 0}
						<div class="rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center text-xs text-slate-500">
							Belum ada hasil scan. Klik <strong class="text-slate-300">Scan Sekarang</strong> untuk menjalankan modul <code>opportunity_scanner</code>.
						</div>
					{:else}
						<div class="space-y-2.5">
							{#each agentStore.opportunities as opp (opp.id)}
								<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-3 transition hover:border-slate-700">
									<div class="flex flex-wrap items-start justify-between gap-2">
										<div>
											<div class="flex items-center gap-2">
												<span class="text-sm font-extrabold text-white">{opp.symbol} / USDC</span>
												<span class="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
													Skor {opp.score}/100
												</span>
												<span class="font-mono text-[11px] {opp.change24h >= 0 ? 'text-emerald-400' : 'text-rose-400'}">
													{formatPercent(opp.change24h)}
												</span>
											</div>
											<p class="mt-1 text-xs text-slate-300">{opp.catalyst}</p>
											<p class="mt-0.5 text-[11px] text-amber-300/80">{opp.riskNote}</p>
										</div>

										<div class="flex flex-col items-end gap-2">
											<div class="text-right font-mono text-[11px] text-slate-400">
												<div class="font-bold text-white">{formatPrice(opp.price)}</div>
												<div>Liq {formatCompact(opp.liquidity)}</div>
											</div>
											<button
												onclick={() => startDebateFromToken(opp.symbol)}
												class="flex cursor-pointer items-center gap-1 rounded-lg border border-purple-500/40 bg-purple-500/15 px-2.5 py-1 text-[11px] font-bold text-purple-200 hover:bg-purple-500/25"
											>
												<MessageSquare class="h-3 w-3" />
												Kirim ke Diskusi
											</button>
										</div>
									</div>
								</div>
							{/each}
						</div>
					{/if}
				</section>

				<!-- Status Auto-Discovery -->
				<section class="flex flex-col gap-3 rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
					<div class="flex flex-wrap items-start justify-between gap-2">
						<div>
							<h2 class="flex items-center gap-2 text-sm font-bold text-white">
								<Radar class="h-4 w-4 text-purple-400" />
								Status Discovery Otomatis
							</h2>
							<p class="mt-0.5 text-[11px] text-slate-400">{agentStore.autoDiscoveryStatus.detail}</p>
						</div>
						<span
							class="rounded-full px-2.5 py-1 text-[10px] font-bold uppercase {agentStore.autoDiscoveryStatus.state === 'active'
								? 'bg-emerald-500/15 text-emerald-300'
								: agentStore.autoDiscoveryStatus.state === 'running'
									? 'bg-purple-500/15 text-purple-300'
									: agentStore.autoDiscoveryStatus.state === 'paused'
										? 'bg-amber-500/15 text-amber-300'
										: 'bg-slate-800 text-slate-400'}"
						>
							{agentStore.autoDiscoveryStatus.label}
						</span>
					</div>

					<div class="grid grid-cols-2 gap-2 text-[11px]">
						<div class="rounded-xl border border-slate-800 bg-[#080d14] p-2.5">
							<div class="text-[10px] text-slate-500 uppercase">Slot Posisi Terbuka</div>
							<div class="mt-0.5 font-mono text-sm font-extrabold text-white">
								{agentStore.openPositionsCount}<span class="text-slate-500">/{agentStore.guardrails.maxConcurrentPositions}</span>
							</div>
							<div class="mt-0.5 text-[10px] text-slate-500">Discovery berhenti saat slot penuh</div>
						</div>
						<div class="rounded-xl border border-slate-800 bg-[#080d14] p-2.5">
							<div class="text-[10px] text-slate-500 uppercase">Intensitas Pencarian</div>
							<div class="mt-0.5 font-bold text-emerald-300">{agentStore.discoveryIntensityText}</div>
							<div class="mt-0.5 font-mono text-[10px] text-slate-500">tiap {agentStore.discoveryIntervalMinutes} menit</div>
						</div>
						<div class="rounded-xl border border-slate-800 bg-[#080d14] p-2.5">
							<div class="text-[10px] text-slate-500 uppercase">Discovery Berikutnya</div>
							<div class="mt-0.5 font-mono text-sm font-bold text-white">
								{#if agentStore.autoDiscoveryStatus.state === 'active' && agentStore.autoDiscoveryStatus.nextAt}
									{formatCountdown(agentStore.autoDiscoveryStatus.nextAt)}
								{:else if agentStore.autoDiscoveryStatus.state === 'running'}
									Berjalan
								{:else if agentStore.autoDiscoveryStatus.state === 'paused'}
									Dijeda
								{:else}
									—
								{/if}
							</div>
							<div class="mt-0.5 text-[10px] text-slate-500">
								{agentStore.autoTraderEnabled && agentStore.automation.dailyScanEnabled
									? 'Selama Auto-Trader ON'
									: 'Aktifkan Auto-Trader'}
							</div>
						</div>
						<div class="rounded-xl border border-slate-800 bg-[#080d14] p-2.5">
							<div class="text-[10px] text-slate-500 uppercase">Scan Terakhir</div>
							<div class="mt-0.5 font-bold text-white">
								{agentStore.lastDiscoveryAt ? formatTimeAgo(agentStore.lastDiscoveryAt) : 'Belum ada'}
							</div>
							<div class="mt-0.5 truncate text-[10px] text-slate-500" title={agentStore.lastDiscoverySummary ?? ''}>
								{agentStore.lastDiscoverySummary ?? 'Menunggu siklus pertama'}
							</div>
						</div>
					</div>

					<div class="rounded-xl border border-slate-800/70 bg-[#070b11] p-3 text-[11px] leading-relaxed text-slate-400">
						Saat <strong class="text-slate-200">Auto-Trader ON</strong>, grup Discovery memindai peluang secara berkala
						selama jumlah posisi terbuka masih di bawah <code class="text-purple-300">maxConcurrentPositions</code>.
						Kandidat yang lolos <code class="text-purple-300">minOpportunityScore</code> diteruskan ke
						<code class="text-purple-300">autoDebateScanner</code>. Atur intensitas & interval di tab
						<strong class="text-slate-200">Model &amp; Guardrails</strong>.
						<br />
						<span class="text-slate-500">
							Otomasi (discovery, Whale Scrapper, webhook whale, order limit, review mingguan) dijalankan
							<strong class="text-slate-300">scheduler/cron di server</strong> — tetap berjalan walau browser ditutup.
							{#if agentStore.serverAutomation?.lastRunAt}
								Terakhir server menjalankan aksi: {formatTimeAgo(agentStore.serverAutomation.lastRunAt)}
								{#if agentStore.serverAutomation.lastAction}
									({agentStore.serverAutomation.lastAction})
								{/if}
							{/if}
						</span>
					</div>
				</section>
			</div>
		{/if}

		<!-- TAB 2: ANALISA WALLET -->
		{#if activeTab === 'wallet'}
			<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
				<h2 class="text-sm font-bold text-white">Analisa Wallet Solana (`wallet_profiler` & `pnl_auditor`)</h2>
				<p class="mt-0.5 text-xs text-slate-400">
					Model aktif: <span class="font-mono text-purple-300">{agentStore.moduleConfigs.wallet_profiler.model}</span> • Read-only tanpa meminta private key.
				</p>

				<form
					onsubmit={(e) => {
						e.preventDefault();
						agentStore.analyzeWallet(walletInput);
					}}
					class="mt-3 flex flex-col gap-2 sm:flex-row"
				>
					<input
						type="text"
						bind:value={walletInput}
						placeholder="Masukkan alamat wallet Solana (base58)..."
						class="h-10 flex-1 rounded-xl border border-slate-800 bg-[#06090e] px-3 font-mono text-xs text-white outline-none focus:border-emerald-500/60"
					/>
					<button
						type="submit"
						disabled={agentStore.analyzingWallet}
						class="solana-gradient-bg h-10 cursor-pointer rounded-xl px-5 text-xs font-extrabold text-[#06090e] transition hover:brightness-110 disabled:opacity-50"
					>
						{agentStore.analyzingWallet ? 'Menganalisa...' : 'Analisa Wallet'}
					</button>
				</form>

				<div class="mt-2.5 flex flex-wrap gap-1.5">
					{#each SAMPLE_WALLETS as sample (sample.address)}
						<button
							onclick={() => (walletInput = sample.address)}
							class="cursor-pointer rounded-md border border-slate-800 bg-[#080d14] px-2.5 py-1 text-[10px] text-slate-400 hover:border-slate-700 hover:text-white"
						>
							{sample.label}
						</button>
					{/each}
				</div>

				{#if agentStore.walletReport}
					<div class="mt-4 grid gap-4 lg:grid-cols-[1fr_1.4fr]">
						<div class="rounded-xl border border-slate-800 bg-[#080d14] p-4">
							<div class="flex items-start justify-between">
								<div>
									<div class="text-[10px] text-slate-500 uppercase">Klasifikasi</div>
									<div class="mt-0.5 text-lg font-extrabold text-white">{agentStore.walletReport.classification}</div>
									<div class="mt-0.5 font-mono text-[10px] text-slate-500">{shortenAddress(agentStore.walletReport.address, 8, 8)}</div>
								</div>
								<div class="text-right">
									<div class="text-[10px] text-slate-500 uppercase">Skor Risiko</div>
									<div class="font-mono text-2xl font-extrabold {agentStore.walletReport.riskScore < 45 ? 'text-emerald-400' : agentStore.walletReport.riskScore < 70 ? 'text-amber-400' : 'text-rose-400'}">
										{agentStore.walletReport.riskScore}<span class="text-xs text-slate-500">/100</span>
									</div>
									<div class="text-[10px] font-semibold text-slate-300">{agentStore.walletReport.riskLevel}</div>
								</div>
							</div>

							<div class="mt-4 grid grid-cols-2 gap-2 text-xs">
								<div class="rounded-lg bg-[#0c121b] p-2.5">
									<div class="text-[10px] text-slate-500">Estimasi Ekuitas</div>
									<div class="mt-0.5 font-mono font-bold text-white">{formatUsdc(agentStore.walletReport.metrics.estimatedEquityUsd)}</div>
								</div>
								<div class="rounded-lg bg-[#0c121b] p-2.5">
									<div class="text-[10px] text-slate-500">Win Rate</div>
									<div class="mt-0.5 font-mono font-bold text-emerald-400">{agentStore.walletReport.metrics.winRatePct}%</div>
								</div>
								<div class="rounded-lg bg-[#0c121b] p-2.5">
									<div class="text-[10px] text-slate-500">Realized PnL</div>
									<div class="mt-0.5 font-mono font-bold {agentStore.walletReport.metrics.realizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}">
										{agentStore.walletReport.metrics.realizedPnlUsd >= 0 ? '+' : ''}{formatUsdc(agentStore.walletReport.metrics.realizedPnlUsd)}
									</div>
								</div>
								<div class="rounded-lg bg-[#0c121b] p-2.5">
									<div class="text-[10px] text-slate-500">Tx 30 Hari</div>
									<div class="mt-0.5 font-mono font-bold text-white">{agentStore.walletReport.metrics.txCount30d}</div>
								</div>
							</div>

							<div class="mt-3 flex flex-wrap gap-1.5">
								{#each agentStore.walletReport.metrics.topProtocols as proto (proto)}
									<span class="rounded bg-purple-500/15 px-2 py-0.5 text-[10px] font-semibold text-purple-300">
										{proto}
									</span>
								{/each}
							</div>
						</div>

						<div class="space-y-3 rounded-xl border border-slate-800 bg-[#080d14] p-4 text-xs">
							<div>
								<div class="mb-1 flex items-center justify-between">
									<span class="font-bold text-white">Ringkasan AI</span>
									<span class="font-mono text-[10px] text-slate-500">{agentStore.walletReport.modelUsed} • {agentStore.walletReport.source}</span>
								</div>
								<p class="leading-relaxed text-slate-300">{agentStore.walletReport.summary}</p>
							</div>
							<div>
								<div class="mb-1 font-bold text-amber-300">Peringatan</div>
								<ul class="list-disc space-y-1 pl-4 text-slate-300">
									{#each agentStore.walletReport.warnings as w (w)}
										<li>{w}</li>
									{/each}
								</ul>
							</div>
							<div>
								<div class="mb-1 font-bold text-emerald-300">Rekomendasi</div>
								<ul class="list-disc space-y-1 pl-4 text-slate-300">
									{#each agentStore.walletReport.recommendations as r (r)}
										<li>{r}</li>
									{/each}
								</ul>
							</div>
						</div>
					</div>
				{/if}
			</section>

			<!-- Whale Scrapper & Smart Money Tracker (satu kesatuan dengan Analisa Wallet) -->
			<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
				<div class="flex flex-wrap items-start justify-between gap-3">
					<div>
						<h2 class="flex items-center gap-2 text-sm font-bold text-white">
							<Waves class="h-4 w-4 text-sky-400" />
							Whale Scrapper & Smart Money Tracker
						</h2>
						<p class="mt-0.5 text-[11px] text-slate-400">
							Mencari &amp; memperbarui posisi <strong class="text-slate-200">{WHALE_SCRAPER_WALLET_LIMIT} wallet top</strong>
							setiap <strong class="text-slate-200">{WHALE_SCRAPER_INTERVAL_DAYS} hari</strong> •
							Ambang sinyal {formatUsdc(agentStore.automation.minWhaleTxUsd)} • Anti-Chase {agentStore.guardrails.whaleAntiChasePct}%
						</p>
						<p class="text-[10px] text-slate-500">
							Model <code class="text-purple-300">smart_money</code>:
							<span class="font-mono text-purple-300">{agentStore.moduleConfigs.smart_money.model}</span>
						</p>
					</div>
					<div class="flex flex-wrap items-center gap-2">
						<label class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-[#080d14] px-2.5 py-1.5 text-[10px] text-slate-300">
							<input
								type="checkbox"
								bind:checked={agentStore.automation.whaleScraperEnabled}
								onchange={() => agentStore.save()}
								class="h-3.5 w-3.5 accent-sky-500"
							/>
							Auto tiap 3 hari
						</label>
						<button
							onclick={() => agentStore.runWhaleScraper({ manual: true })}
							disabled={agentStore.scraperRunning}
							class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-[11px] font-bold text-sky-300 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-50"
						>
							<RefreshCw class="h-3.5 w-3.5 {agentStore.scraperRunning ? 'animate-spin' : ''}" />
							<span>{agentStore.scraperRunning ? 'Scraping...' : 'Scrape Sekarang'}</span>
						</button>
						<button
							onclick={() => agentStore.simulateWhaleSignal()}
							class="cursor-pointer rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-[11px] font-bold text-slate-200 hover:border-sky-500/40 hover:text-sky-300"
						>
							+ Simulasi Sinyal
						</button>
					</div>
				</div>

				<!-- Status strip -->
				<div class="mt-3 grid gap-2 text-[11px] sm:grid-cols-2 lg:grid-cols-4">
					<div class="rounded-xl border border-slate-800 bg-[#080d14] p-2.5">
						<div class="text-[10px] text-slate-500 uppercase">Scrape Terakhir</div>
						<div class="mt-0.5 font-bold text-white">
							{agentStore.scraperState.lastRunAt ? formatTimeAgo(agentStore.scraperState.lastRunAt) : 'Belum pernah'}
						</div>
						<div class="mt-0.5 text-[10px] text-slate-500">
							{#if agentStore.scraperState.lastRunStatus === 'running'}
								Sedang memperbarui posisi...
							{:else if agentStore.scraperState.lastRunStatus === 'error'}
								<span class="text-rose-400">{agentStore.scraperState.lastRunError ?? 'Gagal'}</span>
							{:else if agentStore.scraperState.lastRunAt}
								{agentStore.scraperState.positionsUpdated} posisi • {agentStore.scraperState.lastRunSource === 'live' ? 'live' : 'simulasi'}
							{:else}
								Otomatis tiap {WHALE_SCRAPER_INTERVAL_DAYS} hari
							{/if}
						</div>
					</div>
					<div class="rounded-xl border border-slate-800 bg-[#080d14] p-2.5">
						<div class="text-[10px] text-slate-500 uppercase">Scrape Berikutnya</div>
						<div class="mt-0.5 font-bold text-white">
							{!agentStore.automation.whaleScraperEnabled
								? 'Nonaktif'
								: agentStore.whaleScraperNextAt
									? formatCountdown(agentStore.whaleScraperNextAt)
									: 'Menunggu...'}
						</div>
						<div class="mt-0.5 text-[10px] text-slate-500">Top {WHALE_SCRAPER_WALLET_LIMIT} wallet / {WHALE_SCRAPER_INTERVAL_DAYS} hari</div>
					</div>
					<div class="rounded-xl border border-slate-800 bg-[#080d14] p-2.5">
						<div class="text-[10px] text-slate-500 uppercase">Wallet Terpantau</div>
						<div class="mt-0.5 font-mono font-bold text-white">
							{agentStore.whales.length}<span class="text-slate-500">/{WHALE_SCRAPER_WALLET_LIMIT}</span>
						</div>
						<div class="mt-0.5 text-[10px] text-slate-500">{activeWhalesCount} aktif • {manualWhalesCount} manual</div>
					</div>
					<div class="rounded-xl border border-slate-800 bg-[#080d14] p-2.5">
						<div class="text-[10px] text-slate-500 uppercase">Webhook Trading</div>
						<div
							class="mt-0.5 font-bold {agentStore.scraperState.webhookRegistered
								? 'text-emerald-300'
								: agentStore.scraperState.webhookAvailable
									? 'text-amber-300'
									: 'text-slate-400'}"
						>
							{agentStore.scraperState.webhookRegistered
								? 'Terdaftar (Helius)'
								: agentStore.scraperState.webhookAvailable
									? 'Siap didaftarkan'
									: 'Belum tersedia'}
						</div>
						<div class="mt-0.5 truncate text-[10px] text-slate-500" title={agentStore.scraperState.webhookError ?? '/api/webhooks/whale'}>
							{#if agentStore.scraperState.webhookRegistered}
								{agentStore.scraperState.webhookLastEventAt
									? `Event terakhir ${formatTimeAgo(agentStore.scraperState.webhookLastEventAt)}`
									: 'Notif trading → analisa otomatis'}
							{:else if agentStore.scraperState.webhookAvailable}
								{agentStore.scraperState.webhookError || 'Didaftarkan otomatis saat scrape'}
							{:else}
								Set HELIUS_API_KEY &amp; WHALE_WEBHOOK_SECRET
							{/if}
						</div>
					</div>
				</div>

				{#if agentStore.scraperState.webhookError}
					<div class="mt-2 rounded-lg border border-amber-500/25 bg-amber-500/8 px-3 py-2 text-[11px] text-amber-200">
						Webhook: {agentStore.scraperState.webhookError}
					</div>
				{/if}

				<div class="mt-4 grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
					<!-- Watchlist -->
					<div class="flex flex-col gap-3">
						<form onsubmit={addWhaleSubmit} class="flex flex-col gap-2 rounded-xl border border-slate-800/80 bg-[#080d14] p-3">
							<div class="grid gap-2 sm:grid-cols-2">
								<input
									type="text"
									bind:value={newWhaleLabel}
									placeholder="Label (misal Whale DeFi)"
									class="h-8 rounded-lg border border-slate-800 bg-[#06090e] px-2.5 text-xs text-white outline-none focus:border-purple-500/60"
								/>
								<input
									type="text"
									bind:value={newWhaleAddr}
									placeholder="Alamat Solana base58..."
									class="h-8 rounded-lg border border-slate-800 bg-[#06090e] px-2.5 font-mono text-xs text-white outline-none focus:border-purple-500/60"
								/>
							</div>
							<button
								type="submit"
								class="flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg bg-slate-800 text-[11px] font-bold text-white hover:bg-slate-700"
							>
								<Plus class="h-3.5 w-3.5" /> Tambah Wallet Manual
							</button>
						</form>

						<div class="flex items-center justify-between gap-2">
							<h3 class="text-[11px] font-bold tracking-wide text-slate-400 uppercase">
								Daftar Wallet Top ({agentStore.whales.length})
							</h3>
							<span class="text-[10px] text-slate-500">Posisi diperbarui tiap scrape</span>
						</div>
						<div class="max-h-[360px] space-y-1.5 overflow-y-auto pr-1">
							{#each agentStore.whales as w (w.address)}
								<div class="flex items-center justify-between gap-2 rounded-lg border border-slate-800/60 bg-[#080d14] px-3 py-2 text-xs">
									<div class="min-w-0">
										<div class="flex flex-wrap items-center gap-1.5">
											{#if w.rank}
												<span class="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] font-bold text-sky-300">#{w.rank}</span>
											{/if}
											<span class="truncate font-bold text-slate-100">{w.label}</span>
											<span class="font-mono text-[10px] text-emerald-400">WR {w.winRatePct}%</span>
											{#if w.source === 'manual'}
												<span class="rounded bg-purple-500/15 px-1.5 py-0.5 text-[9px] font-bold text-purple-300">MANUAL</span>
											{/if}
										</div>
										<div class="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[10px] text-slate-500">
											<span>{shortenAddress(w.address, 6, 6)}</span>
											{#if w.positions && w.positions.length > 0}
												<span class="text-slate-400">
													{w.positions
														.slice(0, 3)
														.map((p) => `${p.symbol} ${Math.round(p.sharePct)}%`)
														.join(' · ')}
												</span>
											{/if}
										</div>
									</div>
									<div class="flex shrink-0 items-center gap-1.5">
										<button
											onclick={() => {
												walletInput = w.address;
												agentStore.analyzeWallet(w.address);
												window.scrollTo({ top: 0, behavior: 'smooth' });
											}}
											class="cursor-pointer rounded p-1 text-slate-500 hover:text-sky-300"
											title="Analisa wallet ini dengan wallet_profiler"
											aria-label="Analisa wallet ini"
										>
											<Wallet class="h-3.5 w-3.5" />
										</button>
										<button
											onclick={() => agentStore.toggleWhale(w.address)}
											class="cursor-pointer rounded px-2 py-0.5 text-[10px] font-bold {w.active
												? 'bg-emerald-500/15 text-emerald-300'
												: 'bg-slate-800 text-slate-500'}"
										>
											{w.active ? 'Aktif' : 'Pause'}
										</button>
										<button
											onclick={() => agentStore.removeWhale(w.address)}
											class="cursor-pointer rounded p-1 text-slate-500 hover:text-rose-400"
											aria-label="Hapus whale"
										>
											<Trash2 class="h-3.5 w-3.5" />
										</button>
									</div>
								</div>
							{/each}
						</div>
					</div>

					<!-- Signal Feed -->
					<div class="flex flex-col gap-3">
						<div class="flex items-center justify-between gap-2">
							<h3 class="text-[11px] font-bold tracking-wide text-slate-400 uppercase">
								Sinyal Trading Whale ({agentStore.whaleSignals.length})
							</h3>
							<span class="font-mono text-[10px] text-slate-500">diproses otomatis oleh server</span>
						</div>
						{#if agentStore.whaleSignals.length === 0}
							<p class="rounded-xl border border-dashed border-slate-800 px-3 py-8 text-center text-[11px] text-slate-500">
								Belum ada sinyal trading. Sinyal dari webhook Helius atau tombol
								<strong class="text-slate-300">+ Simulasi Sinyal</strong> akan dianalisa otomatis oleh modul
								<code class="text-purple-300">smart_money</code>.
							</p>
						{:else}
							<div class="max-h-[360px] space-y-2 overflow-y-auto pr-1">
								{#each agentStore.whaleSignals as sig (sig.id)}
									<div class="rounded-lg border border-slate-800/70 bg-[#080d14] p-2.5 text-[11px]">
										<div class="flex items-start justify-between gap-2">
											<div class="min-w-0">
												<div class="flex flex-wrap items-center gap-1.5">
													<span
														class="rounded border px-1.5 py-0.5 text-[9px] font-bold {sig.side === 'buy'
															? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
															: 'border-rose-500/30 bg-rose-500/15 text-rose-300'}"
													>
														{sig.side === 'buy' ? 'BELI' : 'JUAL'} {sig.symbol}
													</span>
													{#if sig.source === 'webhook'}
														<span class="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-bold text-sky-300">WEBHOOK</span>
													{:else if sig.source === 'simulated'}
														<span class="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold text-slate-400">SIMULASI</span>
													{/if}
													<span class="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-300">
														{sig.status === 'new' && sig.analysis ? 'analyzed' : sig.status}
													</span>
												</div>
												<div class="mt-1 text-slate-300">
													{sig.walletLabel} · {formatUsdc(sig.usdValue)} @ {formatPrice(sig.entryPrice)}
												</div>
												<div class="font-mono text-[10px] text-slate-500">
													{formatTimeAgo(sig.timestamp)}
													{#if sig.walletWinRatePct}
														· WR {sig.walletWinRatePct}%
													{/if}
												</div>
											</div>
											<div class="flex shrink-0 flex-col gap-1">
												<button
													onclick={() => agentStore.analyzeWhaleSignal(sig.id)}
													disabled={agentStore.analyzingSignalId === sig.id}
													class="cursor-pointer rounded-md border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[10px] font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
												>
													{agentStore.analyzingSignalId === sig.id ? 'Menganalisa...' : sig.analysis ? 'Analisa Ulang' : 'Analisa'}
												</button>
												<button
													onclick={() => {
														activeTab = 'debate';
														agentStore.runDebateForWhale(sig);
													}}
													class="cursor-pointer rounded-md border border-purple-500/40 bg-purple-500/15 px-2 py-1 text-[10px] font-bold text-purple-200 hover:bg-purple-500/25"
												>
													Verifikasi AI
												</button>
											</div>
										</div>
										{#if sig.analysis}
											<div class="mt-2 rounded-lg border border-slate-800 bg-[#0c121b] p-2">
												<div class="flex flex-wrap items-center justify-between gap-1.5">
													<span class="rounded border px-1.5 py-0.5 text-[9px] font-bold {stanceBadgeClass(sig.analysisStance ?? 'NEUTRAL')}">
														{sig.analysisStance ?? 'NEUTRAL'}
													</span>
													<span class="font-mono text-[9px] text-purple-300">{sig.analysisModel}</span>
												</div>
												<p class="mt-1.5 leading-relaxed text-slate-300">{sig.analysis}</p>
												{#if sig.analysisKeyPoints && sig.analysisKeyPoints.length > 0}
													<ul class="mt-1.5 list-disc space-y-0.5 pl-4 text-[10px] text-slate-400">
														{#each sig.analysisKeyPoints as point, idx (idx)}
															<li>{point}</li>
														{/each}
													</ul>
												{/if}
											</div>
										{/if}
									</div>
								{/each}
							</div>
						{/if}
						<div class="rounded-lg border border-slate-800/70 bg-[#070b11] p-2.5 text-[10px] leading-relaxed text-slate-500">
							Webhook <code class="text-sky-300">/api/webhooks/whale</code> menerima transaksi trading wallet dari Helius,
							lalu sinyal masuk antrean dan dianalisa otomatis oleh <code class="text-purple-300">smart_money</code>.
							Bila Auto-Trade Sinyal Whale aktif, sinyal diteruskan ke debat multi-agen.
						</div>
					</div>
				</div>
			</section>
		{/if}

		<!-- TAB 3: DISKUSI & EKSEKUSI -->
		{#if activeTab === 'debate'}
			<div class="grid gap-4 lg:grid-cols-[1.5fr_0.9fr]">
				<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
					<div class="mb-4 flex flex-wrap items-center justify-between gap-2">
						<div>
							<h2 class="text-sm font-bold text-white">Roundtable Debate Multi-Agen</h2>
							<p class="text-[11px] text-slate-400">
								Round 1 Analis → Round 2 Bull vs Bear → Round 3 Trading Chair → Guardrails
							</p>
						</div>

						<div class="flex flex-wrap items-center gap-2">
							<select
								bind:value={debateSymbol}
								class="h-8 rounded-lg border border-slate-800 bg-[#06090e] px-2.5 font-mono text-xs font-bold text-white outline-none"
							>
								{#each store.tokens as tok (tok.symbol)}
									<option value={tok.symbol}>{tok.symbol} / USDC</option>
								{/each}
							</select>
							<select
								value={agentStore.automation.executionMode}
								onchange={(e) => {
									agentStore.automation.executionMode = (e.currentTarget.value as AgentExecutionMode);
									agentStore.save();
								}}
								class="h-8 rounded-lg border border-slate-800 bg-[#06090e] px-2 text-xs text-slate-200 outline-none"
							>
								<option value="advisory">Advisory</option>
								<option value="semi-auto">Semi-Auto</option>
								<option value="auto-paper">Auto-Paper</option>
							</select>
							<button
								onclick={() => agentStore.runDebate(debateSymbol)}
								disabled={agentStore.debating}
								class="solana-gradient-bg flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold text-[#06090e] disabled:opacity-50"
							>
								<Play class="h-3.5 w-3.5" />
								<span>{agentStore.debating ? 'Berdiskusi...' : 'Mulai Diskusi'}</span>
							</button>
						</div>
					</div>

					{#if !activeRun}
						<div class="rounded-xl border border-dashed border-slate-800 px-4 py-12 text-center text-xs text-slate-500">
							Belum ada sesi diskusi. Pilih pair lalu klik <strong class="text-slate-300">Mulai Diskusi</strong>.
						</div>
					{:else}
						<!-- Decision Banner -->
						<div class="mb-4 rounded-xl border {activeRun.guardrails.passed ? 'border-emerald-500/35 bg-emerald-500/8' : 'border-amber-500/35 bg-amber-500/8'} p-3.5">
							<div class="flex flex-wrap items-center justify-between gap-2">
								<div class="flex items-center gap-2.5">
									<span class="rounded-md border px-2.5 py-1 font-mono text-xs font-extrabold {stanceBadgeClass(activeRun.decision.action)}">
										{activeRun.decision.action} {activeRun.symbol}
									</span>
									<div>
										<div class="text-xs font-bold text-white">
											Confidence {activeRun.decision.confidence}/100 • Alokasi {activeRun.decision.allocationPct.toFixed(1)}%
										</div>
										<div class="font-mono text-[10px] text-slate-400">
											Trigger: {activeRun.trigger.source} • Playbook v{activeRun.playbookVersion} • {activeRun.source}
										</div>
									</div>
								</div>

								{#if activeRun.executionStatus === 'pending' && activeRun.guardrails.passed}
									<div class="flex gap-2">
										<button
											onclick={() => agentStore.executeDebateRun(activeRun.runId)}
											class="cursor-pointer rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-extrabold text-[#06090e] hover:bg-emerald-400"
										>
											Eksekusi Paper Trade
										</button>
										<button
											onclick={() => agentStore.dismissDebateRun(activeRun.runId)}
											class="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
										>
											Abaikan
										</button>
									</div>
								{:else}
									<span class="rounded-full bg-slate-800 px-2.5 py-1 text-[10px] font-bold uppercase text-slate-300">
										{activeRun.executionStatus}
									</span>
								{/if}
							</div>
							<p class="mt-2 text-xs text-slate-200">{activeRun.decision.reasoning}</p>
						</div>

						<!-- Debate Transcript -->
						<div class="space-y-2.5">
							{#each activeRun.transcript as msg (msg.module)}
								<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-3">
									<div class="mb-1 flex flex-wrap items-center justify-between gap-2">
										<div class="flex items-center gap-2">
											<span class="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-400">
												R{msg.round}
											</span>
											<span class="text-xs font-bold text-white">{msg.label}</span>
											<span class="rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold {stanceBadgeClass(msg.stance)}">
												{msg.stance}
											</span>
										</div>
										<span class="font-mono text-[10px] text-purple-300">{msg.model}</span>
									</div>
									<p class="text-xs text-slate-300">{msg.summary}</p>
									{#if msg.keyPoints.length > 0}
										<div class="mt-2 flex flex-wrap gap-1.5">
											{#each msg.keyPoints as kp (kp)}
												<span class="rounded bg-slate-800/70 px-2 py-0.5 text-[10px] text-slate-400">
													{kp}
												</span>
											{/each}
										</div>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
				</section>

				<!-- Right Column: Guardrails + Recent Logs -->
				<div class="flex flex-col gap-4">
					<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
						<h3 class="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-white uppercase">
							<ShieldCheck class="h-4 w-4 text-emerald-400" />
							Hard Risk Guardrails
						</h3>
						{#if activeRun}
							<div class="space-y-1.5">
								{#each activeRun.guardrails.checks as chk (chk.label)}
									<div class="flex items-center justify-between rounded-lg border border-slate-800/70 bg-[#080d14] px-2.5 py-2 text-[11px]">
										<div class="flex items-center gap-2">
											{#if chk.ok}
												<CheckCircle2 class="h-3.5 w-3.5 text-emerald-400" />
											{:else}
												<XCircle class="h-3.5 w-3.5 text-rose-400" />
											{/if}
											<span class="font-semibold text-slate-200">{chk.label}</span>
										</div>
										<span class="font-mono text-[10px] text-slate-400">{chk.detail}</span>
									</div>
								{/each}
							</div>
						{:else}
							<p class="text-xs text-slate-500">Checklist guardrails tampil setelah sesi diskusi dijalankan.</p>
						{/if}
					</section>

					<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
						<h3 class="mb-2.5 text-xs font-bold text-white uppercase">
							Audit Log Diskusi ({agentStore.debateRuns.length})
						</h3>
						<div class="max-h-72 space-y-1.5 overflow-y-auto">
							{#each agentStore.debateRuns as run (run.runId)}
								<div class="flex items-center justify-between rounded-lg border border-slate-800/60 bg-[#080d14] px-2.5 py-2 text-[11px]">
									<div>
										<span class="font-bold text-white">{run.symbol}</span>
										<span class="ml-1.5 font-mono text-[10px] {run.decision.action === 'BUY' ? 'text-emerald-400' : run.decision.action === 'HOLD' ? 'text-amber-400' : 'text-rose-400'}">
											{run.decision.action} {run.decision.confidence}%
										</span>
										<div class="text-[10px] text-slate-500">{run.trigger.source} • {formatTimeAgo(run.timestamp)}</div>
									</div>
									<span class="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-300">
										{run.executionStatus}
									</span>
								</div>
							{:else}
								<p class="text-xs text-slate-500">Belum ada riwayat diskusi.</p>
							{/each}
						</div>
					</section>
				</div>
			</div>
		{/if}

		<!-- TAB 4: INTROSPEKSI MINGGUAN & PLAYBOOK -->
		{#if activeTab === 'weekly'}
			<div class="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
				<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
					<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
						<div>
							<h2 class="text-sm font-bold text-white">Introspeksi Trading 7 Hari (`weekly_retrospective`)</h2>
							<p class="text-[11px] text-slate-400">
								Jadwal: {agentStore.automation.weeklyReviewDay}, {agentStore.automation.weeklyReviewHourWib}:00 WIB • Model: <span class="font-mono text-purple-300">{agentStore.moduleConfigs.weekly_retrospective.model}</span>
								{#if !agentStore.automation.weeklyReviewEnabled}
									• <span class="text-amber-300">Otomatis nonaktif</span>
								{:else if agentStore.nextWeeklyReviewAt}
									• Berikutnya {formatCountdown(agentStore.nextWeeklyReviewAt)}
								{/if}
							</p>
						</div>
						<button
							onclick={() => agentStore.runWeeklyReview()}
							disabled={agentStore.reviewingWeekly}
							class="solana-gradient-bg cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-bold text-[#06090e] disabled:opacity-50"
						>
							{agentStore.reviewingWeekly ? 'Mengevaluasi...' : 'Jalankan Review 7 Hari'}
						</button>
					</div>

					{#if agentStore.weeklyReviews.length === 0}
						<div class="rounded-xl border border-dashed border-slate-800 px-4 py-10 text-center text-xs text-slate-500">
							Belum ada laporan introspeksi mingguan. Klik <strong class="text-slate-300">Jalankan Review 7 Hari</strong> untuk membuat revisi Playbook.
						</div>
					{:else}
						<div class="space-y-3">
							{#each agentStore.weeklyReviews as rev (rev.reviewId)}
								<div class="rounded-xl border border-slate-800 bg-[#080d14] p-3.5 text-xs">
									<div class="flex flex-wrap items-center justify-between gap-2">
										<div>
											<div class="font-bold text-white">Review {rev.periodLabel}</div>
											<div class="font-mono text-[10px] text-slate-400">
												{rev.summary.totalTrades} trade · {rev.summary.totalDebates} debat · WR {rev.summary.winRatePct}% · PnL {formatUsdc(rev.summary.realizedPnlUsd)}
											</div>
										</div>
										<span class="rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase {rev.status === 'approved' ? 'bg-emerald-500/15 text-emerald-300' : rev.status === 'rejected' ? 'bg-rose-500/15 text-rose-300' : 'bg-amber-500/15 text-amber-300'}">
											{rev.status.replace('_', ' ')}
										</span>
									</div>

									<div class="mt-3 space-y-1.5">
										<div class="text-[10px] font-bold text-purple-300 uppercase">Kalibrasi Modul AI</div>
										{#each rev.agentCalibration as cal (cal.module)}
											<div class="rounded bg-[#0c121b] px-2.5 py-1.5 text-[11px] text-slate-300">
												<strong class="text-white">{cal.label}:</strong> {cal.note}
											</div>
										{/each}
									</div>

									<div class="mt-3 space-y-1.5">
										<div class="text-[10px] font-bold text-emerald-300 uppercase">Usulan Aturan Playbook v{rev.proposedPlaybookVersion}</div>
										{#each rev.playbookUpdates as up (up.rule)}
											<div class="rounded bg-[#0c121b] px-2.5 py-1.5 text-[11px] text-slate-300">
												<span class="font-mono text-[10px] text-sky-400">[{up.targetModule}]</span> {up.rule}
											</div>
										{/each}
									</div>

									{#if rev.proposedParameterChanges.length > 0}
										<div class="mt-3 space-y-1.5">
											<div class="text-[10px] font-bold text-amber-300 uppercase">Diff Parameter Lunak</div>
											{#each rev.proposedParameterChanges as p (p.key)}
												<div class="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/20 bg-amber-500/5 px-2.5 py-1.5 text-[11px]">
													<span class="font-semibold text-white">{p.label}</span>
													<span class="font-mono text-amber-300">{p.from} → {p.to}</span>
													<span class="w-full text-[10px] text-slate-400">{p.reason}</span>
												</div>
											{/each}
										</div>
									{/if}

									{#if rev.status === 'pending_approval'}
										<div class="mt-3 flex gap-2">
											<button
												onclick={() => agentStore.approveWeeklyReview(rev.reviewId)}
												class="cursor-pointer rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-extrabold text-[#06090e] hover:bg-emerald-400"
											>
												Setujui & Aktifkan Playbook
											</button>
											<button
												onclick={() => agentStore.rejectWeeklyReview(rev.reviewId)}
												class="cursor-pointer rounded-lg border border-slate-700 px-3 py-1.5 text-[11px] text-slate-300 hover:text-white"
											>
												Tolak
											</button>
										</div>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
				</section>

				<!-- Playbook Versioning & Rollback -->
				<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
					<h3 class="mb-3 flex items-center gap-1.5 text-sm font-bold text-white">
						<RotateCcw class="h-4 w-4 text-purple-400" />
						Riwayat Playbook & Rollback
					</h3>
					<div class="space-y-2.5">
						{#each agentStore.playbooks as pb (pb.version)}
							<div class="rounded-xl border {pb.version === agentStore.activePlaybookVersion ? 'border-purple-500/45 bg-purple-500/8' : 'border-slate-800 bg-[#080d14]'} p-3">
								<div class="flex items-center justify-between">
									<span class="font-mono text-xs font-extrabold text-white">Playbook v{pb.version}</span>
									{#if pb.version === agentStore.activePlaybookVersion}
										<span class="rounded bg-emerald-500/15 px-2 py-0.5 text-[9px] font-bold text-emerald-300 uppercase">Aktif</span>
									{:else}
										<button
											onclick={() => agentStore.rollbackPlaybook(pb.version)}
											class="cursor-pointer rounded border border-slate-700 px-2 py-0.5 text-[10px] font-semibold text-slate-300 hover:border-purple-500/50 hover:text-white"
										>
											Rollback
										</button>
									{/if}
								</div>
								<p class="mt-1 text-[11px] text-slate-400">{pb.note}</p>
								<div class="mt-2 text-[10px] text-slate-500">{pb.rules.length} aturan aktif diinjeksikan ke prompt agen.</div>
							</div>
						{/each}
					</div>
				</section>
			</div>
		{/if}

		<!-- TAB 5: MODEL OPENROUTER & GUARDRAILS -->
		{#if activeTab === 'settings'}
			<div class="grid gap-4 lg:grid-cols-[1.5fr_0.9fr]">
				<!-- Per-Module Model Routing -->
				<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
					<div class="mb-3 flex flex-wrap items-start justify-between gap-2">
						<div>
							<h2 class="text-sm font-bold text-white">Routing Model OpenRouter (10 Modul AI)</h2>
							<p class="mt-0.5 text-[11px] text-slate-400">
								Katalog: <span class="font-semibold text-slate-200">{agentStore.availableModels.length} model</span>
								<span class="text-slate-600">·</span>
								{agentStore.modelsSource === 'live'
									? 'OpenRouter API (cache 30 menit)'
									: 'daftar fallback lokal'}
								{#if agentStore.modelsUpdatedAt}
									<span class="text-slate-600">·</span>
									diperbarui {formatTimeAgo(agentStore.modelsUpdatedAt)}
								{/if}
								{#if agentStore.modelsStale}
									<span class="text-slate-600">·</span>
									<span class="text-amber-400">gagal refresh, memakai cache terakhir</span>
								{/if}
							</p>
						</div>
						<div class="flex flex-wrap items-center gap-1.5">
							<button
								type="button"
								onclick={() => agentStore.fetchModels(true)}
								disabled={agentStore.modelsRefreshing}
								title="Ambil ulang daftar model terbaru dari OpenRouter API"
								class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-[11px] font-bold text-slate-300 transition hover:border-purple-500/45 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
							>
								<RefreshCw
									class="h-3 w-3 {agentStore.modelsRefreshing ? 'animate-spin text-emerald-400' : ''}"
								/>
								<span>{agentStore.modelsRefreshing ? 'Memuat...' : 'Refresh katalog'}</span>
							</button>
							{#each ['hemat', 'seimbang', 'pro'] as preset (preset)}
								<button
									type="button"
									onclick={() => agentStore.applyPreset(preset as Exclude<RoutingPreset, 'kustom'>)}
									title="Terapkan preset {preset} memakai model dari katalog terkini"
									class="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-bold capitalize transition {agentStore.routingPreset === preset
										? 'bg-purple-500/25 text-purple-200 ring-1 ring-purple-500/50'
										: 'bg-slate-800 text-slate-400 hover:text-white'}"
								>
									{preset}
								</button>
							{/each}
						</div>
					</div>

					<p class="mb-3 text-[10px] text-slate-500">
						Klik kolom Model Utama atau Fallback untuk membuka daftar model yang dapat dicari (nama, provider,
						atau ID). Preset hemat/seimbang/pro otomatis memilih model yang tersedia di katalog terkini.
					</p>

					<div class="space-y-2">
						{#each AGENT_MODULES as mod (mod.id)}
							<div class="grid gap-2 rounded-xl border border-slate-800/80 bg-[#080d14] p-3 md:grid-cols-[1.1fr_1fr_1fr_76px]">
								<div>
									<div class="flex items-center gap-1.5">
										<span class="text-xs font-bold text-white">{mod.label}</span>
										<span class="rounded bg-slate-800 px-1.5 py-px text-[9px] text-slate-400">{mod.group}</span>
									</div>
									<div class="mt-0.5 text-[10px] text-slate-500">{mod.description}</div>
								</div>

								<div>
									<label for="m-{mod.id}" class="mb-0.5 block text-[9px] text-slate-500 uppercase">Model Utama</label>
									<ModelSelect
										id="m-{mod.id}"
										value={agentStore.moduleConfigs[mod.id].model}
										models={agentStore.availableModels}
										onselect={(model) => agentStore.updateModuleModel(mod.id, { model })}
									/>
								</div>

								<div>
									<label for="f-{mod.id}" class="mb-0.5 block text-[9px] text-slate-500 uppercase">Fallback</label>
									<ModelSelect
										id="f-{mod.id}"
										value={agentStore.moduleConfigs[mod.id].fallback}
										models={agentStore.availableModels}
										tone="fallback"
										onselect={(fallback) => agentStore.updateModuleModel(mod.id, { fallback })}
									/>
								</div>

								<div>
									<label for="t-{mod.id}" class="mb-0.5 block text-[9px] text-slate-500 uppercase">Temp</label>
									<input
										id="t-{mod.id}"
										type="number"
										step="0.05"
										min="0"
										max="1.2"
										value={agentStore.moduleConfigs[mod.id].temperature}
										onchange={(e) => agentStore.updateModuleModel(mod.id, { temperature: Number(e.currentTarget.value) || 0.2 })}
										class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 font-mono text-[11px] text-white outline-none"
									/>
								</div>
							</div>
						{/each}
					</div>
				</section>

				<!-- Automation & Hard Guardrails -->
				<section class="flex flex-col gap-4 rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
					<div>
						<h3 class="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-white uppercase">
							<ShieldAlert class="h-4 w-4 text-amber-400" />
							Guardrails & Otomatisasi
						</h3>
						<div class="space-y-2.5 text-xs">
							<label class="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#080d14] p-2.5">
								<span>
									<span class="block text-slate-300">Discovery Otomatis (saat Auto-Trader ON)</span>
									<span class="block text-[10px] text-slate-500">Cari peluang berkala selama slot posisi masih tersedia</span>
								</span>
								<input
									type="checkbox"
									bind:checked={agentStore.automation.dailyScanEnabled}
									onchange={() => agentStore.applyDiscoverySettings()}
									class="h-4 w-4 accent-emerald-500"
								/>
							</label>

							<div class="rounded-lg border border-slate-800 bg-[#080d14] p-2.5">
								<label for="d-intensity" class="mb-1 block text-[10px] text-slate-500 uppercase">Intensitas Pencarian Peluang</label>
								<select
									id="d-intensity"
									value={agentStore.automation.discoveryIntensity}
									onchange={(e) => agentStore.setDiscoveryIntensity(e.currentTarget.value as DiscoveryIntensity)}
									class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 text-xs text-white"
								>
									{#each DISCOVERY_INTENSITY_OPTIONS as option (option.value)}
										<option value={option.value}>{option.label}</option>
									{/each}
								</select>
								{#if agentStore.automation.discoveryIntensity === 'custom'}
									<div class="mt-2">
										<label for="d-interval" class="mb-1 block text-[10px] text-slate-500">Interval Kustom (menit, 5–1440)</label>
										<input
											id="d-interval"
											type="number"
											min="5"
											max="1440"
											bind:value={agentStore.automation.scanIntervalMinutes}
											onchange={() => agentStore.applyDiscoverySettings()}
											class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 font-mono text-xs text-white"
										/>
									</div>
								{:else}
									<p class="mt-1.5 text-[10px] text-slate-500">
										Interval efektif: <span class="font-mono text-emerald-300">{agentStore.discoveryIntervalMinutes} menit</span>
									</p>
								{/if}
							</div>

							<div>
								<label for="d-score" class="mb-1 block text-[10px] text-slate-500">Min Skor Peluang (auto-debate)</label>
								<input
									id="d-score"
									type="number"
									min="0"
									max="100"
									bind:value={agentStore.automation.minOpportunityScore}
									onchange={() => agentStore.save()}
									class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 font-mono text-xs text-white"
								/>
							</div>

							<label class="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#080d14] p-2.5">
								<span class="text-slate-300">Auto-Debate Hasil Scanner</span>
								<input
									type="checkbox"
									bind:checked={agentStore.automation.autoDebateScanner}
									onchange={() => agentStore.save()}
									class="h-4 w-4 accent-emerald-500"
								/>
							</label>
							<label class="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#080d14] p-2.5">
								<span class="text-slate-300">Auto-Trade Sinyal Whale</span>
								<input
									type="checkbox"
									bind:checked={agentStore.automation.autoTradeWhaleSignals}
									onchange={() => agentStore.save()}
									class="h-4 w-4 accent-emerald-500"
								/>
							</label>
							<label class="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#080d14] p-2.5">
								<span class="text-slate-300">Whale Scrapper Otomatis (100 wallet / 3 hari)</span>
								<input
									type="checkbox"
									bind:checked={agentStore.automation.whaleScraperEnabled}
									onchange={() => agentStore.save()}
									class="h-4 w-4 accent-emerald-500"
								/>
							</label>

							<div class="grid grid-cols-2 gap-2">
								<div>
									<label for="g-conf" class="mb-1 block text-[10px] text-slate-500">Min Confidence</label>
									<input
										id="g-conf"
										type="number"
										bind:value={agentStore.guardrails.minConfidence}
										onchange={() => agentStore.save()}
										class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 font-mono text-xs text-white"
									/>
								</div>
								<div>
									<label for="g-pos" class="mb-1 block text-[10px] text-slate-500">Max Posisi (%)</label>
									<input
										id="g-pos"
										type="number"
										bind:value={agentStore.guardrails.maxPositionPct}
										onchange={() => agentStore.save()}
										class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 font-mono text-xs text-white"
									/>
								</div>
								<div>
									<label for="g-maxpos" class="mb-1 block text-[10px] text-slate-500" title="maxConcurrentPositions — batas jumlah posisi terbuka simultan">
										Max Posisi Terbuka (jumlah)
									</label>
									<input
										id="g-maxpos"
										type="number"
										min="1"
										max="50"
										step="1"
										bind:value={agentStore.guardrails.maxConcurrentPositions}
										onchange={(e) => {
											const parsed = Math.round(Number(e.currentTarget.value));
											agentStore.guardrails.maxConcurrentPositions = Math.max(
												1,
												Math.min(50, Number.isFinite(parsed) && parsed > 0 ? parsed : 5)
											);
											agentStore.save();
										}}
										class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 font-mono text-xs text-white"
									/>
								</div>
								<div>
									<label for="g-loss" class="mb-1 block text-[10px] text-slate-500">Max Daily Loss (%)</label>
									<input
										id="g-loss"
										type="number"
										bind:value={agentStore.guardrails.maxDailyLossPct}
										onchange={() => agentStore.save()}
										class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 font-mono text-xs text-white"
									/>
								</div>
								<div>
									<label for="g-chase" class="mb-1 block text-[10px] text-slate-500">Whale Anti-Chase (%)</label>
									<input
										id="g-chase"
										type="number"
										bind:value={agentStore.guardrails.whaleAntiChasePct}
										onchange={() => agentStore.save()}
										class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 font-mono text-xs text-white"
									/>
								</div>
								<div>
									<label for="g-whale" class="mb-1 block text-[10px] text-slate-500">Min Whale Tx ($)</label>
									<input
										id="g-whale"
										type="number"
										bind:value={agentStore.automation.minWhaleTxUsd}
										onchange={() => agentStore.save()}
										class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 font-mono text-xs text-white"
									/>
								</div>
								<div>
									<label for="g-budget" class="mb-1 block text-[10px] text-slate-500">Budget LLM / Hari ($)</label>
									<input
										id="g-budget"
										type="number"
										step="0.1"
										bind:value={agentStore.guardrails.maxDailyCostUsd}
										onchange={() => agentStore.save()}
										class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 font-mono text-xs text-white"
									/>
								</div>
							</div>

							<label class="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#080d14] p-2.5">
								<span>
									<span class="block text-slate-300">Introspeksi Mingguan Otomatis</span>
									<span class="block text-[10px] text-slate-500">Dijalankan cron server sesuai jadwal di bawah</span>
								</span>
								<input
									type="checkbox"
									checked={agentStore.automation.weeklyReviewEnabled}
									onchange={(e) => agentStore.setWeeklyReviewEnabled(e.currentTarget.checked)}
									class="h-4 w-4 accent-emerald-500"
								/>
							</label>

							<div class="grid grid-cols-2 gap-2">
								<div>
									<label for="w-day" class="mb-1 block text-[10px] text-slate-500">Hari Review Mingguan</label>
									<select
										id="w-day"
										value={agentStore.automation.weeklyReviewDay}
										onchange={(e) => agentStore.setWeeklySchedule({ weeklyReviewDay: e.currentTarget.value })}
										class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 text-xs text-white"
									>
										{#each WEEKDAYS as day (day)}
											<option value={day}>{day}</option>
										{/each}
									</select>
								</div>
								<div>
									<label for="w-hour" class="mb-1 block text-[10px] text-slate-500">Jam (WIB, 0–23)</label>
									<input
										id="w-hour"
										type="number"
										min="0"
										max="23"
										step="1"
										value={agentStore.automation.weeklyReviewHourWib}
										onchange={(e) =>
											agentStore.setWeeklySchedule({
												weeklyReviewHourWib: Number(e.currentTarget.value)
											})}
										class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 font-mono text-xs text-white"
									/>
								</div>
							</div>

							<div>
								<label for="w-mode" class="mb-1 block text-[10px] text-slate-500">Mode Revisi Mingguan</label>
								<select
									id="w-mode"
									bind:value={agentStore.automation.weeklyApplyMode}
									onchange={() => agentStore.save()}
									class="h-8 w-full rounded-lg border border-slate-800 bg-[#06090e] px-2 text-xs text-white"
								>
									<option value="review-and-approve">Review & Approve (Disarankan)</option>
									<option value="auto-apply-bounded">Auto-Apply dalam Batas Aman</option>
								</select>
							</div>
						</div>
					</div>

					<div class="rounded-lg border border-slate-800/80 bg-[#070b11] p-3 text-[11px] leading-relaxed text-slate-400">
						Isi <code class="text-purple-300">OPENROUTER_API_KEY</code>, opsional <code class="text-purple-300">SOLANA_RPC_URL</code>,
						<code class="text-purple-300">HELIUS_API_KEY</code> + <code class="text-purple-300">WHALE_WEBHOOK_SECRET</code> (webhook trading wallet),
						dan <code class="text-purple-300">PUBLIC_APP_URL</code> (domain publik HTTPS untuk pendaftaran webhook Helius) pada file
						<code class="text-slate-200">.env</code> di server.
						Setiap aksi AI (scan, analisa wallet, analisa sinyal whale, debat, review mingguan) dihitung sebagai 1 aksi terhadap kuota harian Anda yang diatur Admin Master di Panel Admin.
						Auto-Trader, discovery berkala, Whale Scrapper, order limit, sinkronisasi webhook whale, dan review mingguan kini berjalan di
						<strong class="text-slate-300">server (scheduler internal + endpoint cron <code class="text-purple-300">/api/cron/automation</code>)</strong>
						sehingga tetap berjalan tanpa membuka aplikasi di browser. Isi <code class="text-purple-300">CRON_SECRET</code> bila ingin memicu cron dari luar.
					</div>
				</section>
			</div>
		{/if}
	</main>
</div>
