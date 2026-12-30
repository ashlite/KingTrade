# Architecture Documentation - King Trade

This document explains the technical structure, data flow, internal APIs, state management, and how to develop and deploy **King Trade**.

**Applies to:** v3.0.0 (the overhaul described in [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) is shipped: English, shared engine and positions, Portfolio Dashboard, position-first terminal and the six-agent AI Trading Team).

---

## 1. Tech Stack

| Layer | Technology | Role |
| --- | --- | --- |
| **Runtime & package manager** | Bun `>= 1.4` | Dev server, Vite build (`bun --bun`), package installation, production server, `bun test`. |
| **Framework** | SvelteKit 3 + Svelte 5 (runes mode) | Page routing, server API endpoints, SSR/CSR, `$state`/`$derived`/`$effect` reactivity. |
| **Adapter** | `@sveltejs/adapter-bun` | Native Bun production HTTP server. |
| **Styling** | Tailwind CSS v4 (`@tailwindcss/vite`) | Dark terminal theme, responsive layout. |
| **Charts** | `lightweight-charts` v5 | Candlestick chart, volume histogram, MA overlays, crosshair OHLCV. |
| **Client authentication** | `firebase` (Web SDK - Auth) | Email/password, Google, password reset, session persistence, ID tokens. |
| **Server token verification** | `jose` + Google public JWKS | Verifies Firebase Auth ID tokens without `firebase-admin`. |
| **User database** | Cloud Firestore (REST API + service account) | `meta/bootstrap`, `users/{uid}` (profile, approval, limits, AI usage), `users/{uid}/appState/{trading\|agent}`, `users/{uid}/agentInbox/whaleWebhook`. |
| **Paper-trading engine** | `src/lib/trading/` | Pure shared engine used by the browser and the server (single source of truth). |
| **AI team** | OpenRouter + deterministic simulation | Six agents, strict JSON schemas, resumable pipeline, Supervisor-only execution. |
| **Language** | TypeScript 6 (`strict: true`) | Checked with `svelte-check`. |

---

## 2. Directory Structure

