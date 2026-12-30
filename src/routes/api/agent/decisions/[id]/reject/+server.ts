import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getAuthContext } from '#lib/server/auth.ts';
import { handleDecisionAction } from '#lib/server/decisionEndpoint.ts';

export const POST: RequestHandler = async ({ params, locals, fetch }) => {
	const auth = getAuthContext(locals);
	const result = await handleDecisionAction({
		uid: auth.uid,
		id: params.id ?? '',
		approve: false,
		fetchFn: fetch
	});
	return json(result.body, { status: result.status, headers: { 'cache-control': 'no-store' } });
};
