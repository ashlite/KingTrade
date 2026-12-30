import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActivePlaybook } from '#lib/agent/defaults.ts';
import { checkAiQuota, getAuthContext } from '#lib/server/auth.ts';
import { runIntrospection } from '#lib/server/agents/coach.ts';
import { createQuotaController, markServerAutomation, saveTeamUser, loadTeamUser } from '#lib/server/teamService.ts';

export const GET: RequestHandler = async ({ locals, fetch }) => {
	const auth = getAuthContext(locals);
	const loaded = await loadTeamUser(auth.uid, fetch, Date.now(), { allowEmpty: true });
	return json(
		{
			introspections: loaded.agent.introspections,
			lastIntrospectionAt: loaded.agent.lastIntrospectionAt,
			applyMode: loaded.agent.introspectionApplyMode,
			playbooks: loaded.agent.playbooks,
			activePlaybookVersion: loaded.agent.activePlaybookVersion,
			activePlaybook: getActivePlaybook(loaded.agent),
			coachEnabled: loaded.agent.teamEnabled && loaded.agent.agents.coach.enabled,
			agentState: loaded.agent
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};

export const POST: RequestHandler = async ({ locals, fetch }) => {
	const auth = getAuthContext(locals);
	const quotaCheck = checkAiQuota(auth);
	if (!quotaCheck.ok) {
		return json({ error: quotaCheck.error, code: quotaCheck.code }, { status: quotaCheck.status });
	}
	const now = Date.now();
	const loaded = await loadTeamUser(auth.uid, fetch, now, { allowEmpty: true });
	if (!loaded.exists) {
		return json({ error: 'The account state was not found.', code: 'STATE_NOT_FOUND' }, { status: 404 });
	}
	if (!loaded.agent.teamEnabled) {
		return json({ error: 'Switch the AI Trading Team on before running an introspection.', code: 'TEAM_DISABLED' }, { status: 409 });
	}
	if (!loaded.agent.agents.coach.enabled) {
		return json({ error: 'The Coach is switched off. Switch it on in Settings to run an introspection.', code: 'COACH_OFF' }, { status: 409 });
	}
	const quota = createQuotaController(auth);
	const result = await runIntrospection({
		state: loaded.agent,
		trading: loaded.trading,
		now,
		hasQuota: quota.hasQuota,
		onUsage: quota.onUsage
	});
	if (result.ok) {
		markServerAutomation(result.state, {
			lastRunAt: now,
			lastAction: `introspection:${result.report?.id ?? ''}`,
			lastError: null
		});
	} else {
		markServerAutomation(result.state, {
			lastRunAt: now,
			lastAction: 'introspection-failed',
			lastError: result.error ?? 'The introspection failed.'
		});
	}
	await saveTeamUser(
		auth.uid,
		{ agent: result.state, trading: loaded.trading, agentDirty: true, tradingDirty: false },
		{ saveAgent: true, saveTrading: false }
	);
	if (!result.ok) {
		const status = result.code === 'QUOTA' || result.code === 'BUDGET' ? 429 : result.code === 'NO_RESULT' ? 422 : 502;
		return json(
			{
				ok: false,
				error: result.error ?? 'The introspection failed.',
				code: result.code ?? 'INTROSPECTION_FAILED',
				agentState: result.state,
				tradingState: loaded.trading
			},
			{ status }
		);
	}
	return json(
		{
			ok: true,
			report: result.report,
			agentState: result.state,
			tradingState: loaded.trading
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
