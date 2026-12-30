# King Trade — Solana Trading Terminal

**Version:** `1.6.0` (Semantic Versioning) — the full history is in [CHANGELOG.md](CHANGELOG.md) and in the in-app **Version & Changelog** modal.

King Trade is a web trading terminal for the **Solana** ecosystem in **Paper Trading Mode**, built with **Bun**, **SvelteKit 3 (Svelte 5 runes)**, **Tailwind CSS v4** and **TradingView Lightweight Charts v5**. The app is **closed to the public**: every page and API sits behind **Firebase Authentication** sign-in and **Master Admin** approval, with user data stored in **Cloud Firestore**.

> **Product direction — the overhaul (in progress):** the product is moving to (1) **English** everywhere, (2) a **portfolio dashboard as the home page** that tracks paper-wallet performance and transactions, shows the decision and discussion behind every position, lets the user rate each **closed** position (1–5 stars + comment, with the rating date), and allows deposits and withdrawals of up to 10,000 USDC, (3) a **position-first terminal**, and (4) an **AI Trading Team** of six agents in which only the Supervisor executes orders. The requirements are in [docs/PRD.md](docs/PRD.md), the work plan is in [docs/DEVELOPMENT_PLAN.md](docs/DEVELOPMENT_PLAN.md), and the team design is in [docs/AI_TEAM.md](docs/AI_TEAM.md). Until the English migration ships, the **interface** still shows Indonesian labels; the documentation is already in English.

## Documentation

- [CHANGELOG.md](CHANGELOG.md) — changelog and release history (Keep a Changelog format; generated at release time).
- [Firebase Authentication, Approval & AI Limits guide](docs/AUTH_FIREBASE.md) — Firebase project setup, Authentication, Firestore, service account, environment, the Master Admin flow, the AI quota, endpoints and troubleshooting.
- [Git guide: commit conventions, releases & changelog](docs/GIT_WORKFLOW.md) — commit message rules, branching, Semantic Versioning, release tags and the changelog obligation for every change.
- [Product Requirements Document (PRD)](docs/PRD.md) — product vision, the overhaul requirements (`LANG`, `DASH`, `TERM`, `TEAM`), carried-over capabilities and roadmap.
- [Architecture documentation](docs/ARCHITECTURE.md) — project structure, data flow, internal APIs, state management, technical notes and the target architecture.
- [AI Trading Team design](docs/AI_TEAM.md) — target design of the AI system: six agents (Supervisor, Hunter, Researcher, Analyst, Advocate, Coach), of which only the Supervisor executes orders; pipelines, hard filters, the playbook and its rules, data sources and the keys they need, state and the new agent page. Not yet implemented.
- [AI Agent design — current system](docs/AI_AGENT.md) — the ten-module design (opportunity scanner, Whale Scrapper, Bull/Bear/Chair debate, weekly retrospective, per-module model routing) that is implemented in v1.6.0. Superseded by the AI Trading Team design.
- [Development plan](docs/DEVELOPMENT_PLAN.md) — phases, tasks, data model, migrations, risks and acceptance criteria for the overhaul.

## Main Features (v1.6.0)

- **Firebase Authentication & closed access** — email/password, Google and password reset sign-in. New users start as *pending approval*; only `approved` users can use the Terminal, the AI Trading Room and the API.
- **Master Admin & admin panel (`/admin`)** — the first user automatically becomes Master Admin and can approve/suspend users, search and filter users, monitor daily AI usage and set **AI quota limits** (`dailyAiRuns`, `dailyAiCostUsd`) per user.
- **Full Solana market** — ±1,500+ Solana coins from the Jupiter Token API v2 (60-second cache) with price, 24-hour change, volume, liquidity and market cap; always sorted by market cap per category (All, Watchlist, L1, DeFi, Meme, Oracle, Stable, Other); search by symbol/name/mint; favorites; incremental rendering.
- **Real-time candlestick chart** with `1m`–`1d` timeframes, a volume histogram, `MA(7/25)` indicators and an OHLCV readout.
- **Trade panel (market & limit)** with slippage settings, priority fee (`Normal`, `Fast`, `Turbo`) and output estimates.
- **Order book & recent trades** — click a price to fill the limit-order form.
- **Paper trading portfolio** (`10,000 USDC`, `12.5 SOL`, `850 JUP`) with unrealized/realized PnL, open orders, history and a `Reset Demo` button.
- **Per-user cloud sync (Cloud Firestore)** — favorites, active pair, timeframe, paper portfolio, orders/history, model routing (including custom configuration), presets, guardrails, automation, whale watchlist, playbook and AI agent history are stored in Firestore `users/{uid}/appState/{trading|agent}` and therefore follow the user across devices. `localStorage` is only an offline cache per UID; the sync status and a manual sync button are in the TopNav account menu.
- **Solana wallet modal** supporting Paper Trading mode and detecting the Phantom, Solflare and Backpack extensions.
- **AI Trading Room (`/agent`)** — 10 OpenRouter agent modules: scheduled opportunity scanning while the Auto-Trader is on (configurable intensity), a Whale Scrapper that finds and refreshes the positions of the top 100 wallets every 3 days plus a trade-notification webhook (Helius), wallet analysis, the Bull/Bear/Chair debate, risk guardrails, auto paper trading and weekly introspection with a versioned playbook. Every AI action counts against the user's daily quota.
- **Server automation (cron)** — every automatic operation (discovery and auto-debate/auto-paper trading, the Whale Scrapper, whale webhook signal processing, limit-order fills, weekly reviews) runs **on the server** through the internal cron-like scheduler (on by default) and/or the secret-protected `GET/POST /api/cron/automation` endpoint (`CRON_SECRET`), so it keeps running without the web app being open. The resulting state is stored in Firestore and pulled by the UI through cloud sync.
- **In-app version & changelog** — the version badge in the top navigation opens the release history modal on the Terminal and the AI Agent page.

