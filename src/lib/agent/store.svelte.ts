import { store } from '#lib/store.svelte.ts';
import { apiFetch, readApiError } from '#lib/api.ts';
import { CloudStateSync } from '#lib/cloudState.svelte.ts';
import { authStore } from '#lib/auth.svelte.ts';
import { formatPrice, formatUsdc } from '#lib/market.ts';
import {
	ALL_AGENT_IDS,
	DEFAULT_HUNTER_THRESHOLDS,
	DEFAULT_LLM_BUDGET,
	DEFAULT_MARKET_STATE,
	DEFAULT_SCHEDULES,
	DEFAULT_WHALE_SCRAPER_STATE,
	DEFAULT_WHALES,
	FALLBACK_OPENROUTER_MODELS,
	ROUTING_PRESETS,
	SCHEDULE_PRESETS,
	WHALE_SCRAPER_INTERVAL_MS,
	WHALE_SCRAPER_WALLET_LIMIT,
	buildRoutingPreset,
	getActivePlaybook,
	normalizeRoutingPreset
} from './defaults.ts';
import { createInitialPlaybook } from './initialPlaybook.ts';
import { isAgentStateV2, migrateAgentState, normalizeAgentStateV2, resetAgentStateForAccountReset } from './migrate.ts';
import type {
	AgentDecision,
	AgentExecutionMode,
	AgentId,
	AgentOverride,
	AgentPlaybookRule,
	AgentPlaybookVersion,
	AgentSignal,
	AgentStateV2,
	DiscoveryIntensity,
	FilterLogEntry,
	HunterThresholds,
	IntrospectionApplyMode,
	IntrospectionReport,
	LlmBudget,
	ModuleModelConfig,
	OpenRouterModelInfo,
	PositionPlan,
	PositionReview,
	ProposalStageRecord,
	RoutingPreset,
	ServerAutomationState,
	SpendLogEntry,
	TeamAgentConfig,
	TeamMarketState,
	TeamSchedules,
	TradeProposal,
	WhaleScraperState,
	WhaleSignal,
	WhaleWallet
} from './types.ts';

const AGENT_STORAGE_KEY = 'king-trade-agent-v1';
const VALID_ROUTING_PRESETS: RoutingPreset[] = ['economy', 'balanced', 'pro', 'custom'];

type PersistedAgentState = AgentStateV2;

function todayWibDate(now: number = Date.now()): string {
	return new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
}

function startOfWibDay(now: number): number {
	return Math.floor((now + 7 * 3_600_000) / 86_400_000) * 86_400_000 - 7 * 3_600_000;
}

function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
	const num = Number(value);
	if (!Number.isFinite(num)) return fallback;
	return Math.max(min, Math.min(max, num));
}

class AgentStore {
	// Settings
	teamEnabled = $state(false);
	executionMode = $state<AgentExecutionMode>('semi-auto');
	agents = $state<Record<AgentId, TeamAgentConfig>>({
		supervisor: { enabled: true },
		hunter: { enabled: true },
		researcher: { enabled: true },
		analyst: { enabled: true },
		advocate: { enabled: true },
		coach: { enabled: true }
	});
	routingPreset = $state<RoutingPreset>('balanced');
	moduleConfigs = $state<Record<AgentId, ModuleModelConfig>>(structuredClone(ROUTING_PRESETS.balanced));
	schedules = $state<TeamSchedules>({ ...DEFAULT_SCHEDULES });
	hunterThresholds = $state<HunterThresholds>({ ...DEFAULT_HUNTER_THRESHOLDS });
	hunterUseWhaleSignals = $state(false);
	llmBudget = $state<LlmBudget>({ ...DEFAULT_LLM_BUDGET });
	introspectionApplyMode = $state<IntrospectionApplyMode>('review-and-approve');

	// Supervisor-controlled state
	market = $state<TeamMarketState>({ ...DEFAULT_MARKET_STATE });
	overrides = $state<Partial<Record<AgentId, AgentOverride>>>({});
	tradingPausedUntil = $state<number | null>(null);
	pauseReason = $state<string | null>(null);
	lossStreak = $state(0);

	// Team activity
	signals = $state<AgentSignal[]>([]);
	proposals = $state<TradeProposal[]>([]);
	filterLog = $state<FilterLogEntry[]>([]);
	spendLog = $state<SpendLogEntry[]>([]);
	decisions = $state<AgentDecision[]>([]);
	positionPlans = $state<PositionPlan[]>([]);
	reviews = $state<PositionReview[]>([]);
	introspections = $state<IntrospectionReport[]>([]);
	lastIntrospectionAt = $state<number | null>(null);
	playbooks = $state<AgentPlaybookVersion[]>([createInitialPlaybook()]);
	activePlaybookVersion = $state(1);
	legacyPlaybooks = $state<Array<{ version: number; createdAt: number; note: string; rules: Array<{ targetModule?: string; rule: string }> }> | undefined>(undefined);

