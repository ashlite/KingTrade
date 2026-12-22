import { store } from '#lib/store.svelte.ts';
import {
	DEFAULT_AUTOMATION,
	DEFAULT_GUARDRAILS,
	DEFAULT_WHALES,
	FALLBACK_OPENROUTER_MODELS,
	INITIAL_PLAYBOOK,
	ROUTING_PRESETS,
	buildRoutingPreset
} from './defaults.ts';
import type {
	AgentModuleId,
	AutomationConfig,
	DebateRun,
	GuardrailsConfig,
	ModuleModelConfig,
	OpenRouterModelInfo,
	OpportunityCandidate,
	PlaybookVersion,
	RoutingPreset,
	WalletAnalysisReport,
	WeeklyReviewReport,
	WhaleSignal,
	WhaleWallet
} from './types.ts';
import { formatPrice, formatUsdc } from '#lib/market.ts';
import { apiFetch, readApiError } from '#lib/api.ts';
import { CloudStateSync } from '#lib/cloudState.svelte.ts';
import { authStore } from '#lib/auth.svelte.ts';

const AGENT_STORAGE_KEY = 'king-trade-agent-v1';
const VALID_ROUTING_PRESETS: RoutingPreset[] = ['hemat', 'seimbang', 'pro', 'kustom'];

interface PersistedAgentState {
	autoTraderEnabled: boolean;
	routingPreset: RoutingPreset;
	moduleConfigs: Record<AgentModuleId, ModuleModelConfig>;
	automation: AutomationConfig;
	guardrails: GuardrailsConfig;
	whales: WhaleWallet[];
	whaleSignals: WhaleSignal[];
	opportunities: OpportunityCandidate[];
	debateRuns: DebateRun[];
	playbooks: PlaybookVersion[];
	activePlaybookVersion: number;
	weeklyReviews: WeeklyReviewReport[];
}

class AgentStore {
	autoTraderEnabled = $state(false);
	openRouterConfigured = $state(false);
	modelsSource = $state<'live' | 'fallback'>('fallback');
	modelsUpdatedAt = $state<number | null>(null);
	modelsStale = $state(false);
	modelsRefreshing = $state(false);
	availableModels = $state<OpenRouterModelInfo[]>([...FALLBACK_OPENROUTER_MODELS]);

	routingPreset = $state<RoutingPreset>('seimbang');
	moduleConfigs = $state<Record<AgentModuleId, ModuleModelConfig>>(
		structuredClone(ROUTING_PRESETS.seimbang)
	);
	automation = $state<AutomationConfig>({ ...DEFAULT_AUTOMATION });
	guardrails = $state<GuardrailsConfig>({ ...DEFAULT_GUARDRAILS });

	whales = $state<WhaleWallet[]>(structuredClone(DEFAULT_WHALES));
	whaleSignals = $state<WhaleSignal[]>([]);
	opportunities = $state<OpportunityCandidate[]>([]);
	debateRuns = $state<DebateRun[]>([]);
	playbooks = $state<PlaybookVersion[]>([structuredClone(INITIAL_PLAYBOOK)]);
	activePlaybookVersion = $state<number>(1);
	weeklyReviews = $state<WeeklyReviewReport[]>([]);
	walletReport = $state<WalletAnalysisReport | null>(null);

	scanning = $state(false);
	debating = $state(false);
	analyzingWallet = $state(false);
	reviewingWeekly = $state(false);

	private hydrated = false;
	private cloudSync: CloudStateSync | null = null;
	private uid = 'local';

	activePlaybook = $derived(
		this.playbooks.find((p) => p.version === this.activePlaybookVersion) ?? this.playbooks[0]
	);

	dailyLlmCostUsd = $derived(
		this.debateRuns
			.filter((r) => r.timestamp >= Date.now() - 86_400_000)
			.reduce((sum, r) => sum + (r.usage.estimatedCostUsd || 0), 0)
	);

	init() {
		if (this.hydrated || typeof window === 'undefined') return;
		this.hydrated = true;
		this.uid = authStore.user?.uid ?? 'local';
		this.loadFromStorage();
		this.cloudSync = new CloudStateSync({
			section: 'agent',
			namespace: this.uid,
			getPayload: () => this.serializeState() as unknown as Record<string, unknown>,
			applyPayload: (data) => this.applyRemoteState(data)
		});
		this.cloudSync.init();
		void this.bootstrapAfterCloud();
	}