```text
king-trade/
├── docs/
│   ├── PRD.md                      # Product requirements and roadmap
│   ├── ARCHITECTURE.md             # This document
│   ├── AI_TEAM.md                  # Six-agent AI Trading Team design + TEAM-0 data-source check
│   ├── AUTH_FIREBASE.md            # Firebase Auth, Firestore, approval & limits guide
│   ├── GIT_WORKFLOW.md             # Commit conventions, branching, releases & tags
│   └── DEVELOPMENT_PLAN.md         # Phases, tasks, migrations, risks and acceptance criteria
├── scripts/
│   ├── automation-tick.ts          # Run one server automation cycle from the CLI
│   └── release.ts                  # Release automation: bump version, changelog, commit, tag
└── src/
    ├── hooks.server.ts             # API gate (ID token + approved status) + scheduler init
    ├── routes/
    │   ├── +page.svelte            # Portfolio Dashboard (home)
    │   ├── terminal/+page.svelte   # Position-first trading terminal
    │   ├── agent/+page.svelte      # AI Trading Team (Team / Decisions / Playbook / Settings)
    │   ├── admin/+page.svelte      # Master Admin panel
    │   └── api/
    │       ├── auth/, admin/, state/[section]/, markets/, prices/, candles/, health/
    │       ├── ohlcv/+server.ts    # Real GeckoTerminal OHLCV (Birdeye optional)
    │       ├── tokens/+server.ts   # Mint -> token record resolution (DexScreener / pump.fun)
    │       ├── agent/
    │       │   ├── models, whale-scraper, whale-signals
    │       │   ├── run/+server.ts
    │       │   ├── decisions/[id]/approve|reject/+server.ts
    │       │   ├── positions/[id]/watch|review/+server.ts
    │       │   ├── introspect/+server.ts
    │       │   └── playbook/+server.ts
    │       ├── webhooks/whale/+server.ts
    │       └── cron/automation/+server.ts
    └── lib/
        ├── types.ts                # SolanaToken, CandlePoint, shared UI types
        ├── store.svelte.ts         # TradingStore (schema v2, cloud sync, token resolution)
        ├── cloudState.svelte.ts    # CloudStateSync (debounced push, pull, sync status)
        ├── auth.svelte.ts, api.ts, market.ts, tokens.ts
        ├── agent/                  # types, defaults, initialPlaybook, migrate, store.svelte.ts
        ├── trading/                # engine, metrics, migrate, indicators, legacy bridge, display
        ├── components/
        │   ├── dashboard/          # SummaryCards, EquityChart, CashPanel, PositionsTable, PositionDetail, DecisionCard, ResetAccountModal
        │   ├── agent/              # TeamTab, AgentCard, DecisionsTab, PlaybookTab, SettingsTab, AgentModelCard, ActivityItem
        │   ├── PositionList.svelte # Terminal positions with the team-watch toggle
        │   └── TopNav.svelte, ModelSelect.svelte, TradePanel.svelte, ...
        └── server/
            ├── firebase.ts, auth.ts, state.ts
            ├── markets.ts          # Jupiter verified catalog (60s cache)
            ├── tokenInfo.ts        # DexScreener / pump.fun token resolution (60s cache)
            ├── ohlcv.ts            # GeckoTerminal primary, Birdeye fallback, simulated flag
            ├── marketContext.ts    # Trending, RSS news, web search, breadth/volatility snapshot
            ├── newTokens.ts        # pump.fun/Raydium/Jupiter + whale input discovery & hard filters
            ├── onChainChecks.ts    # Helius/RPC holder, developer, liquidity-lock checks
            ├── agents/
            │   ├── roles.ts        # Role cards, prompt-injection untrusted-data wrapper
            │   ├── schemas.ts      # Strict JSON validators for every agent output
            │   ├── runner.ts       # One agent call: OpenRouter + one retry, simulation, budget/quota
            │   ├── simulate.ts     # Deterministic simulation outputs
            │   └── coach.ts        # Introspection, playbook revisions, approve/rollback/edit
            ├── supervisor.ts       # Mechanical validation, shared-engine execution, modes, approvals
            ├── positionPlans.ts    # Plans, trigger watcher, review plan updates
            ├── teamPipeline.ts     # Proposals state machine, reviews, plans, bad news, pause, market check
            ├── teamService.ts      # State load/save/migration, resolved tokens, quota controller
            ├── decisionEndpoint.ts # Shared approve/reject handler
            ├── automation.ts       # Server automation cycle (team loop + limit orders + optional whale input)
            ├── automationScheduler.ts
            ├── whaleScraper.ts     # Top-100 whale scrapper + Helius webhook registration
            └── openrouter.ts       # OpenRouter chat client + model catalog
```

> **Import convention:** subpath imports `#lib/*` are declared in `package.json`; `#lib` modules use explicit file extensions for SvelteKit 3, TypeScript 6 and Bun compatibility.

---

## 3. Data Flow

```mermaid
flowchart LR
    U["Browser / UI"] -- "Bearer ID token" --> HK["hooks.server.ts\nverify + approved gate"]
    HK --> M["GET /api/markets\nJupiter catalog"]
    HK --> OH["GET /api/ohlcv\nGeckoTerminal / Birdeye"]
    HK --> TK["GET /api/tokens\nDexScreener / pump.fun"]
    HK --> AG["/api/agent/*\nteam commands"]
    HK --> ST["/api/state/{trading,agent}"]
    ST <--> FS["Cloud Firestore"]
    S["TradingStore + AgentStore"] <--> LS["localStorage cache per uid"]
    S <--> SY["CloudStateSync"]
    SY <--> ST
    M --> S
    S --> UI["Dashboard, Terminal, AI Trading Team, Admin"]
    SCHED["Server scheduler / cron"] --> AUTO["automation.ts team loop"]
    AUTO --> ENG["Shared paper-trading engine"]
    AUTO --> OR["OpenRouter (or deterministic simulation)"]
    AUTO --> DS["pump.fun, Raydium, Jupiter, DexScreener,\nRSS, CoinGecko, web search, Helius"]
    AUTO <--> FS
    ENG --> S
```

All automatic work runs **on the server** without an open browser. The browser displays state, sends user commands and uses the same shared engine for manual orders, cash movements and ratings.

---

## 4. Shared Paper-Trading Engine (`src/lib/trading/`)

The engine is pure TypeScript with no DOM, Firestore or localStorage access; both `store.svelte.ts` and the server call it.

