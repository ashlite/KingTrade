# Git Guide, Commit Conventions, Releases & Changelog — King Trade

**Applies to:** every change in the King Trade repository  
**Standards:** [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/), [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html), [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/)

This document is the mandatory reference whenever you **commit**, **merge**, or **release**. Its goal is a readable Git history, every change recorded in the app's changelog, and a clear version and tag for every release.

> **Language rule (effective 2026-12-30):** commit messages, changelog entries, documentation and all user-facing text are written in **English**. Earlier history was written in Indonesian and stays untouched.

---

## 1. Workflow Overview

```mermaid
flowchart LR
    A["Feature/fix branch\nfrom main"] --> B["Small, atomic commits\n(Conventional Commits)"]
    B --> C["Update [Unreleased]\nin src/lib/changelog.json"]
    C --> D["bun run check\n& build"]
    D --> E["Merge into main"]
    E --> F["bun run release\npatch|minor|major"]
    F --> G["Release commit +\nannotated tag vX.Y.Z"]
    G --> H["git push origin main\n--follow-tags"]
```

Core rules:

1. **Every commit** uses the Conventional Commits format: `<type>(<scope>): <description>`.
2. **Every change** is recorded under `[Unreleased]` in `src/lib/changelog.json` (which also feeds the in-app **Version & Changelog** modal).
3. **Every release** has a SemVer version, a dated changelog entry, a release commit, and an **annotated tag** `vX.Y.Z`.
4. **`main` is always stable** and releasable: all checks (`bun run check`, `bun run build`) must pass before merging.

---

## 2. Repository Setup (Once per Clone)

Each developer's local clone needs the validation hook and the commit message template enabled:

```bash
git clone <repository-url> king-trade
cd king-trade
git config core.hooksPath .githooks
git config commit.template .gitmessage
bun install
```

- `core.hooksPath .githooks` enables the `.githooks/commit-msg` hook that rejects non-conforming commit messages.
- `commit.template .gitmessage` shows the format guide when running `git commit` without `-m`.
- This configuration is local to each clone (not committed), so every contributor runs it once.

Verify the setup:

```bash
git config --get core.hooksPath    # .githooks
git config --get commit.template   # .gitmessage
```

> **Windows users:** the hook runs with the `sh` shell bundled with Git for Windows; no extra shell is needed.

> The hook's rejection messages and the `.gitmessage` template are in English and enforce the rules described here.

---

## 3. Branches & Daily Workflow

- Main branch: **`main`** (protected against force-push).
- Create a short-lived branch from `main` for each piece of work, and merge it back after the checks pass.

| Kind of work | Branch name pattern | Example |
| --- | --- | --- |
| New feature | `feat/<short>` | `feat/changelog-modal` |
| Bug fix | `fix/<short>` | `fix/coingecko-timeout` |
| Documentation | `docs/<short>` | `docs/git-guide` |
| Refactor | `refactor/<short>` | `refactor/price-store` |
| Tooling / routine | `chore/<short>` | `chore/update-deps` |
| Urgent production fix | `hotfix/<short>` | `hotfix/negative-price` |

Daily flow:

```bash
# 1. Make sure main is up to date
git switch main
git pull --ff-only

# 2. Create the working branch
git switch -c feat/changelog-modal

# 3. Small, atomic commits (see sections 4 & 6)
git add src/lib/components/ChangelogModal.svelte
git commit -m "feat(ui): add version and changelog modal"

# 4. Verify locally
bun run check
bun run build

# 5. Sync with main before merging
git fetch origin
git rebase origin/main

# 6. Push the branch and open a Pull Request (PR title follows the commit format)
git push -u origin feat/changelog-modal
```

After merging into `main`, delete the working branch (`git branch -d feat/changelog-modal`). Never commit files that are ignored by `.gitignore` (`node_modules`, `build`, `.svelte-kit`, `.env*` except `.env.example`).

---

## 4. Commit Message Convention (Mandatory)

Every commit must follow **Conventional Commits**:

```text
<type>(<scope>): <description>

[optional body: explain WHAT and WHY, wrapped at 72 columns]

[optional footer: BREAKING CHANGE: ... / Refs: #123 / Closes: #123]
```

### 4.1 Writing rules