	// Whale data (kept as an optional Hunter input)
	whales = $state<WhaleWallet[]>(structuredClone(DEFAULT_WHALES));
	whaleSignals = $state<WhaleSignal[]>([]);
	scraperState = $state<WhaleScraperState>({ ...DEFAULT_WHALE_SCRAPER_STATE });
	serverAutomation = $state<ServerAutomationState>({});

	lastHunterScanAt = $state<number | null>(null);
	lastResearcherTrendAt = $state<number | null>(null);
	lastResearcherNewsAt = $state<number | null>(null);
	lastAnalystScanAt = $state<number | null>(null);
	lastSupervisorMarketAt = $state<number | null>(null);

	// UI/async state
	openRouterConfigured = $state(false);
	modelsSource = $state<'live' | 'fallback'>('fallback');
	modelsUpdatedAt = $state<number | null>(null);
	modelsStale = $state(false);
	modelsRefreshing = $state(false);
	availableModels = $state<OpenRouterModelInfo[]>([...FALLBACK_OPENROUTER_MODELS]);
	nowMs = $state(Date.now());

	scraperRunning = $state(false);
	introspecting = $state(false);
	runningAgent = $state<AgentId | null>(null);
	busyDecisionId = $state<string | null>(null);
	busyPositionId = $state<string | null>(null);
	playbookSaving = $state(false);

	private hydrated = false;
	private readyForScheduling = false;
	private clockTimer: ReturnType<typeof setInterval> | null = null;
	private cloudSync: CloudStateSync | null = null;
	private uid = 'local';

	activePlaybook = $derived(
		this.playbooks.find((book) => book.version === this.activePlaybookVersion) ??
			this.playbooks[0] ??
			createInitialPlaybook()
	);

	activeRulesByAgent = $derived.by(() => {
		const map = {} as Record<AgentId, string[]>;
		for (const agentId of ALL_AGENT_IDS) {
			map[agentId] = this.activePlaybook.rules
				.filter((rule) => rule.targetAgent === agentId)
				.map((rule) => rule.rule);
		}
		return map;
	});

	todayLlmCostUsd = $derived.by(() => {
		const start = startOfWibDay(this.nowMs);
		return this.spendLog
			.filter((entry) => entry.at >= start && entry.at <= this.nowMs)
			.reduce((sum, entry) => sum + Math.max(0, Number(entry.costUsd) || 0), 0);
	});

	pendingApprovals = $derived(
		this.decisions.filter(
			(decision) =>
				decision.approval === 'pending' &&
				(!decision.expiresAt || decision.expiresAt > this.nowMs)
		)
	);

	tradingPausedNow = $derived(
		typeof this.tradingPausedUntil === 'number' && this.tradingPausedUntil > this.nowMs
	);

	whaleScraperNextAt = $derived(
		this.scraperState.lastRunAt ? this.scraperState.lastRunAt + WHALE_SCRAPER_INTERVAL_MS : null
	);

	/** Builds the persisted schema v2 state object from the reactive fields. */
	getState(): AgentStateV2 {
		return {
			schemaVersion: 2,
			teamEnabled: this.teamEnabled,
			executionMode: this.executionMode,
			agents: clone(this.agents),
			moduleConfigs: clone(this.moduleConfigs),
			routingPreset: this.routingPreset,
			schedules: { ...this.schedules },
			hunterThresholds: { ...this.hunterThresholds },
			hunterUseWhaleSignals: this.hunterUseWhaleSignals,
			llmBudget: { ...this.llmBudget },
			introspectionApplyMode: this.introspectionApplyMode,
			market: { ...this.market },
			overrides: clone(this.overrides),
			tradingPausedUntil: this.tradingPausedUntil,
			pauseReason: this.pauseReason,
			lossStreak: this.lossStreak,
			signals: clone(this.signals).slice(0, 100),
			proposals: clone(this.proposals).slice(0, 40),
			filterLog: clone(this.filterLog).slice(0, 80),
			spendLog: clone(this.spendLog).slice(0, 300),
			decisions: clone(this.decisions).slice(0, 100),
			positionPlans: clone(this.positionPlans),
			reviews: clone(this.reviews).slice(0, 60),
			introspections: clone(this.introspections).slice(0, 20),
			lastIntrospectionAt: this.lastIntrospectionAt,
			playbooks: clone(this.playbooks).slice(0, 20),
			activePlaybookVersion: this.activePlaybookVersion,
			...(this.legacyPlaybooks && this.legacyPlaybooks.length > 0
				? { legacyPlaybooks: clone(this.legacyPlaybooks).slice(0, 20) }
				: {}),
			whales: clone(this.whales).slice(0, WHALE_SCRAPER_WALLET_LIMIT),
			whaleSignals: clone(this.whaleSignals).slice(0, 30),
			scraperState: { ...this.scraperState },
			serverAutomation: clone(this.serverAutomation),
			lastHunterScanAt: this.lastHunterScanAt,
			lastResearcherTrendAt: this.lastResearcherTrendAt,
			lastResearcherNewsAt: this.lastResearcherNewsAt,
			lastAnalystScanAt: this.lastAnalystScanAt,
			lastSupervisorMarketAt: this.lastSupervisorMarketAt
		};
	}

