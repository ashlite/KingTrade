export type UserRole = 'admin' | 'user';
export type UserStatus = 'pending' | 'approved' | 'suspended';

export interface UserLimits {
	/** Maksimum aksi AI (scan, analisa wallet, debat, review mingguan) per hari. */
	dailyAiRuns: number;
	/** Maksimum estimasi biaya OpenRouter (USD) per hari. */
	dailyAiCostUsd: number;
}

export interface UserUsage {
	/** Tanggal pemakaian dalam format YYYY-MM-DD (zona waktu WIB). */
	date: string;
	aiRuns: number;
	aiCostUsd: number;
}

export interface UserProfile {
	uid: string;
	email: string;
	displayName: string;
	photoURL: string | null;
	role: UserRole;
	isMaster: boolean;
	status: UserStatus;
	limits: UserLimits;
	usage: UserUsage;
	createdAt: number;
	updatedAt: number;
	lastLoginAt: number;
	approvedAt: number | null;
	approvedBy: string | null;
}

export interface AdminStats {
	total: number;
	pending: number;
	approved: number;
	suspended: number;
	aiRunsToday: number;
	aiCostUsdToday: number;
}

export interface AdminUsersResponse {
	users: UserProfile[];
	stats: AdminStats;
	today: string;
}

/** Konteks autentikasi yang ditempel ke `event.locals.auth` oleh hooks.server.ts. */
export interface AuthContext {
	uid: string;
	email: string;
	profile: UserProfile;
	usage: UserUsage;
	today: string;
}

export const DEFAULT_USER_LIMITS: UserLimits = {
	dailyAiRuns: 20,
	dailyAiCostUsd: 0.5
};

/** Ditampilkan untuk Admin Master; Admin Master selalu melewati pemeriksaan kuota. */
export const MASTER_ADMIN_LIMITS: UserLimits = {
	dailyAiRuns: 100000,
	dailyAiCostUsd: 1000
};

export const LIMIT_BOUNDS = {
	dailyAiRuns: { min: 0, max: 100000 },
	dailyAiCostUsd: { min: 0, max: 1000 }
} as const;

/** Offset WIB (UTC+7) agar reset kuota harian konsisten pukul 00:00 WIB. */
export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export function todayWib(now: number = Date.now()): string {
	return new Date(now + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

export function normalizeUsage(usage: UserUsage | null | undefined, today: string): UserUsage {
	if (!usage || usage.date !== today) {
		return { date: today, aiRuns: 0, aiCostUsd: 0 };
	}
	return {
		date: today,
		aiRuns: Math.max(0, Number(usage.aiRuns) || 0),
		aiCostUsd: Math.max(0, Number(usage.aiCostUsd) || 0)
	};
}
