import { getFirebaseClientAuth, isFirebaseClientConfigured } from './firebase/client.ts';

export interface ApiErrorBody {
	error?: string;
	code?: string;
}

/**
 * Mendapatkan header Authorization dari ID token Firebase pengguna yang sedang login.
 * Mengembalikan objek kosong bila belum login / Firebase belum dikonfigurasi.
 */
export async function getAuthHeader(): Promise<Record<string, string>> {
	if (typeof window === 'undefined' || !isFirebaseClientConfigured()) return {};
	try {
		const auth = await getFirebaseClientAuth();
		const user = auth.currentUser;
		if (!user) return {};
		const token = await user.getIdToken();
		return { Authorization: `Bearer ${token}` };
	} catch {
		return {};
	}
}

/**
 * Wrapper `fetch` untuk endpoint `/api/*`: otomatis menyisipkan Bearer ID token,
 * serta memicu event global untuk menyegarkan status akun/penggunaan.
 */
export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
	const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
	const isApi = url.startsWith('/api/');
	const headers = new Headers(init.headers);

	if (isApi) {
		const authHeaders = await getAuthHeader();
		for (const [key, value] of Object.entries(authHeaders)) {
			if (!headers.has(key)) headers.set(key, value);
		}
	}

	const response = await fetch(input, { ...init, headers });

	if (isApi && typeof window !== 'undefined') {
		const method = (init.method ?? 'GET').toUpperCase();
		if (response.status === 401 || response.status === 403) {
			window.dispatchEvent(new CustomEvent('king-trade:auth-check'));
		} else if (method !== 'GET' && url.startsWith('/api/agent/')) {
			window.dispatchEvent(new CustomEvent('king-trade:usage-updated'));
		}
	}

	return response;
}

/** Membaca body error JSON dari respons API dengan fallback yang ramah pengguna. */
export async function readApiError(
	response: Response,
	fallback: string
): Promise<{ error: string; code?: string }> {
	try {
		const body = (await response.json()) as ApiErrorBody;
		return { error: body.error || fallback, code: body.code };
	} catch {
		return { error: fallback };
	}
}
