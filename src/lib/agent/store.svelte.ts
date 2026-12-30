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
	normalizeReviewDay,
	normalizeRoutingPreset,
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
	ServerAutomationState,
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
import { debateRunToPositionDecision } from '#lib/trading/legacy.ts';

const AGENT_STORAGE_KEY = 'king-trade-agent-v1';
const VALID_ROUTING_PRESETS: RoutingPreset[] = ['economy', 'balanced', 'pro', 'custom'];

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
	nextDiscoveryAt?: number | null;
	discoveryPausedUntil?: number | null;
	lastWeeklyReviewAt?: number | null;
	nextWeeklyReviewAt?: number | null;
	scraperState?: WhaleScraperState;
	serverAutomation?: ServerAutomationState;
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

	routingPreset = $state<RoutingPreset>('balanced');
	moduleConfigs = $state<Record<AgentModuleId, ModuleModelConfig>>(
		structuredClone(ROUTING_PRESETS.balanced)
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
	lastWeeklyReviewAt = $state<number | null>(null);
	nextWeeklyReviewAt = $state<number | null>(null);
	serverAutomation = $state<ServerAutomationState>({});

	scraperState = $state<WhaleScraperState>({ ...DEFAULT_WHALE_SCRAPER_STATE });
	scraperRunning = $state(false);
	analyzingSignalId = $state<string | null>(null);

	scanning = $state(false);
	debating = $state(false);
	analyzingWallet = $state(false);
	reviewingWeekly = $state(false);

	private hydrated = false;
	private readyForScheduling = false;
	private schedulerTimer: ReturnType<typeof setInterval> | null = null;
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
				detail: 'Turn on Auto-Trader to start periodic opportunity discovery.',
				nextAt: null as number | null
			};
		}
		if (!this.automation.dailyScanEnabled) {
			return {
				state: 'paused' as const,
				label: 'Automatic Discovery Disabled',
				detail: 'Enable Automatic Discovery in the Model & Guardrails tab.',
				nextAt: null as number | null
			};
		}
		if (this.discoveryPausedUntil && this.discoveryPausedUntil > now) {
			return {
				state: 'paused' as const,
				label: 'Discovery Paused (AI Quota)',
				detail: 'The daily AI quota or cost limit is exhausted. Automatic discovery resumes after the 00:00 WIB reset.',
				nextAt: this.discoveryPausedUntil
			};
		}
		const quotaReason = this.quotaBlockedReason();
		if (quotaReason) {
			return {
				state: 'paused' as const,
				label: 'Discovery Paused (AI Quota)',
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
				label: 'Discovery Paused (LLM Budget)',
				detail: `Today's LLM cost ($${this.dailyLlmCostUsd.toFixed(4)}) has reached the $${this.guardrails.maxDailyCostUsd.toFixed(2)} limit.`,
				nextAt: this.nextDiscoveryAt
			};
		}
		if (open >= max) {
			return {
				state: 'paused' as const,
				label: `Position Slots Full (${open}/${max})`,
				detail: 'Discovery waits until one of the open positions is closed.',
				nextAt: this.nextDiscoveryAt
			};
		}
		if (this.scanning || this.autoCycleActive || this.debating) {
			return {
				state: 'running' as const,
				label: 'Discovery Running',
				detail: 'Scanning opportunities and evaluating candidates...',
				nextAt: this.nextDiscoveryAt
			};
		}
		return {
			state: 'active' as const,
			label: 'Automatic Discovery Active',
			detail: `${this.discoveryIntensityText} intensity • every ${this.discoveryIntervalMinutes} minutes • ${open}/${max} position slots used`,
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
		// Wait until the cloud state has been applied/decided so the model catalog does not
		// overwrite the user's custom configuration from another device.
		await this.cloudSync?.whenReady();
		await this.fetchModels();
		this.readyForScheduling = true;
		this.ensureSchedulers();
		void this.fetchWhaleScraperStatus();
		// Whale signals, discovery, the Whale Scrapper and weekly reviews are processed by the server scheduler.
		// The client only refreshes the clock for UI countdowns; CloudStateSync pulls automation state.
	}

	/** Ensures the UI countdown clock runs (not an automation scheduler; automation lives on the server). */
	ensureSchedulers(): void {
		if (!this.hydrated || !this.readyForScheduling || typeof window === 'undefined') return;
		if (this.schedulerTimer) return;
		this.schedulerTimer = setInterval(() => this.onSchedulerTick(), 1000);
		this.onSchedulerTick();
	}

	/** Stops the UI clock temporarily (e.g. when the user signs out). */
	stopSchedulers(): void {
		if (this.schedulerTimer) clearInterval(this.schedulerTimer);
		this.schedulerTimer = null;
	}

	private onSchedulerTick(): void {
		this.nowMs = Date.now();
	}

	private quotaBlockedReason(): string | null {
		if (authStore.isMaster) return null;
		const user = authStore.user;
		if (!user) return null;
		const usage = user.usage;
		const limits = user.limits;
		if (usage.date !== todayWibDate(this.nowMs)) return null;
		if (usage.aiRuns >= limits.dailyAiRuns) {
			return `The daily AI action quota is exhausted (${usage.aiRuns}/${limits.dailyAiRuns}). It resumes after the 00:00 WIB reset or after the Master Admin raises the limit.`;
		}
		if (usage.aiCostUsd >= limits.dailyAiCostUsd) {
			return `The daily AI cost limit has been reached ($${usage.aiCostUsd.toFixed(4)} / $${limits.dailyAiCostUsd.toFixed(2)}).`;
		}
		return null;
	}

	private getAutoDiscoveryBlockReason(): string | null {
		if (!this.automation.dailyScanEnabled) return 'Automatic discovery is disabled in Agent Settings.';
		if (this.discoveryPausedUntil && this.discoveryPausedUntil > Date.now()) {
			return 'The daily AI quota or cost limit is exhausted; discovery waits for the 00:00 WIB reset.';
		}
		const quotaReason = this.quotaBlockedReason();
		if (quotaReason) return quotaReason;
		if (
			this.guardrails.maxDailyCostUsd > 0 &&
			this.dailyLlmCostUsd >= this.guardrails.maxDailyCostUsd
		) {
			return 'The daily LLM budget has been reached.';
		}
		if (store.positions.length >= this.guardrails.maxConcurrentPositions) {
			return `Open position slots are full (${store.positions.length}/${this.guardrails.maxConcurrentPositions}).`;
		}
		return null;
	}

	private pauseDiscoveryForQuota(code?: string): void {
		if (code !== 'AI_RUN_LIMIT' && code !== 'AI_COST_LIMIT') return;
		const resumeAt = nextWibMidnight();
		this.discoveryPausedUntil = resumeAt;
		this.nextDiscoveryAt = resumeAt;
	}

	rescheduleDiscovery(): void {
		if (!this.autoTraderEnabled || !this.automation.dailyScanEnabled) {
			this.nextDiscoveryAt = null;
			return;
		}
		const interval = resolveDiscoveryIntervalMinutes(this.automation) * 60_000;
		const now = Date.now();
		this.discoveryPausedUntil = null;
		this.nextDiscoveryAt = this.lastDiscoveryAt ? this.lastDiscoveryAt + interval : now;
	}

	applyDiscoverySettings(): void {
		this.automation.scanIntervalMinutes = resolveDiscoveryIntervalMinutes(this.automation);
		this.rescheduleDiscovery();
		this.save();
	}

	setWeeklyReviewEnabled(enabled: boolean): void {
		this.automation.weeklyReviewEnabled = enabled;
		this.nextWeeklyReviewAt = null;
		this.save();
	}

	setWeeklySchedule(patch: { weeklyReviewDay?: string; weeklyReviewHourWib?: number }): void {
		if (typeof patch.weeklyReviewDay === 'string' && patch.weeklyReviewDay.trim()) {
			this.automation.weeklyReviewDay = patch.weeklyReviewDay;
		}
		if (typeof patch.weeklyReviewHourWib === 'number' && Number.isFinite(patch.weeklyReviewHourWib)) {
			this.automation.weeklyReviewHourWib = Math.max(
				0,
				Math.min(23, Math.round(patch.weeklyReviewHourWib))
			);
		}
		// The server will recompute the next schedule from lastWeeklyReviewAt/the new settings.
		this.nextWeeklyReviewAt = null;
		this.save();
	}

	setDiscoveryIntensity(intensity: DiscoveryIntensity): void {
		this.automation.discoveryIntensity = intensity;
		if (intensity !== 'custom') {
			this.automation.scanIntervalMinutes = DISCOVERY_INTERVAL_PRESETS[intensity];
		}
		this.applyDiscoverySettings();
	}

	/** Forces an agent state sync with the cloud (used by the manual sync button). */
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
			nextDiscoveryAt: this.nextDiscoveryAt,
			discoveryPausedUntil: this.discoveryPausedUntil,
			lastWeeklyReviewAt: this.lastWeeklyReviewAt,
			nextWeeklyReviewAt: this.nextWeeklyReviewAt,
			scraperState: this.scraperState,
			serverAutomation: this.serverAutomation
		};
	}

	private applyPersistedData(p: Partial<PersistedAgentState>): void {
		if (typeof p.autoTraderEnabled === 'boolean') this.autoTraderEnabled = p.autoTraderEnabled;
		if (p.routingPreset) {
			// Accepts both the current English preset identifiers and the legacy Indonesian ones.
			const preset = normalizeRoutingPreset(p.routingPreset);
			if (preset && VALID_ROUTING_PRESETS.includes(preset)) {
				this.routingPreset = preset;
			}
		}
		if (p.moduleConfigs && typeof p.moduleConfigs === 'object' && !Array.isArray(p.moduleConfigs)) {
			this.moduleConfigs = { ...structuredClone(ROUTING_PRESETS.balanced), ...p.moduleConfigs };
		}
		if (p.automation && typeof p.automation === 'object') {
			const stored = p.automation as Partial<AutomationConfig>;
			if (stored.discoveryIntensity === undefined) {
				// Legacy state migration: use the stored interval as custom mode when it differs from the default.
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
			// Accepts both English day names and legacy Indonesian day names (e.g. "Minggu").
			this.automation.weeklyReviewDay =
				normalizeReviewDay(this.automation.weeklyReviewDay) ?? DEFAULT_AUTOMATION.weeklyReviewDay;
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
		if (typeof p.nextDiscoveryAt === 'number' || p.nextDiscoveryAt === null) {
			this.nextDiscoveryAt = p.nextDiscoveryAt ?? null;
		}
		if (typeof p.discoveryPausedUntil === 'number' || p.discoveryPausedUntil === null) {
			this.discoveryPausedUntil = p.discoveryPausedUntil ?? null;
		}
		if (typeof p.lastWeeklyReviewAt === 'number' || p.lastWeeklyReviewAt === null) {
			this.lastWeeklyReviewAt = p.lastWeeklyReviewAt ?? null;
		}
		if (typeof p.nextWeeklyReviewAt === 'number' || p.nextWeeklyReviewAt === null) {
			this.nextWeeklyReviewAt = p.nextWeeklyReviewAt ?? null;
		}
		if (p.scraperState && typeof p.scraperState === 'object') {
			this.scraperState = { ...DEFAULT_WHALE_SCRAPER_STATE, ...p.scraperState };
		}
		if (p.serverAutomation && typeof p.serverAutomation === 'object') {
			this.serverAutomation = p.serverAutomation;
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
			// One-time migration from the legacy global key to the signed-in account's cache.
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
				// Presets always follow the latest catalog; the user's custom configuration is left untouched.
				if (this.routingPreset !== 'custom') {
					this.moduleConfigs = buildRoutingPreset(this.routingPreset, this.availableModels);
					// Store as a local cache only; other devices rebuild the preset from the catalog too.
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
			// The server (cron) starts the first discovery on the next tick.
			this.discoveryPausedUntil = null;
			this.nextDiscoveryAt = Date.now();
			const blockReason = this.getAutoDiscoveryBlockReason();
			this.save();
			store.addToast(
				'success',
				'Agentic Auto-Trader ON',
				blockReason
					? `Automatic discovery is waiting: ${blockReason}`
					: `Automatic discovery is scheduled by the server (${this.discoveryIntensityText} intensity, every ${this.discoveryIntervalMinutes} minutes). Safe Paper Trading mode — guardrails remain active.`
			);
		} else {
			this.nextDiscoveryAt = null;
			this.save();
			store.addToast('info', 'Agentic Auto-Trader OFF', 'Automatic execution and discovery have stopped.');
		}
	}

	applyPreset(preset: Exclude<RoutingPreset, 'custom'>) {
		this.routingPreset = preset;
		this.moduleConfigs = buildRoutingPreset(preset, this.availableModels);
		this.save();
		store.addToast(
			'info',
			`Model preset: ${preset.toUpperCase()}`,
			`All 10 OpenRouter modules were updated from the latest catalog (${this.availableModels.length} models).`
		);
	}

	updateModuleModel(moduleId: AgentModuleId, patch: Partial<ModuleModelConfig>) {
		this.routingPreset = 'custom';
		this.moduleConfigs[moduleId] = { ...this.moduleConfigs[moduleId], ...patch };
		this.save();
	}

	/**
	 * Account reset from the dashboard: stops the team, restores the initial playbook and
	 * clears the team's activity while keeping AI settings, models, schedules and whale lists.
	 */
	resetForAccountReset(): void {
		this.autoTraderEnabled = false;
		this.playbooks = [structuredClone(INITIAL_PLAYBOOK)];
		this.activePlaybookVersion = 1;
		this.weeklyReviews = [];
		this.debateRuns = [];
		this.opportunities = [];
		this.whaleSignals = [];
		this.lastWeeklyReviewAt = null;
		this.nextWeeklyReviewAt = null;
		this.lastDiscoveryAt = null;
		this.lastDiscoverySummary = null;
		this.nextDiscoveryAt = null;
		this.discoveryPausedUntil = null;
		this.save();
	}

	addWhale(address: string, label: string) {
		const clean = address.trim();
		if (clean.length < 32) {
			store.addToast('error', 'Invalid whale address', 'Enter a base58 Solana address (32–44 characters).');
			return false;
		}
		if (this.whales.some((w) => w.address === clean)) {
			store.addToast('error', 'Wallet is already on the watchlist');
			return false;
		}
		if (this.whales.length >= WHALE_SCRAPER_WALLET_LIMIT) {
			store.addToast(
				'error',
				`The Whale Scrapper list already holds ${WHALE_SCRAPER_WALLET_LIMIT} top wallets`,
				'Remove one wallet before adding a new manual wallet.'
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
		store.addToast('success', 'Manual wallet added to the Whale Scrapper');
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
					// Send the 250 largest coins by market cap to keep the payload and prompt compact.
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
				const err = await readApiError(res, 'Scan failed. Try again later.');
				this.pauseDiscoveryForQuota(err.code);
				store.addToast(
					'error',
					err.code === 'AI_RUN_LIMIT' || err.code === 'AI_COST_LIMIT'
						? 'Daily AI quota exhausted'
						: 'Failed to scan market opportunities',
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
					const candidateToken = store.tokenForSymbol(candidate.symbol);
					if (candidateToken && store.openPositionForMint(candidateToken.mint)) continue;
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
						detail: `${options.auto ? 'Auto Discovery' : 'Daily Scanner'} score ${candidate.score}/100 — ${candidate.catalyst}`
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

			const summaryParts = [`${data.candidates.length} candidates`];
			if (debated > 0) summaryParts.push(`${debated} debates`);
			if (executed > 0) summaryParts.push(`${executed} executions`);
			if (stoppedBySlot) summaryParts.push('position slots full');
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
				`${options.auto ? 'Automatic discovery finished' : 'Scan finished'} (${data.candidates.length} opportunities)`,
				`${summary} • ${data.source === 'live' ? 'Scored via OpenRouter' : 'Local simulation mode'}`
			);
			return summary;
		} catch {
			store.addToast('error', 'Failed to scan market opportunities');
			return null;
		} finally {
			this.scanning = false;
		}
	}

	async simulateWhaleSignal() {
		const activeWhales = this.whales.filter((w) => w.active);
		const whale = activeWhales[Math.floor(Math.random() * activeWhales.length)] ?? this.whales[0];
		if (!whale) {
			store.addToast('error', 'No whales on the watchlist yet');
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
				`Whale signal: ${sig.side === 'buy' ? 'Buy' : 'Sell'} ${sig.symbol}`,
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
			const token = store.tokenForSymbol(sig.symbol);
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
				const err = await readApiError(res, 'Whale signal analysis failed.');
				this.pauseDiscoveryForQuota(err.code);
				if (!options.silent) {
					store.addToast(
						'error',
						err.code === 'AI_RUN_LIMIT' || err.code === 'AI_COST_LIMIT'
							? 'Daily AI quota exhausted'
							: 'Failed to analyze the whale signal',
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
					`Whale Scrapper analysis: ${sig.symbol}`,
					`${data.stance} • ${data.analysis.slice(0, 96)}${data.analysis.length > 96 ? '…' : ''}`
				);
			}
			return true;
		} catch {
			if (!options.silent) store.addToast('error', 'Could not reach the whale signal analysis endpoint');
			return false;
		} finally {
			if (this.analyzingSignalId === signalId) this.analyzingSignalId = null;
		}
	}

	async runDebateForWhale(sig: WhaleSignal) {
		const sideLabel = sig.side === 'buy' ? 'buy' : 'sell';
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
			// Webhook status is optional
		}
	}

	async runWhaleScraper(options: { manual?: boolean } = {}): Promise<boolean> {
		if (this.scraperRunning) return false;
		this.scraperRunning = true;
		this.scraperState = {
			...this.scraperState,
			lastRunStatus: 'running',
			lastRunError: null
		};
		if (options.manual) {
			store.addToast(
				'info',
				'Whale Scrapper running',
				`Finding and refreshing the positions of the top ${WHALE_SCRAPER_WALLET_LIMIT} wallets...`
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
				const err = await readApiError(res, 'The Whale Scrapper failed to run.');
				this.scraperState = {
					...this.scraperState,
					lastRunStatus: 'error',
					lastRunError: err.error
				};
				this.save();
				store.addToast('error', 'The Whale Scrapper failed to run', err.error);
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
				throw new Error('The scraper returned an empty wallet list.');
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
				`Whale Scrapper: ${data.positionsUpdated} wallet positions updated`,
				`${data.source === 'live' ? 'Live data' : 'Simulation mode'} • top ${this.whales.length} wallets${data.webhook?.registered ? ' • Helius webhook active' : ''}${data.webhook?.error ? ` • Webhook: ${data.webhook.error}` : ''}`
			);
			return true;
		} catch (error) {
			const message = error instanceof Error ? error.message : 'The Whale Scrapper failed to run.';
			this.scraperState = {
				...this.scraperState,
				lastRunStatus: 'error',
				lastRunError: message
			};
			this.save();
			store.addToast('error', 'The Whale Scrapper failed to run', message);
			return false;
		} finally {
			this.scraperRunning = false;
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
				store.addToast('error', 'Wallet analysis failed', data.error ?? 'Check the Solana address.');
				return null;
			}
			this.walletReport = data;
			store.addToast('success', 'Wallet analysis complete', `${data.classification} · Risk score ${data.riskScore}`);
			return data;
		} catch {
			store.addToast('error', 'Could not reach the wallet analysis endpoint');
			return null;
		} finally {
			this.analyzingWallet = false;
		}
	}

	async runDebate(
		symbol: string,
		trigger?: DebateRun['trigger']
	): Promise<DebateRun | null> {
		const token = store.tokenForSymbol(symbol) ?? store.selectedToken;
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
						detail: `Manual discussion for ${token.symbol} / USDC`
					},
					moduleConfigs: this.moduleConfigs,
					guardrails: this.guardrails,
					playbookVersion: this.activePlaybook.version,
					playbookRules: this.activePlaybook.rules,
					openPositionsCount: store.positions.length
				})
			});
			if (!res.ok) {
				const err = await readApiError(res, 'The debate failed to run. Try again later.');
				this.pauseDiscoveryForQuota(err.code);
				store.addToast(
					'error',
					err.code === 'AI_RUN_LIMIT' || err.code === 'AI_COST_LIMIT'
						? 'Daily AI quota exhausted'
						: 'Failed to run the multi-agent discussion',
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
					`Debate ${token.symbol}: ${run.decision.action} (${run.decision.confidence}%)`,
					run.guardrails.passed ? 'Ready to execute in the AI Trading Room' : run.guardrails.blockedReasons[0] ?? 'HOLD'
				);
			}
			this.save();
			return this.debateRuns[0];
		} catch {
			store.addToast('error', 'Failed to run the multi-agent discussion');
			return null;
		} finally {
			this.debating = false;
		}
	}

	executeDebateRun(runId: string): boolean {
		const run = this.debateRuns.find((r) => r.runId === runId);
		if (!run || !run.guardrails.passed || run.decision.action === 'HOLD') return false;
		const token = store.tokenForSymbol(run.symbol);
		if (!token) {
			store.addToast('error', 'Token not found', `No market token matches ${run.symbol}.`);
			return false;
		}

		let result: ReturnType<typeof store.executeMarketOrder>;
		let usdcSize = 0;

		if (run.decision.action === 'BUY') {
			usdcSize = Math.min(
				store.usdcBalance,
				Math.max(25, (store.totalEquityUsdc * run.decision.allocationPct) / 100)
			);
			const decision = debateRunToPositionDecision(run, 'entry', Date.now());
			result = store.executeMarketOrder(
				token.mint,
				'buy',
				Number(usdcSize.toFixed(2)),
				run.decision.slippagePct,
				'fast',
				{ decision, actor: 'agent' }
			);
		} else {
			const qty = store.availableAmount(token.mint);
			if (qty <= 0) {
				store.addToast('error', `There is no ${run.symbol} position to sell`);
				return false;
			}
			const decision = debateRunToPositionDecision(run, 'exit', Date.now());
			result = store.executeMarketOrder(
				token.mint,
				'sell',
				qty,
				run.decision.slippagePct,
				'fast',
				{ decision, actor: 'agent' }
			);
		}

		if (result.ok) {
			const positionId = result.positionId;
			this.debateRuns = this.debateRuns.map((r) =>
				r.runId === runId
					? { ...r, executionStatus: 'executed', executedUsdc: usdcSize, positionId }
					: r
			);
			this.save();
		}
		return result.ok;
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
				const err = await readApiError(res, 'The weekly review failed to run.');
				store.addToast(
					'error',
					err.code === 'AI_RUN_LIMIT' || err.code === 'AI_COST_LIMIT'
						? 'Daily AI quota exhausted'
						: 'Failed to run the weekly introspection',
					err.error
				);
				return null;
			}
			const report = (await res.json()) as WeeklyReviewReport;
			this.weeklyReviews = [report, ...this.weeklyReviews].slice(0, 12);
			this.lastWeeklyReviewAt = Date.now();
			this.nextWeeklyReviewAt = null;

			if (this.automation.weeklyApplyMode === 'auto-apply-bounded') {
				this.approveWeeklyReview(report.reviewId);
			} else {
				this.save();
				store.addToast('info', 'Weekly review ready for review', `Proposed Playbook v${report.proposedPlaybookVersion}`);
			}
			return report;
		} catch {
			store.addToast('error', 'Failed to run the weekly introspection');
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
			note: `Automatic revision from the ${rev.periodLabel} introspection`,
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
		store.addToast('success', `Playbook v${nextVer} activated`, 'All AI modules will use the new rules.');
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
		store.addToast('info', `Rolled back to Playbook v${version}`, 'That version of the rules is active again.');
	}
}

export const agentStore = new AgentStore();