| Rule | Correct | Wrong |
| --- | --- | --- |
| Lowercase type and scope | `feat(ui): add changelog modal` | `Feat(UI): Add changelog modal` |
| Description in **English**, imperative verb | `fix(api): handle CoinGecko timeout` | `fix(api): handles timeout` |
| Lowercase first letter, no trailing period | `docs(git): clarify the release flow` | `docs(git): Clarify the release flow.` |
| First line at most **72 characters** | `perf(chart): reduce candle re-renders` | a line longer than 72 characters |
| One blank line between subject and body | subject → blank line → body | body directly on the second line |
| One commit = one logical purpose | separate commits for feature and documentation | one commit mixing feature + refactor + docs |
| Breaking changes use `!` and a `BREAKING CHANGE:` footer | see example below | changing an API without a marker |

### 4.2 Commit types

| Type | When to use | Example |
| --- | --- | --- |
| `feat` | A new user-visible feature or capability | `feat(ui): add version badge to the top navigation` |
| `fix` | A bug fix | `fix(api): handle timeout when CoinGecko does not respond` |
| `docs` | Documentation-only changes | `docs(git): add workflow and release guide` |
| `style` | Formatting, whitespace, import order; no behavior change | `style(ui): tidy Tailwind class formatting` |
| `refactor` | Restructuring code without changing behavior | `refactor(store): split price synchronization` |
| `perf` | Performance improvement | `perf(chart): limit candle updates to the latest tick` |
| `test` | Adding or fixing tests | `test(api): add price fallback cases` |
| `build` | Build system, dependencies, Docker | `build(docker): shrink the production image` |
| `ci` | Continuous integration pipeline | `ci: run svelte-check on pull requests` |
| `chore` | Routine work, tooling, configuration | `chore(git): add commit message validation hook` |
| `revert` | Reverting a previous commit | `revert: undo price response formatting change` |

### 4.3 Recommended scopes

Use the scope closest to the area being changed. The hook accepts any lowercase scope (`[a-z0-9._/-]+`), so new scopes need no tooling change.

| Scope | Area |
| --- | --- |
| `ui` | Shared UI components, navigation, modals, layout |
| `chart` | Candlestick chart, indicators, timeframes |
| `trade` | Trade panel, order execution, slippage, fees |
| `portfolio` | Portfolio, positions, open orders, history, PnL |
| `dashboard` | Portfolio dashboard (home page): performance, cash ledger, ratings |
| `terminal` | Position-first trading terminal |
| `trading` | Shared paper-trading engine and state migrations |
| `i18n` | English migration of user-facing text and persisted enum values |
| `wallet` | Wallet modal and wallet connection |
| `agent` | AI Trading Team: agents, pipelines, playbook (today: the AI Trading Room) |
| `api` | `/api/*` endpoints and external integrations |
| `store` | State engines (`store.svelte.ts`, `agent/store.svelte.ts`) |
| `docs` | Documentation and changelog |
| `git` | Hooks, templates, release script, Git flow |
| `release` | Version release commits |
| `deps` | Dependency updates |
| `docker` | Dockerfile, docker-compose, deployment |

### 4.4 Examples of body, footer and breaking change

```text
fix(api): handle timeout when CoinGecko does not respond

The /api/prices endpoint previously waited up to 30 seconds when
CoinGecko did not respond, delaying the fallback prices. The timeout
is lowered to 5 seconds so fallback data appears sooner.

Refs: #42
```

```text
feat(api)!: change the /api/prices response shape

BREAKING CHANGE: the prices field is now an array of { symbol, price }
objects, so existing consumers must update their parsing.
```

### 4.5 Automatic enforcement

The `.githooks/commit-msg` hook automatically rejects a commit when:

- the first line does not match `<type>(<scope>): <description>` (unknown type or scope);
- the first line ends with a period or is longer than 72 characters;
- there is a body without a blank line after the subject.

Git-generated messages such as `Merge ...`, `Revert "..."`, `fixup!`, `squash!`, `amend!`, and `Reapply ...` are allowed. Do not use `git commit --no-verify` except in an emergency.

The `.gitmessage` template appears automatically when running `git commit` without `-m`:

```bash
git commit          # opens the editor with the format guide
git commit -m "fix(ui): fix the close button of the changelog modal"
```

---

## 5. Versioning (Semantic Versioning)

Version format: **`MAJOR.MINOR.PATCH`** (example `1.0.0`); Git tags always start with `v` (example `v1.0.0`).

