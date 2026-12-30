import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	ensureUserProfile,
	toAuthFailure,
	verifyRequest
} from '#lib/server/auth.ts';

/**
 * Called after Firebase sign-in/registration in the browser.
 * - The first user processed automatically becomes the Master Admin.
 * - Later users are created with status `pending` until an admin approves them.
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
