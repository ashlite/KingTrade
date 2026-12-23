import {
	DEFAULT_USER_LIMITS,
	LIMIT_BOUNDS,
	MASTER_ADMIN_LIMITS,
	normalizeUsage,
	todayWib,
	type AdminStats,
	type AuthContext,
	type UserLimits,
	type UserProfile,
	type UserRole,
	type UserStatus,
	type UserUsage
} from '#lib/auth/types.ts';
import {
	FirebaseAdminError,
	createFirestoreDocumentIfAbsent,
	getFirestoreDocument,
	listFirestoreDocuments,
	updateFirestoreDocument,
	verifyFirebaseIdToken,
	type VerifiedFirebaseUser
} from './firebase.ts';

const USERS_COLLECTION = 'users';
const BOOTSTRAP_DOC = 'meta/bootstrap';

export interface AuthFailure {
	ok: false;
	status: number;
	code: string;
	error: string;
}

export type VerifyResult = { ok: true; user: VerifiedFirebaseUser } | AuthFailure;
export type ApprovedResult = { ok: true; context: AuthContext } | AuthFailure;
export type QuotaCheck = { ok: true } | AuthFailure;

function failure(status: number, code: string, error: string): AuthFailure {
	return { ok: false, status, code, error };
}

export function toAuthFailure(error: unknown): AuthFailure {
	if (error instanceof FirebaseAdminError) {
		return failure(error.status, error.code, error.message);
	}
	console.error('[auth] unexpected error:', error);
	return failure(500, 'AUTH_INTERNAL_ERROR', 'Terjadi kesalahan pada layanan autentikasi.');
}

/** Endpoint publik: healthcheck, auth, webhook & cron eksternal (diverifikasi via secret di route masing-masing). */
export function isPublicApiPath(pathname: string): boolean {
	return (
		pathname === '/api/health' ||
		pathname.startsWith('/api/auth/') ||
		pathname.startsWith('/api/webhooks/') ||
		pathname.startsWith('/api/cron/')
	);
}

export function getBearerToken(request: Request): string | null {
	const header = request.headers.get('authorization');
	if (!header) return null;
	const match = /^Bearer\s+(.+)$/i.exec(header.trim());
	return match?.[1]?.trim() || null;
}

export async function verifyRequest(request: Request): Promise<VerifyResult> {
	const token = getBearerToken(request);
	if (!token) {
		return failure(401, 'UNAUTHENTICATED', 'Sesi login diperlukan. Silakan masuk terlebih dahulu.');
	}
	try {
		const user = await verifyFirebaseIdToken(token);
		return { ok: true, user };
	} catch (error) {
		return toAuthFailure(error);
	}
}

// ---------------------------------------------------------------------------
// Profil pengguna & bootstrap Admin Master
// ---------------------------------------------------------------------------

let masterUidCache: string | null = null;

function userDocPath(uid: string): string {
	return `${USERS_COLLECTION}/${encodeURIComponent(uid)}`;
}

/**
 * Menentukan Admin Master (pengguna pertama yang berhasil login).
 * Dokumen `meta/bootstrap` dibuat dengan precondition `exists: false` sehingga
 * hanya satu pengguna yang bisa menang meski ada beberapa login bersamaan.
 */
async function resolveMasterUid(firebaseUser: VerifiedFirebaseUser): Promise<string | null> {
	if (masterUidCache) return masterUidCache;

	const existing = await getFirestoreDocument<{ adminUid?: string }>(BOOTSTRAP_DOC);
	if (existing?.data.adminUid) {
		masterUidCache = existing.data.adminUid;
		return masterUidCache;
	}

	const created = await createFirestoreDocumentIfAbsent(BOOTSTRAP_DOC, {
		adminUid: firebaseUser.uid,
		adminEmail: firebaseUser.email,
		initializedAt: Date.now()
	});
	if (created.created) {
		masterUidCache = firebaseUser.uid;
		return masterUidCache;
	}

	const afterConflict = await getFirestoreDocument<{ adminUid?: string }>(BOOTSTRAP_DOC);
	masterUidCache = afterConflict?.data.adminUid ?? null;
	return masterUidCache;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
	const num = Number(value);
	if (!Number.isFinite(num)) return fallback;
	return Math.max(min, Math.min(max, num));
}

