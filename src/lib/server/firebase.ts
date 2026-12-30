import { SignJWT, createRemoteJWKSet, importPKCS8, jwtVerify } from 'jose';

/**
 * Lightweight server-side Firebase client (no firebase-admin):
 * - Firebase Auth ID token verification using Google's public JWKS + `jose`
 * - Cloud Firestore access using the Firestore REST API + OAuth2 service account
 *
 * Credentials are read from the environment (process.env):
 *   1. FIREBASE_SERVICE_ACCOUNT_JSON   → the service account JSON file on one line
 *   2. FIREBASE_SERVICE_ACCOUNT_BASE64 → alternative: base64 of the service account JSON file
 *   3. FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY (+ optional FIREBASE_PRIVATE_KEY_ID)
 */

export class FirebaseAdminError extends Error {
	status: number;
	code: string;
	constructor(code: string, message: string, status = 500) {
		super(message);
		this.name = 'FirebaseAdminError';
		this.code = code;
		this.status = status;
	}
}

export class FirestoreError extends FirebaseAdminError {
	httpStatus: number;
	firestoreStatus: string | null;
	constructor(message: string, httpStatus: number, firestoreStatus: string | null) {
		super('FIRESTORE_ERROR', message, httpStatus >= 500 ? 503 : 500);
		this.name = 'FirestoreError';
		this.httpStatus = httpStatus;
		this.firestoreStatus = firestoreStatus;
	}
}

interface ServiceAccountCredentials {
	projectId: string;
	clientEmail: string;
	privateKey: string;
	privateKeyId?: string;
}

let cachedCredentials: ServiceAccountCredentials | null | undefined;
let googleTokenCache: { value: string; expiresAt: number } | null = null;
let jwksCache: ReturnType<typeof createRemoteJWKSet> | null = null;

function normalizePrivateKey(value: string): string {
	return value
		.trim()
		.replace(/^["']|["']$/g, '')
		.replace(/\\n/g, '\n')
		.trim();
}

function parseServiceAccountJson(raw: string, sourceName: string): Record<string, unknown> {
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
		return parsed as Record<string, unknown>;
	} catch {
		throw new FirebaseAdminError(
			'FIREBASE_CONFIG_INVALID',
			`${sourceName} is not valid service account JSON.`,
			503
		);
	}
}

function loadCredentials(): ServiceAccountCredentials | null {
	if (cachedCredentials !== undefined) return cachedCredentials;
	cachedCredentials = null;

	let account: Record<string, unknown> | null = null;
	const jsonRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
	const base64Raw = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim();

	if (jsonRaw) {
		account = parseServiceAccountJson(jsonRaw, 'FIREBASE_SERVICE_ACCOUNT_JSON');
	} else if (base64Raw) {
		let decoded: string;
		try {
			decoded = Buffer.from(base64Raw, 'base64').toString('utf8');
		} catch {
			throw new FirebaseAdminError(
				'FIREBASE_CONFIG_INVALID',
				'FIREBASE_SERVICE_ACCOUNT_BASE64 could not be decoded.',
				503
			);
		}
		account = parseServiceAccountJson(decoded, 'FIREBASE_SERVICE_ACCOUNT_BASE64');
	}

	let projectId = '';
	let clientEmail = '';
	let privateKey = '';
	let privateKeyId: string | undefined;

	if (account) {
		projectId = String(account.project_id ?? '').trim();
		clientEmail = String(account.client_email ?? '').trim();
		privateKey = normalizePrivateKey(String(account.private_key ?? ''));
		privateKeyId = account.private_key_id ? String(account.private_key_id) : undefined;
	} else {
		projectId = (
			process.env.FIREBASE_PROJECT_ID ||
			process.env.PUBLIC_FIREBASE_PROJECT_ID ||
			''
		).trim();
		clientEmail = (process.env.FIREBASE_CLIENT_EMAIL ?? '').trim();
		privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY ?? '');
		privateKeyId = process.env.FIREBASE_PRIVATE_KEY_ID?.trim() || undefined;
	}

	if (!projectId || !clientEmail || !privateKey) return null;
	if (!privateKey.includes('BEGIN PRIVATE KEY')) {
		throw new FirebaseAdminError(
			'FIREBASE_CONFIG_INVALID',
			'Invalid Firebase service account private key (PEM format not found).',
			503
		);
	}

	cachedCredentials = { projectId, clientEmail, privateKey, privateKeyId };
	return cachedCredentials;
}

