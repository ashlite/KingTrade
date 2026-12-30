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
	return failure(500, 'AUTH_INTERNAL_ERROR', 'An error occurred in the authentication service.');
}

/** Public endpoints: healthcheck, auth, webhooks & external cron (verified via a secret in each route). */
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
		return failure(401, 'UNAUTHENTICATED', 'A sign-in session is required. Please sign in first.');
	}
	try {
		const user = await verifyFirebaseIdToken(token);
		return { ok: true, user };
	} catch (error) {
		return toAuthFailure(error);
	}
}

// ---------------------------------------------------------------------------
// User profile & Master Admin bootstrap
// ---------------------------------------------------------------------------

let masterUidCache: string | null = null;

function userDocPath(uid: string): string {
	return `${USERS_COLLECTION}/${encodeURIComponent(uid)}`;
}

/**
 * Determines the Master Admin (the first user to sign in successfully).
 * The `meta/bootstrap` document is created with the `exists: false` precondition so
 * only one user can win even when several sign in at the same time.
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
			: email.split('@')[0] || 'User';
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
 * Ensures the `users/{uid}` document exists, bootstraps the Master Admin for the
 * first user, and syncs the profile from the Firebase token.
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
			displayName: firebaseUser.name || firebaseUser.email.split('@')[0] || 'User',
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
			throw new FirebaseAdminError('FIRESTORE_ERROR', 'Failed to create the user profile.', 500);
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

	// Sync identity from the latest Firebase token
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

	// The Master Admin is always active with full access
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
		// Only the Master Admin is allowed to have admin access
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

/** Used by hooks.server.ts for every non-public `/api/*` endpoint. */
export async function authenticateApprovedRequest(request: Request): Promise<ApprovedResult> {
	const verified = await verifyRequest(request);
	if (!verified.ok) return verified;

	try {
		const context = await ensureUserProfile(verified.user, { updatePresence: false });
		if (context.profile.status === 'pending') {
			return failure(
				403,
				'ACCOUNT_PENDING',
				'Your account is still waiting for Master Admin approval.'
			);
		}
		if (context.profile.status !== 'approved') {
			return failure(403, 'ACCOUNT_SUSPENDED', 'Your account access has been suspended by the Master Admin.');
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
			'Authentication context is not available for this request.',
			401
		);
	}
	return context;
}

// ---------------------------------------------------------------------------
// AI quota & usage recording
// ---------------------------------------------------------------------------

export function checkAiQuota(context: AuthContext): QuotaCheck {
	if (context.profile.isMaster) return { ok: true };

	const { limits } = context.profile;
	const usage = normalizeUsage(context.usage, context.today);

	if (usage.aiRuns >= limits.dailyAiRuns) {
		return failure(
			429,
			'AI_RUN_LIMIT',
			`Your daily AI action quota is exhausted (${usage.aiRuns}/${limits.dailyAiRuns}). Contact the Master Admin to raise the limit or try again tomorrow (resets at 00:00 WIB).`
		);
	}
	if (usage.aiCostUsd >= limits.dailyAiCostUsd) {
		return failure(
			429,
			'AI_COST_LIMIT',
			`Your daily AI cost limit has been reached ($${usage.aiCostUsd.toFixed(4)} of $${limits.dailyAiCostUsd.toFixed(2)}). Contact the Master Admin to raise the limit or try again tomorrow.`
		);
	}
	return { ok: true };
}

/** Adds 1 AI action and the estimated cost to the user's daily usage in Firestore. */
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
		console.error('[auth] failed to record AI usage:', error);
	}
}

// ---------------------------------------------------------------------------
// User management by the Master Admin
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
		throw new FirebaseAdminError('INVALID_LIMITS', 'Invalid limits format.', 400);
	}
	const source = raw as Record<string, unknown>;
	const runs = Number(source.dailyAiRuns);
	const cost = Number(source.dailyAiCostUsd);

	if (!Number.isFinite(runs) || !Number.isInteger(runs)) {
		throw new FirebaseAdminError(
			'INVALID_LIMITS',
			'The daily AI action limit must be a whole number.',
			400
		);
	}
	if (runs < LIMIT_BOUNDS.dailyAiRuns.min || runs > LIMIT_BOUNDS.dailyAiRuns.max) {
		throw new FirebaseAdminError(
			'INVALID_LIMITS',
			`The daily AI action limit must be between ${LIMIT_BOUNDS.dailyAiRuns.min} and ${LIMIT_BOUNDS.dailyAiRuns.max}.`,
			400
		);
	}
	if (!Number.isFinite(cost)) {
		throw new FirebaseAdminError('INVALID_LIMITS', 'The daily AI cost limit must be a number.', 400);
	}
	if (cost < LIMIT_BOUNDS.dailyAiCostUsd.min || cost > LIMIT_BOUNDS.dailyAiCostUsd.max) {
		throw new FirebaseAdminError(
			'INVALID_LIMITS',
			`The daily AI cost limit must be between $${LIMIT_BOUNDS.dailyAiCostUsd.min} and $${LIMIT_BOUNDS.dailyAiCostUsd.max}.`,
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
		throw new FirebaseAdminError('INVALID_UID', 'Invalid user ID.', 400);
	}

	const today = todayWib();
	const path = userDocPath(targetUid);
	const existing = await getFirestoreDocument<Record<string, unknown>>(path);
	if (!existing) {
		throw new FirebaseAdminError('USER_NOT_FOUND', 'User not found.', 404);
	}

	const target = docToProfile(targetUid, existing.data, today);
	if (target.isMaster) {
		throw new FirebaseAdminError(
			'MASTER_PROTECTED',
			'The Master Admin account status and limits cannot be changed.',
			403
		);
	}

	const now = Date.now();
	const patch: Record<string, unknown> = {};

	if (input.status !== undefined) {
		if (input.status !== 'approved' && input.status !== 'suspended') {
			throw new FirebaseAdminError(
				'INVALID_STATUS',
				'Status must be "approved" or "suspended".',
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
		throw new FirebaseAdminError('NO_CHANGES', 'No changes were sent.', 400);
	}

	target.updatedAt = now;
	patch.updatedAt = now;

	await updateFirestoreDocument(path, patch, Object.keys(patch));
	return target;
}
