<script lang="ts">
	import {
		Sliders,
		RefreshCw,
		Waves,
		Plus,
		Trash2,
		Play,
		ShieldCheck,
		ShieldAlert,
		Bot,
		Radar,
		Search,
		LineChart,
		Sparkles,
		Power
	} from '@lucide/svelte';
	import AgentModelCard from './AgentModelCard.svelte';
	import { agentStore } from '#lib/agent/store.svelte.ts';
	import {
		AGENT_LABELS,
		ALL_AGENT_IDS,
		DISCOVERY_INTERVAL_PRESETS,
		SCHEDULE_PRESETS,
		WHALE_SCRAPER_INTERVAL_DAYS,
		WHALE_SCRAPER_WALLET_LIMIT
	} from '#lib/agent/defaults.ts';
	import { formatTimeAgo, formatUsdc, shortenAddress } from '#lib/market.ts';
	import { formatDateTime } from '#lib/trading/display.ts';
	import type { AgentId, DiscoveryIntensity, RoutingPreset } from '#lib/agent/types.ts';

	const PRESETS: Array<{ key: Exclude<RoutingPreset, 'custom'>; label: string }> = [
		{ key: 'economy', label: 'Economy' },
		{ key: 'balanced', label: 'Balanced' },
		{ key: 'pro', label: 'Pro' }
	];

	const INTENSITIES: Array<{ key: Exclude<DiscoveryIntensity, 'custom'>; label: string }> = [
		{ key: 'low', label: 'Low' },
		{ key: 'medium', label: 'Medium' },
		{ key: 'high', label: 'High' }
	];

	const SCHEDULE_FIELDS: Array<{
		key: 'hunterMinutes' | 'researcherTrendMinutes' | 'researcherNewsMinutes' | 'analystMinutes' | 'supervisorMarketMinutes';
		label: string;
		hint: string;
	}> = [
		{ key: 'hunterMinutes', label: 'Hunter scan', hint: 'New tokens from pump.fun, Raydium, Jupiter (+ optional whale input)' },
		{ key: 'researcherTrendMinutes', label: 'Researcher trend & narrative scan', hint: 'Trending lists and narrative; hands tokens to the Analyst' },
		{ key: 'researcherNewsMinutes', label: 'Researcher bad-news check', hint: 'Bad-news alerts on open positions' },
		{ key: 'analystMinutes', label: 'Analyst watchlist scan', hint: 'Watchlist and candidates from the Hunter/Researcher' },
		{ key: 'supervisorMarketMinutes', label: 'Supervisor market check', hint: 'Sets the market regime and active capital' }
	];

	let newWhaleAddr = $state('');
	let newWhaleLabel = $state('');

	let configured = $derived(agentStore.openRouterConfigured);
	let modelsBusy = $derived(agentStore.modelsRefreshing);
	let scraperBusy = $derived(agentStore.scraperRunning);
	let budgetPct = $derived(
		agentStore.llmBudget.maxDailyCostUsd > 0
			? Math.min(100, (agentStore.todayLlmCostUsd / agentStore.llmBudget.maxDailyCostUsd) * 100)
			: 0
	);

	function addWhale(event: SubmitEvent) {
		event.preventDefault();
		if (agentStore.addWhale(newWhaleAddr, newWhaleLabel)) {
			newWhaleAddr = '';
			newWhaleLabel = '';
		}
	}

	function numberValue(event: Event, fallback: number): number {
		const value = Number((event.currentTarget as HTMLInputElement).value);
		return Number.isFinite(value) ? value : fallback;
	}
</script>