function normalizeLimits(raw: unknown, fallback: UserLimits): UserLimits {
	const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<UserLimits>;
	return {
		dailyAiRuns: Math.round(
			clampNumber(source.dailyAiRuns, LIMIT_BOUNDS.dailyAiRuns.min, LIMIT_BOUNDS.dailyAiRuns.max, fallback.dailyAiRuns)
		),
		dailyAiCostUsd: clampNumber(
			source.dailyAiCostUsd,
			LIMIT_BOUNDS.dailyAiCostUsd.min,
			LIMIT_BOUNDS.dailyAiCostUsd.max,
			fallback.dailyAiCostUsd
		)
	};
}

function normalizeStoredUsage(raw: unknown, today: string): UserUsage {
	if (!raw || typeof raw !== 'object') return normalizeUsage(null, today);
	const source = raw as Partial<UserUsage>;
	return normalizeUsage(
		{
			date: typeof source.date === 'string' ? source.date : '',
			aiRuns: Number(source.aiRuns) || 0,
			aiCostUsd: Number(source.aiCostUsd) || 0
		},
		today
	);
}

function docToProfile(uid: string, raw: Record<string, unknown>, today: string): UserProfile {
	const role: UserRole = raw.role === 'admin' ? 'admin' : 'user';
	const status: UserStatus =
		raw.status === 'approved' || raw.status === 'suspended' ? raw.status : 'pending';
	const email = typeof raw.email === 'string' ? raw.email : '';
	const displayName =
		typeof raw.displayName === 'string' && raw.displayName.trim()
			? raw.displayName.trim()
			: email.split('@')[0] || 'Pengguna';
	const createdAt = Number(raw.createdAt) || Date.now();

	return {
		uid,
		email,
		displayName,
		photoURL: typeof raw.photoURL === 'string' && raw.photoURL ? raw.photoURL : null,
		role,
		isMaster: raw.isMaster === true,
		status,
		limits: normalizeLimits(raw.limits, role === 'admin' ? MASTER_ADMIN_LIMITS : DEFAULT_USER_LIMITS),
		usage: normalizeStoredUsage(raw.usage, today),
		createdAt,
		updatedAt: Number(raw.updatedAt) || createdAt,
		lastLoginAt: Number(raw.lastLoginAt) || createdAt,
		approvedAt: typeof raw.approvedAt === 'number' ? raw.approvedAt : null,
		approvedBy: typeof raw.approvedBy === 'string' ? raw.approvedBy : null
	};
}

/**
 * Memastikan dokumen `users/{uid}` ada, melakukan bootstrap Admin Master untuk
 * pengguna pertama, dan menyinkronkan profil dari token Firebase.
 */
