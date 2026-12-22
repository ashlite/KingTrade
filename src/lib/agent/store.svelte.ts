import { store } from '#lib/store.svelte.ts';
import {
	DEFAULT_AUTOMATION,
	DEFAULT_GUARDRAILS,
	DEFAULT_WHALES,
	DEFAULT_WHALE_SCRAPER_STATE,
	DISCOVERY_INTERVAL_PRESETS,
	FALLBACK_OPENROUTER_MODELS,
	INITIAL_PLAYBOOK,
	ROUTING_PRESETS,
	WHALE_SCRAPER_INTERVAL_MS,
	WHALE_SCRAPER_WALLET_LIMIT,
	buildRoutingPreset,
	discoveryIntensityLabel,
	resolveDiscoveryIntervalMinutes
} from './defaults.ts';
import type {
	AgentModuleId,
	AgentStance,
	AutomationConfig,
	DebateRun,
	DiscoveryIntensity,
	GuardrailsConfig,
	ModuleModelConfig,
	OpenRouterModelInfo,
	OpportunityCandidate,
	PlaybookVersion,
	RoutingPreset,
	WalletAnalysisReport,
	WeeklyReviewReport,
	WhaleScraperState,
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
	lastDiscoveryAt?: number | null;
	lastDiscoverySummary?: string | null;
	scraperState?: WhaleScraperState;
}

function todayWibDate(now: number = Date.now()): string {
	return new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
}

