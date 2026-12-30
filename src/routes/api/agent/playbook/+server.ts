import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ALL_AGENT_IDS, getActivePlaybook } from '#lib/agent/defaults.ts';
import type { AgentId } from '#lib/agent/types.ts';
import { getAuthContext } from '#lib/server/auth.ts';
import {
	approveIntrospectionReport,
	rejectIntrospectionReport,
	rollbackPlaybook,
	savePlaybookEdits
} from '#lib/server/agents/coach.ts';
import { markServerAutomation, saveTeamUser, loadTeamUser } from '#lib/server/teamService.ts';

export const GET: RequestHandler = async ({ locals, fetch }) => {
	const auth = getAuthContext(locals);
	const loaded = await loadTeamUser(auth.uid, fetch, Date.now(), { allowEmpty: true });
	return json(
		{
			playbooks: loaded.agent.playbooks,
			activePlaybookVersion: loaded.agent.activePlaybookVersion,
			activePlaybook: getActivePlaybook(loaded.agent),
			introspections: loaded.agent.introspections,
			lastIntrospectionAt: loaded.agent.lastIntrospectionAt,
			agentState: loaded.agent
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};

function parseUpdates(raw: unknown): Array<{ targetAgent: AgentId; rule: string }> | null {
	if (!Array.isArray(raw)) return null;
	const updates: Array<{ targetAgent: AgentId; rule: string }> = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== 'object') return null;
		const source = entry as { targetAgent?: unknown; rule?: unknown };
		if (!ALL_AGENT_IDS.includes(source.targetAgent as AgentId)) return null;
		if (typeof source.rule !== 'string' || !source.rule.trim()) return null;
		updates.push({ targetAgent: source.targetAgent as AgentId, rule: source.rule.trim().slice(0, 400) });
	}
	return updates;
}

export const POST: RequestHandler = async ({ request, locals, fetch }) => {
	const auth = getAuthContext(locals);
	const body = (await request.json().catch(() => ({}))) as {
		action?: unknown;
		reportId?: unknown;
		version?: unknown;
		rules?: unknown;
		note?: unknown;
	};
	const action = String(body.action ?? '');
	const now = Date.now();
	const loaded = await loadTeamUser(auth.uid, fetch, now, { allowEmpty: true });
	if (!loaded.exists) {
		return json({ error: 'The account state was not found.', code: 'STATE_NOT_FOUND' }, { status: 404 });
	}
	const state = loaded.agent;
	let result: { ok: boolean; error?: string; version?: number } = { ok: false, error: 'Unknown playbook action.' };
	let status = 400;
	if (action === 'approve') {
		const reportId = typeof body.reportId === 'string' ? body.reportId : '';
		result = approveIntrospectionReport(state, reportId, now);
		status = result.ok ? 200 : 409;
	} else if (action === 'reject') {
		const reportId = typeof body.reportId === 'string' ? body.reportId : '';
		result = rejectIntrospectionReport(state, reportId);
		status = result.ok ? 200 : 409;
	} else if (action === 'rollback') {
		const version = Number(body.version);
		result = rollbackPlaybook(state, version);
		status = result.ok ? 200 : 404;
	} else if (action === 'save') {
		const updates = parseUpdates(body.rules);
		if (!updates) {
			return json({ error: 'Provide rules as [{ targetAgent, rule }] with valid agents.', code: 'INVALID_RULES' }, { status: 400 });
		}
		const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : 'Manual playbook edit';
		result = savePlaybookEdits(state, updates, note, now);
		status = result.ok ? 200 : 400;
	}
	if (!result.ok) {
		return json(
			{ ok: false, error: result.error ?? 'The playbook action failed.', code: 'PLAYBOOK_ACTION_FAILED', agentState: state },
			{ status }
		);
	}
	markServerAutomation(state, {
		lastRunAt: now,
		lastAction: `playbook:${action}${result.version ? `:v${result.version}` : ''}`,
		lastError: null
	});
	await saveTeamUser(
		auth.uid,
		{ agent: state, trading: loaded.trading, agentDirty: true, tradingDirty: false },
		{ saveAgent: true, saveTrading: false }
	);
	return json(
		{
			ok: true,
			version: result.version,
			activePlaybookVersion: state.activePlaybookVersion,
			activePlaybook: getActivePlaybook(state),
			playbooks: state.playbooks,
			introspections: state.introspections,
			agentState: state,
			tradingState: loaded.trading
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