	applyState(state: AgentStateV2): void {
		const plain = clone(state);
		this.teamEnabled = plain.teamEnabled;
		this.executionMode = plain.executionMode;
		this.agents = plain.agents;
		this.moduleConfigs = plain.moduleConfigs;
		this.routingPreset = plain.routingPreset;
		this.schedules = plain.schedules;
		this.hunterThresholds = plain.hunterThresholds;
		this.hunterUseWhaleSignals = plain.hunterUseWhaleSignals;
		this.llmBudget = plain.llmBudget;
		this.introspectionApplyMode = plain.introspectionApplyMode;
		this.market = plain.market;
		this.overrides = plain.overrides ?? {};
		this.tradingPausedUntil = plain.tradingPausedUntil;
		this.pauseReason = plain.pauseReason;
		this.lossStreak = plain.lossStreak;
		this.signals = plain.signals;
		this.proposals = plain.proposals;
		this.filterLog = plain.filterLog ?? [];
		this.spendLog = plain.spendLog ?? [];
		this.decisions = plain.decisions;
		this.positionPlans = plain.positionPlans;
		this.reviews = plain.reviews;
		this.introspections = plain.introspections;
		this.lastIntrospectionAt = plain.lastIntrospectionAt;
		this.playbooks = plain.playbooks;
		this.activePlaybookVersion = plain.activePlaybookVersion;
		this.legacyPlaybooks = plain.legacyPlaybooks;
		this.whales = plain.whales;
		this.whaleSignals = plain.whaleSignals;
		this.scraperState = plain.scraperState;
		this.serverAutomation = plain.serverAutomation ?? {};
		this.lastHunterScanAt = plain.lastHunterScanAt;
		this.lastResearcherTrendAt = plain.lastResearcherTrendAt;
		this.lastResearcherNewsAt = plain.lastResearcherNewsAt;
		this.lastAnalystScanAt = plain.lastAnalystScanAt;
		this.lastSupervisorMarketAt = plain.lastSupervisorMarketAt;
		this.resolveProposalTokens();
	}

	/** Applies a schema v2 state returned by a server endpoint (does not mark it dirty). */
	applyServerState(raw: Record<string, unknown>): void {
		const normalized = normalizeAgentStateV2(raw, Date.now());
		this.applyState(normalized);
		this.save({ skipCloud: true });
	}

	private applyServerSnapshot(body: {
		agentState?: Record<string, unknown>;
		tradingState?: Record<string, unknown>;
	}): void {
		if (body.agentState) this.applyServerState(body.agentState);
		if (body.tradingState) {
			store.applyRemoteSnapshot(body.tradingState);
		}
	}

	private resolveProposalTokens(): void {
		const mints = new Set<string>();
		for (const proposal of this.proposals) {
			if (proposal.status === 'pending' && proposal.mint) mints.add(proposal.mint);
		}
		for (const plan of this.positionPlans) if (plan.mint) mints.add(plan.mint);
		if (mints.size > 0) void store.resolveTokenMints([...mints]);
	}

	init() {
		if (this.hydrated || typeof window === 'undefined') return;
		this.hydrated = true;
		this.uid = authStore.user?.uid ?? 'local';
		this.loadFromStorage();
		this.cloudSync = new CloudStateSync({
			section: 'agent',
			namespace: this.uid,
			getPayload: () => this.getState() as unknown as Record<string, unknown>,
			applyPayload: (data) => this.applyRemoteState(data)
		});
		this.cloudSync.init();
		void this.bootstrapAfterCloud();
	}

	private storageKey(): string {
		return `${AGENT_STORAGE_KEY}:${this.uid}`;
	}

