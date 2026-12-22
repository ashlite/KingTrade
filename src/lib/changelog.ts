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
 * Versi aplikasi diambil dari `package.json` agar badge di UI, build, dan
 * release tag Git selalu sinkron. Perubahan isi changelog dilakukan di
 * `src/lib/changelog.json`; gunakan `bun run release <patch|minor|major>`
 * untuk memindahkan entri `Unreleased` menjadi rilis berversi.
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
		label: 'Ditambahkan',
		badgeClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
		dotClass: 'bg-emerald-400'
	},
	changed: {
		label: 'Diubah',
		badgeClass: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
		dotClass: 'bg-sky-400'
	},
	deprecated: {
		label: 'Usang',
		badgeClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
		dotClass: 'bg-amber-400'
	},
	removed: {
		label: 'Dihapus',
		badgeClass: 'border-slate-500/30 bg-slate-500/10 text-slate-300',
		dotClass: 'bg-slate-400'
	},
	fixed: {
		label: 'Diperbaiki',
		badgeClass: 'border-purple-500/30 bg-purple-500/10 text-purple-300',
		dotClass: 'bg-purple-400'
	},
	security: {
		label: 'Keamanan',
		badgeClass: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
		dotClass: 'bg-rose-400'
	}
};

const MONTHS_ID = [
	'Januari',
	'Februari',
	'Maret',
	'April',
	'Mei',
	'Juni',
	'Juli',
	'Agustus',
	'September',
	'Oktober',
	'November',
	'Desember'
];

/** Format tanggal rilis `YYYY-MM-DD` menjadi `22 Desember 2026` tanpa bergantung timezone. */
export function formatReleaseDate(date: string | null): string {
	if (!date) return 'Belum dirilis';
	const [year, month, day] = date.split('-').map(Number);
	if (!year || !month || !day || month < 1 || month > 12) return date;
	return `${day} ${MONTHS_ID[month - 1]} ${year}`;
}

/** Daftar rilis yang ditampilkan di aplikasi (entri tanpa perubahan disembunyikan). */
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