## Firebase Authentication & Access Control

The app **must** be connected to Firebase Authentication + Cloud Firestore before it can be used. The flow in short:

1. The browser signs in through the Firebase Web SDK (email/password, Google or password reset) and sends an **ID token** to the server.
2. The server verifies the ID token (Google JWKS via `jose`) and reads/writes Firestore through a **service account** (REST API) — the browser never talks to Firestore directly (`firestore.rules` denies all client access).
3. The **first user** to sign in automatically becomes the **Master Admin** (atomic bootstrap on `meta/bootstrap`). Every later user is created as `pending` with the default limits of `20` AI actions/day and `$0.50`/day.
4. The Master Admin approves/suspends users and edits limits in **`/admin`**. The AI quota is enforced on the server (reset at 00:00 WIB) on the scan, wallet-analysis, debate and weekly-review endpoints; when exhausted the server answers `429` (`AI_RUN_LIMIT` / `AI_COST_LIMIT`).
5. Every `/api/*` endpoint except `/api/health` and `/api/auth/*` is protected in `src/hooks.server.ts` (the cron and webhook endpoints verify their own secret). `pending`/`suspended` users are rejected with `403`.

### Required Environment

Copy `.env.example` → `.env` and fill in:

| Variable | Kind | Description |
| --- | --- | --- |
| `PUBLIC_FIREBASE_API_KEY`, `PUBLIC_FIREBASE_AUTH_DOMAIN`, `PUBLIC_FIREBASE_PROJECT_ID`, `PUBLIC_FIREBASE_APP_ID` | Public (runtime) | Firebase web app configuration. Read at runtime — a server restart is enough after changing them. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` **or** `FIREBASE_SERVICE_ACCOUNT_BASE64` **or** `FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` | Server secret | Service-account credentials for ID token verification and Firestore access. Never commit them. |
| `OPENROUTER_API_KEY`, `OPENROUTER_SITE_URL`, `OPENROUTER_APP_NAME` | Optional | Live LLM inference in the AI Trading Room (without them → deterministic simulation mode). |
| `SOLANA_RPC_URL` | Optional | Full Solana RPC URL for live on-chain wallet analysis. |
| `HELIUS_API_KEY`, `WHALE_WEBHOOK_SECRET`, `PUBLIC_APP_URL` | Optional | Whale Scrapper integration: registers/updates a Helius webhook for the top 100 wallets pointing to `PUBLIC_APP_URL/api/webhooks/whale` and verifies the trade-notification secret. Without them the Whale Scrapper still runs in simulation mode without a webhook. |
| `CRON_SECRET` | Server secret (optional) | Secret for the external cron trigger `GET/POST /api/cron/automation` (`Authorization: Bearer <secret>`, `x-cron-secret` or `?secret=`). The internal scheduler runs without it. |
| `AUTOMATION_SCHEDULER_ENABLED` | Optional | Default `true`. Set `false` to disable the internal scheduler and rely on the external cron only. |
| `AUTOMATION_TICK_SECONDS` | Optional | Internal scheduler tick interval in seconds (10–3600, default `60`). |

When the Firebase environment is incomplete, the app shows a setup guide screen and **does not expose any data**. The step-by-step guide (creating the project, enabling providers, Firestore rules, the service account, writing `.env`, troubleshooting) is in **[docs/AUTH_FIREBASE.md](docs/AUTH_FIREBASE.md)**.

## Running the Project (Bun)

```bash
# Install dependencies
bun install

# Prepare the environment (required for Firebase; see docs/AUTH_FIREBASE.md)
cp .env.example .env
# edit .env → fill in PUBLIC_FIREBASE_* and FIREBASE_SERVICE_ACCOUNT_JSON

# Start the development server
bun run dev -- --port 5173

# Type check & Svelte diagnostics
bun run check

# Regenerate CHANGELOG.md from src/lib/changelog.json (without releasing)
bun -e "import { readFileSync, writeFileSync } from 'node:fs'; import { renderChangelog } from './scripts/release.ts'; writeFileSync('CHANGELOG.md', renderChangelog(JSON.parse(readFileSync('src/lib/changelog.json', 'utf8'))));"