<div class="space-y-4">
	<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
		<div class="flex flex-wrap items-start justify-between gap-3">
			<div>
				<div class="flex items-center gap-2">
					<Bot class="h-4 w-4 text-purple-300" />
					<h2 class="text-sm font-bold text-white">Model routing per agent</h2>
					<span
						class="rounded-full px-2 py-0.5 text-[9px] font-semibold {configured
							? 'bg-emerald-500/15 text-emerald-300'
							: 'bg-amber-500/15 text-amber-300'}"
					>
						{configured ? 'OpenRouter Live' : 'Simulation Mode (no API key)'}
					</span>
				</div>
				<p class="mt-1 max-w-3xl text-[11px] leading-relaxed text-slate-400">
					Every agent has its own primary model and fallback with temperature and max tokens. Presets are recomputed
					from the latest OpenRouter catalog; price values in the selector are per 1M tokens.
				</p>
				<div class="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[9px] text-slate-500">
					<span>Catalog: {agentStore.modelsSource} · {agentStore.availableModels.length} models</span>
					{#if agentStore.modelsUpdatedAt}
						<span>· updated {formatDateTime(agentStore.modelsUpdatedAt)}</span>
					{/if}
					{#if agentStore.modelsStale}
						<span class="text-amber-300">· stale (serving last live catalog)</span>
					{/if}
				</div>
			</div>
			<div class="flex flex-wrap items-center gap-1.5">
				{#each PRESETS as preset (preset.key)}
					<button
						type="button"
						onclick={() => agentStore.applyPreset(preset.key)}
						aria-pressed={agentStore.routingPreset === preset.key}
						class="cursor-pointer rounded-lg border px-3 py-1.5 text-[10px] font-bold transition {agentStore.routingPreset ===
						preset.key
							? 'border-purple-500/40 bg-purple-500/15 text-purple-200'
							: 'border-slate-800 bg-[#080d14] text-slate-400 hover:text-slate-200'}"
					>
						{preset.label}
					</button>
				{/each}
				{#if agentStore.routingPreset === 'custom'}
					<span class="rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[10px] font-bold text-sky-300">
						Custom
					</span>
				{/if}
				<button
					type="button"
					disabled={modelsBusy}
					onclick={() => void agentStore.fetchModels(true)}
					class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-[10px] font-bold text-slate-300 transition hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
				>
					<RefreshCw class="h-3 w-3 {modelsBusy ? 'animate-spin' : ''}" /> Refresh catalog
				</button>
			</div>
		</div>

		<div class="mt-4 grid gap-3 lg:grid-cols-2">
			{#each ALL_AGENT_IDS as agentId (agentId)}
				<AgentModelCard {agentId} />
			{/each}
		</div>
	</section>

	<div class="grid gap-4 xl:grid-cols-2">
		<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
			<div class="flex items-center gap-2">
				<Sliders class="h-4 w-4 text-emerald-300" />
				<h2 class="text-sm font-bold text-white">Team schedules</h2>
			</div>
			<p class="mt-1 text-[11px] leading-relaxed text-slate-400">
				The team runs on the server scheduler (no browser needed). Reviews and emergency alerts run every tick; the
				Coach runs only when you click Run introspection.
			</p>

			<div class="mt-3 flex flex-wrap gap-1.5">
				{#each INTENSITIES as item (item.key)}
					<button
						type="button"
						onclick={() => agentStore.setScheduleIntensity(item.key)}
						aria-pressed={agentStore.schedules.intensity === item.key}
						class="cursor-pointer rounded-lg border px-3 py-1.5 text-[10px] font-bold transition {agentStore.schedules.intensity ===
						item.key
							? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
							: 'border-slate-800 bg-[#080d14] text-slate-400 hover:text-slate-200'}"
					>
						{item.label}
						<span class="ml-1 font-mono text-[9px] opacity-70">Hunter {DISCOVERY_INTERVAL_PRESETS[item.key]}m</span>
					</button>
				{/each}
				{#if agentStore.schedules.intensity === 'custom'}
					<span class="rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[10px] font-bold text-sky-300">
						Custom
					</span>
				{/if}
			</div>

			<div class="mt-3 space-y-2">
				{#each SCHEDULE_FIELDS as field (field.key)}
					<label class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-[#080d14] px-3 py-2">
						<span class="min-w-0">
							<span class="block text-[11px] font-bold text-slate-200">{field.label}</span>
							<span class="block text-[10px] text-slate-500">{field.hint}</span>
						</span>
						<span class="flex items-center gap-1.5">
							<input
								type="number"
								min="5"
								max="1440"
								step="5"
								value={agentStore.schedules[field.key]}
								onchange={(event) => agentStore.setScheduleField(field.key, numberValue(event, agentStore.schedules[field.key]))}
								class="w-20 rounded-lg border border-slate-800 bg-[#06090e] px-2 py-1.5 text-right font-mono text-[10px] text-slate-200 outline-none focus:border-emerald-500/60"
							/>
							<span class="text-[10px] text-slate-500">min</span>
						</span>
					</label>
				{/each}
			</div>
			<p class="mt-2 font-mono text-[9px] text-slate-500">
				Current: Hunter {agentStore.schedules.hunterMinutes}m · Trend {agentStore.schedules.researcherTrendMinutes}m · News {agentStore.schedules.researcherNewsMinutes}m · Analyst {agentStore.schedules.analystMinutes}m · Market {agentStore.schedules.supervisorMarketMinutes}m
			</p>
		</section>

		<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
			<div class="flex items-center gap-2">
				<ShieldAlert class="h-4 w-4 text-amber-300" />
				<h2 class="text-sm font-bold text-white">Hunter hard filters</h2>
			</div>
			<p class="mt-1 text-[11px] leading-relaxed text-slate-400">
				Deterministic code filters run before any LLM call. A rejected token is logged in the activity feed and costs
				no AI action. An unverified check is never treated as a positive result unless you explicitly allow it.
			</p>
			<div class="mt-3 grid gap-2 sm:grid-cols-2">
				<label class="block">
					<span class="mb-1 block text-[9px] font-bold tracking-wider text-slate-500 uppercase">Minimum liquidity (USD)</span>
					<input
						type="number"
						min="0"
						step="1000"
						value={agentStore.hunterThresholds.minLiquidityUsd}
						onchange={(event) =>
							agentStore.updateHunterThresholds({ minLiquidityUsd: numberValue(event, agentStore.hunterThresholds.minLiquidityUsd) })}
						class="w-full rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 font-mono text-[10px] text-slate-200 outline-none focus:border-amber-500/60"
					/>
				</label>
				<label class="block">
					<span class="mb-1 block text-[9px] font-bold tracking-wider text-slate-500 uppercase">Max top-10 holders (%)</span>
					<input
						type="number"
						min="1"
						max="100"
						step="1"
						value={agentStore.hunterThresholds.maxTop10HoldersPct}
						onchange={(event) =>
							agentStore.updateHunterThresholds({ maxTop10HoldersPct: numberValue(event, agentStore.hunterThresholds.maxTop10HoldersPct) })}
						class="w-full rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 font-mono text-[10px] text-slate-200 outline-none focus:border-amber-500/60"
					/>
				</label>
				<label class="block">
					<span class="mb-1 block text-[9px] font-bold tracking-wider text-slate-500 uppercase">Max developer wallet (%)</span>
					<input
						type="number"
						min="1"
						max="100"
						step="1"
						value={agentStore.hunterThresholds.maxDevWalletPct}
						onchange={(event) =>
							agentStore.updateHunterThresholds({ maxDevWalletPct: numberValue(event, agentStore.hunterThresholds.maxDevWalletPct) })}
						class="w-full rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 font-mono text-[10px] text-slate-200 outline-none focus:border-amber-500/60"
					/>
				</label>
				<label class="block">
					<span class="mb-1 block text-[9px] font-bold tracking-wider text-slate-500 uppercase">Max candidates per scan</span>
					<input
						type="number"
						min="1"
						max="20"
						step="1"
						value={agentStore.hunterThresholds.maxCandidatesPerScan}
						onchange={(event) =>
							agentStore.updateHunterThresholds({ maxCandidatesPerScan: numberValue(event, agentStore.hunterThresholds.maxCandidatesPerScan) })}
						class="w-full rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 font-mono text-[10px] text-slate-200 outline-none focus:border-amber-500/60"
					/>
				</label>
				<label class="block sm:col-span-2">
					<span class="mb-1 block text-[9px] font-bold tracking-wider text-slate-500 uppercase">Minimum whale transaction (USD)</span>
					<input
						type="number"
						min="0"
						step="500"
						value={agentStore.hunterThresholds.minWhaleTxUsd}
						onchange={(event) =>
							agentStore.updateHunterThresholds({ minWhaleTxUsd: numberValue(event, agentStore.hunterThresholds.minWhaleTxUsd) })}
						class="w-full rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 font-mono text-[10px] text-slate-200 outline-none focus:border-amber-500/60"
					/>
				</label>
			</div>
			<label class="mt-2.5 flex cursor-pointer items-start gap-2 rounded-xl border border-slate-800/80 bg-[#080d14] px-3 py-2">
				<input
					type="checkbox"
					checked={agentStore.hunterThresholds.allowUnverified}
					onchange={(event) =>
						agentStore.updateHunterThresholds({ allowUnverified: event.currentTarget.checked })}
					class="mt-0.5 h-3.5 w-3.5 accent-amber-400"
				/>
				<span>
					<span class="block text-[11px] font-bold text-slate-200">Allow unverified tokens</span>
					<span class="block text-[10px] leading-relaxed text-slate-500">
						Off by default. When a Solana RPC (Helius) is not configured, holder and developer checks stay "not verified"
						and the token is rejected. Switch this on only if you accept unverified tokens.
					</span>
				</span>
			</label>
			<p class="mt-2 font-mono text-[9px] text-slate-500">
				Defaults: top 10 holders ≤ 40% · liquidity ≥ $20,000 · developer wallet ≤ 10% unless locked
			</p>
		</section>
	</div>

	<div class="grid gap-4 xl:grid-cols-2">
		<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
			<div class="flex items-center gap-2">
				<Waves class="h-4 w-4 text-sky-300" />
				<h2 class="text-sm font-bold text-white">Whale input (optional)</h2>
			</div>
			<p class="mt-1 text-[11px] leading-relaxed text-slate-400">
				When on, tokens bought by a tracked whale enter the Hunter's candidate list with the wallet label, rank, win
				rate and buy size. They still pass the same hard filters and the same Researcher check — a whale buy is never
				copied by itself. Off by default.
			</p>
			<label class="mt-3 flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-slate-800/80 bg-[#080d14] px-3 py-2.5">
				<span>
					<span class="block text-[11px] font-bold text-slate-200">Use whale signals</span>
					<span class="block text-[10px] text-slate-500">
						Feeds tracked whale buys to the Hunter. When off, no whale data is read by the Hunter and the Whale Scrapper
						does not run.
					</span>
				</span>
				<button
					type="button"
					role="switch"
					aria-checked={agentStore.hunterUseWhaleSignals}
					aria-label="Use whale signals"
					onclick={() => agentStore.setHunterUseWhaleSignals(!agentStore.hunterUseWhaleSignals)}
					class="relative mt-0.5 h-5 w-9 shrink-0 cursor-pointer rounded-full border transition {agentStore.hunterUseWhaleSignals
						? 'border-emerald-500/40 bg-emerald-500/30'
						: 'border-slate-700 bg-slate-800'}"
				>
					<span
						class="absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all {agentStore.hunterUseWhaleSignals
							? 'left-4 bg-emerald-300'
							: 'left-0.5 bg-slate-400'}"
					></span>
				</button>
			</label>

			{#if agentStore.hunterUseWhaleSignals}
				<div class="mt-3 space-y-2.5">
					<div class="flex flex-wrap items-center justify-between gap-2">
						<div class="font-mono text-[10px] text-slate-500">
							{agentStore.whales.length}/{WHALE_SCRAPER_WALLET_LIMIT} wallets · refresh every {WHALE_SCRAPER_INTERVAL_DAYS} days
							{#if agentStore.whaleScraperNextAt}
								· next {formatDateTime(agentStore.whaleScraperNextAt)}
							{:else}
								· not run yet
							{/if}
						</div>
						<button
							type="button"
							disabled={scraperBusy}
							onclick={() => void agentStore.runWhaleScraper({ manual: true })}
							class="flex cursor-pointer items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1.5 text-[10px] font-bold text-sky-200 transition hover:bg-sky-500/20 disabled:cursor-not-allowed disabled:opacity-50"
						>
							{#if scraperBusy}
								<RefreshCw class="h-3 w-3 animate-spin" />
							{:else}
								<Play class="h-3 w-3" />
							{/if}
							Run Whale Scrapper
						</button>
					</div>
					{#if agentStore.scraperState.lastRunError}
						<p class="rounded-lg border border-rose-500/25 bg-rose-500/5 px-2.5 py-2 text-[10px] text-rose-200">
							Last run error: {agentStore.scraperState.lastRunError}
						</p>
					{/if}
					{#if agentStore.whaleSignals.length > 0}
						<div class="rounded-xl border border-slate-800/80 bg-[#080d14] p-2.5">
							<div class="text-[9px] font-bold tracking-wider text-slate-500 uppercase">Recent whale signals</div>
							<div class="mt-1.5 space-y-1">
								{#each agentStore.whaleSignals.slice(0, 5) as signal (signal.id)}
									<div class="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-300">
										<span>
											<span class="font-bold {signal.side === 'buy' ? 'text-emerald-300' : 'text-rose-300'}">{signal.side}</span>
											{signal.symbol} · {formatUsdc(signal.usdValue)} · {signal.walletLabel}
										</span>
										<span class="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] text-slate-400">{signal.status}</span>
									</div>
								{/each}
							</div>
						</div>
					{/if}
					<form onsubmit={addWhale} class="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
						<input
							type="text"
							bind:value={newWhaleAddr}
							placeholder="Wallet address"
							class="rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 font-mono text-[10px] text-slate-200 outline-none placeholder:text-slate-600 focus:border-sky-500/60"
						/>
						<input
							type="text"
							bind:value={newWhaleLabel}
							placeholder="Label"
							class="rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 text-[10px] text-slate-200 outline-none placeholder:text-slate-600 focus:border-sky-500/60"
						/>
						<button
							type="submit"
							class="flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-[10px] font-bold text-slate-300 transition hover:text-white"
						>
							<Plus class="h-3 w-3" /> Add
						</button>
					</form>
					<div class="max-h-52 space-y-1 overflow-y-auto pr-1">
						{#each agentStore.whales.slice(0, 100) as wallet (wallet.address)}
							<div class="flex items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-[#080d14] px-2.5 py-1.5">
								<div class="min-w-0">
									<div class="flex items-center gap-1.5">
										<span class="truncate text-[10px] font-bold text-slate-200">{wallet.label}</span>
										<span class="rounded bg-slate-800 px-1 py-px text-[8px] text-slate-400 uppercase">{wallet.source ?? 'manual'}</span>
									</div>
									<div class="font-mono text-[9px] text-slate-500">
										{shortenAddress(wallet.address, 5, 5)} · WR {wallet.winRatePct}%
									</div>
								</div>
								<div class="flex items-center gap-1.5">
									<button
										type="button"
										onclick={() => agentStore.toggleWhale(wallet.address)}
										class="cursor-pointer rounded-md border px-1.5 py-0.5 text-[9px] font-bold transition {wallet.active
											? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
											: 'border-slate-700 bg-slate-800 text-slate-400'}"
									>
										{wallet.active ? 'Active' : 'Off'}
									</button>
									<button
										type="button"
										aria-label="Remove whale"
										onclick={() => agentStore.removeWhale(wallet.address)}
										class="cursor-pointer rounded p-1 text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-300"
									>
										<Trash2 class="h-3 w-3" />
									</button>
								</div>
							</div>
						{/each}
					</div>
				</div>
			{:else}
				<p class="mt-2 rounded-lg border border-dashed border-slate-800 px-2.5 py-2 text-[10px] text-slate-500">
					Whale lists are kept for later. Switch Use whale signals on to run the Whale Scrapper and feed whale buys to
					the Hunter.
				</p>
			{/if}
		</section>

		<div class="space-y-4">
			<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
				<div class="flex items-center gap-2">
					<Power class="h-4 w-4 text-purple-300" />
					<h2 class="text-sm font-bold text-white">LLM budget</h2>
				</div>
				<p class="mt-1 text-[11px] leading-relaxed text-slate-400">
					Limits spending on models, not trading. One agent call counts as one AI action against your daily quota;
					deterministic stages (filters, triggers, approvals, plan/watch changes) are free.
				</p>
				<div class="mt-3 grid gap-2 sm:grid-cols-2">
					<label class="block">
						<span class="mb-1 block text-[9px] font-bold tracking-wider text-slate-500 uppercase">Max cost per call (USD)</span>
						<input
							type="number"
							min="0"
							step="0.01"
							value={agentStore.llmBudget.maxCostPerCallUsd}
							onchange={(event) =>
								agentStore.updateLlmBudget({ maxCostPerCallUsd: numberValue(event, agentStore.llmBudget.maxCostPerCallUsd) })}
							class="w-full rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 font-mono text-[10px] text-slate-200 outline-none focus:border-purple-500/60"
						/>
					</label>
					<label class="block">
						<span class="mb-1 block text-[9px] font-bold tracking-wider text-slate-500 uppercase">Max daily cost (USD)</span>
						<input
							type="number"
							min="0"
							step="0.1"
							value={agentStore.llmBudget.maxDailyCostUsd}
							onchange={(event) =>
								agentStore.updateLlmBudget({ maxDailyCostUsd: numberValue(event, agentStore.llmBudget.maxDailyCostUsd) })}
							class="w-full rounded-lg border border-slate-800 bg-[#06090e] px-2.5 py-1.5 font-mono text-[10px] text-slate-200 outline-none focus:border-purple-500/60"
						/>
					</label>
				</div>
				<div class="mt-2.5 rounded-xl border border-slate-800/80 bg-[#080d14] px-3 py-2 text-[10px] text-slate-400">
					Today's LLM cost: <strong class="font-mono text-slate-200">${agentStore.todayLlmCostUsd.toFixed(4)}</strong>
					/ ${agentStore.llmBudget.maxDailyCostUsd.toFixed(2)}
					<div class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
						<div class="h-full rounded-full {budgetPct >= 100 ? 'bg-rose-400' : budgetPct >= 75 ? 'bg-amber-400' : 'bg-emerald-400'}" style="width: {budgetPct}%"></div>
					</div>
				</div>
			</section>

			<section class="rounded-2xl border border-slate-800/80 bg-[#0b1017] p-3.5">
				<h2 class="text-sm font-bold text-white">Introspection apply mode</h2>
				<p class="mt-1 text-[11px] leading-relaxed text-slate-400">
					Choose what happens when the Coach proposes a playbook revision on the Playbook tab.
				</p>
				<div class="mt-2.5 grid gap-2 sm:grid-cols-2">
					<button
						type="button"
						onclick={() => agentStore.setIntrospectionApplyMode('review-and-approve')}
						aria-pressed={agentStore.introspectionApplyMode === 'review-and-approve'}
						class="cursor-pointer rounded-xl border p-2.5 text-left transition {agentStore.introspectionApplyMode ===
						'review-and-approve'
							? 'border-purple-500/40 bg-purple-500/10'
							: 'border-slate-800 bg-[#080d14] hover:border-slate-700'}"
					>
						<span class="block text-[11px] font-bold text-white">Review and approve (default)</span>
						<span class="mt-0.5 block text-[10px] leading-relaxed text-slate-400">
							The proposal waits for your approval before a new playbook version becomes active.
						</span>
					</button>
					<button
						type="button"
						onclick={() => agentStore.setIntrospectionApplyMode('auto-apply')}
						aria-pressed={agentStore.introspectionApplyMode === 'auto-apply'}
						class="cursor-pointer rounded-xl border p-2.5 text-left transition {agentStore.introspectionApplyMode ===
						'auto-apply'
							? 'border-purple-500/40 bg-purple-500/10'
							: 'border-slate-800 bg-[#080d14] hover:border-slate-700'}"
					>
						<span class="block text-[11px] font-bold text-white">Auto-apply</span>
						<span class="mt-0.5 block text-[10px] leading-relaxed text-slate-400">
							The Coach's revision is applied at once as a new version; you can still roll back from Version history.
						</span>
					</button>
				</div>
				<p class="mt-2.5 rounded-lg border border-slate-800 bg-[#080d14] px-2.5 py-2 text-[10px] leading-relaxed text-slate-500">
					Risk preferences (position sizes, number of positions, daily loss, confidence, slippage) are not settings —
					they are playbook rules, edited on the Playbook tab and revised by the Coach.
				</p>
			</section>
		</div>
	</div>
</div>
