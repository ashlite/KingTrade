# Architecture Documentation — King Trade

This document explains the technical structure, data flow, internal APIs, state management, and how to develop and deploy **King Trade**.

**Applies to:** v1.6.0 (the code in this repository today)  
**Target:** the overhaul (releases `v1.7.0` to `v3.0.0`) described in section 12 and in [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md). Sections 1–11 describe the code as it exists now; nothing in section 12 is implemented yet.

---

## 1. Tech Stack

| Layer | Technology | Role |
| --- | --- | --- |
| **Runtime & package manager** | Bun `>= 1.4` | Runs the dev server, the Vite build (`bun --bun`), package installation and the production server. |
| **Framework** | SvelteKit 3 + Svelte 5 (runes mode) | Page routing, server API endpoints, SSR/CSR, and `$state`/`$derived`/`$effect` reactivity. |
| **Adapter** | `@sveltejs/adapter-bun` | Produces a native Bun production HTTP server. |
| **Styling** | Tailwind CSS v4 (`@tailwindcss/vite`) | Dark terminal theme, responsive layout, price flash animations. |
| **Charts** | `lightweight-charts` v5 | Candlestick chart, volume histogram, MA(7/25) overlays, crosshair OHLCV. |
| **Client authentication** | `firebase` (Firebase Web SDK — Auth) | Email/password sign-in, Google sign-in, password reset, session persistence and ID token retrieval in the browser. |
| **Server token verification** | `jose` + Google public JWKS | Verifies Firebase Auth ID tokens on the server without `firebase-admin`. |
| **User database** | Cloud Firestore (REST API + service account) | Stores `meta/bootstrap` (Master Admin), `users/{uid}` (profile, approval, limits, AI usage) and `users/{uid}/appState/{trading\|agent}` (trading and AI agent state for cross-device sync). |
| **Icons** | `@lucide/svelte` | Terminal UI icons. |
| **Language** | TypeScript 6 (`strict: true`) | Full type safety, checked with `svelte-check`. |

---

## 2. Directory Structure

```text
king-trade/
├── .githooks/
│   └── commit-msg                  # Conventional Commits validation hook
├── .gitmessage                    # Commit message template (git commit without -m)
├── CHANGELOG.md                    # Release history (generated from src/lib/changelog.json)
├── firebase.json                   # Firestore rules deployment config (firebase CLI)
├── firestore.rules                 # Denies all direct client access to Firestore
├── docs/
│   ├── PRD.md                      # Product requirements & roadmap
│   ├── ARCHITECTURE.md             # This document: architecture & technical notes
│   ├── AI_AGENT.md                 # Agentic Auto-Trader design (10 OpenRouter modules)
│   ├── AUTH_FIREBASE.md            # Firebase Auth, Firestore, approval & limits setup guide
│   ├── GIT_WORKFLOW.md             # Commit conventions, branching, SemVer, releases & tags
│   ├── AI_TEAM.md                  # Target design: the six-agent AI Trading Team (replaces AI_AGENT.md)
│   └── DEVELOPMENT_PLAN.md         # Plan for the overhaul
├── scripts/
│   ├── automation-tick.ts          # Run one server automation cycle from the CLI (host crontab)
│   └── release.ts                  # Release automation: bump version, changelog, commit, tag
├── src/
│   ├── app.d.ts                    # App.Locals (auth) types & the App namespace
│   ├── app.html                    # Dark HTML shell + Inter & JetBrains Mono fonts
│   ├── env.ts                      # Public env definitions (defineEnvVars) → $app/env/public
│   ├── hooks.server.ts             # API gate: ID token verification + approved status
│   ├── routes/
│   │   ├── layout.css              # Tailwind v4 tokens, scrollbar, flash utilities
│   │   ├── +layout.svelte          # Root layout: auth gate, global toasts, changelog modal
│   │   ├── +page.svelte            # Main terminal grid + mobile drawer (home page)
│   │   ├── agent/+page.svelte      # AI Trading Room page (/agent)
│   │   ├── admin/+page.svelte      # Master Admin panel (/admin)
│   │   └── api/
│   │       ├── health/+server.ts   # Public healthcheck (Docker)
│   │       ├── auth/               # config, session (bootstrap), me (profile polling)
│   │       ├── admin/users/        # GET user list, PATCH [uid] status & limits
│   │       ├── state/[section]/    # GET/PUT user trading/agent state in Firestore
│   │       ├── markets/+server.ts  # Solana token catalog (Jupiter Token API v2, 60s cache)
│   │       ├── prices/+server.ts   # Legacy: CoinGecko price proxy for the 9 fallback tokens (20s cache)
│   │       ├── candles/+server.ts  # Legacy Binance kline proxy / simulated candles for other tokens
│   │       ├── agent/              # Model, scan, wallet, whale-scraper, whale-signals, whale-analyze, debate, weekly review endpoints
│   │       ├── cron/automation/    # External cron endpoint (CRON_SECRET) that triggers the automation cycle
│   │       └── webhooks/whale/     # Public Helius webhook endpoint (secret-verified) for wallet trade notifications
│   └── lib/
│       ├── types.ts                # Trading domain TypeScript types
│       ├── tokens.ts               # 9 legacy tokens (fallback + Binance/CoinGecko metadata)
│       ├── market.ts               # Number formatters, SMA, order book & candle generators
│       ├── store.svelte.ts         # Reactive state engine (Svelte 5 runes + cloud sync + local cache)
│       ├── cloudState.svelte.ts    # CloudStateSync: debounced push, remote pull, sync status
│       ├── api.ts                  # apiFetch (Bearer ID token) + readApiError
│       ├── auth.svelte.ts          # AuthStore: Firebase session, approval status, login actions
│       ├── auth/types.ts           # UserProfile, limits, usage, AuthContext, todayWib
│       ├── firebase/client.ts      # Firebase Web SDK initialization (lazy, browser-only)
│       ├── changelog.json          # Version & changelog data source (UI + CHANGELOG.md)
│       ├── changelog.ts            # Changelog types, category metadata, APP_VERSION
│       ├── changelog.svelte.ts     # Global state of the Version & Changelog modal
│       ├── agent/                  # defaults.ts, store.svelte.ts, types.ts (AI agent)
│       ├── server/
│       │   ├── openrouter.ts       # OpenRouter client + model catalog + hasOpenRouterKey
│       │   ├── markets.ts          # Solana token catalog from the Jupiter Token API v2 (60s cache)
│       │   ├── agentTasks.ts       # AI task logic (scan, whale-analyze, debate, weekly review) shared by routes & cron
│       │   ├── automation.ts       # Server automation engine: limit orders, Whale Scrapper, webhook inbox, discovery, weekly review
│       │   ├── automationScheduler.ts # Internal cron-like scheduler (init hook) + status
│       │   ├── whaleScraper.ts     # Top-100 whale scraper + Helius webhook registration
│       │   ├── state.ts            # Read/write user state in Firestore (max 800 KB)
│       │   ├── firebase.ts         # ID token verification (jose) + Firestore REST (service account)
│       │   └── auth.ts             # Master Admin bootstrap, approval, AI quota, admin user operations
│       └── components/
│           ├── TopNav.svelte            # Top navigation + version badge + account/quota menu
│           ├── AuthScreen.svelte         # Sign-in / register / Google / reset password screen
│           ├── AccessStatusScreen.svelte # Waiting for approval / suspended screen
│           ├── FirebaseSetupScreen.svelte# Firebase setup guide / auth error screen
│           ├── AdminUserCard.svelte      # User card in the admin panel
│           ├── ChangelogModal.svelte     # Version & Changelog modal
│           ├── ModelSelect.svelte        # Searchable OpenRouter model dropdown
│           ├── TokenList.svelte          # Solana market list with search, categories and favorites
│           ├── TokenHeader.svelte        # Active pair header
│           ├── TradingChart.svelte        # Candlestick chart
│           ├── OrderBookAndTrades.svelte # Order book + recent trades
│           ├── TradePanel.svelte         # Buy/sell panel (market & limit)
│           ├── PortfolioDock.svelte      # Positions / balances / open orders / history dock
│           └── WalletModal.svelte         # Wallet connection modal
├── package.json                    # dev/build/check/release scripts + firebase, jose deps
├── tsconfig.json
└── vite.config.ts
```