| Component | When to bump | Example change |
| --- | --- | --- |
| **MAJOR** | A backwards-incompatible (breaking) change | API response shape changes, persisted state format changes without migration, the home page becomes a different page |
| **MINOR** | A new, backwards-compatible feature | adding the changelog modal, adding a new dashboard page |
| **PATCH** | A bug fix or a small compatible change | fixing an API timeout, fixing the mobile layout |

Example release sequence: `1.0.0` → `1.0.1` (patch) → `1.1.0` (new feature) → `2.0.0` (breaking change). Optional pre-releases may use a pre-release suffix such as `v1.1.0-rc.1`.

**Single source of version truth:** `package.json` (`version`). It is read by `src/lib/changelog.ts` as `APP_VERSION` and shown in the version badge in `TopNav.svelte` and in the **Version & Changelog** modal. The version in `package.json`, the newest entry in `src/lib/changelog.json`, the heading in `CHANGELOG.md` and the Git tag **must match**.

---

## 6. Changelog — Mandatory for Every Change

All changes are recorded in **one data source**: `src/lib/changelog.json`. The app uses it (the **Version & Changelog** modal) and the release script uses it to regenerate `CHANGELOG.md`.

### 6.1 When to write a changelog entry

Whenever you make a change (feature, fix, documentation, tooling, dependency or security), add at least one entry to the `Unreleased` section **in the same commit** as the change:

```json
{
  "entries": [
    {
      "version": "Unreleased",
      "date": null,
      "title": "",
      "changes": [
        {
          "type": "fixed",
          "text": "The changelog modal close button now responds to the Escape key in every browser."
        }
      ]
    }
  ]
}
```

### 6.2 Change categories

| `type` value | Heading in `CHANGELOG.md` | Label in the app | Use for |
| --- | --- | --- | --- |
| `added` | `### Added` | Added | New features or capabilities |
| `changed` | `### Changed` | Changed | Changes to existing behavior |
| `deprecated` | `### Deprecated` | Deprecated | Features that will be removed |
| `removed` | `### Removed` | Removed | Removed features |
| `fixed` | `### Fixed` | Fixed | Bug fixes |
| `security` | `### Security` | Security | Security fixes and hardening |

Write entries from the user's point of view (the impact they feel), not as a list of changed files. Fill the release `title` with a short summary when moving `Unreleased` to a version (it may be empty for the `Unreleased` entry).

### 6.3 File rules

- `src/lib/changelog.json` is the **only manually edited source**.
- `CHANGELOG.md` is **regenerated automatically** by `bun run release ...` — do not edit it by hand, otherwise it drifts from the app's data.
- Entry order: `Unreleased` always first, followed by newest → oldest release.
- An empty `Unreleased` entry (`changes: []`) is hidden in the app modal.

> `scripts/release.ts` renders the English headings (`Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security`) and every entry in `src/lib/changelog.json` is written in English. Do not translate or edit `CHANGELOG.md` by hand — edit `src/lib/changelog.json` and regenerate the file.

---

## 7. Release Process & Release Tags

Each release produces **one release commit** and **one annotated tag**. Run it from the `main` branch with a clean working tree.

### 7.1 Release steps (recommended — automated)

```bash
# 1. Make sure you are on main with a clean working tree
git switch main
git status

# 2. Make sure [Unreleased] in src/lib/changelog.json contains the changes
#    (optional) fill the "title" field with a release summary

# 3. Run the release script
bun run release patch          # bug fix:        1.0.0 -> 1.0.1
bun run release minor          # new feature:    1.0.0 -> 1.1.0
bun run release major          # breaking change: 1.0.0 -> 2.0.0
bun run release 1.2.0          # or set the version explicitly

# 4. Push the commit and the tag
git push origin main --follow-tags
```

What `scripts/release.ts` (`bun run release`) does:

1. Validates the version argument and makes sure the new version is higher than the one in `package.json`.
2. Checks that the working tree is clean, the active branch is `main`, the tag `vX.Y.Z` does not exist yet, and `[Unreleased]` has at least one change.
3. Runs `bun run check` and then `bun run build`; on failure the release is aborted before any file is changed.
4. Moves the `Unreleased` entry to a dated release (`version`, `date`, `title`) and creates a fresh empty `Unreleased` entry in `src/lib/changelog.json`.
5. Updates `version` in `package.json` and regenerates `CHANGELOG.md`.
6. Creates the release commit `chore(release): release vX.Y.Z` and the annotated tag `vX.Y.Z` with the message `release: vX.Y.Z — <release summary>`.

