import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getAuthContext } from '#lib/server/auth.ts';
import { runWhaleAnalyzeTask, type WhaleAnalyzeInput } from '#lib/server/agentTasks.ts';

export const POST: RequestHandler = async ({ request, fetch, locals }) => {
	const auth = getAuthContext(locals);
	const body = (await request.json().catch(() => ({}))) as WhaleAnalyzeInput;
	const result = await runWhaleAnalyzeTask(auth, body, fetch);
	if (!result.ok) {
		return json({ error: result.error, code: result.code }, { status: result.status });
	}
	return json(result.data);
};