function requireCredentials(): ServiceAccountCredentials {
	const credentials = loadCredentials();
	if (!credentials) {
		throw new FirebaseAdminError(
			'AUTH_NOT_CONFIGURED',
			'The server is not configured for Firebase. Set FIREBASE_SERVICE_ACCOUNT_JSON (or FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY), then restart the server.',
			503
		);
	}
	return credentials;
}

export function getFirebaseServerStatus(): {
	configured: boolean;
	projectId: string | null;
	error?: string;
} {
	try {
		const credentials = loadCredentials();
		if (credentials) return { configured: true, projectId: credentials.projectId };
		const projectId =
			(process.env.FIREBASE_PROJECT_ID || process.env.PUBLIC_FIREBASE_PROJECT_ID || '').trim() ||
			null;
		return { configured: false, projectId };
	} catch (error) {
		return {
			configured: false,
			projectId: null,
			error: error instanceof Error ? error.message : 'Invalid Firebase server configuration.'
		};
	}
}

export function isFirebaseServerConfigured(): boolean {
	return getFirebaseServerStatus().configured;
}

// ---------------------------------------------------------------------------
// Firebase ID token verification (Google public JWKS)
// ---------------------------------------------------------------------------

export interface VerifiedFirebaseUser {
	uid: string;
	email: string;
	emailVerified: boolean;
	name: string;
	picture: string | null;
}

function getJwks(): ReturnType<typeof createRemoteJWKSet> {
	jwksCache ??= createRemoteJWKSet(
		new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
	);
	return jwksCache;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
	const credentials = requireCredentials();
	let payload: Record<string, unknown>;

	try {
		const result = await jwtVerify(idToken, getJwks(), {
			issuer: `https://securetoken.google.com/${credentials.projectId}`,
			audience: credentials.projectId,
			algorithms: ['RS256']
		});
		payload = result.payload as Record<string, unknown>;
	} catch {
		throw new FirebaseAdminError(
			'INVALID_TOKEN',
			'The sign-in session is invalid or has expired. Please sign in again.',
			401
		);
	}

	const uid = typeof payload.sub === 'string' ? payload.sub : '';
	if (!uid || uid.length > 128) {
		throw new FirebaseAdminError(
			'INVALID_TOKEN',
			'The Firebase token has no valid user identity.',
			401
		);
	}
	const authTime = typeof payload.auth_time === 'number' ? payload.auth_time : 0;
	const issuedAt = typeof payload.iat === 'number' ? payload.iat : 0;
	if (!authTime || !issuedAt) {
		throw new FirebaseAdminError('INVALID_TOKEN', 'The Firebase token is incomplete.', 401);
	}

	return {
		uid,
		email: typeof payload.email === 'string' ? payload.email : '',
		emailVerified: payload.email_verified === true,
		name: typeof payload.name === 'string' ? payload.name : '',
		picture: typeof payload.picture === 'string' && payload.picture ? payload.picture : null
	};
}

// ---------------------------------------------------------------------------
// OAuth2 access token for the Firestore REST API
// ---------------------------------------------------------------------------

