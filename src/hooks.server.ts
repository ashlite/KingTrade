import { json } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { authenticateApprovedRequest, isPublicApiPath } from '#lib/server/auth.ts';
import { startAutomationScheduler } from '#lib/server/automationScheduler.ts';

/**
 * Runs once when the server starts: turns on the internal cron-like scheduler
 * so automation keeps running without any browser having the app open.
 */
export const init: ServerInit = () => {
	startAutomationScheduler();
};

/**
 * API gate: every `/api/*` endpoint (except `/api/health`, `/api/auth/*`,
 * `/api/webhooks/*`, and `/api/cron/*`) requires a Firebase ID token from a user
 * approved by the Master Admin.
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