	private async bootstrapAfterCloud(): Promise<void> {
		await this.cloudSync?.whenReady();
		await this.fetchModels();
		this.readyForScheduling = true;
		this.ensureSchedulers();
		void this.fetchWhaleScraperStatus();
		this.resolveProposalTokens();
	}

	ensureSchedulers(): void {
		if (!this.hydrated || !this.readyForScheduling || typeof window === 'undefined') return;
		if (this.clockTimer) return;
		this.clockTimer = setInterval(() => {
			this.nowMs = Date.now();
		}, 1000);
		this.nowMs = Date.now();
	}

	stopSchedulers(): void {
		if (this.clockTimer) clearInterval(this.clockTimer);
		this.clockTimer = null;
	}

	async syncCloudNow(): Promise<void> {
		if (!this.hydrated && typeof window !== 'undefined') this.init();
		await this.cloudSync?.whenReady();
		await this.cloudSync?.flush();
	}

	private async flushBeforeServerCall(): Promise<void> {
		await this.syncCloudNow();
	}

	private save(options: { skipCloud?: boolean } = {}) {
		if (typeof window === 'undefined') return;
		try {
			localStorage.setItem(this.storageKey(), JSON.stringify(this.getState()));
		} catch {
			// Ignore quota errors
		}
		if (!options.skipCloud) this.cloudSync?.markLocalChange();
	}

	private applyRemoteState(data: Record<string, unknown>): boolean {
		const wasV2 = isAgentStateV2(data);
		const migrated = migrateAgentState(data, Date.now());
		this.applyState(migrated.state);
		this.save({ skipCloud: true });
		return !wasV2 && migrated.summary.fromVersion === 1;
	}