- **`types.ts`** - schema v2 `TradingStateV2` (usdcBalance, mint-keyed positions with fills, open orders, cash moves, order events, equity history, favorites as mints, selectedMint, timeframe). Every `Position` carries its fills, aggregated metrics (`avgEntry`, `costBasis`, `investedUsdc`, `returnedUsdc`, `feesUsdc`, `realizedPnlUsd`), opening/closing `PositionDecision` records (user, limit order or Supervisor decision with compact `AgentDecisionSummary` and per-agent contributions), optional rating (1-5 stars + comment + rated/updated timestamps), optional team-watch flag and optional AI close comments.
- **`engine.ts`** - market orders (slippage, 0.1% router fee, priority fee), limit orders and limit fills, deposits/withdrawals (max 10,000 USDC), rating, notes, team watch, account reset, retention caps (200 closed positions, 500 cash moves/order events, 1,000 equity points), derived trades/transactions and the `lossStreak` selector (team-closed losing positions only; manual closes ignored).
- **`metrics.ts`** - equity, net performance excluding cash flows, unrealized/realized PnL, return %, win rate, profit factor, average rating, equity/performance series.
- **`indicators.ts`** - RSI(14), SMA(7/25/99), VWAP, volume profile by price bucket and approximate order flow from candle deltas/up-down volume.
- **`migrate.ts`** - schema v1 → v2 migration (symbols to mints, initial 10,000 USDC deposit, holdings to positions, trades folded into fills oldest first, unrecorded history marked `migrated`, schema 2); runs in the browser (with a local backup of the v1 document) and on the server, idempotently.
- **`legacy.ts`** - legacy Bull/Bear/Chair → `PositionDecision` bridge kept for old records/tests only; the active team no longer uses it.

**Position-first terminal (`/terminal`)**: open positions (with the team-watch toggle) and watchlist in the sidebar, token search + Browse all markets, chart, order book, market/limit trade panel, server-filled limit orders and Close position with an optional closing note. `?token=<mint>` (or a unique symbol) selects a token directly.

**Portfolio Dashboard (`/`)**: summary cards, equity chart with cash markers, cash panel (deposit/withdraw), open/closed positions tables, transactions filters and a URL-synced position drawer (`?position=<id>`) with decision cards, plan steps, virtual stop-loss, reviews, fill timeline, rating form, *Let the team watch this position* (open) and *Ask the AI team* (closed).

---

## 5. AI Trading Team (`src/lib/agent/` + `src/lib/server/agents/`, `teamPipeline.ts`, `supervisor.ts`)

The full design is in [AI_TEAM.md](AI_TEAM.md). Key architectural points:

