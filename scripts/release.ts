#!/usr/bin/env bun
/**
 * Skrip rilis King Trade.
 *
 * Memindahkan entri `Unreleased` di src/lib/changelog.json menjadi rilis berversi,
 * memperbarui package.json, membuat ulang CHANGELOG.md, menjalankan verifikasi,
 * lalu membuat commit rilis dan annotated tag Git.
 *
 * Pemakaian:
 *   bun run release patch|minor|major
 *   bun run release 1.2.3
 *   bun run release patch --no-verify
 *   bun run release minor --dry-run
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

type ChangeType = 'added' | 'changed' | 'deprecated' | 'removed' | 'fixed' | 'security';
type Bump = 'patch' | 'minor' | 'major';

interface ChangelogChange {
	type: ChangeType;
	text: string;
}

interface ChangelogRelease {
	version: string;
	date: string | null;
	title: string;
	changes: ChangelogChange[];
}

interface ChangelogFile {
	entries: ChangelogRelease[];
}

const ROOT = resolve(import.meta.dir, '..');
const PACKAGE_PATH = join(ROOT, 'package.json');
const CHANGELOG_JSON_PATH = join(ROOT, 'src', 'lib', 'changelog.json');
const CHANGELOG_MD_PATH = join(ROOT, 'CHANGELOG.md');
const UNRELEASED = 'Unreleased';

const SECTION_HEADINGS: Record<ChangeType, string> = {
	added: 'Ditambahkan',
	changed: 'Diubah',
	deprecated: 'Usang',
	removed: 'Dihapus',
	fixed: 'Diperbaiki',
	security: 'Keamanan'
};

const SECTION_ORDER: ChangeType[] = [
	'added',
	'changed',
	'deprecated',
	'removed',
	'fixed',
	'security'
];

const HELP = `King Trade — skrip rilis

Pemakaian:
  bun run release <patch|minor|major>    Naikkan versi sesuai Semantic Versioning
  bun run release <x.y.z>                Tetapkan versi SemVer secara eksplisit

Opsi:
  --dry-run      Tampilkan rencana rilis tanpa mengubah file atau Git
  --no-verify    Lewati "bun run check" dan "bun run build"
  -h, --help     Tampilkan bantuan ini

Alur yang dijalankan:
  1. Memastikan working tree bersih, branch "main", dan tag belum ada
  2. Memindahkan [Unreleased] di src/lib/changelog.json menjadi rilis baru
  3. Memperbarui versi di package.json dan membuat ulang CHANGELOG.md
  4. Menjalankan verifikasi (check + build) sebelum file diubah
  5. Membuat commit "chore(release): rilis vX.Y.Z" dan annotated tag "vX.Y.Z"

Setelah selesai: git push origin main --follow-tags`;

function fail(message: string): never {
	console.error(`✖ ${message}`);
	process.exit(1);
}

function runGit(
	args: string[],
	options: { inherit?: boolean } = {}
): { status: number; stdout: string } {
	const result = spawnSync('git', args, {
		cwd: ROOT,
		encoding: 'utf8',
		stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe']
	});
	if (result.error) fail(`Gagal menjalankan git: ${result.error.message}`);
	return { status: result.status ?? 1, stdout: result.stdout ?? '' };
}

function runScript(script: string): void {
	console.log(`\n▶ bun run ${script}`);
	const result = spawnSync('bun', ['run', script], {
		cwd: ROOT,
		stdio: 'inherit',
		shell: process.platform === 'win32'
	});
	if (result.error) fail(`Gagal menjalankan "bun run ${script}": ${result.error.message}`);
	if (result.status !== 0) {
		fail(
			`"bun run ${script}" gagal (exit code ${result.status}). Rilis dibatalkan sebelum file diubah.`
		);
	}
}

export function parseVersion(version: string): [number, number, number] {
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
	if (!match) fail(`Versi "${version}" bukan SemVer valid (contoh: 1.2.3).`);
	return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function bumpVersion(current: string, bump: Bump): string {
	const [major, minor, patch] = parseVersion(current);
	if (bump === 'major') return `${major + 1}.0.0`;
	if (bump === 'minor') return `${major}.${minor + 1}.0`;
	return `${major}.${minor}.${patch + 1}`;
}

export function compareVersions(a: string, b: string): number {
	const pa = parseVersion(a);
	const pb = parseVersion(b);
	for (let index = 0; index < 3; index++) {
		if (pa[index] !== pb[index]) return pa[index] - pb[index];
	}
	return 0;
}

function todayIso(): string {
	const now = new Date();
	const year = now.getFullYear();
	const month = String(now.getMonth() + 1).padStart(2, '0');
	const day = String(now.getDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
}

/** Membuat isi CHANGELOG.md (Keep a Changelog) dari data src/lib/changelog.json. */
export function renderChangelog(data: ChangelogFile): string {
	const lines: string[] = [
		'# Changelog',
		'',
		'Semua perubahan penting pada **King Trade** didokumentasikan di file ini.',
		'',
		'Format mengikuti [Keep a Changelog](https://keepachangelog.com/id-ID/1.1.0/) dan penomoran versi mengikuti [Semantic Versioning](https://semver.org/lang/id/). File ini dibuat otomatis dari `src/lib/changelog.json` (sumber data yang juga tampil di modal **Versi & Changelog** aplikasi) melalui `bun run release <patch|minor|major>` — jangan diedit manual.',
		''
	];

	for (const entry of data.entries) {
		const isUnreleased = entry.version === UNRELEASED;
		lines.push(
			isUnreleased
				? '## [Unreleased]'
				: `## [${entry.version}] - ${entry.date ?? 'Belum dirilis'}`,
			''
		);

		if (entry.title) {
			lines.push(entry.title, '');
		}

		for (const type of SECTION_ORDER) {
			const items = entry.changes.filter((change) => change.type === type);
			if (items.length === 0) continue;
			lines.push(`### ${SECTION_HEADINGS[type]}`, '');
			for (const item of items) lines.push(`- ${item.text}`);
			lines.push('');
		}
	}

	return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

function main(): void {
	const rawArgs = process.argv.slice(2);
	const flags = new Set(rawArgs.filter((arg) => arg.startsWith('-')));
	const positional = rawArgs.filter((arg) => !arg.startsWith('-'));
	const knownFlags = new Set(['--dry-run', '--no-verify', '--help', '-h']);

	for (const flag of flags) {
		if (!knownFlags.has(flag)) {
			fail(`Opsi tidak dikenal: ${flag}\n\n${HELP}`);
		}
	}

	if (flags.has('--help') || flags.has('-h')) {
		console.log(HELP);
		return;
	}
	const arg = positional[0];
	if (!arg) {
		console.log(HELP);
		process.exit(1);
	}
	if (positional.length > 1) {
		fail(`Terlalu banyak argumen: ${positional.slice(1).join(' ')}`);
	}

	const dryRun = flags.has('--dry-run');
	const verify = !flags.has('--no-verify');

	// 1. Tentukan versi berikutnya dari package.json
	const pkg = JSON.parse(readFileSync(PACKAGE_PATH, 'utf8')) as {
		version: string;
		[k: string]: unknown;
	};
	const currentVersion = pkg.version;
	const isExplicitVersion = /^\d+\.\d+\.\d+$/.test(arg);
	if (!isExplicitVersion && !['patch', 'minor', 'major'].includes(arg)) {
		fail(
			`Argumen "${arg}" tidak valid. Gunakan patch, minor, major, atau versi SemVer eksplisit (mis. 1.2.3).\n\n${HELP}`
		);
	}
	const nextVersion = isExplicitVersion ? arg : bumpVersion(currentVersion, arg as Bump);
	if (compareVersions(nextVersion, currentVersion) <= 0) {
		fail(`Versi rilis (${nextVersion}) harus lebih tinggi dari versi saat ini (${currentVersion}).`);
	}

	// 2. Baca changelog dan pastikan ada perubahan yang siap dirilis
	const changelog = JSON.parse(readFileSync(CHANGELOG_JSON_PATH, 'utf8')) as ChangelogFile;
	const unreleased = changelog.entries.find((entry) => entry.version === UNRELEASED);
	if (!unreleased) {
		fail('Entri "Unreleased" tidak ditemukan di src/lib/changelog.json.');
	}
	if (unreleased.changes.length === 0) {
		fail(
			'Belum ada perubahan di bagian [Unreleased] (src/lib/changelog.json). Tambahkan minimal satu perubahan sebelum merilis.'
		);
	}
	if (changelog.entries.some((entry) => entry.version === nextVersion)) {
		fail(`Entri versi ${nextVersion} sudah ada di src/lib/changelog.json.`);
	}

	// 3. Validasi kondisi repositori Git
	const status = runGit(['status', '--porcelain']);
	if (status.status !== 0) fail('Direktori ini bukan repositori Git yang valid.');
	if (!dryRun && status.stdout.trim() !== '') {
		fail(
			'Working tree tidak bersih. Commit atau stash perubahan terlebih dahulu agar commit rilis hanya berisi pembaruan versi dan changelog.'
		);
	}
	const branch = runGit(['branch', '--show-current']).stdout.trim();
	if (branch !== 'main') {
		fail(
			`Rilis hanya boleh dibuat dari branch "main" (branch aktif: "${branch || 'detached HEAD'}").`
		);
	}
	if (runGit(['tag', '--list', `v${nextVersion}`]).stdout.trim() !== '') {
		fail(`Tag v${nextVersion} sudah ada.`);
	}

	const releaseDate = todayIso();
	const released: ChangelogRelease = {
		version: nextVersion,
		date: releaseDate,
		title: unreleased.title,
		changes: unreleased.changes
	};
	const nextChangelog: ChangelogFile = {
		entries: [
			{ version: UNRELEASED, date: null, title: '', changes: [] },
			released,
			...changelog.entries.filter((entry) => entry.version !== UNRELEASED)
		]
	};
	const nextPkg = { ...pkg, version: nextVersion };
	const nextMarkdown = renderChangelog(nextChangelog);

	console.log(
		`King Trade rilis v${nextVersion} (sebelumnya v${currentVersion}) — ${releaseDate}`
	);
	console.log(
		`  • ${released.changes.length} perubahan dipindahkan dari [Unreleased] ke [${nextVersion}]`
	);
	console.log(`  • package.json: ${currentVersion} → ${nextVersion}`);
	console.log('  • CHANGELOG.md dibuat ulang dari src/lib/changelog.json');

	if (dryRun) {
		console.log('\n[dry-run] Tidak ada file, commit, atau tag Git yang diubah.');
		return;
	}

	// 4. Verifikasi sebelum mengubah file
	if (verify) {
		runScript('check');
		runScript('build');
	} else {
		console.log(
			'\n⚠ Verifikasi dilewati (--no-verify). Jalankan `bun run check` dan `bun run build` secara manual.'
		);
	}

	// 5. Tulis file rilis
	writeFileSync(PACKAGE_PATH, JSON.stringify(nextPkg, null, '\t') + '\n', 'utf8');
	writeFileSync(
		CHANGELOG_JSON_PATH,
		JSON.stringify(nextChangelog, null, '\t') + '\n',
		'utf8'
	);
	writeFileSync(CHANGELOG_MD_PATH, nextMarkdown, 'utf8');

	// 6. Commit rilis + annotated tag
	const add = runGit(['add', 'package.json', 'src/lib/changelog.json', 'CHANGELOG.md']);
	if (add.status !== 0) fail('Gagal men-stage file rilis ke Git.');

	const commitMessage = `chore(release): rilis v${nextVersion}`;
	const commit = runGit(['commit', '-m', commitMessage], { inherit: true });
	if (commit.status !== 0) {
		fail(
			'Commit rilis gagal dibuat (kemungkinan ditolak hook commit-msg). File rilis sudah ditulis; perbaiki lalu commit dan tag secara manual.'
		);
	}

	const tagMessage = `release: v${nextVersion} — ${released.title || releaseDate}`;
	const tag = runGit(['tag', '-a', `v${nextVersion}`, '-m', tagMessage], { inherit: true });
	if (tag.status !== 0) {
		fail(
			`Commit rilis sudah dibuat, tetapi tag v${nextVersion} gagal dibuat. Jalankan manual: git tag -a v${nextVersion} -m "${tagMessage}"`
		);
	}

	const shortSha = runGit(['rev-parse', '--short', 'HEAD']).stdout.trim();
	console.log(`\n✔ Rilis v${nextVersion} selesai dibuat.`);
	console.log(`  Commit : ${shortSha} ${commitMessage}`);
	console.log(`  Tag    : v${nextVersion} (annotated)`);
	console.log('\nLangkah berikutnya:');
	console.log('  git push origin main --follow-tags');
}

if (import.meta.main) {
	main();
}