> **Import convention:** the project uses the subpath imports `#lib/*` declared in `package.json`. All TypeScript/Svelte module imports in `#lib` use explicit extensions (e.g. `#lib/store.svelte.ts`, `#lib/market.ts`) so they are fully compatible with SvelteKit 3, TypeScript 6 and Bun.

---

## 3. Data Flow Architecture

```mermaid
flowchart LR
    U["Browser / UI"] -- "1. Sign in" --> FA["Firebase Auth Web SDK"]
    FA -- "2. Bearer ID token" --> HK["hooks.server.ts\nverify token + approved status"]
    HK --> M["GET /api/markets (60s cache)"]
    HK --> C["GET /api/candles (25s cache)"]
    HK --> AG["/api/agent/*\n(daily AI quota check)"]
    JP["Jupiter Token API v2"] --> M
    BN["Binance Klines API"] --> C
    M --> S["TradingStore + AgentStore (store.svelte.ts)"]
    S <--> LS["localStorage cache per uid\n(king-trade-*-v1:{uid})"]
    S <--> SY["CloudStateSync\n/api/state/{trading,agent}"]
    SY --> FS["Cloud Firestore\n(meta/bootstrap, users/{uid},\nappState/{trading,agent})"]
    S --> UI["UI components (TopNav, TokenList, TradePanel, PortfolioDock)"]
    C --> CH["TradingChart (rawCandles + lightweight-charts)"]
    S -- "micro-tick 2s (untrack)" --> CH
    S --> OB["OrderBookAndTrades"]
    HK -. "profile, status, limits, usage" .-> FS
    FS -. "REST + service account" .-> HK
```

### Internal endpoint details

#### `GET /api/markets` (and `?refresh=1`)
- **Primary source:** Jupiter Token API v2 `https://lite-api.jup.ag/tokens/v2/tag?query=verified` (±3,800 verified tokens; filtered down to ±1,500+ unique priced crypto coins).
- **Filtering & normalization (`src/lib/server/markets.ts`):**
  - Stock/tokenized RWA tokens (tags `stocks`, `xstocks`, `equities`, `rwa`, `prestocks`, `commodities`, `ondo`) are excluded.
  - Tokens without a price (`usdPrice <= 0`) or without a symbol are skipped; symbols are normalized to uppercase; for duplicate symbols the one with the largest market cap/volume wins.
  - The 9 legacy tokens (`INITIAL_TOKENS`) are mapped by mint so their symbols (`WIF`, `BONK`, etc.), categories, colors, `binanceSymbol` and `coingeckoId` stay compatible with existing trading state and favorites.
  - Categories derive from Jupiter tags: `stable` → `Stable`, `meme` → `Meme`, `defi`/`lst` → `DeFi`, `major` → `L1`, everything else → `Other` (the legacy PYTH entry stays `Oracle`). *(The current code still uses the Indonesian label `Lainnya` for `Other`.)*
  - `high24h`/`low24h` are estimated from the price and the 24-hour change because Jupiter does not provide 24h high/low.