export async function ensureUserProfile(
	firebaseUser: VerifiedFirebaseUser,
	options: { updatePresence?: boolean } = {}
): Promise<AuthContext> {
	const today = todayWib();
	const now = Date.now();
	const masterUid = await resolveMasterUid(firebaseUser);
	const isMaster = masterUid === firebaseUser.uid;
	const path = userDocPath(firebaseUser.uid);

	const existing = await getFirestoreDocument<Record<string, unknown>>(path);

	if (!existing) {
		const newProfile: UserProfile = {
			uid: firebaseUser.uid,
			email: firebaseUser.email,
			displayName: firebaseUser.name || firebaseUser.email.split('@')[0] || 'Pengguna',
			photoURL: firebaseUser.picture,
			role: isMaster ? 'admin' : 'user',
			isMaster,
			status: isMaster ? 'approved' : 'pending',
			limits: isMaster ? { ...MASTER_ADMIN_LIMITS } : { ...DEFAULT_USER_LIMITS },
			usage: { date: today, aiRuns: 0, aiCostUsd: 0 },
			createdAt: now,
			updatedAt: now,
			lastLoginAt: now,
			approvedAt: isMaster ? now : null,
			approvedBy: isMaster ? 'bootstrap' : null
		};

		const created = await createFirestoreDocumentIfAbsent(path, {
			uid: newProfile.uid,
			email: newProfile.email,
			displayName: newProfile.displayName,
			photoURL: newProfile.photoURL,
			role: newProfile.role,
			isMaster: newProfile.isMaster,
			status: newProfile.status,
			limits: newProfile.limits,
			usage: newProfile.usage,
			createdAt: newProfile.createdAt,
			updatedAt: newProfile.updatedAt,
			lastLoginAt: newProfile.lastLoginAt,
			approvedAt: newProfile.approvedAt,
			approvedBy: newProfile.approvedBy
		});

		if (created.created) {
			return {
				uid: firebaseUser.uid,
				email: newProfile.email,
				profile: newProfile,
				usage: newProfile.usage,
				today
			};
		}

		const reloaded = await getFirestoreDocument<Record<string, unknown>>(path);
		if (!reloaded) {
			throw new FirebaseAdminError('FIRESTORE_ERROR', 'Gagal membuat profil pengguna.', 500);
		}
		return buildContextFromRaw(firebaseUser, reloaded.data, today, options, isMaster);
	}

	return buildContextFromRaw(firebaseUser, existing.data, today, options, isMaster);
}

async function buildContextFromRaw(
	firebaseUser: VerifiedFirebaseUser,
	raw: Record<string, unknown>,
	today: string,
	options: { updatePresence?: boolean },
	isMaster: boolean
): Promise<AuthContext> {
	const now = Date.now();
	const profile = docToProfile(firebaseUser.uid, raw, today);
	const patch: Record<string, unknown> = {};

	// Sinkronkan identitas dari token Firebase terbaru
	if (firebaseUser.email && profile.email !== firebaseUser.email) {
		profile.email = firebaseUser.email;
		patch.email = firebaseUser.email;
	}
	if (firebaseUser.name && profile.displayName !== firebaseUser.name) {
		profile.displayName = firebaseUser.name;
		patch.displayName = firebaseUser.name;
	}
	if ((firebaseUser.picture ?? null) !== profile.photoURL) {
		profile.photoURL = firebaseUser.picture;
		patch.photoURL = firebaseUser.picture;
	}

	// Admin Master selalu aktif dengan akses penuh
	if (isMaster) {
		if (profile.role !== 'admin') {
			profile.role = 'admin';
			patch.role = 'admin';
		}
		if (!profile.isMaster) {
			profile.isMaster = true;
			patch.isMaster = true;
		}
		if (profile.status !== 'approved') {
			profile.status = 'approved';
			patch.status = 'approved';
		}
		if (profile.approvedAt === null) {
			profile.approvedAt = now;
			patch.approvedAt = now;
		}
		if (!profile.approvedBy) {
			profile.approvedBy = 'bootstrap';
			patch.approvedBy = 'bootstrap';
		}
	} else if (profile.isMaster || profile.role === 'admin') {
		// Hanya Admin Master yang diizinkan memiliki akses admin
		profile.isMaster = false;
		profile.role = 'user';
		patch.isMaster = false;
		patch.role = 'user';
	}

	if (options.updatePresence) {
		profile.lastLoginAt = now;
		patch.lastLoginAt = now;
	}

	if (Object.keys(patch).length > 0) {
		patch.updatedAt = now;
		profile.updatedAt = now;
		await updateFirestoreDocument(userDocPath(firebaseUser.uid), patch, Object.keys(patch));
	}

	return {
		uid: firebaseUser.uid,
		email: profile.email || firebaseUser.email,
		profile,
		usage: profile.usage,
		today
	};
}

/** Dipakai hooks.server.ts untuk seluruh endpoint `/api/*` yang tidak publik. */
export async function authenticateApprovedRequest(request: Request): Promise<ApprovedResult> {
	const verified = await verifyRequest(request);
	if (!verified.ok) return verified;

	try {
		const context = await ensureUserProfile(verified.user, { updatePresence: false });
		if (context.profile.status === 'pending') {
			return failure(
				403,
				'ACCOUNT_PENDING',
				'Akun Anda masih menunggu persetujuan Admin Master.'
			);
		}
		if (context.profile.status !== 'approved') {
			return failure(403, 'ACCOUNT_SUSPENDED', 'Akses akun Anda sedang ditangguhkan oleh Admin Master.');
		}
		return { ok: true, context };
	} catch (error) {
		return toAuthFailure(error);
	}
}