	private loadFromStorage() {
		try {
			const key = this.storageKey();
			let raw = localStorage.getItem(key);
			if (!raw) {
				const legacy = localStorage.getItem(AGENT_STORAGE_KEY);
				if (legacy) {
					raw = legacy;
					localStorage.setItem(key, legacy);
					localStorage.removeItem(AGENT_STORAGE_KEY);
				}
			}
			if (!raw) return;
			const parsed = JSON.parse(raw) as unknown;
			if (isAgentStateV2(parsed)) {
				this.applyState(normalizeAgentStateV2(parsed, Date.now()));
			} else {
				const migrated = migrateAgentState(parsed, Date.now());
				this.applyState(migrated.state);
				this.save({ skipCloud: true });
			}
		} catch {
			// Ignore corrupt localStorage
		}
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
				if (this.routingPreset !== 'custom') {
					this.moduleConfigs = buildRoutingPreset(this.routingPreset, this.availableModels);
					this.save({ skipCloud: true });
				}
			}
		} catch {
			// Keep the existing list.
		} finally {
			this.modelsRefreshing = false;
		}
	}

	/** Whether the user's switch and the Supervisor's overrides allow an agent to run right now. */
	isAgentEnabled(agentId: AgentId): boolean {
		if (!this.teamEnabled) return false;
		if (agentId === 'supervisor') return true;
		if (this.agents[agentId]?.enabled === false) return false;
		const override = this.overrides[agentId];
		if (override?.paused && (override.until === null || override.until > this.nowMs)) return false;
		return true;
	}

	overrideFor(agentId: AgentId): AgentOverride | null {
		const override = this.overrides[agentId];
		if (!override?.paused) return null;
		if (override.until !== null && override.until <= this.nowMs) return null;
		return override;
	}

	setTeamEnabled(enabled: boolean): void {
		this.teamEnabled = enabled;
		if (enabled) {
			// The user's switch is the upper bound: re-engaging clears Supervisor pauses.
			this.overrides = {};
		}
		this.save();
		store.addToast(
			enabled ? 'success' : 'info',
			enabled ? 'AI Trading Team ON' : 'AI Trading Team OFF',
			enabled
				? `Server automation is active in ${this.executionMode} mode. Paper trading only.`
				: 'All AI runs, scans and executions stop until you switch the team on again.'
		);
	}

	setExecutionMode(mode: AgentExecutionMode): void {
		this.executionMode = mode;
		this.save();
	}

	setAgentEnabled(agentId: AgentId, enabled: boolean): void {
		if (agentId === 'supervisor') return;
		this.agents = { ...this.agents, [agentId]: { enabled } };
		// Toggling an agent is the user's manual switch and clears a Supervisor pause on it.
		if (enabled && this.overrides[agentId]) {
			const next = { ...this.overrides };
			delete next[agentId];
			this.overrides = next;
		}
		this.save();
	}

	clearAgentPause(agentId: AgentId): void {
		if (!this.overrides[agentId]) return;
		const next = { ...this.overrides };
		delete next[agentId];
		this.overrides = next;
		this.save();
		store.addToast('info', 'Supervisor pause cleared', `${agentId} runs on its schedule again.`);
	}

	setIntrospectionApplyMode(mode: IntrospectionApplyMode): void {
		this.introspectionApplyMode = mode;
		this.save();
	}

	setHunterUseWhaleSignals(enabled: boolean): void {
		this.hunterUseWhaleSignals = enabled;
		this.save();
	}

	applyPreset(preset: Exclude<RoutingPreset, 'custom'>) {
		this.routingPreset = preset;
		this.moduleConfigs = buildRoutingPreset(preset, this.availableModels);
		this.save();
		store.addToast(
			'info',
			`Model preset: ${preset.toUpperCase()}`,
			`All six agents were updated from the latest catalog (${this.availableModels.length} models).`
		);
	}

	updateAgentModel(agentId: AgentId, patch: Partial<ModuleModelConfig>) {
		this.routingPreset = 'custom';
		this.moduleConfigs = {
			...this.moduleConfigs,
			[agentId]: { ...this.moduleConfigs[agentId], ...patch }
		};
		this.save();
	}

	setScheduleIntensity(intensity: DiscoveryIntensity): void {
		if (intensity === 'custom') {
			this.schedules = { ...this.schedules, intensity: 'custom' };
		} else {
			this.schedules = { intensity, ...SCHEDULE_PRESETS[intensity] };
		}
		this.save();
	}

	setScheduleField(
		field: 'hunterMinutes' | 'researcherTrendMinutes' | 'researcherNewsMinutes' | 'analystMinutes' | 'supervisorMarketMinutes',
		value: number
	): void {
		const minutes = Math.max(5, Math.min(1440, Math.round(Number(value) || DEFAULT_SCHEDULES[field])));
		this.schedules = { ...this.schedules, intensity: 'custom', [field]: minutes };
		this.save();
	}

	updateHunterThresholds(patch: Partial<HunterThresholds>): void {
		this.hunterThresholds = {
			minLiquidityUsd: Math.max(0, clamp(patch.minLiquidityUsd ?? this.hunterThresholds.minLiquidityUsd, 0, 1e12, this.hunterThresholds.minLiquidityUsd)),
			maxTop10HoldersPct: clamp(patch.maxTop10HoldersPct ?? this.hunterThresholds.maxTop10HoldersPct, 1, 100, this.hunterThresholds.maxTop10HoldersPct),
			maxDevWalletPct: clamp(patch.maxDevWalletPct ?? this.hunterThresholds.maxDevWalletPct, 1, 100, this.hunterThresholds.maxDevWalletPct),
			allowUnverified: patch.allowUnverified ?? this.hunterThresholds.allowUnverified,
			minWhaleTxUsd: Math.max(0, clamp(patch.minWhaleTxUsd ?? this.hunterThresholds.minWhaleTxUsd, 0, 1e12, this.hunterThresholds.minWhaleTxUsd)),
			maxCandidatesPerScan: Math.round(clamp(patch.maxCandidatesPerScan ?? this.hunterThresholds.maxCandidatesPerScan, 1, 20, this.hunterThresholds.maxCandidatesPerScan))
		};
		this.save();
	}

	updateLlmBudget(patch: Partial<LlmBudget>): void {
		this.llmBudget = {
			maxCostPerCallUsd: Math.max(0, clamp(patch.maxCostPerCallUsd ?? this.llmBudget.maxCostPerCallUsd, 0, 100, this.llmBudget.maxCostPerCallUsd)),
			maxDailyCostUsd: Math.max(0, clamp(patch.maxDailyCostUsd ?? this.llmBudget.maxDailyCostUsd, 0, 1000, this.llmBudget.maxDailyCostUsd))
		};
		this.save();
	}

	// -----------------------------------------------------------------------
	// Playbook, introspection and Coach
	// -----------------------------------------------------------------------

	async runIntrospection(): Promise<IntrospectionReport | null> {
		if (this.introspecting) return null;
		if (!this.agents.coach.enabled) {
			store.addToast('error', 'The Coach is off', 'Switch the Coach on in Settings to run an introspection.');
			return null;
		}
		this.introspecting = true;
		try {
			await this.flushBeforeServerCall();
			const res = await apiFetch('/api/agent/introspect', { method: 'POST' });
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				report?: IntrospectionReport;
				error?: string;
				code?: string;
				agentState?: Record<string, unknown>;
				tradingState?: Record<string, unknown>;
			};
			if (body.agentState || body.tradingState) this.applyServerSnapshot(body);
			if (!res.ok || !body.ok) {
				store.addToast(
					'error',
					body.code === 'AI_RUN_LIMIT' || body.code === 'AI_COST_LIMIT' || body.code === 'QUOTA'
						? 'Daily AI quota exhausted'
						: 'Introspection failed',
					body.error ?? 'The Coach did not return a report.'
				);
				return null;
			}
			this.applyServerSnapshot(body);
			store.addToast(
				'success',
				'Introspection complete',
				body.report?.status === 'approved'
					? `The Coach's revision was applied at once (Playbook v${this.activePlaybookVersion}).`
					: `The Coach proposed Playbook v${body.report?.proposedPlaybookVersion ?? this.activePlaybookVersion} for your approval.`
			);
			return body.report ?? null;
		} catch {
			store.addToast('error', 'Could not reach the introspection endpoint');
			return null;
		} finally {
			this.introspecting = false;
		}
	}

	private async playbookAction(body: Record<string, unknown>, successTitle: string, successDetail?: string): Promise<boolean> {
		if (this.playbookSaving) return false;
		this.playbookSaving = true;
		try {
			await this.flushBeforeServerCall();
			const res = await apiFetch('/api/agent/playbook', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body)
			});
			const data = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				agentState?: Record<string, unknown>;
				tradingState?: Record<string, unknown>;
				version?: number;
			};
			if (data.agentState || data.tradingState) this.applyServerSnapshot(data);
			if (!res.ok || !data.ok) {
				store.addToast('error', successTitle.replace(/^.*$/, 'Playbook update failed'), data.error ?? 'Try again.');
				return false;
			}
			store.addToast('success', successTitle, successDetail ?? `Active playbook: v${this.activePlaybookVersion}.`);
			return true;
		} catch {
			store.addToast('error', 'Could not reach the playbook endpoint');
			return false;
		} finally {
			this.playbookSaving = false;
		}
	}

	async savePlaybookRules(rules: AgentPlaybookRule[], note?: string): Promise<boolean> {
		return this.playbookAction(
			{ action: 'save', rules, note: note ?? 'Manual playbook edit' },
			'Playbook saved',
			`A new version (v${this.activePlaybookVersion}) is active.`
		);
	}

	async approveIntrospection(reportId: string): Promise<boolean> {
		return this.playbookAction(
			{ action: 'approve', reportId },
			'Playbook revision approved',
			`The revision is active as Playbook v${this.activePlaybookVersion}.`
		);
	}

	async rejectIntrospection(reportId: string): Promise<boolean> {
		return this.playbookAction({ action: 'reject', reportId }, 'Revision rejected', 'The active playbook is unchanged.');
	}

	async rollbackPlaybook(version: number): Promise<boolean> {
		return this.playbookAction(
			{ action: 'rollback', version },
			`Rolled back to Playbook v${version}`,
			'That version of the rules is active again.'
		);
	}

	// -----------------------------------------------------------------------
	// Server team commands
	// -----------------------------------------------------------------------

	async runAgentNow(agent: AgentId, symbol?: string): Promise<boolean> {
		if (this.runningAgent) return false;
		if (agent === 'coach') return Boolean(await this.runIntrospection());
		this.runningAgent = agent;
		try {
			await this.flushBeforeServerCall();
			const res = await apiFetch('/api/agent/run', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ agent, ...(symbol ? { symbol } : {}) })
			});
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				code?: string;
				actions?: string[];
				errors?: string[];
				stopped?: boolean;
				stopReason?: string;
				agentState?: Record<string, unknown>;
				tradingState?: Record<string, unknown>;
			};
			if (body.agentState || body.tradingState) this.applyServerSnapshot(body);
			if (!res.ok || body.ok === false) {
				store.addToast('error', `Run ${agent} failed`, body.error ?? 'Try again later.');
				return false;
			}
			const actionSummary = (body.actions ?? []).slice(-3).join(' • ');
			store.addToast(
				body.stopped ? 'info' : 'success',
				`${agent[0].toUpperCase()}${agent.slice(1)} ran`,
				body.stopped
					? body.stopReason ?? 'The run stopped early to respect the quota or time budget.'
					: actionSummary || 'The scheduler will pick up the result.'
			);
			return true;
		} catch {
			store.addToast('error', 'Could not reach the agent run endpoint');
			return false;
		} finally {
			this.runningAgent = null;
		}
	}

	async approveDecision(decisionId: string): Promise<boolean> {
		return this.decisionAction(decisionId, 'approve');
	}

	async rejectDecision(decisionId: string): Promise<boolean> {
		return this.decisionAction(decisionId, 'reject');
	}

	private async decisionAction(decisionId: string, action: 'approve' | 'reject'): Promise<boolean> {
		if (this.busyDecisionId) return false;
		this.busyDecisionId = decisionId;
		try {
			await this.flushBeforeServerCall();
			const res = await apiFetch(`/api/agent/decisions/${encodeURIComponent(decisionId)}/${action}`, {
				method: 'POST'
			});
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				code?: string;
				decision?: AgentDecision;
				agentState?: Record<string, unknown>;
				tradingState?: Record<string, unknown>;
			};
			if (body.agentState || body.tradingState) this.applyServerSnapshot(body);
			if (!res.ok || body.ok === false) {
				store.addToast(
					'error',
					body.code === 'APPROVAL_EXPIRED' ? 'Approval expired' : `Could not ${action} the decision`,
					body.error ?? 'Try again.'
				);
				return false;
			}
			store.addToast(
				'success',
				action === 'approve' ? 'Decision approved and executed' : 'Decision rejected',
				body.decision
					? `${body.decision.action} ${body.decision.symbol}`
					: 'The decision record was updated.'
			);
			return true;
		} catch {
			store.addToast('error', 'Could not reach the decision endpoint');
			return false;
		} finally {
			this.busyDecisionId = null;
		}
	}

	async toggleTeamWatch(positionId: string, enabled: boolean): Promise<boolean> {
		if (this.busyPositionId) return false;
		this.busyPositionId = positionId;
		try {
			await store.syncCloudNow();
			await this.flushBeforeServerCall();
			const res = await apiFetch(`/api/agent/positions/${encodeURIComponent(positionId)}/watch`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ enabled })
			});
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				plan?: PositionPlan | null;
				agentState?: Record<string, unknown>;
				tradingState?: Record<string, unknown>;
			};
			if (body.agentState || body.tradingState) this.applyServerSnapshot(body);
			if (!res.ok || body.ok === false) {
				store.addToast('error', 'Could not change the team watch', body.error ?? 'Try again.');
				return false;
			}
			store.addToast(
				'success',
				enabled ? 'The team now watches this position' : 'Team watch turned off',
				enabled
					? 'Analyst take-profit steps and the Advocate virtual stop-loss are created on the next scheduler tick.'
					: 'The position plan was removed.'
			);
			return true;
		} catch {
			store.addToast('error', 'Could not reach the team watch endpoint');
			return false;
		} finally {
			this.busyPositionId = null;
		}
	}

	async askTeamAboutClose(positionId: string): Promise<boolean> {
		if (this.busyPositionId) return false;
		this.busyPositionId = positionId;
		try {
			await store.syncCloudNow();
			await this.flushBeforeServerCall();
			const res = await apiFetch(`/api/agent/positions/${encodeURIComponent(positionId)}/review`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({})
			});
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				comments?: Array<{ agent: string; comment: string }>;
				agentState?: Record<string, unknown>;
				tradingState?: Record<string, unknown>;
			};
			if (body.agentState || body.tradingState) this.applyServerSnapshot(body);
			if (!res.ok || body.ok === false) {
				store.addToast(
					body.error && /quota|budget/i.test(body.error) ? 'error' : 'error',
					'Ask the AI team failed',
					body.error ?? 'Try again later.'
				);
				return false;
			}
			store.addToast(
				'success',
				'AI team comments saved',
				body.comments?.length
					? `${body.comments.length} comment${body.comments.length === 1 ? '' : 's'} stored next to your rating.`
					: 'The comments are stored on the position.'
			);
			return true;
		} catch {
			store.addToast('error', 'Could not reach the position review endpoint');
			return false;
		} finally {
			this.busyPositionId = null;
		}
	}

	async reviewOpenPosition(positionId: string, trigger: PositionReview['trigger'] = 'manual-close', note?: string): Promise<boolean> {
		if (this.busyPositionId) return false;
		this.busyPositionId = positionId;
		try {
			await store.syncCloudNow();
			await this.flushBeforeServerCall();
			const res = await apiFetch(`/api/agent/positions/${encodeURIComponent(positionId)}/review`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ trigger, ...(note ? { note } : {}) })
			});
			const body = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				error?: string;
				decision?: AgentDecision | null;
				agentState?: Record<string, unknown>;
				tradingState?: Record<string, unknown>;
			};
			if (body.agentState || body.tradingState) this.applyServerSnapshot(body);
			if (!res.ok || body.ok === false) {
				store.addToast('error', 'Position review did not finish', body.error ?? 'Try again later.');
				return false;
			}
			store.addToast(
				'success',
				'Position reviewed',
				body.decision ? `${body.decision.action} (${body.decision.confidence}/100)` : 'The review decision was recorded.'
			);
			return true;
		} catch {
			store.addToast('error', 'Could not reach the position review endpoint');
			return false;
		} finally {
			this.busyPositionId = null;
		}
	}

	// -----------------------------------------------------------------------
	// Whale input helpers (kept; off by default)
	// -----------------------------------------------------------------------

	async fetchWhaleScraperStatus(): Promise<void> {
		try {
			const res = await apiFetch('/api/agent/whale-scraper');
			if (!res.ok) return;
			const data = (await res.json()) as { webhook?: { available?: boolean } };
			const available = Boolean(data.webhook?.available);
			if (this.scraperState.webhookAvailable !== available) {
				this.scraperState = {
					...this.scraperState,
					webhookAvailable: available,
					...(available ? {} : { webhookRegistered: false, webhookId: null })
				};
				this.save();
			}
		} catch {
			// Whale webhook status is optional.
		}
	}

	async runWhaleScraper(options: { manual?: boolean } = {}): Promise<boolean> {
		if (this.scraperRunning) return false;
		this.scraperRunning = true;
		this.scraperState = { ...this.scraperState, lastRunStatus: 'running', lastRunError: null };
		if (options.manual) {
			store.addToast('info', 'Whale Scrapper running', `Refreshing the top ${WHALE_SCRAPER_WALLET_LIMIT} wallets...`);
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
				this.scraperState = { ...this.scraperState, lastRunStatus: 'error', lastRunError: err.error };
				this.save();
				store.addToast('error', 'The Whale Scrapper failed to run', err.error);
				return false;
			}
			const data = (await res.json()) as {
				whales: WhaleWallet[];
				source: 'live' | 'simulated';
				updatedAt: number;
				positionsUpdated: number;
				webhook?: { available: boolean; registered: boolean; webhookId: string | null; error: string | null };
			};
			if (!Array.isArray(data.whales) || data.whales.length === 0) throw new Error('The scraper returned an empty wallet list.');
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
					? (this.scraperState.webhookRegisteredAt ?? Date.now())
					: this.scraperState.webhookRegisteredAt,
				webhookError: data.webhook?.error ?? null
			};
			this.save();
			store.addToast(
				'success',
				`Whale Scrapper: ${data.positionsUpdated} wallet positions updated`,
				`${data.source === 'live' ? 'Live data' : 'Simulation mode'} • top ${this.whales.length} wallets`
			);
			return true;
		} catch (error) {
			const message = error instanceof Error ? error.message : 'The Whale Scrapper failed to run.';
			this.scraperState = { ...this.scraperState, lastRunStatus: 'error', lastRunError: message };
			this.save();
			store.addToast('error', 'The Whale Scrapper failed to run', message);
			return false;
		} finally {
			this.scraperRunning = false;
		}
	}

	addWhale(address: string, label: string) {
		const clean = address.trim();
		if (clean.length < 32) {
			store.addToast('error', 'Invalid whale address', 'Enter a base58 Solana address (32–44 characters).');
			return false;
		}
		if (this.whales.some((wallet) => wallet.address === clean)) {
			store.addToast('error', 'Wallet is already on the watchlist');
			return false;
		}
		if (this.whales.length >= WHALE_SCRAPER_WALLET_LIMIT) {
			store.addToast('error', `The Whale Scrapper list already holds ${WHALE_SCRAPER_WALLET_LIMIT} top wallets`);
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
		this.whales = this.whales.map((wallet) =>
			wallet.address === address ? { ...wallet, active: !wallet.active } : wallet
		);
		this.save();
	}

	removeWhale(address: string) {
		this.whales = this.whales.filter((wallet) => wallet.address !== address);
		this.save();
	}

	/**
	 * Account reset: stops the team, restores the initial playbook, removes every older
	 * playbook version and introspection report and clears team activity. Settings, models,
	 * schedules, the LLM budget and whale lists are kept.
	 */
	resetForAccountReset(): void {
		this.applyState(resetAgentStateForAccountReset(this.getState(), Date.now()));
		this.save();
	}

	/** Formats helpers used by components. */
	formatPrice(value: number): string {
		return formatPrice(value);
	}

	formatUsdc(value: number): string {
		return formatUsdc(value);
	}

	get todayLabel(): string {
		return todayWibDate(this.nowMs);
	}
}

export const agentStore = new AgentStore();