Script options:

```bash
bun run release minor --dry-run     # show the plan without changing files/Git
bun run release patch --no-verify   # skip check + build (emergencies only)
bun run release --help              # help
```

> The release commit message is `chore(release): release vX.Y.Z`. Do not amend release commits to reword them.

### 7.2 Manual release steps (fallback)

If the script cannot be used:

```bash
# 1. Change the version in package.json (e.g. 1.1.0)
#    and move the Unreleased entry -> "1.1.0" with today's date in src/lib/changelog.json

# 2. Regenerate CHANGELOG.md from the data
bun -e "import { readFileSync, writeFileSync } from 'node:fs'; import { renderChangelog } from './scripts/release.ts'; writeFileSync('CHANGELOG.md', renderChangelog(JSON.parse(readFileSync('src/lib/changelog.json', 'utf8'))));"

# 3. Verify and commit the release
bun run check
bun run build
git add package.json src/lib/changelog.json CHANGELOG.md
git commit -m "chore(release): release v1.1.0"

# 4. Annotated tag (mandatory -a)
git tag -a v1.1.0 -m "release: v1.1.0 — <release summary>"

# 5. Push
git push origin main --follow-tags
```

### 7.3 Release tag rules

- Use an **annotated tag** (`git tag -a`), not a lightweight tag, so it stores the author, date and release message.
- The tag name is always `vX.Y.Z` and matches `version` in `package.json` and the newest entry in `src/lib/changelog.json` exactly.
- Tags that have been pushed **must not be deleted or moved**; to fix a release, create a new patch release.
- Inspection commands:

```bash
git tag -l 'v*'                      # list release tags
git show v1.0.0                      # annotated tag details + release commit
git describe --tags --abbrev=0       # nearest tag to HEAD
git log --oneline --decorate -10     # commit history & tag positions
git push origin v1.1.0               # push one specific tag (optional)
```

---

## 8. Hotfixes & Rollbacks

**Production hotfix:**

```bash
git switch main
git switch -c hotfix/<short>
# fix the bug + add a "fixed" entry to [Unreleased] in src/lib/changelog.json
bun run check && bun run build
git commit -am "fix(<scope>): <fix description>"
git switch main
git merge --ff-only hotfix/<short>
bun run release patch
git push origin main --follow-tags
```

**Rolling back a change:**

```bash
git revert <commit-sha>       # creates a new revert commit, history stays intact
# add a changelog entry (fixed/changed), then release a patch:
bun run release patch
```

Avoid `git reset --hard` or `git push --force` on `main`: they destroy published history.

---

## 9. Checklist Before Commit & Release

**Every commit:**

- [ ] Message follows `<type>(<scope>): <description>` (≤ 72 characters, no trailing period, English).
- [ ] The change is recorded under `[Unreleased]` in `src/lib/changelog.json` (same commit).
- [ ] `bun run check` finishes with **0 errors, 0 warnings**.
- [ ] No secret or ignored files are staged (`.env`, `node_modules`, `build`).

**Every release:**

- [ ] On `main` with a clean working tree.
- [ ] `bun run build` succeeds.
- [ ] `bun run release patch|minor|major` completes without errors (commit `chore(release): release vX.Y.Z` + tag `vX.Y.Z`).
- [ ] `git show vX.Y.Z` shows the correct annotated tag and commit.
- [ ] The in-app **Version & Changelog** modal shows the new version and its changes.
- [ ] `git push origin main --follow-tags` succeeds.

---

## 10. Quick Git Command Reference

| Need | Command |
| --- | --- |
| Check status & changes | `git status` / `git diff` |
| Stage part of the changes | `git add <file>` |
| Commit with the convention | `git commit -m "feat(scope): description"` |
| Commit with the template | `git commit` |
| Short history | `git log --oneline --decorate` |
| Sync a branch with main | `git fetch origin && git rebase origin/main` |
| Release a new version | `bun run release patch\|minor\|major` |
| Push code + tags | `git push origin main --follow-tags` |
| List tags | `git tag -l 'v*'` |
| Safely undo a commit | `git revert <sha>` |
