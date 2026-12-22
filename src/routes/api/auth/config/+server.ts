import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getFirebaseServerStatus } from '#lib/server/firebase.ts';

export const GET: RequestHandler = async () => {
	const status = getFirebaseServerStatus();
	return json({
		serverConfigured: status.configured,
		projectId: status.projectId,
		error: status.error ?? null
	});
};
