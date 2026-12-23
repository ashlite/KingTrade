import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getAuthContext } from '#lib/server/auth.ts';
import { runOpportunityScanTask, type OpportunityScanInput } from '#lib/server/agentTasks.ts';

export const POST: RequestHandler = async ({ request, fetch, locals }) => {
	const body = (await request.json().catch(() => ({}))) as OpportunityScanInput;
	const auth = getAuthContext(locals);
	const result = await runOpportunityScanTask(auth, body, fetch);
	if (!result.ok) {
		return json({ error: result.error, code: result.code }, { status: result.status });
	}
	return json(result.data);
};
