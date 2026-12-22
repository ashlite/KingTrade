import {
	FirebaseAdminError,
	getFirestoreDocument,
	updateFirestoreDocument
} from './firebase.ts';

export type StateSection = 'trading' | 'agent';

export interface StoredUserState {
	section: StateSection;
	exists: boolean;
	data: Record<string, unknown> | null;
	updatedAt: number | null;
}

/** Batas aman di bawah limit dokumen Firestore (1 MiB). */
const MAX_STATE_BYTES = 800 * 1024;

export function isStateSection(value: string): value is StateSection {
	return value === 'trading' || value === 'agent';
}

function userStateDocPath(uid: string, section: StateSection): string {
	return `users/${encodeURIComponent(uid)}/appState/${section}`;
}

export async function getUserState(uid: string, section: StateSection): Promise<StoredUserState> {
	const doc = await getFirestoreDocument<{ json?: unknown; updatedAt?: unknown }>(
		userStateDocPath(uid, section)
	);
	if (!doc) {
		return { section, exists: false, data: null, updatedAt: null };
	}

	let data: Record<string, unknown> | null = null;
	if (typeof doc.data.json === 'string' && doc.data.json) {
		try {
			const parsed = JSON.parse(doc.data.json) as unknown;
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				data = parsed as Record<string, unknown>;
			}
		} catch {
			// Data korup di Firestore dianggap belum ada; klien akan menimpa dengan state berikutnya.
			data = null;
		}
	}

	return {
		section,
		exists: Boolean(data),
		data,
		updatedAt: data ? Number(doc.data.updatedAt) || null : null
	};
}

export async function saveUserState(
	uid: string,
	section: StateSection,
	data: Record<string, unknown>
): Promise<{ updatedAt: number }> {
	if (!data || typeof data !== 'object' || Array.isArray(data)) {
		throw new FirebaseAdminError('INVALID_STATE', 'Format state tidak valid.', 400);
	}

	let json: string;
	try {
		json = JSON.stringify(data);
	} catch {
		throw new FirebaseAdminError('INVALID_STATE', 'State tidak dapat diserialisasi.', 400);
	}
	if (Buffer.byteLength(json, 'utf8') > MAX_STATE_BYTES) {
		throw new FirebaseAdminError(
			'STATE_TOO_LARGE',
			'Data state melebihi batas 800 KB. Reset riwayat atau kurangi data.',
			413
		);
	}

	const updatedAt = Date.now();
	await updateFirestoreDocument(
		userStateDocPath(uid, section),
		{ json, updatedAt, schemaVersion: 1 },
		['json', 'updatedAt', 'schemaVersion']
	);
	return { updatedAt };
}
