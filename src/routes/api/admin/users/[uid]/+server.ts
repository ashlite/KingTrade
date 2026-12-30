import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	getAuthContext,
	toAuthFailure,
	updateUserByAdmin,
	type AdminUpdateInput
} from '#lib/server/auth.ts';

/** Approve/suspend a user and/or change daily AI quota limits (Master Admin only). */
export const PATCH: RequestHandler = async ({ locals, params, request }) => {
	const auth = getAuthContext(locals);
	if (auth.profile.role !== 'admin') {
		return json(
			{ error: 'Only the Master Admin can change user access.', code: 'FORBIDDEN' },
			{ status: 403 }
		);
	}

	let body: AdminUpdateInput | null = null;
	try {
		body = (await request.json()) as AdminUpdateInput;
	} catch {
		body = null;
	}
	if (!body || typeof body !== 'object') {
		return json({ error: 'Invalid JSON body.', code: 'INVALID_BODY' }, { status: 400 });
	}

	try {
		const user = await updateUserByAdmin(auth, params.uid, body);
		return json({ user });
	} catch (error) {
		const failure = toAuthFailure(error);
		return json({ error: failure.error, code: failure.code }, { status: failure.status });
	}
};