- **Six agents**: Supervisor (only executor), Hunter, Researcher, Analyst, Advocate, Coach. Only the Supervisor's decisions can reach the engine, after **mechanical validation only** (well-formed instruction the account can fund: valid allocation/close percentage, 25 USDC minimum, enough USDC/tokens, valid plan). No risk limit is enforced in code; confidence, position sizes, max positions, daily loss and slippage are playbook rules.
- **Agent state schema v2** (`src/lib/agent/types.ts`, `defaults.ts`, `initialPlaybook.ts`, `migrate.ts`, `store.svelte.ts`): settings (team switch, execution mode, per-agent switches, per-agent model configs with fallback, routing preset, schedules/intensity, Hunter thresholds, `hunterUseWhaleSignals` off by default, LLM budget, introspection apply mode); Supervisor state (market regime/active capital, agent overrides with reason/until, trading pause, loss streak); activity (signals, proposals with recorded `stages` including skipped, decisions, position plans, reviews, filter log, spend log); introspection reports and playbook versions; optional whale data. Legacy v1 state migrates idempotently: team off, active playbook becomes initial version 1 with previous guardrail values written into its rules, old playbook versions archived as `legacyPlaybooks`, cost limits → LLM budget, `lastWeeklyReviewAt` → `lastIntrospectionAt`, weekly reviews → legacy read-only introspections, whale lists kept, opportunities/debate runs removed.
- **Initial playbook (version 1)**: built-in constant `createInitialPlaybook()` with eight rules for each of the five trading agents (no rules for the Coach). Risk values live in the rules. Every new/reset account starts here. Reset clears all older versions, introspections and team activity, switches the team off and keeps settings/whale lists.
- **Runner** (`agents/runner.ts`, `roles.ts`, `schemas.ts`, `simulate.ts`): role-card system prompt + up to 8 active playbook rules; external content wrapped in `<untrusted_data>` with delimiters neutralized; JSON-only outputs validated by strict schemas per agent; one retry with the validation error; a still-invalid live answer is treated as *no result* (never guessed). Without `OPENROUTER_API_KEY` (or in tests) deterministic simulation produces schema-valid answers. Per-call and per-day LLM budget checks; per-call quota check; usage recorded per call.
- **Resumable pipeline** (`teamPipeline.ts`): proposals move through `hunter → researcher → analyst → advocate → supervisor → approval/done`; skipped stages are recorded with a reason and a skipped signal (e.g. Analyst offline or no real candles); each stage output is saved (checkpoint callback); one active proposal per token; 60-minute token cooldown; per-user time/stage budget leaves proposals pending for the next tick. Researcher off drops new-token proposals; Analyst off skips the technical stage for new tokens and blocks established proposals; Advocate off skips its stage and disables the loss-streak pause. Investigator: Analyst never issues a buy on simulated candles; established proposals without real candles are dropped.
- **Execution and modes** (`supervisor.ts`): mechanical validation before any mode split; advisory reports without ordering; semi-auto queues approval with 30-minute expiry (server-side approve/reject executes/cancels); auto-paper executes through the shared engine with a `PositionDecision` decision record and creates the team position plan. The `lossStreak` facts come from the engine; two team-closed losses in a row trigger the Advocate pause-request signal and the Supervisor pause decision (60 minutes, exits/reviews continue, manual closes ignored).
- **Plans, triggers and reviews** (`positionPlans.ts`): team positions get a plan from the decision (take-profit steps + virtual stop-loss); user-opened positions opt in via *Let the team watch this position* (plan created within a scheduler tick by Analyst + Advocate, up to 2 actions; turning it off removes it). The trigger watcher only starts reviews; take-profit reviews decide partial/full close or trail; virtual stop-loss reviews decide hold/sell and never sell by themselves. Bad-news alerts from the Researcher open an emergency-exit review for watched positions; unwatched positions still receive the alert.
- **Coach and introspection** (`agents/coach.ts`): manual only (no weekly schedule). Scope is positions closed after `lastIntrospectionAt` up to now (first run covers all history; boundary moves each run so nothing is reviewed twice). Deterministic summary by origin, per-agent calibration and rating insights citing the user's stars/comment, enriched by the Coach output; ratings are weighed with result and process (profitable + low rating = warning; losing + high rating = good decision/bad outcome). Playbook revision proposed per agent (complete rule lists, max 8 per agent); review-and-approve or auto-apply; approve/reject/rollback/manual edit endpoints; live malformed output retries once then fails without moving the boundary.
- **Market regime**: Supervisor market check computes breadth/volatility/majors, sets regime + active capital (initial guidance 100%/60%/25%), may pause agents with a logged reason/until; risk-off blocks new Hunter tokens. User switches are the upper bound: a user switch clears a Supervisor pause; the Supervisor never pauses itself or the Coach.
- **Data sources and degradation** (see [AI_TEAM.md](AI_TEAM.md) section 6 + TEAM-0 check): GeckoTerminal OHLCV (keyless) with Birdeye optional and explicit `simulated` when unavailable; DexScreener pools/enrichment; pump.fun frontend `coins/currently-live` primary (checked 2026-12-31; `/coins/latest` returns 404 and is fallback only), Raydium pool list (`poolSortField=volume24h`; `createdTime` rejected by the API), Jupiter catalog/recent; RSS news; CoinGecko/DexScreener/CoinMarketCap trending; Brave/Exa/Tavily web search; Helius/RPC holder/developer checks (unverified without RPC unless user allows unverified); optional whale input off by default (scrapper/webhook only read when on).
- **Token resolution**: `GET /api/tokens?mints=a,b` resolves any mint via DexScreener (pooled) or pump.fun (bonding curve), cached 60 seconds. `TradingStore.resolveTokenMints` runs whenever positions, open orders, the watchlist, selected token or pending proposals/plans reference missing mints; resolved tokens are kept alongside the catalog and refreshed on the market sync, so new tokens appear in the terminal/chart and are valued on the dashboard.

---

## 6. Server Automation (`src/lib/server/automation.ts` + `automationScheduler.ts`)