- **Ordering:** market cap descending, then 24-hour volume descending.
- **Caching:** in-memory for **60 seconds** (`?refresh=1` forces a refetch); on failure the server serves the last live cache (`stale: true`) and then falls back to the 9 legacy tokens (`source: "fallback"`).
- **Timeout:** 12 seconds.
- **Response:** `{ timestamp, fetchedAt, source, cached, stale, tokens: SolanaToken[] }` with the fields `symbol`, `name`, `mint`, `category`, `accent`, `decimals`, `price`, `change24h`, `high24h`, `low24h`, `volume24h`, `liquidity`, `marketCap`, `lastDirection`.
- **Legacy:** `GET /api/prices` (CoinGecko, 20-second cache) still exists for compatibility with the 9 fallback tokens but the terminal no longer uses it.

#### `GET /api/candles?symbol=SOL&tf=15m&price=57.69`
- **Primary source:** Binance `api/v3/klines` (the last 160 candles) only for the 9 legacy tokens that have a `binanceSymbol`.
- **Other tokens:** every other coin uses deterministic simulated candles anchored to that token's live `price` (it no longer borrows SOL candles).
- **Supported timeframes:** `1m`, `5m`, `15m`, `1h`, `4h`, `1d`.
- **Caching:** in-memory cache per `${symbol}:${tf}` for **25 seconds**.
- **Price drift detection:** when the cached source is `simulated` and the last closing price differs by `> 5%` from the `price` parameter, the server regenerates the candle series to line up with the latest live price.
- **Fallback:** the `generateCandles()` function in `src/lib/market.ts` builds 160 deterministic candles seeded from the token symbol and ending exactly at `targetPrice`.

> **Protection:** every `/api/*` endpoint requires a Bearer Firebase ID token of an `approved` user through `src/hooks.server.ts`, except the public endpoints that verify their own secret: `/api/health`, `/api/auth/*`, `/api/webhooks/*` (`WHALE_WEBHOOK_SECRET`) and `/api/cron/*` (`CRON_SECRET`). Details of the auth, admin and AI quota endpoints are in section 11.

#### Server automation (`src/lib/server/automation.ts` + `automationScheduler.ts`)

All automation runs **on the server** without an open browser:

1. **Trigger:** the `init` hook in `src/hooks.server.ts` calls `startAutomationScheduler()` when the server process starts (default tick 60 seconds, `AUTOMATION_TICK_SECONDS`; can be disabled with `AUTOMATION_SCHEDULER_ENABLED=false`). External triggers are available via `GET/POST /api/cron/automation` (requires `CRON_SECRET`) or the CLI `bun run automation:tick` for a host crontab.
2. **Cycle (`runAutomationCycle`):** reads the list of approved users (`listAllUsers`) and, for each user, reads `appState/agent` and `appState/trading` from Firestore. Only one cycle may run at a time (single-flight).
3. **What runs:** (a) check and fill paper limit orders, (b) the Whale Scrapper every 3 days + Helius webhook synchronization, (c) process the `agentInbox/whaleWebhook` inbox → `smart_money` analysis → optional debate/auto-paper, (d) auto-discovery while Auto-Trader is ON + auto-debate/auto-paper according to guardrails/quota/budget, (e) the scheduled weekly retrospective according to the configured day/time (WIB).
4. **Quota & cost:** AI tasks use `runOpportunityScanTask`, `runWhaleAnalyzeTask`, `runDebateTradeTask` and `runWeeklyReviewTask` from `src/lib/server/agentTasks.ts` — the same functions as the `/api/agent/*` endpoints — so `checkAiQuota` and `recordAiUsage` still apply. When the quota is exhausted, `discoveryPausedUntil` is set to the next 00:00 WIB.
5. **Persistence:** results are written to `users/{uid}/appState/{agent,trading}` through `saveUserState` (including `lastDiscoveryAt`, `nextDiscoveryAt`, `discoveryPausedUntil`, `lastWeeklyReviewAt`, `nextWeeklyReviewAt`, `serverAutomation`). The server only writes a section when it actually changed something, so it does not overwrite state being edited in a browser. The client pulls the results via `CloudStateSync` (polling every 60 seconds or on focus) and only performs manual actions; the 1-second browser timer only updates UI countdowns.

> **Known design debt:** the paper-trading maths (market orders, limit-order fills, average entry, realized PnL, default demo balances) is implemented **twice** — in `store.svelte.ts` for the browser and again in `automation.ts` for the server — and both write the same Firestore document. The overhaul replaces both with one shared engine (section 12).

---

## 4. State Management (`src/lib/store.svelte.ts`)

`TradingStore` uses Svelte 5 runes (`$state` and `$derived`):

- **Price update cycle:**
  - `syncPricesFromApi(force?)` fetches `GET /api/markets` on init and every **60 seconds** (the TopNav refresh button calls it with `force=true` / `?refresh=1`), replaces `tokens` with the latest catalog and preserves price direction (`prevPrice`, `lastDirection`). Token lookup uses the derived map `tokenBySymbol`.
  - `applyMicroTicks()` runs every **2 seconds** only for relevant tokens (the selected token, holdings, open orders and the top 40 by market cap) so that a ±1,500-token list stays light.
  - Live prices from Jupiter replace the legacy token baselines on the first successful fetch (`high24h`/`low24h` come from the server).