# Production build (@sveltejs/adapter-bun)
bun run build

# Preview the production build
bun run preview
```

## Server Automation (Cron Job)

The web app does not need to be open for the automation to run. On server start, the `init` hook (`src/hooks.server.ts`) starts the internal scheduler, which checks the state of approved users every `AUTOMATION_TICK_SECONDS` (default 60 seconds):

- **Auto-discovery & auto-debate/auto-paper** while the Auto-Trader is ON and `dailyScanEnabled` (position slots, AI quota, LLM budget and guardrails are still enforced).
- **Whale Scrapper** every 3 days + Helius webhook synchronization.
- **Whale webhook inbox** processed by the server: `smart_money` analysis, then optional debate/auto-paper trading when `autoTradeWhaleSignals` is on.
- **Limit orders** are checked and filled automatically when the price reaches the trigger.
- **Weekly introspection** according to the day/time (WIB) configured in the agent settings (mode `review-and-approve` or `auto-apply-bounded`).

The resulting state is written to Firestore (`users/{uid}/appState/{agent,trading}`) and AI quota/cost is recorded on the user profile. Because the app is closed, the scheduler only looks at accounts with status `approved`.

### External cron (optional)

To use an external cron job (host crontab, Coolify scheduled task or a container cron), set `CRON_SECRET` in `.env` and call:

```bash
# every minute — run all approved users
* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" \
  https://your-domain.example/api/cron/automation >> /var/log/king-trade-cron.log 2>&1
```

> The endpoint accepts `GET` and `POST`. When sending `POST` from a client that posts a form body, include the header `Content-Type: application/json` (e.g. `curl -X POST -H "Content-Type: application/json" -d '{}' ...`) so the SvelteKit CSRF protection does not reject it; the `GET` example above is unaffected.

Target a single account by adding `?uid=<firebase-uid>`. When using the external cron alone, set `AUTOMATION_SCHEDULER_ENABLED=false` to avoid two triggers (the internal scheduler and the endpoint already lock each other with single-flight per cycle).

Alternative on a host that runs Bun directly (no HTTP):

```cron
* * * * * cd "/path/to/king-trade" && /usr/local/bin/bun run automation:tick >> /var/log/king-trade-automation.log 2>&1
```

With Docker (`docker compose up -d --build`), the internal scheduler is enabled automatically inside the `king-trade` container; no extra cron is needed.

### Docker (healthcheck uses the public `/api/health` endpoint)

```bash
cp .env.example .env   # fill in the Firebase env and optional OpenRouter / CRON_SECRET
docker compose up -d --build
docker compose logs -f king-trade
```

`docker-compose.yml` already declares every variable from `.env.example` (`HOST`, `PORT`, `PUBLIC_FIREBASE_*`, the Firebase service-account credentials, OpenRouter, Solana, `CRON_SECRET`, `AUTOMATION_SCHEDULER_ENABLED`, `AUTOMATION_TICK_SECONDS`) with default values. Fill in `.env` and start/restart the container — there is no need to edit `docker-compose.yml`.

> **The first user to register automatically becomes the Master Admin.** Register your own admin account right after the first deployment, before sharing the app URL. All transactions run safely in **Paper Trading Mode** without touching real funds.

## Git & Releases

The repository uses **Conventional Commits**, **Semantic Versioning** and **Keep a Changelog**; full details are in [docs/GIT_WORKFLOW.md](docs/GIT_WORKFLOW.md). Commit messages are written in **English**.

```bash
# Once per clone: enable the commit validation hook & message template
git config core.hooksPath .githooks
git config commit.template .gitmessage

# Required commit format: <type>(<scope>): <description>
# Example: feat(ui): add version and changelog modal
```

| Commit type | When to use |
| --- | --- |
| `feat` | New feature |
| `fix` | Bug fix |
| `docs` | Documentation only |
| `style` / `refactor` / `perf` | Formatting, restructuring or optimization without a new feature |
| `test` / `build` / `ci` | Tests, build/dependencies, CI pipeline |
| `chore` | Tooling, configuration, routine work |
| `revert` | Reverting a previous commit |

Breaking changes are marked with `!` in the header and a `BREAKING CHANGE: ...` footer. The `.githooks/commit-msg` hook rejects commit messages that do not follow the format.

### Releasing a New Version

```bash
# 1. Make sure you are on main with a clean working tree
git switch main
git status

# 2. Make sure [Unreleased] in src/lib/changelog.json contains the changes
#    (optional) fill "title" with a release summary

# 3. Run the release: bump the version, regenerate CHANGELOG.md, check + build,
#    create the commit "chore(release): release vX.Y.Z" and the annotated tag "vX.Y.Z"
bun run release patch    # or: minor | major | an explicit version (e.g. 1.2.0)

# 4. Push the commit and the tag
git push origin main --follow-tags
```

Additional options: `bun run release minor --dry-run` (simulate without changing files/Git), `bun run release patch --no-verify` (skip `check` + `build`, emergencies only) and `bun run release --help`.