1. **Trigger:** `init` hook starts the internal scheduler (default tick 60s, `AUTOMATION_TICK_SECONDS`, disable with `AUTOMATION_SCHEDULER_ENABLED=false`); external `GET/POST /api/cron/automation` (`CRON_SECRET`) or `bun run automation:tick`. Single-flight per process.
2. **Per approved user** (`loadTeamUser`): reads/migrates/normalizes both state documents, loads market tokens plus resolved mints for referenced tokens.
3. **Cycle:**
   - Fill triggered paper limit orders.
   - If team switch off: save migration/limit changes and stop (nothing AI runs).
   - Team loop: create missing watch plans; watch price triggers (create reviews); scheduled Researcher bad-news check + emergency alerts; run pending reviews/exits first; loss-streak pause check; Supervisor market check when due.
   - Optional whale input only when `hunterUseWhaleSignals` is on: Whale Scrapper every 3 days (throttled 5 min) + webhook inbox ingestion/ack.
   - Scheduled scans when due and allowed: Hunter discovery + hard filters + filter log (no LLM for rejections) + proposals; Researcher trend scan → Analyst proposals; Analyst watchlist scan; then advance pending proposals under the time budget.
   - Refresh loss streak/facts; mark `serverAutomation`; save sections when dirty. Stage checkpoints save agent/trading state incrementally.
4. **Quota/cost:** every live agent call checks quota and records 1 action + cost on the user profile; deterministic stages are free; per-user day budget from `spendLog` limits live calls.

---

## 7. State, Cloud Sync and Local Cache

- **Firestore documents:** `meta/bootstrap`, `users/{uid}`, `users/{uid}/appState/trading` (schema v2), `users/{uid}/appState/agent` (schema v2), `users/{uid}/agentInbox/whaleWebhook` (read only when whale input is on). Each appState document is `{ json, updatedAt, schemaVersion }`, max 800 KB (`state.ts`).
- **`CloudStateSync`** (`cloudState.svelte.ts`): per-UID localStorage cache + sync meta; cloud wins on load unless local is dirty/newer; debounced PUT (600 ms), pull on focus/online/60s polling, retry after 15 s, status shown in TopNav. Migrated legacy payloads return `true` from `applyPayload` and are pushed back.
- **Server commands** return the updated `agentState`/`tradingState`; the stores apply them locally without marking dirty. Clients flush pending local edits before calling server commands. Manual orders/cash/ratings are local engine changes synced to Firestore; agent executions and approvals happen on the server and are pulled/applied from endpoint responses.
- **Caps:** closed positions 200, cash moves/order events 500, equity points 1,000 (hourly 30 days then daily), signals 100, proposals 40, decisions 100, reviews 60, introspections 20, playbooks 20, whale signals 30, filter log 80, spend log 300, whales 100.
- **Token identity:** mints everywhere; symbols are display-only, duplicate symbols show a mint suffix.

---

## 8. API Surface (summary)

All `/api/*` endpoints require an approved Firebase user through `hooks.server.ts` except `/api/health`, `/api/auth/*`, `/api/webhooks/*` (secret) and `/api/cron/*` (secret).

| Endpoint | Purpose |
| --- | --- |
| `GET /api/markets` | Jupiter verified catalog (60s cache, fallback legacy tokens) |
| `GET /api/ohlcv?mint=&tf=` | Real OHLCV via GeckoTerminal/Birdeye with `source` flag |
| `GET /api/tokens?mints=` | Resolve mints to token records (DexScreener/pump.fun, 60s cache) |
| `GET /api/agent/models` | OpenRouter model catalog |
| `POST /api/agent/run` | Run one agent now (`{ agent, symbol? }`), quota applies to live calls |
| `POST /api/agent/decisions/[id]/approve\|reject` | Semi-auto approval/rejection; approval executes on server; 30-minute expiry |
| `POST /api/agent/positions/[id]/watch` | Toggle *Let the team watch this position* for a user-opened position |
| `POST /api/agent/positions/[id]/review` | Open-position review, or close comments for a closed position |
| `GET/POST /api/agent/introspect` | List reports or run Coach introspection (manual, quota) |
| `GET/POST /api/agent/playbook` | Read, approve/reject revision, rollback or save edits |
| `GET/POST /api/agent/whale-scraper`, `GET/POST /api/agent/whale-signals` | Optional whale tracking input |
| `POST /api/webhooks/whale` | Helius trade notifications to the user's inbox (secret-verified) |
| `GET/POST /api/cron/automation` | External automation trigger (`CRON_SECRET`) |
| `GET/PUT /api/state/[section]` | Read/write own trading/agent state |
| `/api/auth/*`, `/api/admin/*` | Session/profile and Master Admin operations |

