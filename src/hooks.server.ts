import { json } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { authenticateApprovedRequest, isPublicApiPath } from '#lib/server/auth.ts';
import { startAutomationScheduler } from '#lib/server/automationScheduler.ts';

/**
 * Dijalankan sekali saat server start: menyalakan scheduler internal (ala cron)
 * sehingga otomasi tetap berjalan tanpa ada browser yang membuka aplikasi.
 */
export const init: ServerInit = () => {
	startAutomationScheduler();
};

/**
 * Gerbang API: seluruh endpoint `/api/*` (kecuali `/api/health`, `/api/auth/*`,
 * `/api/webhooks/*`, dan `/api/cron/*`) mewajibkan ID token Firebase pengguna
 * yang sudah disetujui Admin Master.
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
