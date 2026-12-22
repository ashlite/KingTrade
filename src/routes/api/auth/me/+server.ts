import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	ensureUserProfile,
	toAuthFailure,
	verifyRequest
} from '#lib/server/auth.ts';

/** Mengambil profil & status persetujuan terbaru pengguna yang sedang login. */
export const GET: RequestHandler = async ({ request }) => {
	const verified = await verifyRequest(request);
	if (!verified.ok) {
		return json({ error: verified.error, code: verified.code }, { status: verified.status });
	}

	try {
		const context = await ensureUserProfile(verified.user, { updatePresence: false });
		return json({ user: context.profile });
	} catch (error) {
		const failure = toAuthFailure(error);
		return json({ error: failure.error, code: failure.code }, { status: failure.status });
	}
};