async function getGoogleAccessToken(): Promise<string> {
	if (googleTokenCache && Date.now() < googleTokenCache.expiresAt - 60_000) {
		return googleTokenCache.value;
	}
	const credentials = requireCredentials();

	let assertion: string;
	try {
		const key = await importPKCS8(credentials.privateKey, 'RS256');
		const header: { alg: 'RS256'; typ: 'JWT'; kid?: string } = { alg: 'RS256', typ: 'JWT' };
		if (credentials.privateKeyId) header.kid = credentials.privateKeyId;
		assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/datastore' })
			.setProtectedHeader(header)
			.setIssuer(credentials.clientEmail)
			.setAudience('https://oauth2.googleapis.com/token')
			.setIssuedAt()
			.setExpirationTime('1h')
			.sign(key);
	} catch (error) {
		throw new FirebaseAdminError(
			'FIREBASE_CONFIG_INVALID',
			`The service account private key could not be read: ${error instanceof Error ? error.message : 'unknown'}`,
			503
		);
	}

	let response: Response;
	try {
		response = await fetch('https://oauth2.googleapis.com/token', {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
				assertion
			})
		});
	} catch {
		throw new FirebaseAdminError(
			'FIREBASE_UNAVAILABLE',
			'Could not reach the Google authentication server for Firestore.',
			503
		);
	}

	if (!response.ok) {
		await response.text().catch(() => '');
		throw new FirebaseAdminError(
			'FIREBASE_AUTH_FAILED',
			`Failed to obtain a Firebase service token (HTTP ${response.status}). Check the service account.`,
			503
		);
	}

	const data = (await response.json()) as { access_token?: string; expires_in?: number };
	if (!data.access_token) {
		throw new FirebaseAdminError(
			'FIREBASE_AUTH_FAILED',
			'Google did not return a Firebase service token.',
			503
		);
	}

	googleTokenCache = {
		value: data.access_token,
		expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000
	};
	return googleTokenCache.value;
}

// ---------------------------------------------------------------------------
// Firestore REST value encoding / decoding
// ---------------------------------------------------------------------------

type FirestoreValue = {
	nullValue?: null;
	booleanValue?: boolean;
	integerValue?: string;
	doubleValue?: number;
	timestampValue?: string;
	stringValue?: string;
	arrayValue?: { values?: FirestoreValue[] };
	mapValue?: { fields?: Record<string, FirestoreValue> };
};

export function toFirestoreValue(value: unknown): FirestoreValue {
	if (value === null || value === undefined) return { nullValue: null };
	if (typeof value === 'boolean') return { booleanValue: value };
	if (typeof value === 'number') {
		if (!Number.isFinite(value)) return { nullValue: null };
		return Number.isInteger(value)
			? { integerValue: String(value) }
			: { doubleValue: value };
	}
	if (typeof value === 'string') return { stringValue: value };
	if (value instanceof Date) return { timestampValue: value.toISOString() };
	if (Array.isArray(value)) {
		const values = value.filter((item) => item !== undefined).map(toFirestoreValue);
		return { arrayValue: values.length > 0 ? { values } : {} };
	}
	if (typeof value === 'object') {
		return { mapValue: { fields: toFirestoreFields(value as Record<string, unknown>) } };
	}
	return { nullValue: null };
}

export function fromFirestoreValue(value: FirestoreValue | undefined | null): unknown {
	if (!value) return null;
	if ('nullValue' in value) return null;
	if ('booleanValue' in value) return value.booleanValue ?? false;
	if ('integerValue' in value) return Number(value.integerValue ?? 0);
	if ('doubleValue' in value) return Number(value.doubleValue ?? 0);
	if ('stringValue' in value) return value.stringValue ?? '';
	if ('timestampValue' in value) return value.timestampValue ?? null;
	if ('arrayValue' in value) {
		return (value.arrayValue?.values ?? []).map((item) => fromFirestoreValue(item));
	}
	if ('mapValue' in value) return fromFirestoreFields(value.mapValue?.fields);
	return null;
}

export function toFirestoreFields(data: Record<string, unknown>): Record<string, FirestoreValue> {
	const fields: Record<string, FirestoreValue> = {};
	for (const [key, value] of Object.entries(data)) {
		if (value === undefined) continue;
		fields[key] = toFirestoreValue(value);
	}
	return fields;
}

export function fromFirestoreFields(
	fields: Record<string, FirestoreValue> | undefined
): Record<string, unknown> {
	const data: Record<string, unknown> = {};
	if (!fields) return data;
	for (const [key, value] of Object.entries(fields)) {
		data[key] = fromFirestoreValue(value);
	}
	return data;
}

// ---------------------------------------------------------------------------
// Firestore REST operations
// ---------------------------------------------------------------------------

interface FirestoreRequestOptions {
	method?: string;
	query?: Array<[string, string]>;
	body?: unknown;
}

