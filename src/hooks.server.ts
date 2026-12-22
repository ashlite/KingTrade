import { json } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { authenticateApprovedRequest, isPublicApiPath } from '#lib/server/auth.ts';

/**
 * Gerbang API: seluruh endpoint `/api/*` (kecuali `/api/health` dan `/api/auth/*`)
 * mewajibkan ID token Firebase pengguna yang sudah disetujui Admin Master.
 */
export const handle: Handle = async ({ event, resolve }) => {
	const pathname = event.url.pathname;

	if (pathname.startsWith('/api/') && !isPublicApiPath(pathname)) {
		const result = await authenticateApprovedRequest(event.request);
		if (!result.ok) {
			return json(
				{ error: result.error, code: result.code },
				{ status: result.status }
			);
		}
		event.locals.auth = result.context;
	}

	return resolve(event);
};
