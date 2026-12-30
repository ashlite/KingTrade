import pkg from '../../package.json';
import changelogData from './changelog.json';

export type ChangeType = 'added' | 'changed' | 'deprecated' | 'removed' | 'fixed' | 'security';

export interface ChangelogChange {
	type: ChangeType;
	text: string;
}

export interface ChangelogRelease {
	version: string;
	date: string | null;
	title: string;
	changes: ChangelogChange[];
}

/**
 * The app version comes from `package.json` so the UI badge, the build and the
 * Git release tag always stay in sync. Edit `src/lib/changelog.json` to change
 * the changelog contents; run `bun run release <patch|minor|major>` to move the
 * `Unreleased` entry into a versioned release.
 */
export const APP_VERSION: string = pkg.version;

export const CHANGE_TYPES: ChangeType[] = [
	'added',
	'changed',
	'deprecated',
	'removed',
	'fixed',
	'security'
];

export const CHANGE_TYPE_META: Record<
	ChangeType,
	{ label: string; badgeClass: string; dotClass: string }
> = {
	added: {
		label: 'Added',
		badgeClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
		dotClass: 'bg-emerald-400'
	},
	changed: {
		label: 'Changed',
		badgeClass: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
		dotClass: 'bg-sky-400'
	},
	deprecated: {
		label: 'Deprecated',
		badgeClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
		dotClass: 'bg-amber-400'
	},
	removed: {
		label: 'Removed',
		badgeClass: 'border-slate-500/30 bg-slate-500/10 text-slate-300',
		dotClass: 'bg-slate-400'
	},
	fixed: {
		label: 'Fixed',
		badgeClass: 'border-purple-500/30 bg-purple-500/10 text-purple-300',
		dotClass: 'bg-purple-400'
	},
	security: {
		label: 'Security',
		badgeClass: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
		dotClass: 'bg-rose-400'
	}
};

const MONTHS_EN = [
	'January',
	'February',
	'March',
	'April',
	'May',
	'June',
	'July',
	'August',
	'September',
	'October',
	'November',
	'December'
];

/** Formats a release date `YYYY-MM-DD` as `22 December 2026` without depending on timezone. */
export function formatReleaseDate(date: string | null): string {
	if (!date) return 'Not released yet';
	const [year, month, day] = date.split('-').map(Number);
	if (!year || !month || !day || month < 1 || month > 12) return date;
	return `${day} ${MONTHS_EN[month - 1]} ${year}`;
}

/** Releases shown in the app (entries without changes are hidden). */
export const CHANGELOG: ChangelogRelease[] = changelogData.entries
	.map((entry) => ({
		version: entry.version,
		date: entry.date,
		title: entry.title,
		changes: entry.changes.map((change) => ({
			type: change.type as ChangeType,
			text: change.text
		}))
	}))
	.filter((entry) => entry.changes.length > 0);
