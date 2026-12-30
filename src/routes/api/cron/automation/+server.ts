import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { FirebaseAdminError } from '#lib/server/firebase.ts';
import { runAutomationCycle } from '#lib/server/automation.ts';
import { getAutomationSchedulerStatus } from '#lib/server/automationScheduler.ts';

function secretsMatch(expected: string, provided: string): boolean {
	if (!expected || !provided) return false;
	let diff = expected.length ^ provided.length;
	const maxLen = Math.max(expected.length, provided.length);
	for (let i = 0; i < maxLen; i++) {
		diff |=
			(expected.charCodeAt(i % expected.length) || 0) ^
			(provided.charCodeAt(i % provided.length) || 0);
	}
	return diff === 0;
}

function readProvidedSecret(request: Request, url: URL): string {
	const authHeader = request.headers.get('authorization') ?? '';
	const bearer = /^Bearer\s+(.+)$/i.exec(authHeader.trim())?.[1]?.trim();
	return (
		bearer ||
		request.headers.get('x-cron-secret')?.trim() ||
		url.searchParams.get('secret')?.trim() ||
		''
	);
}

async function handleCron(request: Request, url: URL): Promise<Response> {
	const expectedSecret = process.env.CRON_SECRET?.trim() ?? '';
	if (!expectedSecret) {
		return json(
			{
				error: 'The cron endpoint is not configured on the server (set CRON_SECRET in .env).',
				code: 'CRON_NOT_CONFIGURED'
			},
			{ status: 503 }
		);
	}
	if (!secretsMatch(expectedSecret, readProvidedSecret(request, url))) {
		return json(
			{ error: 'Invalid cron secret.', code: 'CRON_UNAUTHORIZED' },
			{ status: 401 }
		);
	}

	const uid = (url.searchParams.get('uid') ?? '').trim();
	if (uid && (uid.length > 128 || uid.includes('/'))) {
		return json({ error: 'Invalid uid parameter.', code: 'CRON_INVALID_UID' }, { status: 400 });
	}

	try {
		const summary = await runAutomationCycle({ trigger: 'cron', uid: uid || undefined });
		return json(
			{
				ok: true,
				...summary,
				scheduler: getAutomationSchedulerStatus()
			},
			{ headers: { 'cache-control': 'no-store' } }
		);
	} catch (error) {
		if (error instanceof FirebaseAdminError) {
			return json({ error: error.message, code: error.code }, { status: error.status });
		}
		console.error('[cron] server automation cycle failed:', error);
		return json(
			{ error: 'The server automation cycle failed to run.', code: 'CRON_INTERNAL_ERROR' },
			{ status: 500 }
		);
	}
}

export const GET: RequestHandler = async ({ request, url }) => handleCron(request, url);
export const POST: RequestHandler = async ({ request, url }) => handleCron(request, url);