export function getAuthContext(locals: App.Locals): AuthContext {
	const context = locals.auth;
	if (!context) {
		throw new FirebaseAdminError(
			'UNAUTHENTICATED',
			'Konteks autentikasi tidak tersedia untuk permintaan ini.',
			401
		);
	}
	return context;
}

// ---------------------------------------------------------------------------
// Kuota AI & pencatatan penggunaan
// ---------------------------------------------------------------------------

export function checkAiQuota(context: AuthContext): QuotaCheck {
	if (context.profile.isMaster) return { ok: true };

	const { limits } = context.profile;
	const usage = normalizeUsage(context.usage, context.today);

	if (usage.aiRuns >= limits.dailyAiRuns) {
		return failure(
			429,
			'AI_RUN_LIMIT',
			`Kuota aksi AI harian Anda sudah habis (${usage.aiRuns}/${limits.dailyAiRuns}). Hubungi Admin Master untuk menaikkan limit atau coba lagi besok (reset 00:00 WIB).`
		);
	}
	if (usage.aiCostUsd >= limits.dailyAiCostUsd) {
		return failure(
			429,
			'AI_COST_LIMIT',
			`Batas biaya AI harian Anda sudah tercapai ($${usage.aiCostUsd.toFixed(4)} dari $${limits.dailyAiCostUsd.toFixed(2)}). Hubungi Admin Master untuk menaikkan limit atau coba lagi besok.`
		);
	}
	return { ok: true };
}

/** Menambah 1 aksi AI dan estimasi biaya ke pemakaian harian pengguna di Firestore. */
export async function recordAiUsage(uid: string, costUsd: number, runs = 1): Promise<void> {
	try {
		const today = todayWib();
		const path = userDocPath(uid);
		const doc = await getFirestoreDocument<Record<string, unknown>>(path);
		if (!doc) return;

		const current = normalizeStoredUsage(doc.data.usage, today);
		const nextUsage: UserUsage = {
			date: today,
			aiRuns: current.aiRuns + Math.max(0, Math.round(runs)),
			aiCostUsd: Number(
				Math.max(0, current.aiCostUsd + (Number.isFinite(costUsd) ? costUsd : 0)).toFixed(5)
			)
		};
		await updateFirestoreDocument(path, { usage: nextUsage }, ['usage']);
	} catch (error) {
		console.error('[auth] gagal mencatat penggunaan AI:', error);
	}
}

// ---------------------------------------------------------------------------
// Manajemen pengguna oleh Admin Master
// ---------------------------------------------------------------------------

export function computeAdminStats(users: UserProfile[], today: string): AdminStats {
	const stats: AdminStats = {
		total: users.length,
		pending: 0,
		approved: 0,
		suspended: 0,
		aiRunsToday: 0,
		aiCostUsdToday: 0
	};
	for (const user of users) {
		const usage = normalizeUsage(user.usage, today);
		stats[user.status] += 1;
		stats.aiRunsToday += usage.aiRuns;
		stats.aiCostUsdToday += usage.aiCostUsd;
	}
	stats.aiCostUsdToday = Number(stats.aiCostUsdToday.toFixed(4));
	return stats;
}

export async function listAllUsers(): Promise<{ users: UserProfile[]; today: string }> {
	const today = todayWib();
	const docs = await listFirestoreDocuments<Record<string, unknown>>(USERS_COLLECTION);
	const users = docs
		.filter((doc) => doc.id)
		.map((doc) => docToProfile(doc.id, doc.data, today));

	const statusOrder: Record<UserStatus, number> = { pending: 0, approved: 1, suspended: 2 };
	users.sort((a, b) => {
		if (a.isMaster !== b.isMaster) return a.isMaster ? -1 : 1;
		if (statusOrder[a.status] !== statusOrder[b.status]) {
			return statusOrder[a.status] - statusOrder[b.status];
		}
		if (a.status === 'pending') return a.createdAt - b.createdAt;
		return b.lastLoginAt - a.lastLoginAt;
	});

	return { users, today };
}

