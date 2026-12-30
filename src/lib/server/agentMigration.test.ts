import { describe, expect, test } from 'bun:test';
import { ALL_AGENT_IDS, ROUTING_PRESETS, getActivePlaybook } from '#lib/agent/defaults.ts';
import { INITIAL_PLAYBOOK_VERSION } from '#lib/agent/initialPlaybook.ts';
import { migrateAgentState, resetAgentStateForAccountReset } from '#lib/agent/migrate.ts';
import { createDefaultAgentState } from '#lib/agent/defaults.ts';
import { NOW } from './testHelpers.ts';

function legacyAgentFixture() {
	return {
		schemaVersion: 1,
		autoTraderEnabled: true,
		routingPreset: 'seimbang',
		moduleConfigs: {
			trading_chair: { model: 'custom/chair', fallback: 'custom/chair-fb', temperature: 0.25, maxTokens: 1500 },
			technical_analyst: { model: 'custom/analyst', fallback: 'custom/analyst-fb', temperature: 0.15, maxTokens: 1600 },
			weekly_retrospective: { model: 'custom/coach', fallback: 'custom/coach-fb', temperature: 0.1, maxTokens: 3000 },
			opportunity_scanner: { model: 'custom/scanner', fallback: 'x', temperature: 0.3, maxTokens: 900 }
		},
		automation: {
			discoveryIntensity: 'high',
			scanIntervalMinutes: 12,
			executionMode: 'auto-paper',
			weeklyReviewDay: 'Sunday',
			weeklyReviewHourWib: 21,
			weeklyApplyMode: 'auto-apply-bounded',
			weeklyReviewEnabled: true,
			minWhaleTxUsd: 8000,
			whaleScraperEnabled: true
		},
		guardrails: {
			minConfidence: 82,
			maxPositionPct: 12,
			maxConcurrentPositions: 4,
			maxDailyLossPct: 7,
			maxSlippagePct: 2,
			whaleAntiChasePct: 8,
			cooldownSeconds: 300,
			maxCostPerRunUsd: 0.2,
			maxDailyCostUsd: 5
		},
		weeklyReviews: [
			{
				reviewId: 'legacy-rev-1',
				createdAt: 1_000,
				summary: { realizedPnlUsd: 123.45, winRatePct: 55 },
				agentCalibration: [{ module: 'technical_analyst', label: 'Technical Analyst', note: 'Good entries.' }],
				playbookUpdates: [{ targetModule: 'trading_chair', rule: 'Old playbook rule.' }],
				proposedPlaybookVersion: 3,
				status: 'approved',
				modelUsed: 'model-x',
				source: 'live'
			}
		],
		lastWeeklyReviewAt: 123_456,
		playbooks: [
			{ version: 2, createdAt: 20, note: 'Legacy v2', rules: [{ targetModule: 'trading_chair', rule: 'Legacy rule.' }] },
			{ version: 1, createdAt: 10, note: 'Legacy v1', rules: [{ targetModule: 'debate_bear', rule: 'Be cautious.' }] }
		],
		activePlaybookVersion: 2,
		whales: [
			{
				address: 'WhaleAddress111111111111111111111111111111111',
				label: 'Kept whale',
				winRatePct: 66,
				avgTradeUsd: 50_000,
				active: true,
				addedAt: 500
			}
		],
		whaleSignals: [
			{
				id: 'ws-1',
				walletAddress: 'WhaleAddress111111111111111111111111111111111',
				walletLabel: 'Kept whale',
				walletWinRatePct: 66,
				symbol: 'SOL',
				side: 'buy',
				usdValue: 60_000,
				entryPrice: 150,
				timestamp: 600,
				status: 'new'
			}
		],
		scraperState: { lastRunAt: 700, lastRunStatus: 'success' },
		serverAutomation: { lastRunAt: 800, lastAction: 'old-action' },
		opportunities: [{ id: 'opp-1' }],
		debateRuns: [{ runId: 'deb-1' }],
		lastDiscoveryAt: 999
	};
}