function nextWibMidnight(now: number = Date.now()): number {
	const wibOffset = 7 * 3_600_000;
	const dayMs = 86_400_000;
	const startOfDayWib = Math.floor((now + wibOffset) / dayMs) * dayMs - wibOffset;
	return startOfDayWib + dayMs;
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

	lastDiscoveryAt = $state<number | null>(null);
	lastDiscoverySummary = $state<string | null>(null);
	nextDiscoveryAt = $state<number | null>(null);
	nowMs = $state(Date.now());
	discoveryPausedUntil = $state<number | null>(null);
	autoCycleActive = $state(false);

	scraperState = $state<WhaleScraperState>({ ...DEFAULT_WHALE_SCRAPER_STATE });
	scraperRunning = $state(false);
	webhookPolling = $state(false);
	analyzingSignalId = $state<string | null>(null);

	scanning = $state(false);
	debating = $state(false);
	analyzingWallet = $state(false);
	reviewingWeekly = $state(false);

	private hydrated = false;
	private readyForScheduling = false;
	private schedulerTimer: ReturnType<typeof setInterval> | null = null;
	private lastInboxPollAt = 0;
	private lastScrapeAttemptAt = 0;
	private cloudSync: CloudStateSync | null = null;
	private uid = 'local';

	activePlaybook = $derived(
		this.playbooks.find((p) => p.version === this.activePlaybookVersion) ?? this.playbooks[0]
	);

	dailyLlmCostUsd = $derived(
		this.debateRuns
			.filter((r) => r.timestamp >= this.nowMs - 86_400_000)
			.reduce((sum, r) => sum + (r.usage.estimatedCostUsd || 0), 0)
	);

	discoveryIntervalMinutes = $derived(resolveDiscoveryIntervalMinutes(this.automation));
	discoveryIntervalMs = $derived(this.discoveryIntervalMinutes * 60_000);
	discoveryIntensityText = $derived(discoveryIntensityLabel(this.automation));
	openPositionsCount = $derived(store.positions.length);

	autoDiscoveryStatus = $derived.by(() => {
		const open = store.positions.length;
		const max = this.guardrails.maxConcurrentPositions;
		const now = this.nowMs;
		if (!this.autoTraderEnabled) {
			return {
				state: 'off' as const,
				label: 'Auto-Trader OFF',
				detail: 'Nyalakan Auto-Trader untuk memulai pencarian peluang berkala.',
				nextAt: null as number | null
			};
		}
		if (!this.automation.dailyScanEnabled) {
			return {
				state: 'paused' as const,
				label: 'Discovery Otomatis Nonaktif',
				detail: 'Aktifkan Discovery Otomatis di tab Model & Guardrails.',
				nextAt: null as number | null
			};
		}
		if (this.discoveryPausedUntil && this.discoveryPausedUntil > now) {
			return {
				state: 'paused' as const,
				label: 'Discovery Dijeda (Kuota AI)',
				detail: 'Kuota/biaya AI harian habis. Discovery otomatis dilanjutkan setelah reset 00:00 WIB.',
				nextAt: this.discoveryPausedUntil
			};
		}
		const quotaReason = this.quotaBlockedReason();
		if (quotaReason) {
			return {
				state: 'paused' as const,
				label: 'Discovery Dijeda (Kuota AI)',
				detail: quotaReason,
				nextAt: this.nextDiscoveryAt
			};
		}
		if (
			this.guardrails.maxDailyCostUsd > 0 &&
			this.dailyLlmCostUsd >= this.guardrails.maxDailyCostUsd
		) {
			return {
				state: 'paused' as const,
				label: 'Discovery Dijeda (Budget LLM)',
				detail: `Biaya LLM hari ini ($${this.dailyLlmCostUsd.toFixed(4)}) mencapai batas $${this.guardrails.maxDailyCostUsd.toFixed(2)}.`,
				nextAt: this.nextDiscoveryAt
			};
		}
		if (open >= max) {
			return {
				state: 'paused' as const,
				label: `Slot Posisi Penuh (${open}/${max})`,
				detail: 'Discovery menunggu sampai salah satu posisi terbuka ditutup.',
				nextAt: this.nextDiscoveryAt
			};
		}
		if (this.scanning || this.autoCycleActive || this.debating) {
			return {
				state: 'running' as const,
				label: 'Discovery Sedang Berjalan',
				detail: 'Memindai peluang & mengevaluasi kandidat...',
				nextAt: this.nextDiscoveryAt
			};
		}
		return {
			state: 'active' as const,
			label: 'Discovery Otomatis Aktif',
			detail: `Intensitas ${this.discoveryIntensityText} • tiap ${this.discoveryIntervalMinutes} menit • ${open}/${max} slot posisi terpakai`,
			nextAt: this.nextDiscoveryAt
		};
	});

	whaleScraperNextAt = $derived(
		this.scraperState.lastRunAt ? this.scraperState.lastRunAt + WHALE_SCRAPER_INTERVAL_MS : null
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
		this.readyForScheduling = true;
		this.ensureSchedulers();
		void this.fetchWhaleScraperStatus();
		void this.pollWhaleWebhookInbox();
	}

	/** Memastikan scheduler auto-discovery, Whale Scrapper, dan polling webhook berjalan. */
	ensureSchedulers(): void {
		if (!this.hydrated || !this.readyForScheduling || typeof window === 'undefined') return;
		if (this.schedulerTimer) return;
		this.schedulerTimer = setInterval(() => this.onSchedulerTick(), 1000);
		this.onSchedulerTick();
	}

	/** Menghentikan scheduler sementara (mis. saat pengguna keluar). */
	stopSchedulers(): void {
		if (this.schedulerTimer) clearInterval(this.schedulerTimer);
		this.schedulerTimer = null;
	}

	private onSchedulerTick(): void {
		this.nowMs = Date.now();
		if (authStore.status !== 'approved') return;
		this.tickAutoDiscovery();
		this.tickWhaleScraper();
		const shouldPollInbox =
			this.scraperState.webhookAvailable || this.scraperState.webhookRegistered;
		if (shouldPollInbox && this.nowMs - this.lastInboxPollAt >= 20_000) {
			this.lastInboxPollAt = this.nowMs;
			void this.pollWhaleWebhookInbox();
		}
	}

	private quotaBlockedReason(): string | null {
		if (authStore.isMaster) return null;
		const user = authStore.user;
		if (!user) return null;
		const usage = user.usage;
		const limits = user.limits;
		if (usage.date !== todayWibDate(this.nowMs)) return null;
		if (usage.aiRuns >= limits.dailyAiRuns) {
			return `Kuota aksi AI harian habis (${usage.aiRuns}/${limits.dailyAiRuns}). Dilanjutkan setelah reset 00:00 WIB atau setelah Admin Master menaikkan limit.`;
		}
		if (usage.aiCostUsd >= limits.dailyAiCostUsd) {
			return `Batas biaya AI harian tercapai ($${usage.aiCostUsd.toFixed(4)} / $${limits.dailyAiCostUsd.toFixed(2)}).`;
		}
		return null;
	}

	private getAutoDiscoveryBlockReason(): string | null {
		if (!this.automation.dailyScanEnabled) return 'Discovery otomatis dinonaktifkan di Pengaturan Agen.';
		if (this.discoveryPausedUntil && this.discoveryPausedUntil > Date.now()) {
			return 'Kuota/biaya AI harian habis; discovery menunggu reset 00:00 WIB.';
		}
		const quotaReason = this.quotaBlockedReason();
		if (quotaReason) return quotaReason;
		if (
			this.guardrails.maxDailyCostUsd > 0 &&
			this.dailyLlmCostUsd >= this.guardrails.maxDailyCostUsd
		) {
			return 'Budget LLM harian tercapai.';
		}
		if (store.positions.length >= this.guardrails.maxConcurrentPositions) {
			return `Slot posisi terbuka penuh (${store.positions.length}/${this.guardrails.maxConcurrentPositions}).`;
		}
		return null;
	}

	private tickAutoDiscovery(): void {
		if (!this.autoTraderEnabled || !this.automation.dailyScanEnabled) {
			this.nextDiscoveryAt = null;
			return;
		}
		if (this.discoveryPausedUntil && this.nowMs >= this.discoveryPausedUntil) {
			this.discoveryPausedUntil = null;
		}
		if (this.nextDiscoveryAt === null) {
			this.nextDiscoveryAt = this.lastDiscoveryAt
				? this.lastDiscoveryAt + this.discoveryIntervalMs
				: this.nowMs;
		}
		if (this.discoveryPausedUntil && this.nowMs < this.discoveryPausedUntil) return;
		if (this.autoCycleActive || this.scanning || this.debating) return;
		if (this.getAutoDiscoveryBlockReason()) return;
		if (this.nowMs >= this.nextDiscoveryAt) {
			void this.runAutoDiscoveryCycle();
		}
	}

	private async runAutoDiscoveryCycle(): Promise<void> {
		if (this.autoCycleActive) return;
		this.autoCycleActive = true;
		try {
			await this.runOpportunityScan({ auto: true });
		} finally {
			this.autoCycleActive = false;
			const now = Date.now();
			if (!this.autoTraderEnabled || !this.automation.dailyScanEnabled) {
				this.nextDiscoveryAt = null;
			} else if (this.discoveryPausedUntil && this.discoveryPausedUntil > now) {
				this.nextDiscoveryAt = this.discoveryPausedUntil;
			} else {
				this.nextDiscoveryAt = now + this.discoveryIntervalMs;
			}
			this.save();
		}
	}

	private pauseDiscoveryForQuota(code?: string): void {
		if (code !== 'AI_RUN_LIMIT' && code !== 'AI_COST_LIMIT') return;
		const resumeAt = nextWibMidnight();
		this.discoveryPausedUntil = resumeAt;
		this.nextDiscoveryAt = resumeAt;
	}

	private tickWhaleScraper(): void {
		if (!this.automation.whaleScraperEnabled || this.scraperRunning) return;
		const last = this.scraperState.lastRunAt;
		if (last !== null && this.nowMs - last < WHALE_SCRAPER_INTERVAL_MS) return;
		if (this.lastScrapeAttemptAt > 0 && this.nowMs - this.lastScrapeAttemptAt < 5 * 60_000) return;
		void this.runWhaleScraper();
	}

	rescheduleDiscovery(): void {
		if (!this.autoTraderEnabled) return;
		const interval = this.discoveryIntervalMs;
		const now = Date.now();
		this.discoveryPausedUntil = null;
		this.nextDiscoveryAt = this.lastDiscoveryAt ? this.lastDiscoveryAt + interval : now;
		this.tickAutoDiscovery();
	}

	applyDiscoverySettings(): void {
		this.automation.scanIntervalMinutes = resolveDiscoveryIntervalMinutes(this.automation);
		if (this.automation.discoveryIntensity !== 'custom') {
			this.automation.scanIntervalMinutes =
				DISCOVERY_INTERVAL_PRESETS[this.automation.discoveryIntensity];
		}
		this.save();
		this.rescheduleDiscovery();
	}

	setDiscoveryIntensity(intensity: DiscoveryIntensity): void {
		this.automation.discoveryIntensity = intensity;
		if (intensity !== 'custom') {
			this.automation.scanIntervalMinutes = DISCOVERY_INTERVAL_PRESETS[intensity];
		}
		this.applyDiscoverySettings();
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
			weeklyReviews: this.weeklyReviews.slice(0, 12),
			lastDiscoveryAt: this.lastDiscoveryAt,
			lastDiscoverySummary: this.lastDiscoverySummary,
			scraperState: this.scraperState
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
			const stored = p.automation as Partial<AutomationConfig>;
			if (stored.discoveryIntensity === undefined) {
				// Migrasi state lama: pakai interval tersimpan sebagai mode kustom bila berbeda dari default.
				const storedInterval = Math.round(Number(stored.scanIntervalMinutes));
				const useCustom =
					Number.isFinite(storedInterval) &&
					storedInterval > 0 &&
					storedInterval !== DEFAULT_AUTOMATION.scanIntervalMinutes;
				this.automation = {
					...DEFAULT_AUTOMATION,
					...stored,
					discoveryIntensity: useCustom ? 'custom' : DEFAULT_AUTOMATION.discoveryIntensity,
					scanIntervalMinutes: useCustom
						? Math.max(5, Math.min(1440, storedInterval))
						: DEFAULT_AUTOMATION.scanIntervalMinutes
				};
			} else {
				this.automation = { ...DEFAULT_AUTOMATION, ...stored };
			}
			this.automation.scanIntervalMinutes = resolveDiscoveryIntervalMinutes(this.automation);
		}
		if (p.guardrails && typeof p.guardrails === 'object') {
			this.guardrails = { ...DEFAULT_GUARDRAILS, ...p.guardrails };
		}
		if (Array.isArray(p.whales)) {
			this.whales = p.whales.map((wallet) => ({
				...wallet,
				source: wallet.source ?? 'manual'
			}));
		}
		if (Array.isArray(p.whaleSignals)) this.whaleSignals = p.whaleSignals;
		if (Array.isArray(p.opportunities)) this.opportunities = p.opportunities;
		if (Array.isArray(p.debateRuns)) this.debateRuns = p.debateRuns;
		if (Array.isArray(p.playbooks) && p.playbooks.length > 0) this.playbooks = p.playbooks;
		if (typeof p.activePlaybookVersion === 'number') {
			this.activePlaybookVersion = p.activePlaybookVersion;
		}
		if (Array.isArray(p.weeklyReviews)) this.weeklyReviews = p.weeklyReviews;
		if (typeof p.lastDiscoveryAt === 'number' || p.lastDiscoveryAt === null) {
			this.lastDiscoveryAt = p.lastDiscoveryAt;
		}
		if (typeof p.lastDiscoverySummary === 'string' || p.lastDiscoverySummary === null) {
			this.lastDiscoverySummary = p.lastDiscoverySummary;
		}
		if (p.scraperState && typeof p.scraperState === 'object') {
			this.scraperState = { ...DEFAULT_WHALE_SCRAPER_STATE, ...p.scraperState };
		}
		if (this.whales.length > WHALE_SCRAPER_WALLET_LIMIT) {
			this.whales = this.whales.slice(0, WHALE_SCRAPER_WALLET_LIMIT);
		}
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
		if (this.autoTraderEnabled) {
			// Saat dinyalakan, langsung jadwalkan discovery pertama agar aktivitas terlihat.
			this.discoveryPausedUntil = null;
			this.nextDiscoveryAt = Date.now();
			const blockReason = this.getAutoDiscoveryBlockReason();
			this.save();
			store.addToast(
				'success',
				'Agentic Auto-Trader AKTIF',
				blockReason
					? `Discovery otomatis menunggu: ${blockReason}`
					: `Discovery otomatis dimulai sekarang (intensitas ${this.discoveryIntensityText}, tiap ${this.discoveryIntervalMinutes} menit). Mode aman Paper Trading — guardrails tetap aktif.`
			);
			if (!blockReason) {
				this.ensureSchedulers();
				this.tickAutoDiscovery();
			}
		} else {
			this.nextDiscoveryAt = null;
			this.save();
			store.addToast('info', 'Agentic Auto-Trader NONAKTIF', 'Eksekusi & discovery otomatis dihentikan.');
		}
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
		if (this.whales.length >= WHALE_SCRAPER_WALLET_LIMIT) {
			store.addToast(
				'error',
				`Daftar Whale Scrapper sudah berisi ${WHALE_SCRAPER_WALLET_LIMIT} wallet top`,
				'Hapus salah satu wallet sebelum menambahkan wallet manual baru.'
			);
			return false;
		}
		this.whales = [
			{
				address: clean,
				label: label.trim() || `Smart Wallet #${this.whales.length + 1}`,
				winRatePct: Number((58 + Math.random() * 14).toFixed(1)),
				avgTradeUsd: Math.round(8000 + Math.random() * 35000),
				active: true,
				addedAt: Date.now(),
				source: 'manual',
				lastScrapedAt: Date.now()
			},
			...this.whales
		];
		this.save();
		store.addToast('success', 'Wallet manual ditambahkan ke Whale Scrapper');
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

	async runOpportunityScan(options: { auto?: boolean } = {}): Promise<string | null> {
		if (this.scanning) return null;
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
				this.pauseDiscoveryForQuota(err.code);
				store.addToast(
					'error',
					err.code === 'AI_RUN_LIMIT' || err.code === 'AI_COST_LIMIT'
						? 'Kuota AI harian habis'
						: 'Gagal memindai peluang pasar',
					err.error
				);
				return null;
			}
			const data = (await res.json()) as {
				candidates: OpportunityCandidate[];
				source: 'live' | 'simulated';
			};
			this.opportunities = data.candidates;

			let debated = 0;
			let executed = 0;
			let stoppedBySlot = false;
			const now = Date.now();

			if (this.autoTraderEnabled && this.automation.autoDebateScanner) {
				const candidates = [...data.candidates].sort((a, b) => b.score - a.score);
				const qualifies = candidates.filter(
					(candidate) => candidate.score >= this.automation.minOpportunityScore
				);
				const isAutoPaper = this.automation.executionMode === 'auto-paper';
				const maxDebates = isAutoPaper
					? Math.max(1, this.guardrails.maxConcurrentPositions - store.positions.length)
					: 1;
				const cooldownMs = Math.max(60, this.guardrails.cooldownSeconds) * 1000;

				for (const candidate of qualifies) {
					if (debated >= maxDebates) break;
					if (this.discoveryPausedUntil && this.discoveryPausedUntil > Date.now()) break;
					if (store.positions.length >= this.guardrails.maxConcurrentPositions) {
						stoppedBySlot = true;
						break;
					}
					if (this.getAutoDiscoveryBlockReason()) break;
					if ((store.holdings[candidate.symbol]?.amount ?? 0) > 0) continue;
					if (
						this.debateRuns.some(
							(run) =>
								run.symbol === candidate.symbol &&
								run.executionStatus === 'pending' &&
								now - run.timestamp < 86_400_000
						)
					) {
						continue;
					}
					if (
						this.debateRuns.some(
							(run) =>
								run.symbol === candidate.symbol &&
								run.trigger.source === 'daily-scan' &&
								now - run.timestamp < cooldownMs
						)
					) {
						continue;
					}

					const run = await this.runDebate(candidate.symbol, {
						source: 'daily-scan',
						detail: `${options.auto ? 'Auto Discovery' : 'Daily Scanner'} skor ${candidate.score}/100 — ${candidate.catalyst}`
					});
					if (!run) break;
					debated += 1;
					if (run.executionStatus === 'executed') executed += 1;
					this.opportunities = this.opportunities.map((opp) =>
						opp.symbol === candidate.symbol
							? {
									...opp,
									status:
										run.executionStatus === 'executed'
											? 'executed'
											: run.executionStatus === 'dismissed'
												? 'dismissed'
												: 'debated'
								}
							: opp
					);
					if (!isAutoPaper) break;
				}
			}

			const summaryParts = [`${data.candidates.length} kandidat`];
			if (debated > 0) summaryParts.push(`${debated} debat`);
			if (executed > 0) summaryParts.push(`${executed} eksekusi`);
			if (stoppedBySlot) summaryParts.push('slot posisi penuh');
			const summary = summaryParts.join(' · ');
			const finishedAt = Date.now();
			this.lastDiscoveryAt = finishedAt;
			this.lastDiscoverySummary = summary;
			if (this.autoTraderEnabled && this.automation.dailyScanEnabled && !this.autoCycleActive) {
				if (!(this.discoveryPausedUntil && this.discoveryPausedUntil > finishedAt)) {
					this.nextDiscoveryAt = finishedAt + this.discoveryIntervalMs;
				}
			}
			this.save();
			store.addToast(
				'success',
				`${options.auto ? 'Discovery otomatis selesai' : 'Scan selesai'} (${data.candidates.length} peluang)`,
				`${summary} • ${data.source === 'live' ? 'Dinilai via OpenRouter' : 'Mode simulasi lokal'}`
			);
			return summary;
		} catch {
			store.addToast('error', 'Gagal memindai peluang pasar');
			return null;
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
			side: Math.random() > 0.78 ? 'sell' : 'buy',
			usdValue,
			entryPrice,
			timestamp: Date.now(),
			status: 'new',
			source: 'simulated'
		};

		await this.ingestWhaleSignal(sig, { announce: true });
	}

	private async ingestWhaleSignal(
		sig: WhaleSignal,
		options: { announce?: boolean; autoAnalyze?: boolean } = {}
	): Promise<void> {
		if (this.whaleSignals.some((existing) => existing.id === sig.id)) return;
		this.whaleSignals = [sig, ...this.whaleSignals].slice(0, 30);
		if (options.announce) {
			store.addToast(
				'info',
				`Sinyal Whale: ${sig.side === 'buy' ? 'Beli' : 'Jual'} ${sig.symbol}`,
				`${sig.walletLabel} · ${formatUsdc(sig.usdValue)} @ ${formatPrice(sig.entryPrice)}${sig.source === 'webhook' ? ' • Webhook' : ''}`
			);
		}
		this.save();

		if (options.autoAnalyze !== false) {
			await this.analyzeWhaleSignal(sig.id);
		}

		if (
			this.autoTraderEnabled &&
			this.automation.autoTradeWhaleSignals &&
			!(this.discoveryPausedUntil && this.discoveryPausedUntil > Date.now())
		) {
			const latest = this.whaleSignals.find((item) => item.id === sig.id) ?? sig;
			await this.runDebateForWhale(latest);
		}
	}

	async analyzeWhaleSignal(
		signalId: string,
		options: { silent?: boolean } = {}
	): Promise<boolean> {
		const sig = this.whaleSignals.find((item) => item.id === signalId);
		if (!sig || this.analyzingSignalId === signalId) return false;
		this.analyzingSignalId = signalId;
		try {
			const token = store.tokenBySymbol.get(sig.symbol);
			const res = await apiFetch('/api/agent/whale-analyze', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					signal: {
						id: sig.id,
						walletAddress: sig.walletAddress,
						walletLabel: sig.walletLabel,
						walletWinRatePct: sig.walletWinRatePct,
						symbol: sig.symbol,
						side: sig.side,
						usdValue: sig.usdValue,
						entryPrice: sig.entryPrice,
						timestamp: sig.timestamp,
						source: sig.source ?? 'simulated'
					},
					moduleConfig: this.moduleConfigs.smart_money,
					playbookRules: this.activePlaybook.rules,
					marketContext: token
						? {
								price: token.price,
								change24h: token.change24h,
								volume24h: token.volume24h,
								liquidity: token.liquidity,
								category: token.category
							}
						: undefined
				})
			});
			if (!res.ok) {
				const err = await readApiError(res, 'Analisa sinyal whale gagal.');
				this.pauseDiscoveryForQuota(err.code);
				if (!options.silent) {
					store.addToast(
						'error',
						err.code === 'AI_RUN_LIMIT' || err.code === 'AI_COST_LIMIT'
							? 'Kuota AI harian habis'
							: 'Gagal menganalisa sinyal whale',
						err.error
					);
				}
				return false;
			}
			const data = (await res.json()) as {
				analysis: string;
				stance: AgentStance;
				keyPoints: string[];
				modelUsed: string;
				analyzedAt: number;
				source: 'live' | 'simulated';
			};
			this.whaleSignals = this.whaleSignals.map((item) =>
				item.id === signalId
					? {
							...item,
							analysis: data.analysis,
							analysisStance: data.stance,
							analysisKeyPoints: Array.isArray(data.keyPoints) ? data.keyPoints : [],
							analysisModel: data.modelUsed,
							analyzedAt: data.analyzedAt
						}
					: item
			);
			this.save();
			if (!options.silent) {
				store.addToast(
					'success',
					`Analisa Whale Scrapper: ${sig.symbol}`,
					`${data.stance} • ${data.analysis.slice(0, 96)}${data.analysis.length > 96 ? '…' : ''}`
				);
			}
			return true;
		} catch {
			if (!options.silent) store.addToast('error', 'Tidak dapat menghubungi endpoint analisa sinyal whale');
			return false;
		} finally {
			if (this.analyzingSignalId === signalId) this.analyzingSignalId = null;
		}
	}

	async runDebateForWhale(sig: WhaleSignal) {
		const sideLabel = sig.side === 'buy' ? 'beli' : 'jual';
		const run = await this.runDebate(sig.symbol, {
			source: 'whale-signal',
			detail: `${sig.walletLabel} (WR ${sig.walletWinRatePct}%) ${sideLabel} ${formatUsdc(sig.usdValue)}`,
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

	async fetchWhaleScraperStatus(): Promise<void> {
		try {
			const res = await apiFetch('/api/agent/whale-scraper');
			if (!res.ok) return;
			const data = (await res.json()) as {
				webhook?: { available?: boolean };
			};
			const available = Boolean(data.webhook?.available);
			if (this.scraperState.webhookAvailable !== available) {
				this.scraperState.webhookAvailable = available;
				if (!available) {
					this.scraperState.webhookRegistered = false;
					this.scraperState.webhookId = null;
				}
				this.save();
			}
		} catch {
			// Status webhook opsional
		}
	}

	async runWhaleScraper(options: { manual?: boolean } = {}): Promise<boolean> {
		if (this.scraperRunning) return false;
		this.scraperRunning = true;
		this.lastScrapeAttemptAt = Date.now();
		this.scraperState = {
			...this.scraperState,
			lastRunStatus: 'running',
			lastRunError: null
		};
		if (options.manual) {
			store.addToast(
				'info',
				'Whale Scrapper berjalan',
				`Mencari & memperbarui posisi ${WHALE_SCRAPER_WALLET_LIMIT} wallet top...`
			);
		}
		try {
			const res = await apiFetch('/api/agent/whale-scraper', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					existingWhales: this.whales.map((wallet) => ({
						address: wallet.address,
						label: wallet.label,
						winRatePct: wallet.winRatePct,
						avgTradeUsd: wallet.avgTradeUsd,
						active: wallet.active,
						addedAt: wallet.addedAt,
						source: wallet.source ?? 'manual'
					})),
					webhookId: this.scraperState.webhookId
				})
			});
			if (!res.ok) {
				const err = await readApiError(res, 'Whale Scrapper gagal dijalankan.');
				this.scraperState = {
					...this.scraperState,
					lastRunStatus: 'error',
					lastRunError: err.error
				};
				this.save();
				store.addToast('error', 'Whale Scrapper gagal dijalankan', err.error);
				return false;
			}
			const data = (await res.json()) as {
				whales: WhaleWallet[];
				source: 'live' | 'simulated';
				updatedAt: number;
				positionsUpdated: number;
				webhook?: {
					available: boolean;
					registered: boolean;
					webhookId: string | null;
					url: string | null;
					error: string | null;
				};
			};
			if (!Array.isArray(data.whales) || data.whales.length === 0) {
				throw new Error('Daftar wallet hasil scrapper kosong.');
			}
			this.whales = data.whales;
			const finishedAt = data.updatedAt || Date.now();
			this.scraperState = {
				...this.scraperState,
				lastRunAt: finishedAt,
				lastRunStatus: 'success',
				lastRunSource: data.source,
				lastRunError: null,
				positionsUpdated: data.positionsUpdated,
				webhookAvailable: Boolean(data.webhook?.available),
				webhookRegistered: Boolean(data.webhook?.registered),
				webhookId: data.webhook?.webhookId ?? this.scraperState.webhookId,
				webhookRegisteredAt: data.webhook?.registered
					? this.scraperState.webhookRegisteredAt ?? Date.now()
					: this.scraperState.webhookRegisteredAt,
				webhookError: data.webhook?.error ?? null
			};
			this.save();
			store.addToast(
				'success',
				`Whale Scrapper: ${data.positionsUpdated} posisi wallet diupdate`,
				`${data.source === 'live' ? 'Data live' : 'Mode simulasi'} • ${this.whales.length} wallet top${data.webhook?.registered ? ' • Webhook Helius aktif' : ''}${data.webhook?.error ? ` • Webhook: ${data.webhook.error}` : ''}`
			);
			return true;
		} catch (error) {
			const message = error instanceof Error ? error.message : 'Whale Scrapper gagal dijalankan.';
			this.scraperState = {
				...this.scraperState,
				lastRunStatus: 'error',
				lastRunError: message
			};
			this.save();
			store.addToast('error', 'Whale Scrapper gagal dijalankan', message);
			return false;
		} finally {
			this.scraperRunning = false;
		}
	}

	async pollWhaleWebhookInbox(): Promise<void> {
		if (this.webhookPolling || authStore.status !== 'approved') return;
		this.webhookPolling = true;
		try {
			const res = await apiFetch('/api/agent/whale-signals');
			if (!res.ok) return;
			const data = (await res.json()) as {
				signals?: WhaleSignal[];
				webhook?: { available?: boolean };
			};
			if (typeof data.webhook?.available === 'boolean') {
				this.scraperState.webhookAvailable = data.webhook.available;
			}
			const inbox = Array.isArray(data.signals) ? data.signals : [];
			const incoming = inbox
				.filter(
					(sig) =>
						sig &&
						typeof sig.id === 'string' &&
						!this.whaleSignals.some((existing) => existing.id === sig.id)
				)
				.slice(0, 10);
			if (incoming.length === 0) return;
			this.scraperState.webhookLastEventAt = Math.max(
				...incoming.map((sig) => Number(sig.timestamp) || Date.now())
			);
			this.save();
			const processedIds: string[] = [];
			for (const sig of incoming) {
				if (this.discoveryPausedUntil && this.discoveryPausedUntil > Date.now()) break;
				await this.ingestWhaleSignal(
					{ ...sig, source: sig.source ?? 'webhook' },
					{ announce: true }
				);
				processedIds.push(sig.id);
			}
			await this.ackWhaleSignals(processedIds);
		} catch {
			// Polling inbox bersifat best-effort
		} finally {
			this.webhookPolling = false;
		}
	}

	private async ackWhaleSignals(ids: string[]): Promise<void> {
		if (ids.length === 0) return;
		try {
			await apiFetch('/api/agent/whale-signals', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ ackIds: ids })
			});
		} catch {
			// Best-effort ack; dedup lokal tetap mencegah sinyal ganda.
		}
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
				this.pauseDiscoveryForQuota(err.code);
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