	private storageKey(): string {
		return `${AGENT_STORAGE_KEY}:${this.uid}`;
	}

	private async bootstrapAfterCloud(): Promise<void> {
		// Tunggu state cloud diterapkan/diputuskan dulu agar katalog model tidak menimpa
		// konfigurasi kustom milik pengguna dari perangkat lain.
		await this.cloudSync?.whenReady();
		await this.fetchModels();
	}

	/** Paksa sinkronisasi state agen dengan cloud (dipakai tombol sinkron manual). */
	async syncCloudNow(): Promise<void> {
		if (!this.hydrated && typeof window !== 'undefined') this.init();
		await this.cloudSync?.whenReady();
		await this.cloudSync?.flush();
	}

	private serializeState(): PersistedAgentState {
		return {
			autoTraderEnabled: this.autoTraderEnabled,
			routingPreset: this.routingPreset,
			moduleConfigs: this.moduleConfigs,
			automation: this.automation,
			guardrails: this.guardrails,
			whales: this.whales,
			whaleSignals: this.whaleSignals.slice(0, 30),
			opportunities: this.opportunities.slice(0, 20),
			debateRuns: this.debateRuns.slice(0, 40),
			playbooks: this.playbooks.slice(0, 20),
			activePlaybookVersion: this.activePlaybookVersion,
			weeklyReviews: this.weeklyReviews.slice(0, 12)
		};
	}

	private applyPersistedData(p: Partial<PersistedAgentState>): void {
		if (typeof p.autoTraderEnabled === 'boolean') this.autoTraderEnabled = p.autoTraderEnabled;
		if (p.routingPreset && VALID_ROUTING_PRESETS.includes(p.routingPreset)) {
			this.routingPreset = p.routingPreset;
		}
		if (p.moduleConfigs && typeof p.moduleConfigs === 'object' && !Array.isArray(p.moduleConfigs)) {
			this.moduleConfigs = { ...structuredClone(ROUTING_PRESETS.seimbang), ...p.moduleConfigs };
		}
		if (p.automation && typeof p.automation === 'object') {
			this.automation = { ...DEFAULT_AUTOMATION, ...p.automation };
		}
		if (p.guardrails && typeof p.guardrails === 'object') {
			this.guardrails = { ...DEFAULT_GUARDRAILS, ...p.guardrails };
		}
		if (Array.isArray(p.whales)) this.whales = p.whales;
		if (Array.isArray(p.whaleSignals)) this.whaleSignals = p.whaleSignals;
		if (Array.isArray(p.opportunities)) this.opportunities = p.opportunities;
		if (Array.isArray(p.debateRuns)) this.debateRuns = p.debateRuns;
		if (Array.isArray(p.playbooks) && p.playbooks.length > 0) this.playbooks = p.playbooks;
		if (typeof p.activePlaybookVersion === 'number') {
			this.activePlaybookVersion = p.activePlaybookVersion;
		}
		if (Array.isArray(p.weeklyReviews)) this.weeklyReviews = p.weeklyReviews;
	}

	private applyRemoteState(data: Record<string, unknown>): void {
		this.applyPersistedData(data as Partial<PersistedAgentState>);
		this.save({ skipCloud: true });
	}

	private loadFromStorage() {
		try {
			const key = this.storageKey();
			let raw = localStorage.getItem(key);
			// Migrasi sekali dari kunci global versi lama ke cache milik akun yang sedang login.
			if (!raw) {
				const legacy = localStorage.getItem(AGENT_STORAGE_KEY);
				if (legacy) {
					raw = legacy;
					localStorage.setItem(key, legacy);
					localStorage.removeItem(AGENT_STORAGE_KEY);
				}
			}
			if (!raw) return;
			const p = JSON.parse(raw) as Partial<PersistedAgentState>;
			this.applyPersistedData(p);
		} catch {
			// Ignore corrupt localStorage
		}
	}

