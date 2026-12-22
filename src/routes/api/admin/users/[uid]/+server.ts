import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	getAuthContext,
	toAuthFailure,
	updateUserByAdmin,
	type AdminUpdateInput
} from '#lib/server/auth.ts';

/** Setujui/tangguhkan pengguna dan/atau ubah limit kuota AI harian (khusus Admin Master). */
export const PATCH: RequestHandler = async ({ locals, params, request }) => {
	const auth = getAuthContext(locals);
	if (auth.profile.role !== 'admin') {
		return json(
			{ error: 'Hanya Admin Master yang dapat mengubah akses pengguna.', code: 'FORBIDDEN' },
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
		return json({ error: 'Body JSON tidak valid.', code: 'INVALID_BODY' }, { status: 400 });
	}

	try {
		const user = await updateUserByAdmin(auth, params.uid, body);
		return json({ user });
	} catch (error) {
		const failure = toAuthFailure(error);
		return json({ error: failure.error, code: failure.code }, { status: failure.status });
	}
};
