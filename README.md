# King Trade - Solana Trading Terminal

**Version:** `3.0.0` (Semantic Versioning) - the full history is in [CHANGELOG.md](CHANGELOG.md) and in the in-app **Version & Changelog** modal.

King Trade is a web trading terminal for the **Solana** ecosystem in **Paper Trading Mode**, built with **Bun**, **SvelteKit 3 (Svelte 5 runes)**, **Tailwind CSS v4** and **TradingView Lightweight Charts v5**. The app is **closed to the public**: every page and API sits behind **Firebase Authentication** sign-in and **Master Admin** approval, with user data stored in **Cloud Firestore**.

## Documentation

- [CHANGELOG.md](CHANGELOG.md) - changelog and release history (Keep a Changelog format; generated at release time).
- [Firebase Authentication, Approval & AI Limits guide](docs/AUTH_FIREBASE.md) - Firebase project setup, Authentication, Firestore, service account, environment, the Master Admin flow, the AI quota, endpoints and troubleshooting.
- [Git guide: commit conventions, releases & changelog](docs/GIT_WORKFLOW.md) - commit message rules, branching, Semantic Versioning, release tags and the changelog obligation for every change.
- [Product Requirements Document (PRD)](docs/PRD.md) - product vision, requirements (`LANG`, `DASH`, `TERM`, `TEAM`), carried-over capabilities and roadmap.
- [Architecture documentation](docs/ARCHITECTURE.md) - project structure, data flow, internal APIs, state management and technical notes.
- [AI Trading Team design](docs/AI_TEAM.md) - design of the six-agent AI system (Supervisor, Hunter, Researcher, Analyst, Advocate, Coach), pipelines, hard filters, the initial playbook, data sources (including the TEAM-0 data-source check), security and state.
- [Development plan](docs/DEVELOPMENT_PLAN.md) - phases, tasks, data model, migrations, risks and acceptance criteria for the overhaul.

## Main Features (v3.0.0)