async function firestoreRequest(
	path: string,
	options: FirestoreRequestOptions = {}
): Promise<{ data: Record<string, unknown> }> {
	const credentials = requireCredentials();
	const token = await getGoogleAccessToken();
	const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
		credentials.projectId
	)}/databases/(default)/documents`;
	const url = new URL(`${base}/${path}`);
	for (const [key, value] of options.query ?? []) url.searchParams.append(key, value);

	let response: Response;
	try {
		response = await fetch(url, {
			method: options.method ?? 'GET',
			headers: {
				Authorization: `Bearer ${token}`,
				'Content-Type': 'application/json',
				Accept: 'application/json'
			},
			body: options.body === undefined ? undefined : JSON.stringify(options.body)
		});
	} catch {
		throw new FirebaseAdminError(
			'FIRESTORE_UNAVAILABLE',
			'Could not reach Cloud Firestore.',
			503
		);
	}

	const text = await response.text();
	let data: unknown = null;
	if (text) {
		try {
			data = JSON.parse(text);
		} catch {
			data = null;
		}
	}

	if (!response.ok) {
		if (response.status === 401) googleTokenCache = null;
		const err = (data as { error?: { message?: string; status?: string } } | null)?.error;
		throw new FirestoreError(
			`Firestore error (HTTP ${response.status}): ${err?.message ?? response.statusText}`,
			response.status,
			err?.status ?? null
		);
	}

	return { data: (data as Record<string, unknown> | null) ?? {} };
}

export async function getFirestoreDocument<T = Record<string, unknown>>(
	path: string
): Promise<{ data: T; updateTime: string } | null> {
	try {
		const result = await firestoreRequest(path);
		return {
			data: fromFirestoreFields(result.data.fields as Record<string, FirestoreValue> | undefined) as T,
			updateTime: String(result.data.updateTime ?? '')
		};
	} catch (error) {
		if (error instanceof FirestoreError && error.httpStatus === 404) return null;
		throw error;
	}
}

/**
 * Creates a document only when it does not exist yet (precondition `exists: false`).
 * Used to bootstrap the first Master Admin atomically.
 */
export async function createFirestoreDocumentIfAbsent(
	path: string,
	data: Record<string, unknown>
): Promise<{ created: boolean }> {
	try {
		await firestoreRequest(path, {
			method: 'PATCH',
			query: [['currentDocument.exists', 'false']],
			body: { fields: toFirestoreFields(data) }
		});
		return { created: true };
	} catch (error) {
		if (
			error instanceof FirestoreError &&
			(error.httpStatus === 409 ||
				error.firestoreStatus === 'ALREADY_EXISTS' ||
				error.firestoreStatus === 'FAILED_PRECONDITION')
		) {
			return { created: false };
		}
		throw error;
	}
}

export async function updateFirestoreDocument<T = Record<string, unknown>>(
	path: string,
	data: Record<string, unknown>,
	fieldPaths?: string[]
): Promise<T> {
	const fields = toFirestoreFields(data);
	const paths = fieldPaths ?? Object.keys(fields);
	const query: Array<[string, string]> = paths.map((fieldPath) => [
		'updateMask.fieldPaths',
		fieldPath
	]);
	const result = await firestoreRequest(path, {
		method: 'PATCH',
		query,
		body: { fields }
	});
	return fromFirestoreFields(result.data.fields as Record<string, FirestoreValue> | undefined) as T;
}

export async function listFirestoreDocuments<T = Record<string, unknown>>(
	collectionPath: string
): Promise<Array<{ id: string; data: T }>> {
	const results: Array<{ id: string; data: T }> = [];
	let pageToken: string | undefined;

	do {
		const query: Array<[string, string]> = [['pageSize', '300']];
		if (pageToken) query.push(['pageToken', pageToken]);
		const result = await firestoreRequest(collectionPath, { query });
		const documents = Array.isArray(result.data.documents)
			? (result.data.documents as Array<{ name?: string; fields?: Record<string, FirestoreValue> }>)
			: [];
		for (const doc of documents) {
			const id = String(doc.name ?? '').split('/').pop() ?? '';
			results.push({ id, data: fromFirestoreFields(doc.fields) as T });
		}
		const next = result.data.nextPageToken;
		pageToken = typeof next === 'string' && next ? next : undefined;
	} while (pageToken);

	return results;
}
