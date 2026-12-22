import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getAuthContext } from '#lib/server/auth.ts';
import { FirebaseAdminError } from '#lib/server/firebase.ts';
import { getUserState, isStateSection, saveUserState } from '#lib/server/state.ts';

function errorResponse(error: unknown): Response {
	if (error instanceof FirebaseAdminError) {
		return json({ error: error.message, code: error.code }, { status: error.status });
	}
	console.error('[state] unexpected error:', error);
	return json(
		{ error: 'Gagal mengakses penyimpanan state pengguna.', code: 'STATE_INTERNAL_ERROR' },
		{ status: 500 }
	);
}

export const GET: RequestHandler = async ({ params, locals }) => {
	const section = params.section ?? '';
	if (!isStateSection(section)) {
		return json(
			{ error: 'Bagian state tidak dikenal.', code: 'INVALID_STATE_SECTION' },
			{ status: 404 }
		);
	}

	try {
		const auth = getAuthContext(locals);
		const state = await getUserState(auth.uid, section);
		return json(state, { headers: { 'cache-control': 'no-store' } });
	} catch (error) {
		return errorResponse(error);
	}
};

export const PUT: RequestHandler = async ({ params, locals, request }) => {
	const section = params.section ?? '';
	if (!isStateSection(section)) {
		return json(
			{ error: 'Bagian state tidak dikenal.', code: 'INVALID_STATE_SECTION' },
			{ status: 404 }
		);
	}

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Body JSON tidak valid.', code: 'INVALID_STATE' }, { status: 400 });
	}
	const data = (body as { data?: unknown } | null)?.data;
	if (!data || typeof data !== 'object' || Array.isArray(data)) {
		return json({ error: 'Field "data" wajib berupa objek.', code: 'INVALID_STATE' }, { status: 400 });
	}

	try {
		const auth = getAuthContext(locals);
		const saved = await saveUserState(auth.uid, section, data as Record<string, unknown>);
		return json({ ok: true, section, updatedAt: saved.updatedAt });
	} catch (error) {
		return errorResponse(error);
	}
};