- **Portfolio Dashboard (`/`)** - paper-wallet equity and performance chart, summary cards (equity, cash, unrealized/realized PnL, net performance, win rate, profit factor, average rating), cash deposits/withdrawals up to 10,000 USDC with a cash ledger, open and closed positions tables, and a URL-synced position detail drawer. Every position shows the decision record behind it (Supervisor action, reasoning and each agent's contribution), take-profit steps, virtual stop-loss and reviews when watched, fill timeline and notes. Closed positions can be rated 1-5 stars with a comment and can ask the AI team for a short comment on the close.
- **Position-first terminal (`/terminal`)** - open positions with live PnL and a team-watch toggle, watchlist, token search and Browse all markets view, chart, order book, market and limit orders with slippage and priority fee, limit orders filled by the server, and Close position with an optional closing note.
- **AI Trading Team (`/agent`)** - six OpenRouter agents that work together as a trading desk: **Supervisor** (portfolio manager, the only executor), **Hunter** (new tokens), **Researcher** (social, news and narrative), **Analyst** (real candles and indicators), **Advocate** (reasons not to trade, virtual stop-loss) and **Coach** (introspection and playbook). One executor: only the Supervisor's decisions reach the shared paper-trading engine, after mechanical validation only (a well-formed, fundable instruction). Risk preferences - confidence, position sizes, number of positions, daily loss, slippage - are playbook rules, not hard-coded limits.
- **Playbook and manual introspection** - versioned rules per agent (initial playbook version 1 for every new or reset account), editable by the user with rollback, approval or auto-apply. The Coach runs only when the user triggers an introspection, reviews every position closed since the previous run, weighs the user's star rating and comment next to the result and process, and proposes a playbook revision. No weekly schedule.
- **Data sources and honest degradation** - real OHLCV candles from GeckoTerminal (Birdeye optional) with a shared indicator library (RSI, VWAP, MA, volume profile, approximate order flow); new-token discovery from pump.fun (primary), Raydium and Jupiter with DexScreener enrichment; deterministic hard filters (top-10 holders, liquidity, developer wallet) run before any LLM call; optional Helius on-chain checks, optional web-search API (Brave, Exa or Tavily), optional CoinGecko/CoinMarketCap trending, RSS news and optional whale input (off by default). Missing sources are reported as *not verified* or *unavailable*, never guessed.
- **Token resolution** - `GET /api/tokens?mints=` turns any mint into a token record (DexScreener for pooled tokens, pump.fun data for bonding-curve tokens; 60-second cache). The client merges resolved tokens into its list whenever a position, open order, pending proposal or watchlist refers to them, so Hunter-discovered tokens can be shown, paper-traded and valued correctly.
- **Autonomous server automation** - the server scheduler (no browser needed) runs the team loop: limit orders, team-watch plans, take-profit and virtual stop-loss triggers, position reviews and bad-news emergency alerts first, then the Supervisor market regime check, scheduled Hunter/Researcher/Analyst scans and pending proposals, under a per-user time budget. Resumable proposals record every stage, including skipped ones (for example *Analyst skipped: no real candles*). The Whale Scrapper and webhook remain behind the optional whale input.
- **Execution modes** - `Advisory` (report only), `Semi-auto` (valid decisions wait for the user's approval and expire after 30 minutes) and `Auto-paper` (valid decisions execute on the server through the shared engine).
- **Per-user cloud sync (Cloud Firestore)** - trading state (schema version 2: mint-keyed positions, cash ledger, ratings, notes, team watch) and agent state (schema version 2: settings, activity, playbook, introspections, optional whale data) are stored in `users/{uid}/appState/{trading|agent}` and follow the user across devices. Legacy v1 trading and ten-module agent states migrate automatically and idempotently. `localStorage` is only an offline cache per UID.
- **Firebase Authentication & closed access** - email/password, Google and password reset sign-in; pending/approved/suspended users; Master Admin panel at `/admin` to approve users and edit daily AI quota limits (`dailyAiRuns`, `dailyAiCostUsd` reset at 00:00 WIB). One AI action is counted per live agent call and its estimated OpenRouter cost; deterministic filters, triggers, approvals and watch toggles are free. Without `OPENROUTER_API_KEY` the whole team runs in deterministic simulation mode (`source: "simulated"`).

## Firebase Authentication & Access Control

The app **must** be connected to Firebase Authentication + Cloud Firestore before it can be used. The flow in short:

1. The browser signs in through the Firebase Web SDK (email/password, Google or password reset) and sends an **ID token** to the server.
2. The server verifies the ID token (Google JWKS via `jose`) and reads/writes Firestore through a **service account** (REST API) - the browser never talks to Firestore directly (`firestore.rules` denies all client access).
3. The **first user** to sign in automatically becomes the **Master Admin** (atomic bootstrap on `meta/bootstrap`). Every later user is created as `pending` with the default limits of `20` AI actions/day and `$0.50`/day.
4. The Master Admin approves/suspends users and edits limits in **`/admin`**. The AI quota is enforced on the server (reset at 00:00 WIB); when exhausted the server answers `429` (`AI_RUN_LIMIT` / `AI_COST_LIMIT`).
5. Every `/api/*` endpoint except `/api/health` and `/api/auth/*` is protected in `src/hooks.server.ts` (the cron and webhook endpoints verify their own secret). `pending`/`suspended` users are rejected with `403`.

### Required Environment

Copy `.env.example` → `.env` and fill in:

| Variable | Kind | Description |
| --- | --- | --- |
| `PUBLIC_FIREBASE_API_KEY`, `PUBLIC_FIREBASE_AUTH_DOMAIN`, `PUBLIC_FIREBASE_PROJECT_ID`, `PUBLIC_FIREBASE_APP_ID` | Public (runtime) | Firebase web app configuration. Read at runtime - a server restart is enough after changing them. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` **or** `FIREBASE_SERVICE_ACCOUNT_BASE64` **or** `FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` | Server secret | Service-account credentials for ID token verification and Firestore access. Never commit them. |
| `OPENROUTER_API_KEY`, `OPENROUTER_SITE_URL`, `OPENROUTER_APP_NAME` | Optional | Live LLM inference for the six-agent AI Trading Team (one key). Without it the whole team runs in deterministic simulation mode. |
| `SOLANA_RPC_URL` or `HELIUS_API_KEY` | Optional | On-chain checks for the Hunter: holder distribution, developer wallet and liquidity checks. Without it checks stay *not verified* and tokens are rejected unless the user allows unverified tokens. Also used for the optional whale webhook. |
| `BRAVE_SEARCH_API_KEY` or `EXA_API_KEY` or `TAVILY_API_KEY` | Optional (one) | Web search for the Researcher. Without a key the report records the unavailable check and never invents a verdict. |
| `BIRDEYE_API_KEY` | Optional | Candle supplement when GeckoTerminal is unavailable (GeckoTerminal needs no key). |
| `COINGECKO_API_KEY`, `CMC_API_KEY` | Optional | Higher trending limits (CoinGecko) and CoinMarketCap trending. Both work with their keyless/free limits when absent. |
| `PUMPFUN_API_KEY`, `X_BEARER_TOKEN` | Optional | Official pump.fun social data (needs an approved organisation) and X posts (pay-per-use). |
| `HELIUS_API_KEY`, `WHALE_WEBHOOK_SECRET`, `PUBLIC_APP_URL` | Optional | Whale tracking as an optional Hunter input (off by default): the Whale Scrapper refreshes the top 100 wallets every 3 days and the Helius webhook points to `PUBLIC_APP_URL/api/webhooks/whale`. |
| `CRON_SECRET` | Server secret (optional) | Secret for the external cron trigger `GET/POST /api/cron/automation` (`Authorization: Bearer <secret>`, `x-cron-secret` or `?secret=`). The internal scheduler runs without it. |
| `AUTOMATION_SCHEDULER_ENABLED` | Optional | Default `true`. Set `false` to disable the internal scheduler and rely on the external cron only. |
| `AUTOMATION_TICK_SECONDS` | Optional | Internal scheduler tick interval in seconds (10-3600, default `60`). |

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

# Unit tests (engine, metrics, migration, indicators, agent schemas, pipeline, introspection)
bun test

# Regenerate CHANGELOG.md from src/lib/changelog.json (without releasing)
bun -e "import { readFileSync, writeFileSync } from 'node:fs'; import { renderChangelog } from './scripts/release.ts'; writeFileSync('CHANGELOG.md', renderChangelog(JSON.parse(readFileSync('src/lib/changelog.json', 'utf8'))));"

# Production build (@sveltejs/adapter-bun)
bun run build

# Preview the production build
bun run preview
```

## Server Automation (Cron Job)

The web app does not need to be open for the automation to run. On server start, the `init` hook (`src/hooks.server.ts`) starts the internal scheduler, which processes approved users every `AUTOMATION_TICK_SECONDS` (default 60 seconds):

- **Paper limit orders** are checked and filled when the price reaches the trigger.
- **Team plans and reviews first:** positions the user asked the team to watch receive a plan within one scheduler tick; take-profit steps and virtual stop-losses only start a review (never an automatic sale); Researcher bad-news checks and emergency exits run ahead of new entries; two team-closed losses in a row trigger the Advocate's pause request and the Supervisor's one-hour pause on new entries (manual closes are ignored).
- **Scheduled scans:** Supervisor market regime and active capital, Hunter new-token scan (pump.fun, Raydium, Jupiter; whale leads only when *Use whale signals* is on) with hard filters in code, Researcher trend/news scan and Analyst watchlist scan - each only when the agent is on, the Supervisor has not paused it and the market regime allows it.
- **Pending proposals** advance through their recorded stages and resume on a later tick if a time budget, quota or restart interrupts them. Execution modes decide whether a valid decision is reported (advisory), waits for approval (semi-auto, 30-minute expiry) or executes on the server (auto-paper).
- **Whale input (optional, off by default):** when switched on, the Whale Scrapper runs every 3 days and the webhook inbox feeds tracked whale buys to the Hunter through the same filters.
- **Introspection** is not in the loop: the Coach runs only when the user clicks Run introspection on the Playbook tab.

The resulting state is written to Firestore (`users/{uid}/appState/{agent,trading}`) and AI quota/cost is recorded on the user profile. Individual stage outputs are checkpointed so an interrupted proposal can resume. Because the app is closed, the scheduler only looks at accounts with status `approved`.

### External cron (optional)

To use an external cron job (host crontab, Coolify scheduled task or a container cron), set `CRON_SECRET` in `.env` and call:

```bash
# every minute - run all approved users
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
cp .env.example .env   # fill in the Firebase env and optional OpenRouter / data-source keys
docker compose up -d --build
docker compose logs -f king-trade
```

`docker-compose.yml` declares every variable from `.env.example` (`HOST`, `PORT`, `PUBLIC_FIREBASE_*`, the Firebase service-account credentials, OpenRouter, Solana RPC/Helius, web-search keys, optional data sources, whale webhook, `CRON_SECRET`, `AUTOMATION_SCHEDULER_ENABLED`, `AUTOMATION_TICK_SECONDS`) with default values. Fill in `.env` and start/restart the container - there is no need to edit `docker-compose.yml`.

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
bun run release patch    # or: minor | major | an explicit version (e.g. 3.0.0)

# 4. Push the commit and the tag
git push origin main --follow-tags
```

Additional options: `bun run release minor --dry-run` (simulate without changing files/Git), `bun run release patch --no-verify` (skip `check` + `build`, emergencies only) and `bun run release --help`.