export interface AdminUpdateInput {
	status?: unknown;
	limits?: unknown;
}

function parseLimitsInput(raw: unknown): UserLimits {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		throw new FirebaseAdminError('INVALID_LIMITS', 'Format limit tidak valid.', 400);
	}
	const source = raw as Record<string, unknown>;
	const runs = Number(source.dailyAiRuns);
	const cost = Number(source.dailyAiCostUsd);

	if (!Number.isFinite(runs) || !Number.isInteger(runs)) {
		throw new FirebaseAdminError(
			'INVALID_LIMITS',
			'Limit aksi AI harian harus berupa bilangan bulat.',
			400
		);
	}
	if (runs < LIMIT_BOUNDS.dailyAiRuns.min || runs > LIMIT_BOUNDS.dailyAiRuns.max) {
		throw new FirebaseAdminError(
			'INVALID_LIMITS',
			`Limit aksi AI harian harus di antara ${LIMIT_BOUNDS.dailyAiRuns.min} dan ${LIMIT_BOUNDS.dailyAiRuns.max}.`,
			400
		);
	}
	if (!Number.isFinite(cost)) {
		throw new FirebaseAdminError('INVALID_LIMITS', 'Limit biaya AI harian harus berupa angka.', 400);
	}
	if (cost < LIMIT_BOUNDS.dailyAiCostUsd.min || cost > LIMIT_BOUNDS.dailyAiCostUsd.max) {
		throw new FirebaseAdminError(
			'INVALID_LIMITS',
			`Limit biaya AI harian harus di antara $${LIMIT_BOUNDS.dailyAiCostUsd.min} dan $${LIMIT_BOUNDS.dailyAiCostUsd.max}.`,
			400
		);
	}

	return {
		dailyAiRuns: runs,
		dailyAiCostUsd: Number(cost.toFixed(4))
	};
}

export async function updateUserByAdmin(
	admin: AuthContext,
	targetUid: string,
	input: AdminUpdateInput
): Promise<UserProfile> {
	if (!targetUid || targetUid.length > 128 || targetUid.includes('/')) {
		throw new FirebaseAdminError('INVALID_UID', 'ID pengguna tidak valid.', 400);
	}

	const today = todayWib();
	const path = userDocPath(targetUid);
	const existing = await getFirestoreDocument<Record<string, unknown>>(path);
	if (!existing) {
		throw new FirebaseAdminError('USER_NOT_FOUND', 'Pengguna tidak ditemukan.', 404);
	}

	const target = docToProfile(targetUid, existing.data, today);
	if (target.isMaster) {
		throw new FirebaseAdminError(
			'MASTER_PROTECTED',
			'Akun Admin Master tidak dapat diubah status maupun limitnya.',
			403
		);
	}

	const now = Date.now();
	const patch: Record<string, unknown> = {};

	if (input.status !== undefined) {
		if (input.status !== 'approved' && input.status !== 'suspended') {
			throw new FirebaseAdminError(
				'INVALID_STATUS',
				'Status harus "approved" atau "suspended".',
				400
			);
		}
		target.status = input.status;
		patch.status = input.status;
		if (input.status === 'approved') {
			target.approvedAt = now;
			target.approvedBy = admin.uid;
			patch.approvedAt = now;
			patch.approvedBy = admin.uid;
		}
	}

	if (input.limits !== undefined) {
		const limits = parseLimitsInput(input.limits);
		target.limits = limits;
		patch.limits = limits;
	}

	if (Object.keys(patch).length === 0) {
		throw new FirebaseAdminError('NO_CHANGES', 'Tidak ada perubahan yang dikirim.', 400);
	}

	target.updatedAt = now;
	patch.updatedAt = now;

	await updateFirestoreDocument(path, patch, Object.keys(patch));
	return target;
}
