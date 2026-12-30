import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	computeAdminStats,
	getAuthContext,
	listAllUsers,
	toAuthFailure
} from '#lib/server/auth.ts';

/** List all users + summary statistics (Master Admin only). */
export const GET: RequestHandler = async ({ locals }) => {
	const auth = getAuthContext(locals);
	if (auth.profile.role !== 'admin') {
		return json(
			{ error: 'This page is for the Master Admin only.', code: 'FORBIDDEN' },
			{ status: 403 }
		);
	}

	try {
		const { users, today } = await listAllUsers();
		return json({
			users,
			stats: computeAdminStats(users, today),
			today
		});
	} catch (error) {
		const failure = toAuthFailure(error);
		return json({ error: failure.error, code: failure.code }, { status: failure.status });
	}
};