- **Order execution & limit auto-fill:**
  - `executeMarketOrder()`: computes simulated slippage, the router fee (`0.1%`), the priority fee converted SOL→USDC, updates the balance and `avgEntry`, then records the trade in `trades`.
  - `placeLimitOrder()`: locks the funds (USDC for buys / tokens for sells) and adds the order to `openOrders`.
  - Limit orders are filled by the server scheduler/cron (not the browser); the result arrives through `CloudStateSync`.
- **Persistence & cloud sync:**
  - `CloudStateSync` (`src/lib/cloudState.svelte.ts`) syncs the per-user state to `GET/PUT /api/state/trading` and `GET/PUT /api/state/agent` (Firestore `users/{uid}/appState/{section}`).
  - Local cache per UID: `king-trade-solana-v1:{uid}`, `king-trade-agent-v1:{uid}`, `king-trade-sync-meta-v1:{uid}` (holding `updatedAt` and `dirty`). Legacy global keys are migrated once and then removed.
  - Initial sync: if the cloud state exists and the local copy is not `dirty`/newer → the cloud state is applied; if the cloud is empty or the local copy is `dirty`/newer → the local state is pushed. Local changes are debounced by **600 ms** and then PUT; changes from another device are pulled on focus, when coming back online, or on the **60-second** poll. A failed push keeps the `dirty` flag and retries after 15 seconds.
  - The sync status (`cloudSyncInfo`: syncing/saving/synced/error + `lastSyncedAt`) is shown in the TopNav account menu together with a manual sync button.
  - Retention limits: trade history 100 entries, debates 40, playbooks 20, weekly reviews 12; the server caps each state section at 800 KB.

**Persisted trading state (schema version 1):**

```ts
interface PersistedState {
  usdcBalance: number;
  holdings: Record<string, { symbol: string; amount: number; avgEntry: number }>;
  openOrders: OpenOrder[];
  trades: ExecutedTrade[]; // newest first, capped at 100
  favorites: string[];    // token symbols (the watchlist)
  selectedSymbol: string;
  timeframe: Timeframe;
}
```

---

## 5. Important Svelte 5 Reactivity Notes

In `TradingChart.svelte`:
- The candle buffer is a plain non-reactive array (`let rawCandles: CandlePoint[] = []`), not `$state`, to avoid proxy overhead on 160+ objects and to prevent `effect_update_depth_exceeded` errors.
- Only `latestCandle` and `hoverCandle` are reactive, for the OHLCV readout.
- Calls to `loadCandles()`, `updateMASeries()` and `candleSeries.update()` inside `$effect` are wrapped with `untrack()` so they do not create reactive dependency cycles.

---

## 6. Development & Build Commands

All commands run with **Bun** from the repository root:

```bash
# Install dependencies
bun install

# Start the development server (default http://localhost:5173)
bun run dev -- --port 5173

# TypeScript type check & Svelte diagnostics
bun run check

# Production build (@sveltejs/adapter-bun)
bun run build

# Preview the production build
bun run preview

# Release a new version (bump, regenerate CHANGELOG.md, release commit + annotated tag)
bun run release patch   # or: minor | major | an explicit version (e.g. 1.2.0)
bun run release minor --dry-run   # simulate without changing files/Git
```

> **Bun adapter note:** the `dev`, `build` and `preview` scripts in `package.json` are configured as `bun --bun vite ...` because `@sveltejs/adapter-bun` requires the build to run on the Bun runtime.

---

## 7. Deployment with Docker (Self-Hosted Server)

The repository ships a [Dockerfile](../Dockerfile) (multi-stage build based on `oven/bun:1.4-alpine` with a non-root `bun` user and the public `/api/health` healthcheck), [docker-compose.yml](../docker-compose.yml), [.dockerignore](../.dockerignore) and [.env.example](../.env.example).

```bash
# Copy the environment config — Firebase is REQUIRED (public + service account),
# OPENROUTER_API_KEY & SOLANA_RPC_URL are optional. See docs/AUTH_FIREBASE.md.
cp .env.example .env

# Build & start the production container
docker compose up -d --build

# Check status & logs
docker compose ps
docker compose logs -f king-trade
```

The app is then available at `http://<SERVER_IP>:3000` (or behind a reverse proxy such as Caddy/Nginx for HTTPS). `docker-compose.yml` passes the contents of `.env` as runtime environment (`env_file`, optional) and declares every variable from `.env.example` in its `environment` section using `${VAR:-default}` interpolation (`HOST`, `PORT`, `PUBLIC_APP_URL`, `PUBLIC_FIREBASE_*`, the Firebase service-account credentials, `OPENROUTER_*`, `HELIUS_API_KEY`, `SOLANA_RPC_URL`, `WHALE_WEBHOOK_SECRET`, `CRON_SECRET`, `AUTOMATION_SCHEDULER_ENABLED`, `AUTOMATION_TICK_SECONDS`). This way `PUBLIC_FIREBASE_*` and server secrets never need to be baked into the image; a change to `.env` only needs a container restart.

### External cron (optional)

The internal scheduler already runs the automation on every tick with no extra configuration. To drive it with an external cron job (server crontab, Coolify scheduled task, etc.), set `CRON_SECRET` and call:

