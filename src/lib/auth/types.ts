export type UserRole = 'admin' | 'user';
export type UserStatus = 'pending' | 'approved' | 'suspended';

export interface UserLimits {
	/** Maximum AI actions (scan, wallet analysis, debate, weekly review) per day. */
	dailyAiRuns: number;
	/** Maximum estimated OpenRouter cost (USD) per day. */
	dailyAiCostUsd: number;
}

export interface UserUsage {
	/** Usage date in YYYY-MM-DD format (WIB timezone). */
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

/** Authentication context attached to `event.locals.auth` by hooks.server.ts. */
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

/** Shown for the Master Admin; the Master Admin always bypasses quota checks. */
export const MASTER_ADMIN_LIMITS: UserLimits = {
	dailyAiRuns: 100000,
	dailyAiCostUsd: 1000
};

export const LIMIT_BOUNDS = {
	dailyAiRuns: { min: 0, max: 100000 },
	dailyAiCostUsd: { min: 0, max: 1000 }
} as const;

/** WIB offset (UTC+7) so the daily quota reset is consistently at 00:00 WIB. */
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
