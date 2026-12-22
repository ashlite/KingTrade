<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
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
	import { AGENT_MODULES, SAMPLE_WALLETS } from '#lib/agent/defaults.ts';
	import { formatCompact, formatPercent, formatPrice, formatTimeAgo, formatUsdc, shortenAddress } from '#lib/market.ts';
	import type { AgentExecutionMode, RoutingPreset } from '#lib/agent/types.ts';

	type TabKey = 'opportunities' | 'wallet' | 'debate' | 'weekly' | 'settings';
	let activeTab = $state<TabKey>('opportunities');

	let walletInput = $state(SAMPLE_WALLETS[0].address);
	let newWhaleAddr = $state('');
	let newWhaleLabel = $state('');
	let debateSymbol = $state('SOL');

	let activeRun = $derived(agentStore.debateRuns[0] ?? null);

	const tabs: Array<{ key: TabKey; label: string; icon: typeof Radar }> = [
		{ key: 'opportunities', label: 'Peluang & Whale', icon: Radar },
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

	onMount(() => {
		store.init();
		agentStore.init();
		debateSymbol = store.selectedSymbol;
	});

	onDestroy(() => {
		store.destroy();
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

		<!-- TAB 1: PELUANG & WHALE -->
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

				<!-- Whale Tracker & Signals -->
				<section class="flex flex-col gap-4 rounded-2xl border border-slate-800/80 bg-[#0b1017] p-4">
					<div class="flex flex-wrap items-center justify-between gap-2">
						<div>
							<h2 class="flex items-center gap-2 text-sm font-bold text-white">
								<Waves class="h-4 w-4 text-sky-400" />
								Whale & Smart Money Tracker
							</h2>
							<p class="text-[11px] text-slate-400">
								Ambang: {formatUsdc(agentStore.automation.minWhaleTxUsd)} • Anti-Chase: {agentStore.guardrails.whaleAntiChasePct}%
							</p>
						</div>
						<button
							onclick={() => agentStore.simulateWhaleSignal()}
							class="cursor-pointer rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-[11px] font-bold text-sky-300 hover:bg-sky-500/25"
						>
							+ Simulasi Sinyal
						</button>
					</div>

					<!-- Add Whale Form -->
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
							<Plus class="h-3.5 w-3.5" /> Tambah Wallet Pantauan
						</button>
					</form>

					<!-- Watchlist -->
					<div class="space-y-1.5">
						{#each agentStore.whales as w (w.address)}
							<div class="flex items-center justify-between gap-2 rounded-lg border border-slate-800/60 bg-[#080d14] px-3 py-2 text-xs">
								<div class="min-w-0">
									<div class="flex items-center gap-2">
										<span class="truncate font-bold text-slate-100">{w.label}</span>
										<span class="font-mono text-[10px] text-emerald-400">WR {w.winRatePct}%</span>
									</div>
									<div class="font-mono text-[10px] text-slate-500">{shortenAddress(w.address, 6, 6)}</div>
								</div>
								<div class="flex items-center gap-1.5">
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

					<!-- Signal Feed -->
					<div>
						<h3 class="mb-2 text-[11px] font-bold tracking-wide text-slate-400 uppercase">
							Sinyal Whale Terbaru ({agentStore.whaleSignals.length})
						</h3>
						{#if agentStore.whaleSignals.length === 0}
							<p class="text-[11px] text-slate-500">Belum ada sinyal akumulasi. Klik <strong>+ Simulasi Sinyal</strong> untuk menguji alur.</p>
						{:else}
							<div class="max-h-56 space-y-2 overflow-y-auto pr-1">
								{#each agentStore.whaleSignals as sig (sig.id)}
									<div class="flex items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-[#080d14] p-2.5 text-[11px]">
										<div>
											<div class="font-bold text-white">
												{sig.walletLabel} • <span class="text-emerald-400">BELI {sig.symbol}</span>
											</div>
											<div class="font-mono text-[10px] text-slate-400">
												{formatUsdc(sig.usdValue)} @ {formatPrice(sig.entryPrice)} · {formatTimeAgo(sig.timestamp)}
											</div>
										</div>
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
								{/each}
							</div>
						{/if}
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
						Isi <code class="text-purple-300">OPENROUTER_API_KEY</code> (dan opsional <code class="text-purple-300">SOLANA_RPC_URL</code>) pada file <code class="text-slate-200">.env</code> di server untuk mengaktifkan inferensi LLM live dan saldo on-chain.
						Setiap aksi AI (scan, analisa wallet, debat, review mingguan) dihitung sebagai 1 aksi terhadap kuota harian Anda yang diatur Admin Master di Panel Admin.
					</div>
				</section>
			</div>
		{/if}
	</main>
</div>