```bash
* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" \
  https://your-domain.example/api/cron/automation >> /var/log/king-trade-cron.log 2>&1
```

Add `?uid=<firebase-uid>` to process a single account only. The endpoint accepts both `GET` and `POST` (for `POST` with a form body, send `Content-Type: application/json` to pass SvelteKit's CSRF protection) and verifies `Authorization: Bearer <secret>`, the `x-cron-secret` header, or the `?secret=` query. When relying on the external cron only, set `AUTOMATION_SCHEDULER_ENABLED=false`. Alternative without HTTP on a Bun host: `* * * * * cd /path/king-trade && bun run automation:tick`.

---

## 8. Data Persistence: Cloud Firestore (primary) + localStorage Cache per UID

- **Cloud Firestore (server-side via service account):** the primary cross-device source of truth.
  - `meta/bootstrap` (first Master Admin).
  - `users/{uid}` (identity, role, approval status, AI quota limits, daily AI usage, sign-in/approval times).
  - `users/{uid}/appState/trading` and `users/{uid}/appState/agent`: fields `json` (the serialised state), `updatedAt` (server ms) and `schemaVersion`. Accessed only by the server via the REST API; `firestore.rules` denies all direct browser access.
- **`/api/state/[section]` endpoint:** `GET` returns `{ section, exists, data, updatedAt }`; `PUT` accepts `{ data: object }`, stores the JSON (max 800 KB) and returns `{ ok, section, updatedAt }`. The UID is taken from `locals.auth` (Bearer ID token) so each user can only access their own state; the section is validated to be `trading` or `agent`.
- **Synced state:**
  - `trading`: USDC balance, holdings, open orders, trade history, favorites, active pair, timeframe.
  - `agent`: model routing/presets/custom configs, automation (including discovery intensity, the Whale Scrapper, the weekly review schedule), guardrails, the top-100 whale watchlist with positions, whale signals (with analysis), opportunities, debate runs, playbook and the active version, weekly reviews, last scrape/webhook status, the discovery schedule (`lastDiscoveryAt`, `nextDiscoveryAt`, `discoveryPausedUntil`), the review schedule (`lastWeeklyReviewAt`, `nextWeeklyReviewAt`) and the server action status (`serverAutomation`). This state is also written by the server scheduler/cron and then pulled by the client through `CloudStateSync`.
- **`localStorage` (offline cache per UID):** `king-trade-solana-v1:{uid}`, `king-trade-agent-v1:{uid}`, `king-trade-sync-meta-v1:{uid}`. Legacy data (`king-trade-solana-v1` / `king-trade-agent-v1` without a UID) is migrated once on first sign-in and removed from the global keys, and is automatically seeded to Firestore when the cloud document is still empty.
- **Conflict resolution:** controlled last-write-wins — local changes set `dirty=true` and are pushed after the debounce; on load the local state wins and is pushed when it is `dirty`/newer, otherwise the cloud state is applied. Other changes are pulled on focus/online/60-second poll.

---

## 9. Testing & Basic Verification

Checklist before releasing a new change:
1. Run `bun run check` — expect `0 errors` and `0 warnings`.
2. Run `bun run build` — expect SSR, the client bundle and `@sveltejs/adapter-bun` to finish without errors.
3. Open the app in a browser and verify:
   - Signed out: `/api/markets`, `/api/prices`, `/api/candles`, `/api/agent/models` and `/api/state/trading` return `401 UNAUTHENTICATED`; `/api/health` and `/api/auth/config` return `200`.
   - With incomplete Firebase env: the setup guide screen appears instead of app content.
   - First user signs in → automatically becomes Master Admin and can open `/admin`; second user → waiting-for-approval screen; after approval → the app unlocks.
   - The AI quota badge in the account menu and on `/agent` increases after an AI action; an exhausted limit produces a `429` toast (`AI_RUN_LIMIT` / `AI_COST_LIMIT`).
   - Server automation: with `AUTOMATION_SCHEDULER_ENABLED=true` the server log shows the internal scheduler starting; without an open browser, the Firestore state (e.g. Whale Scrapper / `nextDiscoveryAt` / limit orders) keeps updating on schedule. External cron test: `curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/automation` → `200` with a cycle summary; without the secret → `401`/`503`.
   - HTTP status of `/`, `/agent`, `/admin`, `/api/markets`, `/api/prices` and `/api/candles` is `200` after signing in as an approved user.
   - The Solana market list loads ±1,500+ coins sorted by market cap per category, search finds any token, the **Show more** button works.
   - No errors in the browser console.
   - Switching pair and timeframe updates the candlestick chart with consistent prices.
   - Market buy/sell, placing and cancelling limit orders, and `Reset Demo` work correctly and survive a page refresh.
   - Change favorites/model/preset/guardrails → the account menu status changes to *Saving to cloud…* then *Synced to cloud*; open the same account in another browser/device (empty localStorage) → the same settings and portfolio appear. Check the per-UID keys in `localStorage` and the documents `users/{uid}/appState/{trading|agent}` in Firestore.
   - The version badge in `TopNav` and the sign-in screen open the **Version & Changelog** modal showing the latest release.
4. Make sure `[Unreleased]` in `src/lib/changelog.json` records the change, then run `bun run release patch|minor|major` and `git push origin main --follow-tags` (see [GIT_WORKFLOW.md](GIT_WORKFLOW.md)).

---

## 10. Version, Changelog & Release Flow

- **Single source of version:** `package.json` (`version`). `src/lib/changelog.ts` exports it as `APP_VERSION`, shown as a badge in `TopNav.svelte` (pages `/`, `/agent`, `/admin`), on the auth screen and in the admin panel footer.
- **Single source of changelog:** `src/lib/changelog.json` with an `entries` array (`version`, `date`, `title`, `changes[{ type, text }]`). Categories: `added`, `changed`, `deprecated`, `removed`, `fixed`, `security`. An empty `Unreleased` entry is hidden in the UI.
- **In-app display:** `ChangelogModal.svelte` is mounted once in `+layout.svelte` and controlled by the global state `changelogModal` (`src/lib/changelog.svelte.ts`). The version badge button in `TopNav.svelte` calls `openChangelog()`; the modal closes via its button, the backdrop or the `Esc` key.
- **Document sync:** `scripts/release.ts` (`bun run release <patch|minor|major|x.y.z>`) moves the `Unreleased` entry to a dated release, updates `package.json`, regenerates `CHANGELOG.md`, runs `bun run check` + `bun run build`, then creates the release commit and the annotated tag `vX.Y.Z`.
- **Convention enforcement:** `.githooks/commit-msg` validates the Conventional Commits format; `.gitmessage` provides the template. Enable them once per clone with `git config core.hooksPath .githooks` and `git config commit.template .gitmessage`.
- **Full documentation:** [GIT_WORKFLOW.md](GIT_WORKFLOW.md) and [CHANGELOG.md](../CHANGELOG.md).

> Until the English migration lands, the category labels, release dates and release-commit wording produced by these files are still Indonesian — see the transition notes in [GIT_WORKFLOW.md](GIT_WORKFLOW.md).

---

## 11. Firebase Authentication, Approval & AI Limits

The app is closed to the public: only Firebase users who are **signed in** and **approved** can use the pages and the API. The full operational guide is in [AUTH_FIREBASE.md](AUTH_FIREBASE.md).

### 11.1 Authentication flow

1. **Sign-in (browser):** `src/lib/firebase/client.ts` lazily initializes the Firebase Web SDK using the `PUBLIC_FIREBASE_*` values from `src/env.ts` (`$app/env/public`). `AuthStore` (`src/lib/auth.svelte.ts`) subscribes to `onAuthStateChanged` and calls `POST /api/auth/session` with the Bearer ID token.
2. **Bootstrap & profile (server):** `ensureUserProfile()` in `src/lib/server/auth.ts`:
   - Verifies the ID token via `verifyFirebaseIdToken()` (`jose` + the JWKS at `securetoken@system.gserviceaccount.com`; issuer `https://securetoken.google.com/{projectId}`, audience `projectId`, algorithm `RS256`).
   - Creates `meta/bootstrap` atomically with the precondition `exists: false`. The first creator is the **Master Admin** (`role: "admin"`, `isMaster: true`, `status: "approved"`).
   - Subsequent users are created with `status: "pending"` and the default limits of `20` AI actions and `$0.50` per day.
   - Syncs `email`/`displayName`/`photoURL`/`lastLoginAt` from the token; the Master Admin is always restored as an approved admin.
3. **UI gate:** `+layout.svelte` calls `authStore.init()` and renders `AuthScreen`, `AccessStatusScreen` (pending/suspended), `FirebaseSetupScreen` (unconfigured/error) or the app content only when `status === 'approved'`. While `pending`, `AuthStore` polls `GET /api/auth/me` every 20 seconds.
4. **API gate:** `src/hooks.server.ts` intercepts every `/api/*` request except `isPublicApiPath()` (`/api/health`, `/api/auth/*`, and `/api/webhooks/*` and `/api/cron/*`, which verify their own secret inside the route). `authenticateApprovedRequest()` verifies the token and loads the profile, returning `401` / `403 ACCOUNT_PENDING` / `403 ACCOUNT_SUSPENDED` / `503`, and attaches the `AuthContext` to `event.locals.auth`.
5. **Client requests:** `apiFetch()` (`src/lib/api.ts`) adds the `Authorization: Bearer <ID token>` header to every `/api/*` call from `TradingStore`, `TradingChart`, `AgentStore` and the admin panel; a `401/403` response emits the `king-trade:auth-check` event to refresh the account status, while `POST /api/agent/*` emits `king-trade:usage-updated`.

### 11.2 Firestore access & data

- `src/lib/server/firebase.ts` accesses Firestore through the REST API (`https://firestore.googleapis.com/v1/projects/{projectId}/databases/(default)/documents`) using an OAuth2 service-account JWT (`jose` `SignJWT` + `importPKCS8`), with an encoder/decoder for Firestore values (`stringValue`, `integerValue`, `doubleValue`, `mapValue`, etc.).
- The service-account credentials are read from `FIREBASE_SERVICE_ACCOUNT_JSON`, `FIREBASE_SERVICE_ACCOUNT_BASE64`, or `FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`.
- Collections: `meta/bootstrap` (`adminUid`, `adminEmail`, `initializedAt`), `users/{uid}` (`role`, `isMaster`, `status`, `limits`, `usage`, timestamps) and `users/{uid}/appState/{trading|agent}` (`json`, `updatedAt`, `schemaVersion`). `firestore.rules` forbids all client reads/writes.
- When the env is incomplete/invalid the server answers `503` with code `AUTH_NOT_CONFIGURED`/`FIREBASE_CONFIG_INVALID` and the UI lists the missing variables.

### 11.3 Daily AI quota

- **Shared types & helpers:** `src/lib/auth/types.ts` (`UserLimits`, `UserUsage`, `DEFAULT_USER_LIMITS`, `LIMIT_BOUNDS`, `todayWib()` based on WIB UTC+7, `normalizeUsage()`).
- **Check:** `checkAiQuota(context)` — the Master Admin always passes; other users are rejected with `429 AI_RUN_LIMIT` when `usage.aiRuns >= limits.dailyAiRuns` or `429 AI_COST_LIMIT` when `usage.aiCostUsd >= limits.dailyAiCostUsd`.
- **Recording:** `recordAiUsage(uid, costUsd)` at the end of the `scan-opportunities`, `analyze-wallet`, `whale-analyze`, `debate-trade` and `weekly-review` endpoints, and automatically by the same tasks when run by the server scheduler/cron (1 run per action + the accumulated estimated OpenRouter cost; cost 0 in simulation mode). `/api/agent/models` and `/api/agent/whale-scraper` (no LLM) are not counted. The public webhook `/api/webhooks/whale` is verified with `WHALE_WEBHOOK_SECRET` and stores signals in `users/{uid}/agentInbox/whaleWebhook`.
- **Daily reset:** `normalizeUsage()` treats usage dated other than today (WIB) as zero; the next write stores the new date.

### 11.4 Auth & admin endpoints

| Endpoint | Access | Function |
| --- | --- | --- |
| `GET /api/health` | Public | Docker healthcheck `{ ok: true, service, timestamp }` |
| `GET /api/auth/config` | Public | `serverConfigured`, `projectId` and `error` status for the setup screen |
| `POST /api/auth/session` | Valid ID token | Bootstrap the Master Admin / create a pending profile / update `lastLoginAt`; returns `{ user }` |
| `GET /api/auth/me` | Valid ID token | Latest profile for polling status, limits and usage |
| `GET /api/admin/users` | Approved + `role: admin` | List all users + statistics (`total`, `pending`, `approved`, `suspended`, `aiRunsToday`, `aiCostUsdToday`) |
| `PATCH /api/admin/users/[uid]` | Approved + `role: admin` | Change `status` (`approved`/`suspended`) and/or `limits`; rejects changes to the Master Admin (`403 MASTER_PROTECTED`) |
| `GET /api/state/[section]` | Approved (owner) | Read the user's own `trading`/`agent` state from Firestore (`{ section, exists, data, updatedAt }`) |
| `PUT /api/state/[section]` | Approved (owner) | Save the user's own `trading`/`agent` state (`{ data: object }`, max 800 KB) and return `{ ok, section, updatedAt }` |
| `GET/POST /api/cron/automation` | Public + `CRON_SECRET` | External cron trigger: run one server automation cycle for all approved users (optional `?uid=`); returns a cycle summary |

### 11.5 Security & limitations

- There is exactly one Master Admin (the first user), protected from suspension and limit changes; transferring the admin is a manual Firestore edit plus a server restart.
- Firebase tokens are fully verified (RS256 signature, issuer, audience, `sub`, `iat`, `auth_time`, `exp`) before the profile is read.
- There is no account deletion from the admin panel (use the Firebase Console) and no automatic notification to the admin when a new user registers (pending status is visible in `/admin`).
- In-process memory caches: the Master Admin UID (`meta/bootstrap`) and the Google OAuth token; restart the server after manual Firestore interventions.

---

## 12. Target Architecture (overhaul — planned, not yet implemented)

This section is the architectural summary of [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md), which holds the tasks, order of work and acceptance criteria, and of [AI_TEAM.md](AI_TEAM.md) for the AI system. It describes the end state; until a phase ships, the corresponding part above remains the truth.

### 12.1 Pages

| Route | Today | Target |
| --- | --- | --- |
| `/` | Trading terminal (token list, chart, order book, portfolio dock) | **Portfolio dashboard**: wallet/paper performance, transactions, positions with their decisions and discussions, ratings, deposits/withdrawals |
| `/terminal` | — (the terminal is `/`) | **Position-first trading terminal**: open positions and watchlist; chart, order book and buy/sell controls appear for the selected token; token search |
| `/agent` | AI Trading Room (10 modules) | **AI Trading Team**: six agents, only the Supervisor executes (section 12.6) |
| `/admin` | Master Admin panel | Unchanged |

During the rollout the dashboard first ships at `/dashboard` and only moves to `/` when the terminal moves to `/terminal` (the home-page swap is the breaking change that justifies the major version).

### 12.2 One shared paper-trading engine

The trading maths moves into a pure, environment-agnostic module under `src/lib/trading/` that is imported by **both** the browser store (`store.svelte.ts`) and the server automation (`automation.ts`):

- `engine.ts` — state transitions: market/limit orders, limit fills, position open/add/partial close/close, cash deposits and withdrawals, equity and PnL calculations.
- `metrics.ts` — portfolio performance: net PnL excluding cash flows, return, win rate, profit factor, equity/performance series, rating aggregates.
- `migrate.ts` — state schema migrations (version 1 → 2) used identically by the client (`applyPayload`) and the server (`normalizeTradingState`).

Rules: the engine never touches `localStorage`, Firestore, toasts or DOM; it takes a state object and returns the new state (or mutates a draft passed to it) so it is unit-testable with `bun test`. The duplicated implementations in `store.svelte.ts` and `automation.ts` are deleted once the engine lands.

### 12.3 Trading state schema version 2

```text
usdcBalance      number            available paper USDC
positions        Position[]        open and closed positions; each embeds its own fills
openOrders       OpenOrder[]       unchanged shape + an optional decision snapshot taken at placement
cashMoves        CashMovement[]    deposits / withdrawals (never counted as PnL)
equityHistory    EquityPoint[]     bucketed equity & performance snapshots
favorites        string[]          mint addresses (the watchlist)
selectedMint     string            the selected token, by mint address
timeframe        Timeframe
schemaVersion    2
```

**Token identity.** A token is identified by its **mint address** everywhere — positions, open orders, the watchlist, the selected token and every lookup — and the symbol is used for display only. Today the app keys everything by symbol, which works for the Jupiter catalog (deduplicated by symbol) but not for pump.fun tokens, where many different tokens share a symbol.

A `Position` carries a stable `id`, its fills (each fill links to the decision that produced it), a compact **decision record** captured at open and at close (who decided — the user, the AI team through a Supervisor decision, or a limit order — the reasoning, and what each agent contributed), and, **on closed positions only**, a **rating** (1–5 stars, a comment, and the date it was given). Buying a token again after its position was fully closed opens a new position. The team's signals and discussions stay in the `agent` section; the position stores only the compact record and the `decisionId` link, so the trading document stays well under the 800 KB limit even when old decisions are pruned.

**Tokens outside the catalog.** Tokens discovered by the team (for example on pump.fun) are usually not in the Jupiter verified catalog. A token-resolution endpoint (`GET /api/tokens?mints=`) turns any mint into a token record — DexScreener for tokens with a pool, pump.fun data for tokens still on the bonding curve — and the client merges those records into its token list whenever a position, an order, a pending proposal or the watchlist refers to them. The terminal can then show and paper-trade them and the dashboard values them correctly.

### 12.4 Migration

Version 1 state (`holdings`, `trades`) is converted once, idempotently, on first read by both the client and the server: symbols are resolved to mint addresses through the market catalog; each holding becomes an open position; the existing `trades` are sorted chronologically and folded into positions as fills; the legacy demo balances (10,000 USDC; 12.5 SOL and 850 JUP) become an initial deposit and two "demo seed" positions with no recorded decision. The migration must also remove the server's current behavior of re-seeding the default demo holdings whenever `holdings` is empty.

### 12.5 What does not change

Firebase authentication and approval, the AI quota, `CloudStateSync` and the `/api/state/[section]` endpoints (no new endpoint is required for deposits/withdrawals, positions or ratings — they are part of the synced `trading` state), the market/candle endpoints, the server scheduler and cron endpoints, the Docker deployment and the Git/release flow.

### 12.6 AI Trading Team (replaces the AI Trading Room)

The AI system is redesigned as a team of six agents — Supervisor, Hunter, Researcher, Analyst, Advocate and Coach — in which only the Supervisor's decisions reach the trading engine, after a mechanical validation. No risk limit is enforced in code: position sizes, number of positions, daily loss and confidence are playbook rules. The full design, including role cards, pipelines, data sources, state and endpoints, is in [AI_TEAM.md](AI_TEAM.md). The architectural consequences:

- **Agent state gets its own schema version 2** with a migration from the ten-module state: settings (per-agent switches, per-agent model configs with fallbacks, schedules, the LLM budget), the team's activity (signals, proposals in recorded stages, decisions, position plans and reviews), the introspection reports and the kept playbook data. The weekly review schedule, opportunities, debate runs and standalone wallet analysis are removed; the whale lists are kept for the optional Hunter input.
- **New server modules:** a real candle source (`/api/ohlcv`) with a shared indicator library; market context (trending, news, web search, breadth); new-token discovery with on-chain checks, **with pump.fun as the primary source** (polled on each Hunter scan for new tokens, creator wallets, social links and liquidity); token resolution (`/api/tokens`); an agent runner with strict JSON output validation and simulation mode; a resumable pipeline engine; the Supervisor executor; position plans (multi-step take-profit, virtual stop-loss) and their reviews; the Coach's introspection.
- **Execution moves to the server.** A Supervisor decision, including one approved by the user in semi-auto mode, is executed by the server through the shared engine, so agent trades no longer depend on the browser.
- **Automation cycle.** The scheduler loop creates plans for positions the user asked the team to watch and runs reviews and emergency alerts first, then the scheduled scans (Hunter, Researcher, Analyst, Supervisor market check), then pending proposals, under a per-user time budget; interrupted proposals resume on a later tick. The introspection is not in the loop: it runs when the user asks for it.
- **Quota.** One AI action per agent call; deterministic filters, triggers, watch toggles and user approvals are free.
- **Removed:** the Bull/Bear/Chair debate routes, standalone wallet analysis and the weekly review route. The whale scrapper, the public whale webhook route and its inbox stay, behind an optional Hunter input that is off by default.
- **Kept:** the model selector with primary and fallback models per agent, the versioned playbook with review-and-approve or auto-apply and rollback (revised by the Coach on request, weighing the user's position ratings), and deterministic simulation mode without an API key. The former risk-limit settings are removed; their values become playbook rules, and only the LLM budget remains a setting.
- **Initial playbook and reset.** Every new account starts from a built-in **initial playbook (version 1)** whose rules are derived from the five trading agents' roles. **Resetting the account deletes all paper account data and the playbook** — every version, pending revision and introspection report — restores the initial playbook and switches the team off; the playbook system itself and the team settings stay. On upgrade from the current AI system the active playbook is the initial playbook and the old versions are kept as a read-only archive.