	save(options: { skipCloud?: boolean } = {}) {
		if (typeof window === 'undefined') return;
		try {
			localStorage.setItem(this.storageKey(), JSON.stringify(this.serializeState()));
		} catch {
			// Ignore quota errors
		}
		if (!options.skipCloud) this.cloudSync?.markLocalChange();
	}

	async fetchModels(force = false) {
		if (this.modelsRefreshing) return;
		this.modelsRefreshing = true;
		try {
			const res = await apiFetch(`/api/agent/models${force ? '?refresh=1' : ''}`);
			if (!res.ok) return;
			const data = (await res.json()) as {
				configured: boolean;
				source: 'live' | 'fallback';
				fetchedAt?: number;
				stale?: boolean;
				models: OpenRouterModelInfo[];
			};
			this.openRouterConfigured = data.configured;
			this.modelsSource = data.source;
			this.modelsStale = Boolean(data.stale);
			this.modelsUpdatedAt = data.fetchedAt ?? Date.now();
			if (Array.isArray(data.models) && data.models.length > 0) {
				this.availableModels = data.models;
				// Preset selalu mengikuti katalog terkini; konfigurasi kustom pengguna dibiarkan apa adanya.
				if (this.routingPreset !== 'kustom') {
					this.moduleConfigs = buildRoutingPreset(this.routingPreset, this.availableModels);
					// Cukup simpan sebagai cache lokal; perangkat lain juga membangun ulang preset dari katalog.
					this.save({ skipCloud: true });
				}
			}
		} catch {
			// Keep existing list
		} finally {
			this.modelsRefreshing = false;
		}
	}

	toggleAutoTrader() {
		this.autoTraderEnabled = !this.autoTraderEnabled;
		this.save();
		store.addToast(
			this.autoTraderEnabled ? 'success' : 'info',
			this.autoTraderEnabled ? 'Agentic Auto-Trader AKTIF' : 'Agentic Auto-Trader NONAKTIF',
			this.autoTraderEnabled
				? 'Mode aman Paper Trading — guardrails tetap aktif.'
				: 'Eksekusi otomatis dihentikan.'
		);
	}

	applyPreset(preset: Exclude<RoutingPreset, 'kustom'>) {
		this.routingPreset = preset;
		this.moduleConfigs = buildRoutingPreset(preset, this.availableModels);
		this.save();
		store.addToast(
			'info',
			`Preset model: ${preset.toUpperCase()}`,
			`Seluruh 10 modul OpenRouter diperbarui dari katalog terkini (${this.availableModels.length} model).`
		);
	}

	updateModuleModel(moduleId: AgentModuleId, patch: Partial<ModuleModelConfig>) {
		this.routingPreset = 'kustom';
		this.moduleConfigs[moduleId] = { ...this.moduleConfigs[moduleId], ...patch };
		this.save();
	}

	addWhale(address: string, label: string) {
		const clean = address.trim();
		if (clean.length < 32) {
			store.addToast('error', 'Alamat whale tidak valid', 'Masukkan alamat Solana base58 (32–44 karakter).');
			return false;
		}
		if (this.whales.some((w) => w.address === clean)) {
			store.addToast('error', 'Wallet sudah ada di daftar pantau');
			return false;
		}
		this.whales = [
			{
				address: clean,
				label: label.trim() || `Smart Wallet #${this.whales.length + 1}`,
				winRatePct: Number((58 + Math.random() * 14).toFixed(1)),
				avgTradeUsd: Math.round(8000 + Math.random() * 35000),
				active: true,
				addedAt: Date.now()
			},
			...this.whales
		];
		this.save();
		store.addToast('success', 'Whale ditambahkan ke pantauan');
		return true;
	}

	toggleWhale(address: string) {
		this.whales = this.whales.map((w) => (w.address === address ? { ...w, active: !w.active } : w));
		this.save();
	}

	removeWhale(address: string) {
		this.whales = this.whales.filter((w) => w.address !== address);
		this.save();
	}

