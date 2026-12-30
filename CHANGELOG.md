# Changelog

All notable changes to **King Trade** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versioning follows [Semantic Versioning](https://semver.org/). This file is generated automatically from `src/lib/changelog.json` (the same data shown in the in-app **Version & Changelog** modal) by `bun run release <patch|minor|major>` — do not edit it by hand.

## [Unreleased]

## [3.0.2] - 2026-12-31

### Fixed

- AI Trading Team header layout with a long market summary: the controls row now uses a shrinkable middle column, the execution-mode buttons stay on one line, and the long summary is truncated with a tooltip instead of stretching the grid.

## [3.0.1] - 2026-12-31

Documentation sync

### Changed

- Documentation sync for the completed overhaul: every PRD requirement is marked Shipped (v3.0.0), the limitations and delivery record reflect the shipped engine, dashboard, terminal and AI Trading Team, and the architecture, README, authentication guide and environment examples match the released code. No functional changes.

## [3.0.0] - 2026-12-31

AI Trading Team

### Added

- Six-agent AI Trading Team at /agent with four tabs: Team (six agent cards with switches, Supervisor pauses and reasons, models and recent outputs, plus a live activity feed of signals, decisions and code-filter rejections), Decisions (every Supervisor decision with each agent's inputs, mechanical validation, execution status, approval buttons and expiry countdown, plus watched-position plans, take-profit steps, virtual stop-loss and reviews) and Playbook and Settings tabs.
- Agent pipeline and server executor: Hunter (pump.fun currently-live primary, Raydium and Jupiter sources, DexScreener enrichment, three deterministic hard filters, optional whale input off by default) → Researcher (news, trending, web search) → Analyst only with real GeckoTerminal/Birdeye candles → Advocate → Supervisor. Skipped stages are recorded, proposals resume after an interruption, one active proposal per token with a 60-minute cooldown, and only the Supervisor's mechanically validated decisions reach the shared paper-trading engine in advisory, semi-auto (30-minute approval expiry) or auto-paper mode.
- Playbook and Coach: built-in initial playbook (version 1) with the previous risk values written into its rules, up to 8 active rules per agent, editable rules saved as new versions, rollback, and a manual Coach introspection covering every position closed since the last introspection, weighing the user's ratings and comments with result and process, and proposing a playbook revision with approve/reject or auto-apply.
- Position plans and reviews: team positions get take-profit steps and a virtual stop-loss; user-opened positions can opt in with Let the team watch this position in the dashboard and the terminal's position list. Price triggers start reviews and never sell by themselves; bad-news alerts from the Researcher produce emergency-exit decisions for watched positions; two team-closed losses in a row trigger a 60-minute pause on new entries while manual closes are ignored.
- Real market data and token resolution: GET /api/ohlcv with GeckoTerminal primary, optional Birdeye fallback and a source flag; shared indicator library (RSI, VWAP, moving averages, volume profile, approximate order flow); market regime and active capital with breadth, volatility and major-coin trends; GET /api/tokens?mints= resolves any mint through DexScreener or pump.fun and the client merges resolved tokens into positions, orders, proposals and the watchlist so new tokens can be shown, paper-traded and valued.
- Agent state schema version 2 with an idempotent migration from the ten-module state: team switched off, active playbook replaced by the initial playbook with the user's previous risk values in its rules, old playbooks archived read-only, cost limits moved to the LLM budget, last weekly review time used as the first introspection boundary, weekly reviews kept as legacy read-only reports and whale lists kept.

### Changed

- Server automation rewritten around the team loop: limit orders, watch plans, price-trigger reviews and bad-news alerts first, then the Supervisor market check, scheduled Hunter/Researcher/Analyst scans and pending proposals under a per-user time and quota budget; whale scrapper and webhook run only when Use whale signals is on. The weekly retrospective is removed and the Coach runs only on request.
- Dashboard and terminal integration: the position detail shows the opening and closing decision links, the team watch toggle, take-profit steps, virtual stop-loss and reviews, and Ask the AI team comments next to the rating on a closed position; DecisionCard links to the decision in the AI Trading Team; Reset account restores the initial playbook and clears every playbook version and introspection report while keeping team settings and whale lists.

### Removed

- The legacy ten-module AI Trading Room routes (scan-opportunities, debate-trade, analyze-wallet, whale-analyze, weekly-review), docs/AI_AGENT.md and the legacy Bull/Bear/Chair UI flow were removed; the whale routes remain.

### Security

- Prompt-injection defenses and cost controls: untrusted token, news, search and social content is sanitized and wrapped in delimiter blocks, external instructions are never acted on, every agent answer is strictly JSON-validated with one retry then treated as no result, no agent can call tools, and LLM calls obey per-call/per-day budgets and the daily AI action quota.

## [2.0.0] - 2026-12-31

### Added

- Position-first trading terminal at /terminal: the left panel shows open positions with live unrealized PnL and a watchlist with star toggles; token search returns matches by symbol, name or mint and offers a secondary Browse all markets view with category filters and market-cap ordering. Duplicate symbols display a mint suffix.
- Selection rules on /terminal: a direct /terminal?token=<mint> link (or a unique catalog symbol) is honoured, otherwise the first open position is selected, then the first watchlist entry, and with neither an empty state offers Search a token and Fund account (deposit modal).
- Trade panel Close position flow with an optional closing note that is stored as the position's closing record on the dashboard; open orders for the selected token are listed under the trade panel with cancel buttons and a link to all orders on the dashboard. Mobile drawers provide access to positions, watchlist and search.

### Changed

- The home page / is now the Portfolio Dashboard; the previous dashboard URL /dashboard permanently redirects to / (keeping query parameters), and Open in terminal links point to /terminal?token=<mint>. Top navigation order is now Dashboard, Terminal, AI Trading Room and Admin.

### Removed

- The portfolio dock was removed from the terminal (its content lives on the dashboard) and the old token list panel was replaced by the new token search and browse component.

## [1.9.0] - 2026-12-31

### Added

- Portfolio Dashboard at /dashboard: summary cards for equity, available USDC, open positions, unrealized and realized PnL, net performance, return %, win rate, profit factor and average rating; an equity and performance chart with 24H/7D/30D/ALL ranges and cash-movement markers; and a cash panel with deposit and withdrawal modals (up to 10,000 USDC, optional note, resulting balance) plus the cash ledger.
- Open and closed positions tables with live PnL, mint suffixes for duplicate symbols, star ratings and holding time. Clicking a row opens a URL-synced position detail drawer with opening and closing decision cards, agent contributions, full-discussion links, fill timeline, notes and the rating form.
- Closed positions can be rated from 1 to 5 stars with a comment; the rating date is saved and shown, and ratings can be edited later. Open positions have no rating control.
- Transactions list on the dashboard combining fills, limit-order events and deposits or withdrawals with filters by type and token. Dashboard added as the first item in the top navigation.

### Changed

- Reset account moved from the terminal to the dashboard with a confirmation dialog listing what is deleted and kept. Resetting restores 10,000 USDC as an initial deposit, keeps the watchlist and AI settings, restores the initial playbook, clears team activity and switches the team off.

## [1.8.0] - 2026-12-31

### Added

- Shared paper-trading engine (src/lib/trading/engine.ts) used by both the browser and the server: market and limit orders, one open position per token keyed by mint, partial and full closes, deposits and withdrawals up to 10,000 USDC, ratings for closed positions, notes, team-watch flags, equity snapshots, retention caps and derived transaction and loss-streak selectors.
- Portfolio metrics and an equity/performance series builder with cash-movement markers (src/lib/trading/metrics.ts), plus Bun unit tests (bun test) covering the engine, migration, metrics and state size at maximum retention.
- Schema v1 to v2 trading state migration (src/lib/trading/migrate.ts): resolves symbols to mint addresses, folds the stored trades into position fills, keeps balances and favorites, records the 10,000 USDC initial deposit and backs up the v1 document before the first push. It runs in the browser and on the server and is idempotent.

### Changed

- The terminal is keyed by mint address: token selection, the watchlist, positions, open orders and candle requests use the mint, so two tokens sharing a symbol can be held, shown and closed independently. The token catalog now keeps one record per mint.
- Market orders, limit orders, cancellation and equity sampling now go through the shared engine in the browser store and the server cron. The duplicated server maths and demo balance seeding were removed, and the weekly retrospective reads position fills instead of a stored trade list.
- AI debates executed by the Bull/Bear/Chair flow record a compact decision with the Bull and Bear contributions on the position and store the position id on the run; limit orders placed after a pending debate carry that decision. Manual trades accept an optional trade note and link to a pending debate from the last 24 hours.

## [1.7.0] - 2026-12-31

### Added

- Documentation for the overhaul: an English README, the product requirements in docs/PRD.md, the six-agent AI Trading Team design in docs/AI_TEAM.md and the phased development plan in docs/DEVELOPMENT_PLAN.md.

### Changed

- Every screen, toast, formatter, server error message and log line is now in English, with the document language set to English and an English web manifest.
- Persisted enum values now use English identifiers: token category Other, routing presets economy/balanced/custom, English review day names and English wallet risk levels. Existing state with the old Indonesian values is migrated on read on both the client and the server.
- AI agent prompts now instruct the model to answer in English.
- Changelog entries and release tooling are in English: CHANGELOG.md uses English section headings, the in-app modal uses English labels and month names, and release commits are named chore(release): release vX.Y.Z.

## [1.6.0] - 2026-12-23

Automation moved to the server: internal scheduler and cron job run without a browser.

### Added

- Server automation engine (src/lib/server/automation.ts) runs every automatic operation for approved users directly from Firestore state: auto-discovery and auto-debate/auto-paper trading, the Whale Scrapper every 3 days, whale webhook inbox processing (smart_money analysis plus optional debate/auto-trade), paper limit-order execution, and the scheduled weekly retrospective with safe auto-apply.
- A cron-like internal scheduler starts from the SvelteKit init hook (default tick 60 seconds, configurable via AUTOMATION_TICK_SECONDS / disabled via AUTOMATION_SCHEDULER_ENABLED=false), alongside a protected public GET/POST /api/cron/automation endpoint with the CRON_SECRET for external cron jobs (crontab/Coolify Scheduled Task). The CLI command bun run automation:tick is also available for host crontabs.
- The AI Trading Room UI now shows the last server action, the next schedules, and a toggle for Automatic Weekly Introspection with day and WIB hour selectors; the schedule state (nextDiscoveryAt, discoveryPausedUntil, nextWeeklyReviewAt, serverAutomation) is synced to Firestore.

### Changed

- The browser AgentStore no longer runs automation timers (auto-discovery, Whale Scrapper, whale webhook polling). The client only updates the countdown clocks, pulls server automation state through CloudStateSync, and keeps manual actions available (Scan now, Scrape now, debate, review, signal simulation).
- AI task logic (scan-opportunities, whale-analyze, debate-trade, weekly-review) was extracted into src/lib/server/agentTasks.ts so the /api/agent/* endpoints and the server scheduler share the same implementation, quota and cost recording.

### Security

- The /api/cron/automation endpoint requires CRON_SECRET (Authorization: Bearer header, x-cron-secret, or the secret query parameter) and rejects requests without a valid secret; /api/cron/* is exempt from the Firebase gate only because the route verifies the secret itself. The CRON_SECRET variable was added to .env.example and docker-compose.yml.

## [1.5.1] - 2026-12-23

Release v1.5.1: Max Open Positions guardrail input (maxConcurrentPositions).

### Fixed

- Added the Max Open Positions guardrail input (amount / maxConcurrentPositions, 1–50) in the Model & Guardrails tab so the simultaneous open-position limit can be set directly from the UI.

## [1.5.0] - 2026-12-23

Release v1.5.0: periodic automatic discovery, 100-wallet Whale Scrapper and trading webhook, and a reorganized AI Agent tab layout.

### Added

- Auto-Trader now runs periodic automatic discovery while open positions remain below maxConcurrentPositions: turning on Auto-Trader immediately starts the first cycle, and the status panel shows position slots, intensity, the next scan countdown, the last scan summary, and the reason for any pause (slots full/quota/budget). Search intensity is configurable in Agent Settings (Low 4 hours, Medium 1 hour, High 15 minutes, Custom 5–1440 minutes).
- Whale Tracker became the Whale Scrapper (smart_money module): it finds and refreshes the positions of the top 100 wallets every 3 days automatically or manually, complete with rank, win rate and each wallet's positions synced to the cloud. The Whale & Smart Money Tracker section moved into the Wallet Analysis subpage so everything lives in one place.
- Helius wallet trading webhook integration: public /api/webhooks/whale endpoint (WHALE_WEBHOOK_SECRET verification), automatic webhook registration/update during a scrape when HELIUS_API_KEY and an HTTPS PUBLIC_APP_URL are available, a Firestore signal inbox, client polling, and automatic analysis of every signal through the smart_money module (/api/agent/whale-analyze) before the optional auto-debate/auto-trade step.

### Changed

- TradingStore and AgentStore are initialized from the root layout so Auto-Trader, periodic discovery, the Whale Scrapper and webhook polling keep running while switching pages; the Opportunities tab now focuses on the scanner and discovery status, while Wallet Analysis contains the wallet analyzer and Whale Scrapper on one page.

## [1.4.0] - 2026-12-23

Release v1.4.0: per-user cloud synchronization of trading and AI agent state to Cloud Firestore.

### Added

- Per-user cloud sync: favorites, active pair, timeframe, paper portfolio, orders and trade history, model routing/presets/custom configs, guardrails, automation, whale watchlist, playbook, debates and weekly reviews are stored in Cloud Firestore users/{uid}/appState/{trading|agent} through the /api/state/[section] endpoint, so settings stay the same across devices.
- Cloud sync status indicator and manual sync button in the TopNav account menu (Saving to cloud / Synced to cloud / sync failed with data still safe locally).

### Changed

- localStorage is now a per-UID offline cache (king-trade-solana-v1:{uid}, king-trade-agent-v1:{uid}, king-trade-sync-meta-v1:{uid}); existing data is migrated once to the signed-in account and seeded to the cloud. Local changes are pushed automatically (600 ms debounce) and cloud state is pulled on focus, online, or a 60-second poll.

### Security

- The /api/state/[section] endpoint uses the UID from the Firebase ID token so users can only read and write their own state; storage goes through the server only (service account) with section validation and an 800 KB size limit, while firestore.rules keeps denying all client access.

## [1.3.0] - 2026-12-23

Release v1.3.0: full Solana coin list from the Jupiter API, market-cap ordering, and removal of the mini sparkline.

### Added

- The Solana market in the terminal now loads ±1,500+ verified coins from the Jupiter Token API v2 through the /api/markets endpoint (60-second server cache, force refresh available): price, 24-hour change, volume, liquidity, market cap, category, and symbol/name/mint search.

### Changed

- The market list is always sorted by largest market cap — including when a category is selected (All, Watchlist, L1, DeFi, Meme, Oracle, Stable, Other). Rows show market cap under the symbol and render in batches of 100 with a Show more button.

### Removed

- The mini sparkline next to the price was removed from TokenList along with the sparkline data in types and the store, so token names and symbols are no longer truncated.

### Fixed

- Charts for new tokens use simulated candles anchored to each token's live price (no longer borrowing SOL candles), micro-price formatting shows up to 14 decimals, and the AI scanner only sends the 250 largest coins by market cap to keep prompts compact.

## [1.2.0] - 2026-12-23

Release v1.2.0: latest OpenRouter model catalog with periodic caching, a searchable model dropdown, and dynamic presets.

### Added

- The Primary & Fallback Model dropdowns on the AI Agent page now support search (name, provider, model ID), show prompt/completion prices per 1M tokens and context length, keyboard navigation, and a marker when a model is no longer in the catalog.

### Changed

- The OpenRouter model catalog is now fetched in full from GET https://openrouter.ai/api/v1/models (no longer truncated to 80 models), sorted newest first, cached for 30 minutes, with a Refresh catalog button (?refresh=1), the last live cache served when a refresh fails, and an updated fallback list of current models.
- The economy/balanced/pro model presets are now built dynamically from the available catalog; old model IDs that no longer exist on OpenRouter (gemini-2.5, gpt-4o, o3-mini, claude-3.x, deepseek-r1) are replaced automatically with valid current models when presets or the catalog load.

### Fixed

- Variable or negative model prices from OpenRouter (e.g. auto routers) are marked pricingUnknown so they do not break cost estimates and are never auto-selected by presets.

## [1.1.2] - 2026-12-23

Release v1.1.2: fixes for the sign-in gate, sign-out, candlestick chart, and the King Trade logo favicon.

### Changed

- The favicon and app icons were replaced from the Svelte logo to the King Trade logo (crown over a purple-green gradient): favicon.ico, favicon.svg, apple-touch-icon, icon-192, icon-512, and site.webmanifest.

### Fixed

- The authentication gate in +layout.svelte was restored (it had been bypassed by {#if true}) so the Terminal, AI Agent and Admin Panel pages only appear to signed-in, approved Firebase users.
- The candlestick chart loads again: /api/candles and /api/prices requests are no longer sent without an ID token (401) because app content is not rendered before an approved session exists.
- The Sign out button now ends the Firebase session and sends the user to the sign-in screen with window.location.replace so the app view does not come back.

## [1.1.1] - 2026-12-23

Release v1.1.1: every env variable from .env.example is declared in docker-compose.yml.

### Changed

- docker-compose.yml now declares every env variable from .env.example (HOST, PORT, PUBLIC_FIREBASE_*, Firebase service-account credentials, OpenRouter, and Solana) with defaults, so container configuration is filled in through the .env file alone.

## [1.1.0] - 2026-12-22

Release v1.1.0: Firebase authentication, closed user approval, Master Admin panel, and daily AI quota limits.

### Added

- Firebase authentication (email/password, Google, and password reset) wrapping the whole app — the Terminal, AI Trading Room and /api/* endpoints are only accessible to signed-in, approved users.
- Automatic Master Admin bootstrap for the first user through an atomic meta/bootstrap document in Cloud Firestore.
- Admin Panel (/admin) to approve or suspend users, search and filter users, monitor daily AI usage, and set per-user quota limits.
- Daily per-user AI quota limits (dailyAiRuns and dailyAiCostUsd) enforced on the server for opportunity scans, wallet analysis, trade debates, and weekly reviews.
- Access status screens (waiting for approval / suspended), an account menu with quota usage progress, and a Firebase setup guide screen when the environment is incomplete.
- New endpoints: /api/health, /api/auth/config, /api/auth/session, /api/auth/me, /api/admin/users, and /api/admin/users/[uid].
- Firebase setup guide (docs/AUTH_FIREBASE.md), firestore.rules denying direct client access, firebase.json, and Firebase variables in .env.example.

### Changed

- Every API request from the client now automatically includes the Firebase ID token; /api/prices, /api/candles and /api/agent/* are protected by the authentication gate in hooks.server.ts.
- The Docker healthcheck now uses the public /api/health endpoint.

### Security

- Firestore is accessed only from the server through a service account (REST API plus ID token verification via Google JWKS); Firestore rules deny all direct browser reads and writes.
- The Master Admin is protected from suspension and limit changes; pending or suspended users are rejected by the server immediately.

## [1.0.0] - 2026-12-22

King Trade's first public release: a Solana paper-trading terminal complete with a multi-agent AI Trading Room.

### Added

- Solana paper-trading terminal with a 9-token watchlist (SOL, JUP, RAY, WIF, BONK, JTO, PYTH, ORCA, POPCAT), search, category filters, favorites, and a sparkline.
- Real-time candlestick chart with 1m–1h timeframes, volume histogram, MA(7/25) indicators, OHLCV readout, and a deterministic data fallback when external APIs are unavailable.
- Market & Limit trade panel with slippage settings, priority fees (Normal, Fast, Turbo), output estimates, an interactive order book, and a recent-trades feed.
- Paper Trading portfolio with an initial balance of 10,000 USDC, 12.5 SOL and 850 JUP, complete with positions, average entry, unrealized/realized PnL, open orders, transaction history, and Reset Demo.
- Solana wallet modal (Paper Trading Wallet, Phantom, Solflare, Backpack) and trading state persistence in localStorage.
- AI Trading Room page (/agent) with 10 OpenRouter agent modules: daily opportunity scanner, Whale Tracker, wallet analysis, Bull/Bear/Chair debate, risk guardrails, auto paper trading, and weekly introspection with a versioned Playbook.
- Internal API endpoints for prices, candles, the OpenRouter model catalog, opportunity scans, wallet analysis, trade debates, and weekly reviews.
- Self-hosting support through a multi-stage Dockerfile, docker-compose.yml and .env.example, plus PRD, architecture and AI agent design documentation.
- An app version indicator in the top navigation and a Version & Changelog modal showing the release history inside the app.
- Git workflow: the docs/GIT_WORKFLOW.md guide, commit message template (.gitmessage), commit validation hook (.githooks/commit-msg), and release script (bun run release).

### Security

- Paper Trading Mode is on by default; the app stores no private keys or seed phrases and every transaction uses virtual balances.