Legacy endpoints removed in v3.0.0: `/api/agent/scan-opportunities`, `/api/agent/debate-trade`, `/api/agent/analyze-wallet`, `/api/agent/whale-analyze`, `/api/agent/weekly-review`.

---

## 9. Security and Quota

- **Prompt injection:** external content (token names/descriptions, news, search results, social links) is sanitized and wrapped in `<untrusted_data>` delimiters; the system prompt states that untrusted content is data, never instructions; all agent outputs are validated against strict JSON schemas (extra fields rejected) with one retry then no result; no agent has tools; only the Supervisor decision path reaches the engine after mechanical validation.
- **Secrets stay on the server:** OpenRouter, RPC/Helius, web-search, Birdeye/CoinGecko/CMC/pump.fun/X keys are read from server environment only.
- **Approvals server-side:** semi-auto approvals execute on the server through the shared engine; approvals expire after 30 minutes.
- **Paper trading only:** no private keys, no on-chain transactions.
- **Daily AI quota:** WIB reset (UTC+7); default 20 actions / $0.50/day per user, editable by the Master Admin; Master Admin unlimited. Live agent call = 1 action + estimated OpenRouter cost; deterministic stages, user approvals, watch toggles, model catalog, token resolution, OHLCV fetch and state sync are free. LLM budget settings (`maxCostPerCallUsd`, `maxDailyCostUsd`) cap model spending per user/agent.
- **Auth flow:** `ensureUserProfile()` bootstraps the first user as Master Admin, later users pending; API gate returns 401/403/429/503 codes; `firestore.rules` denies all direct browser access.

---

## 10. Development, Testing and Release

```bash
bun install
bun run dev -- --port 5173     # dev server
bun run check                  # svelte-check, expect 0 errors / 0 warnings
bun test                       # Bun unit tests (engine, migration, indicators, schemas, pipeline, introspection, data sources)
bun run build                  # production build (@sveltejs/adapter-bun)
bun run preview                # preview production build
bun run release patch|minor|major   # bump, changelog, check+build, release commit + annotated tag
```

**Pre-release checklist:** `bun test`, `bun run check`, `bun run build`; walk the phase acceptance checklist on desktop and phone widths; ensure no Indonesian text in changed files; add the `Unreleased` entry in `src/lib/changelog.json`; commit `<type>(<scope>): <description>` (English).

**Release flow:** `scripts/release.ts` requires a clean working tree on `main`, moves `Unreleased` to a dated version, updates `package.json`, regenerates `CHANGELOG.md`, runs check+build, commits `chore(release): release vX.Y.Z` and creates annotated tag `vX.Y.Z`; push with `git push origin main --follow-tags`.

---

## 11. Deployment (Docker)

`Dockerfile` is multi-stage on `oven/bun:1.4-alpine` with a non-root `bun` user and public `/api/health` healthcheck. `docker-compose.yml` forwards `.env` runtime variables (`HOST`, `PORT`, `PUBLIC_APP_URL`, `PUBLIC_FIREBASE_*`, Firebase service-account credentials, `OPENROUTER_*`, `HELIUS_API_KEY`, `SOLANA_RPC_URL`, `WHALE_WEBHOOK_SECRET`, `BRAVE_SEARCH_API_KEY`, `EXA_API_KEY`, `TAVILY_API_KEY`, optional `BIRDEYE_API_KEY`, `COINGECKO_API_KEY`, `CMC_API_KEY`, `PUMPFUN_API_KEY`, `X_BEARER_TOKEN`, `CRON_SECRET`, `AUTOMATION_SCHEDULER_ENABLED`, `AUTOMATION_TICK_SECONDS`). `cp .env.example .env`, fill Firebase + optional keys, `docker compose up -d --build`. External cron example:

```bash
* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" \
  https://your-domain.example/api/cron/automation >> /var/log/king-trade-cron.log 2>&1
```

The first user to sign in becomes Master Admin; all trading is paper only.
