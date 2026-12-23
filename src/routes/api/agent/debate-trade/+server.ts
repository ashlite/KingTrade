import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getAuthContext } from '#lib/server/auth.ts';
import { runDebateTradeTask, type DebateTradeInput } from '#lib/server/agentTasks.ts';

export const POST: RequestHandler = async ({ request, fetch, locals }) => {
	const body = (await request.json().catch(() => ({}))) as DebateTradeInput;
	const auth = getAuthContext(locals);
	const result = await runDebateTradeTask(auth, body, fetch);
	if (!result.ok) {
		return json({ error: result.error, code: result.code }, { status: result.status });
	}
	return json(result.data);
};
