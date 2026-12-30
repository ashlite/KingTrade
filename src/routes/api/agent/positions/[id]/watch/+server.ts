import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getAuthContext } from '#lib/server/auth.ts';
import { removePlanForPosition } from '#lib/server/positionPlans.ts';
import { markServerAutomation, saveTeamUser, loadTeamUser } from '#lib/server/teamService.ts';
import { setTeamWatch } from '#lib/trading/engine.ts';

export const POST: RequestHandler = async ({ params, request, locals, fetch }) => {
	const auth = getAuthContext(locals);
	const body = (await request.json().catch(() => ({}))) as { enabled?: unknown };
	if (typeof body.enabled !== 'boolean') {
		return json({ error: 'The "enabled" field must be true or false.', code: 'INVALID_WATCH' }, { status: 400 });
	}
	const now = Date.now();
	const loaded = await loadTeamUser(auth.uid, fetch, now, { allowEmpty: true });
	if (!loaded.exists) {
		return json({ error: 'The account state was not found.', code: 'STATE_NOT_FOUND' }, { status: 404 });
	}
	const position = loaded.trading.positions.find((item) => item.id === params.id);
	if (!position) {
		return json({ error: 'The position was not found.', code: 'POSITION_NOT_FOUND' }, { status: 404 });
	}
	if (position.status !== 'open') {
		return json({ error: 'Only an open position can be watched by the team.', code: 'POSITION_NOT_OPEN' }, { status: 409 });
	}
	if (body.enabled === false && position.openedBy === 'agent') {
		return json(
			{ error: 'Positions opened by the team are always watched by the team.', code: 'TEAM_POSITION_WATCHED' },
			{ status: 409 }
		);
	}
	const result = setTeamWatch(loaded.trading, position.id, body.enabled);
	if (!result.ok) {
		return json({ error: result.message, code: result.code }, { status: 400 });
	}
	let agentDirty = false;
	if (!body.enabled) {
		agentDirty = removePlanForPosition(loaded.agent, position.id);
	}
	if (agentDirty) {
		markServerAutomation(loaded.agent, {
			lastRunAt: now,
			lastAction: `watch-off:${position.symbol}`
		});
	}
	await saveTeamUser(
		auth.uid,
		{ agent: loaded.agent, trading: result.state, agentDirty, tradingDirty: true },
		{ saveAgent: agentDirty, saveTrading: true }
	);
	return json(
		{
			ok: true,
			position: result.position,
			plan: loaded.agent.positionPlans.find((plan) => plan.positionId === position.id) ?? null,
			agentState: loaded.agent,
			tradingState: result.state
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