describe('agent state migration v1 -> v2', () => {
	test('migrates the legacy ten-module state per the section 7.2 table', () => {
		const { state, summary } = migrateAgentState(legacyAgentFixture(), NOW);
		expect(summary.fromVersion).toBe(1);
		expect(summary.migrated).toBe(true);
		expect(summary.archivedPlaybooks).toBe(2);
		expect(summary.legacyReviews).toBe(1);

		// The team is switched off and the user must switch it on after reviewing settings.
		expect(state.schemaVersion).toBe(2);
		expect(state.teamEnabled).toBe(false);
		expect(state.executionMode).toBe('auto-paper');

		// Inherited model configs.
		expect(state.moduleConfigs.supervisor.model).toBe('custom/chair');
		expect(state.moduleConfigs.supervisor.fallback).toBe('custom/chair-fb');
		expect(state.moduleConfigs.analyst.model).toBe('custom/analyst');
		expect(state.moduleConfigs.coach.model).toBe('custom/coach');
		expect(state.moduleConfigs.hunter.model).toBe(ROUTING_PRESETS.balanced.hunter.model);
		expect(Object.keys(state.moduleConfigs).sort()).toEqual([...ALL_AGENT_IDS].sort());

		// Guardrail values become matching rules in the initial playbook (version 1).
		expect(state.activePlaybookVersion).toBe(INITIAL_PLAYBOOK_VERSION);
		expect(state.playbooks).toHaveLength(1);
		const rulesText = getActivePlaybook(state).rules.map((rule) => rule.rule).join('\n');
		expect(rulesText).toContain('confidence is at least 82');
		expect(rulesText).toContain('at most 12% of equity in an established token and at most 3% in a new token');
		expect(rulesText).toContain('Hold at most 4 positions');
		expect(rulesText).toContain("day's loss reaches 7%");
		expect(rulesText).toContain('more than 2% slippage');
		expect(state.llmBudget).toEqual({ maxCostPerCallUsd: 0.2, maxDailyCostUsd: 5 });

		// Old playbooks are archived read-only; old reviews become legacy introspections.
		expect(state.legacyPlaybooks).toHaveLength(2);
		expect(state.legacyPlaybooks?.[0]?.rules[0]?.rule).toBe('Legacy rule.');
		expect(state.introspections).toHaveLength(1);
		expect(state.introspections[0]?.legacy).toBe(true);
		expect(state.introspections[0]?.summary.realizedPnlUsd).toBe(123.45);
		expect(state.introspections[0]?.agentCalibration[0]?.agent).toBe('analyst');
		expect(state.introspections[0]?.playbookUpdates[0]?.targetAgent).toBe('supervisor');
		expect(state.lastIntrospectionAt).toBe(123_456);

		// Schedules, apply mode, whale lists and Hunter thresholds.
		expect(state.schedules.intensity).toBe('high');
		expect(state.schedules.hunterMinutes).toBe(12);
		expect(state.schedules.researcherNewsMinutes).toBe(10);
		expect(state.introspectionApplyMode).toBe('auto-apply');
		expect(state.hunterUseWhaleSignals).toBe(false);
		expect(state.hunterThresholds.minWhaleTxUsd).toBe(8000);
		expect(state.whales).toHaveLength(1);
		expect(state.whales[0]?.label).toBe('Kept whale');
		expect(state.whaleSignals).toHaveLength(1);
		expect(state.scraperState.lastRunAt).toBe(700);
		expect(state.serverAutomation.lastRunAt).toBe(800);
		expect(state.lastHunterScanAt).toBe(999);
		expect('opportunities' in state).toBe(false);
		expect('debateRuns' in state).toBe(false);
		expect('weeklyReviews' in state).toBe(false);
		expect('guardrails' in state).toBe(false);
	});

	test('is idempotent for schema v2 state and returns defaults for empty state', () => {
		const first = migrateAgentState(legacyAgentFixture(), NOW).state;
		const second = migrateAgentState(first, NOW);
		expect(second.summary.migrated).toBe(false);
		expect(second.summary.fromVersion).toBe(2);
		expect(second.state.teamEnabled).toBe(false);
		expect(second.state.playbooks).toHaveLength(1);
		expect(second.state.whales).toHaveLength(1);

		const empty = migrateAgentState(null, NOW);
		expect(empty.summary.fromVersion).toBeNull();
		expect(empty.state.teamEnabled).toBe(false);
		expect(empty.state.playbooks[0]?.version).toBe(1);
	});

	test('reset restores the initial playbook, removes old versions and introspections, and keeps settings', () => {
		const base = createDefaultAgentState(NOW);
		base.teamEnabled = true;
		base.agents.hunter.enabled = false;
		base.executionMode = 'semi-auto';
		base.llmBudget = { maxCostPerCallUsd: 0.3, maxDailyCostUsd: 4 };
		base.schedules.hunterMinutes = 45;
		base.hunterUseWhaleSignals = true;
		base.playbooks.push({ version: 2, createdAt: NOW, note: 'v2', rules: [{ targetAgent: 'supervisor', rule: 'Rule v2' }] });
		base.activePlaybookVersion = 2;
		base.legacyPlaybooks = [{ version: 9, createdAt: 1, note: 'old', rules: [] }];
		base.introspections = [
			{
				id: 'intro-1',
				createdAt: NOW,
				from: 0,
				to: NOW,
				summary: { positionsReviewed: 1, ratedPositions: 1, averageRating: 4, realizedPnlUsd: 10, winRatePct: 100 },
				byOrigin: [],
				agentCalibration: [],
				ratingInsights: [],
				playbookUpdates: [],
				proposedPlaybookVersion: 2,
				status: 'approved',
				model: 'm',
				source: 'live'
			}
		];
		base.lastIntrospectionAt = NOW;
		base.decisions = [
			{
				id: 'd1',
				symbol: 'AAA',
				kind: 'entry',
				action: 'BUY',
				confidence: 80,
				reasoning: 'x',
				inputs: [],
				validation: { ok: true, reasons: [] },
				approval: 'not-needed',
				executionStatus: 'executed',
				playbookVersion: 2,
				usage: { calls: 1, estimatedCostUsd: 0.01 },
				source: 'simulated',
				createdAt: NOW
			}
		];
		base.signals = [
			{
				id: 's1',
				agent: 'hunter',
				symbol: 'AAA',
				kind: 'hunter',
				summary: 'x',
				verdict: 'signal',
				payload: {},
				model: 'simulation',
				source: 'simulated',
				createdAt: NOW
			}
		];
		base.proposals = [
			{
				id: 'p1',
				mint: 'M',
				symbol: 'AAA',
				name: 'A',
				origin: 'hunter',
				stage: 'researcher',
				status: 'pending',
				signalIds: [],
				createdAt: NOW,
				updatedAt: NOW
			}
		];
		base.reviews = [{ id: 'r1', positionId: 'pos1', symbol: 'AAA', trigger: 'take-profit', participants: [], createdAt: NOW }];
		base.positionPlans = [];
		base.lastHunterScanAt = NOW;
		base.lastSupervisorMarketAt = NOW;

		const reset = resetAgentStateForAccountReset(base, NOW + 1000);
		expect(reset.teamEnabled).toBe(false);
		expect(reset.playbooks).toHaveLength(1);
		expect(reset.playbooks[0]?.version).toBe(1);
		expect(reset.activePlaybookVersion).toBe(1);
		expect(reset.playbooks[0]?.rules.some((rule) => rule.rule === 'Rule v2')).toBe(false);
		expect(reset.introspections).toEqual([]);
		expect(reset.lastIntrospectionAt).toBeNull();
		expect(reset.legacyPlaybooks).toBeUndefined();
		expect(reset.signals).toEqual([]);
		expect(reset.proposals).toEqual([]);
		expect(reset.decisions).toEqual([]);
		expect(reset.reviews).toEqual([]);
		expect(reset.positionPlans).toEqual([]);
		expect(reset.lastHunterScanAt).toBeNull();
		expect(reset.lastSupervisorMarketAt).toBeNull();
		// Kept settings and whale input data.
		expect(reset.agents.hunter.enabled).toBe(false);
		expect(reset.executionMode).toBe('semi-auto');
		expect(reset.llmBudget).toEqual({ maxCostPerCallUsd: 0.3, maxDailyCostUsd: 4 });
		expect(reset.schedules.hunterMinutes).toBe(45);
		expect(reset.hunterUseWhaleSignals).toBe(true);
		expect(reset.whales.length).toBeGreaterThan(0);
	});
});