	async runOpportunityScan() {
		this.scanning = true;
		try {
			const res = await apiFetch('/api/agent/scan-opportunities', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					// Kirim 250 koin dengan market cap terbesar agar payload & prompt tetap ringkas.
					tokens: [...store.tokens]
						.sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0))
						.slice(0, 250)
						.map((t) => ({
							symbol: t.symbol,
							price: t.price,
							change24h: t.change24h,
							volume24h: t.volume24h,
							liquidity: t.liquidity,
							category: t.category
						})),
					moduleConfig: this.moduleConfigs.opportunity_scanner,
					playbookRules: this.activePlaybook.rules,
					minOpportunityScore: this.automation.minOpportunityScore
				})
			});
			if (!res.ok) {
				const err = await readApiError(res, 'Scan gagal. Coba lagi nanti.');
				store.addToast(
					'error',
					err.code === 'AI_RUN_LIMIT' || err.code === 'AI_COST_LIMIT'
						? 'Kuota AI harian habis'
						: 'Gagal memindai peluang pasar',
					err.error
				);
				return;
			}
			const data = (await res.json()) as {
				candidates: OpportunityCandidate[];
				source: 'live' | 'simulated';
			};
			this.opportunities = data.candidates;
			this.save();
			store.addToast(
				'success',
				`Scan selesai (${data.candidates.length} peluang)`,
				data.source === 'live' ? 'Dinilai via OpenRouter' : 'Mode simulasi lokal'
			);

			// Optional auto-debate top candidate
			const top = data.candidates[0];
			if (
				top &&
				this.autoTraderEnabled &&
				this.automation.autoDebateScanner &&
				top.score >= this.automation.minOpportunityScore
			) {
				await this.runDebate(top.symbol, {
					source: 'daily-scan',
					detail: `Daily Scanner skor ${top.score}/100 — ${top.catalyst}`
				});
			}
		} catch {
			store.addToast('error', 'Gagal memindai peluang pasar');
		} finally {
			this.scanning = false;
		}
	}

	async simulateWhaleSignal() {
		const activeWhales = this.whales.filter((w) => w.active);
		const whale = activeWhales[Math.floor(Math.random() * activeWhales.length)] ?? this.whales[0];
		if (!whale) {
			store.addToast('error', 'Belum ada whale di daftar pantau');
			return;
		}
		const pool = store.tokens.filter((t) => ['SOL', 'JUP', 'RAY', 'WIF', 'JTO'].includes(t.symbol));
		const token = pool[Math.floor(Math.random() * pool.length)] ?? store.tokens[0];
		const usdValue = Math.round(
			Math.max(this.automation.minWhaleTxUsd * 1.1, whale.avgTradeUsd * (0.7 + Math.random() * 0.9))
		);
		const entryPrice = token.price * (1 - (Math.random() * 0.025));

		const sig: WhaleSignal = {
			id: `wh-${Date.now()}`,
			walletAddress: whale.address,
			walletLabel: whale.label,
			walletWinRatePct: whale.winRatePct,
			symbol: token.symbol,
			side: 'buy',
			usdValue,
			entryPrice,
			timestamp: Date.now(),
			status: 'new'
		};

		this.whaleSignals = [sig, ...this.whaleSignals].slice(0, 30);
		this.save();
		store.addToast(
			'info',
			`Sinyal Whale: Beli ${token.symbol}`,
			`${whale.label} · ${formatUsdc(usdValue)} @ ${formatPrice(entryPrice)}`
		);

		if (this.autoTraderEnabled && this.automation.autoTradeWhaleSignals) {
			await this.runDebateForWhale(sig);
		}
	}

	async runDebateForWhale(sig: WhaleSignal) {
		const run = await this.runDebate(sig.symbol, {
			source: 'whale-signal',
			detail: `${sig.walletLabel} (WR ${sig.walletWinRatePct}%) beli ${formatUsdc(sig.usdValue)}`,
			whaleEntryPrice: sig.entryPrice,
			whaleBuyUsd: sig.usdValue
		});
		if (!run) return;
		this.whaleSignals = this.whaleSignals.map((s) =>
			s.id === sig.id
				? {
						...s,
						status:
							run.executionStatus === 'executed'
								? 'executed'
								: run.executionStatus === 'blocked'
									? 'blocked'
									: 'debated'
					}
				: s
		);
		this.save();
	}

	async analyzeWallet(address: string) {
		this.analyzingWallet = true;
		try {
			const res = await apiFetch('/api/agent/analyze-wallet', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					address,
					moduleConfig: this.moduleConfigs.wallet_profiler
				})
			});
			const data = (await res.json()) as WalletAnalysisReport & { error?: string };
			if (!res.ok) {
				store.addToast('error', 'Analisa wallet gagal', data.error ?? 'Periksa alamat Solana.');
				return null;
			}
			this.walletReport = data;
			store.addToast('success', 'Analisa wallet selesai', `${data.classification} · Skor risiko ${data.riskScore}`);
			return data;
		} catch {
			store.addToast('error', 'Tidak dapat menghubungi endpoint analisa wallet');
			return null;
		} finally {
			this.analyzingWallet = false;
		}
	}

	async runDebate(
		symbol: string,
		trigger?: DebateRun['trigger']
	): Promise<DebateRun | null> {
		const token = store.tokens.find((t) => t.symbol === symbol) ?? store.selectedToken;
		this.debating = true;
		try {
			const res = await apiFetch('/api/agent/debate-trade', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					symbol: token.symbol,
					price: token.price,
					change24h: token.change24h,
					volume24h: token.volume24h,
					liquidity: token.liquidity,
					category: token.category,
					executionMode: this.automation.executionMode,
					trigger: trigger ?? {
						source: 'manual',
						detail: `Diskusi manual untuk ${token.symbol} / USDC`
					},
					moduleConfigs: this.moduleConfigs,
					guardrails: this.guardrails,
					playbookVersion: this.activePlaybook.version,
					playbookRules: this.activePlaybook.rules,
					openPositionsCount: store.positions.length
				})
			});
			if (!res.ok) {
				const err = await readApiError(res, 'Debat gagal dijalankan. Coba lagi nanti.');
				store.addToast(
					'error',
					err.code === 'AI_RUN_LIMIT' || err.code === 'AI_COST_LIMIT'
						? 'Kuota AI harian habis'
						: 'Gagal menjalankan diskusi multi-agen',
					err.error
				);
				return null;
			}
			const run = (await res.json()) as DebateRun;

			this.debateRuns = [run, ...this.debateRuns].slice(0, 40);

			// Auto-Paper Execution when enabled and guardrails pass
			if (
				this.autoTraderEnabled &&
				this.automation.executionMode === 'auto-paper' &&
				run.guardrails.passed &&
				run.decision.action !== 'HOLD'
			) {
				this.executeDebateRun(run.runId);
			} else {
				store.addToast(
					run.guardrails.passed ? 'info' : 'error',
					`Debat ${token.symbol}: ${run.decision.action} (${run.decision.confidence}%)`,
					run.guardrails.passed ? 'Siap dieksekusi di AI Trading Room' : run.guardrails.blockedReasons[0] ?? 'HOLD'
				);
			}
			this.save();
			return this.debateRuns[0];
		} catch {
			store.addToast('error', 'Gagal menjalankan diskusi multi-agen');
			return null;
		} finally {
			this.debating = false;
		}
	}

	executeDebateRun(runId: string): boolean {
		const run = this.debateRuns.find((r) => r.runId === runId);
		if (!run || !run.guardrails.passed || run.decision.action === 'HOLD') return false;

		let ok = false;
		let usdcSize = 0;

		if (run.decision.action === 'BUY') {
			usdcSize = Math.min(
				store.usdcBalance,
				Math.max(25, (store.totalEquityUsdc * run.decision.allocationPct) / 100)
			);
			ok = store.executeMarketOrder(run.symbol, 'buy', Number(usdcSize.toFixed(2)), run.decision.slippagePct, 'fast');
		} else {
			const qty = store.holdings[run.symbol]?.amount ?? 0;
			if (qty <= 0) {
				store.addToast('error', `Tidak ada posisi ${run.symbol} untuk dijual`);
				return false;
			}
			ok = store.executeMarketOrder(run.symbol, 'sell', qty, run.decision.slippagePct, 'fast');
		}

		if (ok) {
			this.debateRuns = this.debateRuns.map((r) =>
				r.runId === runId ? { ...r, executionStatus: 'executed', executedUsdc: usdcSize } : r
			);
			this.save();
		}
		return ok;
	}

	dismissDebateRun(runId: string) {
		this.debateRuns = this.debateRuns.map((r) =>
			r.runId === runId ? { ...r, executionStatus: 'dismissed' } : r
		);
		this.save();
	}

	async runWeeklyReview() {
		this.reviewingWeekly = true;
		try {
			const res = await apiFetch('/api/agent/weekly-review', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					trades: store.trades.map((t) => ({
						symbol: t.symbol,
						side: t.side,
						realizedPnl: t.realizedPnl,
						timestamp: t.timestamp
					})),
					debates: this.debateRuns.map((d) => ({
						symbol: d.symbol,
						triggerSource: d.trigger.source,
						action: d.decision.action,
						confidence: d.decision.confidence,
						executionStatus: d.executionStatus,
						llmCostUsd: d.usage.estimatedCostUsd,
						timestamp: d.timestamp
					})),
					currentPlaybookVersion: this.activePlaybook.version,
					guardrails: this.guardrails,
					moduleConfig: this.moduleConfigs.weekly_retrospective
				})
			});
			if (!res.ok) {
				const err = await readApiError(res, 'Review mingguan gagal dijalankan.');
				store.addToast(
					'error',
					err.code === 'AI_RUN_LIMIT' || err.code === 'AI_COST_LIMIT'
						? 'Kuota AI harian habis'
						: 'Gagal menjalankan introspeksi mingguan',
					err.error
				);
				return null;
			}
			const report = (await res.json()) as WeeklyReviewReport;
			this.weeklyReviews = [report, ...this.weeklyReviews].slice(0, 12);

			if (this.automation.weeklyApplyMode === 'auto-apply-bounded') {
				this.approveWeeklyReview(report.reviewId);
			} else {
				this.save();
				store.addToast('info', 'Review Mingguan siap ditinjau', `Usulan Playbook v${report.proposedPlaybookVersion}`);
			}
			return report;
		} catch {
			store.addToast('error', 'Gagal menjalankan introspeksi mingguan');
			return null;
		} finally {
			this.reviewingWeekly = false;
		}
	}

	approveWeeklyReview(reviewId: string) {
		const rev = this.weeklyReviews.find((r) => r.reviewId === reviewId);
		if (!rev || rev.status !== 'pending_approval') return;

		const nextVer = Math.max(...this.playbooks.map((p) => p.version)) + 1;
		const mergedRules = [...this.activePlaybook.rules, ...rev.playbookUpdates].slice(-12);
		const newPlaybook: PlaybookVersion = {
			version: nextVer,
			createdAt: Date.now(),
			note: `Revisi otomatis dari introspeksi ${rev.periodLabel}`,
			rules: mergedRules
		};

		// Apply bounded parameter proposals safely (never loosen hard invariants)
		for (const p of rev.proposedParameterChanges) {
			if (p.key === 'minConfidence') {
				this.guardrails.minConfidence = Math.max(60, Math.min(90, p.to));
			} else if (p.key === 'whaleAntiChasePct') {
				this.guardrails.whaleAntiChasePct = Math.max(2, Math.min(12, p.to));
			} else if (p.key === 'maxSlippagePct') {
				this.guardrails.maxSlippagePct = Math.max(0.1, Math.min(2, p.to));
			}
		}

		this.playbooks = [newPlaybook, ...this.playbooks].slice(0, 20);
		this.activePlaybookVersion = nextVer;
		this.weeklyReviews = this.weeklyReviews.map((r) =>
			r.reviewId === reviewId ? { ...r, status: 'approved' } : r
		);
		this.save();
		store.addToast('success', `Playbook v${nextVer} diaktifkan`, 'Aturan baru akan dipakai semua modul AI.');
	}

	rejectWeeklyReview(reviewId: string) {
		this.weeklyReviews = this.weeklyReviews.map((r) =>
			r.reviewId === reviewId ? { ...r, status: 'rejected' } : r
		);
		this.save();
	}

	rollbackPlaybook(version: number) {
		if (!this.playbooks.some((p) => p.version === version)) return;
		this.activePlaybookVersion = version;
		this.save();
		store.addToast('info', `Rollback ke Playbook v${version}`, 'Aturan minggu tersebut kembali aktif.');
	}
}

export const agentStore = new AgentStore();
