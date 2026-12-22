import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	ensureUserProfile,
	toAuthFailure,
	verifyRequest
} from '#lib/server/auth.ts';

/**
 * Dipanggil setelah login/registrasi Firebase di browser.
 * - Pengguna pertama yang berhasil diproses otomatis menjadi Admin Master.
 * - Pengguna berikutnya dibuat dengan status `pending` sampai disetujui admin.
 */
export const POST: RequestHandler = async ({ request }) => {
	const verified = await verifyRequest(request);
	if (!verified.ok) {
		return json({ error: verified.error, code: verified.code }, { status: verified.status });
	}

	try {
		const context = await ensureUserProfile(verified.user, { updatePresence: true });
		return json({ user: context.profile });
	} catch (error) {
		const failure = toAuthFailure(error);
		return json({ error: failure.error, code: failure.code }, { status: failure.status });
	}
};
