#!/usr/bin/env bun
/**
 * King Trade release script.
 *
 * Moves the `Unreleased` entry in src/lib/changelog.json into a versioned release,
 * updates package.json, regenerates CHANGELOG.md, runs verification, and then
 * creates the release commit and annotated Git tag.
 *
 * Usage:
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
	added: 'Added',
	changed: 'Changed',
	deprecated: 'Deprecated',
	removed: 'Removed',
	fixed: 'Fixed',
	security: 'Security'
};

const SECTION_ORDER: ChangeType[] = [
	'added',
	'changed',
	'deprecated',
	'removed',
	'fixed',
	'security'
];

const HELP = `King Trade — release script

Usage:
  bun run release <patch|minor|major>    Bump the version following Semantic Versioning
  bun run release <x.y.z>                Set an explicit SemVer version

Options:
  --dry-run      Show the release plan without changing files or Git
  --no-verify    Skip "bun run check" and "bun run build"
  -h, --help     Show this help

What it does:
  1. Checks that the working tree is clean, the branch is "main" and the tag does not exist yet
  2. Moves [Unreleased] in src/lib/changelog.json into a new release
  3. Updates the version in package.json and regenerates CHANGELOG.md
  4. Runs verification (check + build) before writing the files
  5. Creates the commit "chore(release): release vX.Y.Z" and the annotated tag "vX.Y.Z"

When finished: git push origin main --follow-tags`;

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
	if (result.error) fail(`Failed to run git: ${result.error.message}`);
	return { status: result.status ?? 1, stdout: result.stdout ?? '' };
}

function runScript(script: string): void {
	console.log(`\n▶ bun run ${script}`);
	const result = spawnSync('bun', ['run', script], {
		cwd: ROOT,
		stdio: 'inherit',
		shell: process.platform === 'win32'
	});
	if (result.error) fail(`Failed to run "bun run ${script}": ${result.error.message}`);
	if (result.status !== 0) {
		fail(
			`"bun run ${script}" failed (exit code ${result.status}). Release cancelled before changing any files.`
		);
	}
}

export function parseVersion(version: string): [number, number, number] {
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
	if (!match) fail(`Version "${version}" is not valid SemVer (example: 1.2.3).`);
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

/** Builds the contents of CHANGELOG.md (Keep a Changelog) from src/lib/changelog.json. */
export function renderChangelog(data: ChangelogFile): string {
	const lines: string[] = [
		'# Changelog',
		'',
		'All notable changes to **King Trade** are documented in this file.',
		'',
		'The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versioning follows [Semantic Versioning](https://semver.org/). This file is generated automatically from `src/lib/changelog.json` (the same data shown in the in-app **Version & Changelog** modal) by `bun run release <patch|minor|major>` — do not edit it by hand.',
		''
	];

	for (const entry of data.entries) {
		const isUnreleased = entry.version === UNRELEASED;
		lines.push(
			isUnreleased
				? '## [Unreleased]'
				: `## [${entry.version}] - ${entry.date ?? 'Not released yet'}`,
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
			fail(`Unknown option: ${flag}\n\n${HELP}`);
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
		fail(`Too many arguments: ${positional.slice(1).join(' ')}`);
	}

	const dryRun = flags.has('--dry-run');
	const verify = !flags.has('--no-verify');

	// 1. Determine the next version from package.json
	const pkg = JSON.parse(readFileSync(PACKAGE_PATH, 'utf8')) as {
		version: string;
		[k: string]: unknown;
	};
	const currentVersion = pkg.version;
	const isExplicitVersion = /^\d+\.\d+\.\d+$/.test(arg);
	if (!isExplicitVersion && !['patch', 'minor', 'major'].includes(arg)) {
		fail(
			`Invalid argument "${arg}". Use patch, minor, major, or an explicit SemVer version (e.g. 1.2.3).\n\n${HELP}`
		);
	}
	const nextVersion = isExplicitVersion ? arg : bumpVersion(currentVersion, arg as Bump);
	if (compareVersions(nextVersion, currentVersion) <= 0) {
		fail(`The release version (${nextVersion}) must be higher than the current version (${currentVersion}).`);
	}

	// 2. Read the changelog and make sure there are changes ready to release
	const changelog = JSON.parse(readFileSync(CHANGELOG_JSON_PATH, 'utf8')) as ChangelogFile;
	const unreleased = changelog.entries.find((entry) => entry.version === UNRELEASED);
	if (!unreleased) {
		fail('The "Unreleased" entry was not found in src/lib/changelog.json.');
	}
	if (unreleased.changes.length === 0) {
		fail(
			'There are no changes under [Unreleased] (src/lib/changelog.json). Add at least one change before releasing.'
		);
	}
	if (changelog.entries.some((entry) => entry.version === nextVersion)) {
		fail(`The version entry ${nextVersion} already exists in src/lib/changelog.json.`);
	}

	// 3. Validate the Git repository state
	const status = runGit(['status', '--porcelain']);
	if (status.status !== 0) fail('This directory is not a valid Git repository.');
	if (!dryRun && status.stdout.trim() !== '') {
		fail(
			'The working tree is not clean. Commit or stash your changes first so the release commit contains only the version and changelog updates.'
		);
	}
	const branch = runGit(['branch', '--show-current']).stdout.trim();
	if (branch !== 'main') {
		fail(
			`Releases can only be created from the "main" branch (current branch: "${branch || 'detached HEAD'}").`
		);
	}
	if (runGit(['tag', '--list', `v${nextVersion}`]).stdout.trim() !== '') {
		fail(`Tag v${nextVersion} already exists.`);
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
		`King Trade release v${nextVersion} (was v${currentVersion}) — ${releaseDate}`
	);
	console.log(
		`  • ${released.changes.length} changes moved from [Unreleased] to [${nextVersion}]`
	);
	console.log(`  • package.json: ${currentVersion} → ${nextVersion}`);
	console.log('  • CHANGELOG.md regenerated from src/lib/changelog.json');

	if (dryRun) {
		console.log('\n[dry-run] No files, commits or Git tags were changed.');
		return;
	}

	// 4. Verify before changing any files
	if (verify) {
		runScript('check');
		runScript('build');
	} else {
		console.log(
			'\n⚠ Verification skipped (--no-verify). Run `bun run check` and `bun run build` manually.'
		);
	}

	// 5. Write the release files
	writeFileSync(PACKAGE_PATH, JSON.stringify(nextPkg, null, '\t') + '\n', 'utf8');
	writeFileSync(
		CHANGELOG_JSON_PATH,
		JSON.stringify(nextChangelog, null, '\t') + '\n',
		'utf8'
	);
	writeFileSync(CHANGELOG_MD_PATH, nextMarkdown, 'utf8');

	// 6. Release commit + annotated tag
	const add = runGit(['add', 'package.json', 'src/lib/changelog.json', 'CHANGELOG.md']);
	if (add.status !== 0) fail('Failed to stage the release files in Git.');

	const commitMessage = `chore(release): release v${nextVersion}`;
	const commit = runGit(['commit', '-m', commitMessage], { inherit: true });
	if (commit.status !== 0) {
		fail(
			'The release commit could not be created (probably rejected by the commit-msg hook). The release files were written; fix the issue, then commit and tag manually.'
		);
	}

	const tagMessage = `release: v${nextVersion} — ${released.title || releaseDate}`;
	const tag = runGit(['tag', '-a', `v${nextVersion}`, '-m', tagMessage], { inherit: true });
	if (tag.status !== 0) {
		fail(
			`The release commit was created, but tag v${nextVersion} could not be created. Run manually: git tag -a v${nextVersion} -m "${tagMessage}"`
		);
	}

	const shortSha = runGit(['rev-parse', '--short', 'HEAD']).stdout.trim();
	console.log(`\n✔ Release v${nextVersion} created.`);
	console.log(`  Commit : ${shortSha} ${commitMessage}`);
	console.log(`  Tag    : v${nextVersion} (annotated)`);
	console.log('\nNext steps:');
	console.log('  git push origin main --follow-tags');
}

if (import.meta.main) {
	main();
}
