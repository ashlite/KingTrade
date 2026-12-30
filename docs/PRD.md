# Product Requirements Document (PRD) — King Trade

**Document version:** 2.5  
**Date:** 2026-12-31  
**Product:** King Trade — Solana Trading Terminal  
**Status:** Paper Trading Mode. v3.0.0 is live; the **overhaul** described in this document is shipped. Every requirement below is marked `Shipped`.

---

## 1. Executive Summary

**King Trade** is a web trading terminal for the **Solana** ecosystem. It lets users practice execution (market and limit orders, slippage, priority fees) on L1, DeFi and memecoin tokens in **Paper Trading Mode**, with an AI trading team, and without risking real funds.

The overhaul turns the product from a *market-terminal-first* tool into a *portfolio-first* trading journal with an AI team that works for profit:

- **English everywhere** — interface, stored values, documentation, commit messages and changelog.
- The **first page becomes the portfolio dashboard** — it tracks the paper wallet's performance and transactions, shows *why* every position was opened and closed, lets the user **rate every closed position (1–5 stars) with a comment**, and lets the user deposit or withdraw paper USDC.
- The **terminal becomes position-first** — open positions and the watchlist lead; the chart, order book and buy/sell controls appear for the token the user selects.
- The **AI system becomes a team of six agents** — Supervisor, Hunter, Researcher, Analyst, Advocate and Coach — in which only the Supervisor executes orders. The model selector with fallbacks and the playbook are kept.

---

## 2. Problem & Goals

### Problems

- Traders practicing on Solana want to test fast-execution strategies (slippage, priority fees, limit orders) on L1, DeFi and memecoins without risking real money.
- Simple DEX swap interfaces rarely combine a candlestick chart, order-book depth and a position/PnL summary on one screen.
- Existing paper traders show *what* happened (fills, PnL) but not *why*: there is no record of the reasoning behind an entry or an exit, so there is nothing to review and learn from, and no way to tell a good decision from a lucky one.
- A fixed demo balance cannot reflect how a user actually wants to fund a paper account.
- An AI trader that both argues and executes, without a clear owner of each decision, is hard to audit and easy to let run wild.

### Goals

1. Provide a unified trading terminal for Solana pairs with live prices and automatic fallbacks when external APIs are rate-limited or offline.
2. Provide a realistic **paper trading** environment (virtual balance, router fees, network priority, slippage, average entry, unrealized and realized PnL).
3. Make every position **explainable and reviewable**: the decision and the discussion (human or AI) that opened it and closed it are attached to the position and can be rated.
4. Let the user **control the paper account's funding** with deposits and withdrawals that never distort performance figures.
5. Provide an AI team that trades for profit **with survival of the account first**, where one agent owns every decision and the user stays in control.
6. Keep the architecture ready to extend to on-chain execution through the **Jupiter Swap API** and browser wallets.

---

## 3. Target Users

| Segment | Main need |
| --- | --- |
| **Solana beginner trader** | Practice buying/selling Solana tokens and understanding slippage and limit orders without risking funds; review each trade with a simple rating. |
| **Active trader / scalper** | Watch several favorite tokens, short timeframes (`1m`–`15m`), MA(7/25), the order book and fast execution; jump from an open position to its chart in one click. |
| **AI-assisted trader** | Let the AI team trade in paper mode, follow what each agent said about every decision, approve or reject entries, and score the results. |
| **Web3 builders** | A SvelteKit + Bun terminal foundation that is easy to extend to on-chain transactions. |

---

## 4. Product Direction: the Overhaul

### 4.1 Scope

| Pillar | Summary | Requirements |
| --- | --- | --- |
| **P1 — English everywhere** | One language for the interface, stored values, documentation, commits and changelog. | `LANG-1`…`LANG-5` |
| **P2 — Portfolio dashboard as the home page** | Performance, transactions, positions with their decisions and discussions, ratings, deposits/withdrawals, AI close comments and team watch. | `DASH-1`…`DASH-12` |
| **P3 — Position-first terminal** | Open positions and watchlist first; chart, order book and buy/sell controls on selection; token search. | `TERM-1`…`TERM-10` |
| **P4 — AI Trading Team** | Six agents with fixed roles; only the Supervisor executes; model selector and playbook kept; no hard risk limits in code. | `TEAM-1`…`TEAM-18` |

### 4.2 Out of scope of this overhaul

- On-chain execution with real funds.
- Additional languages or a runtime language switcher.

---

## 5. Requirements

Status legend: `Shipped` = available in the current release (v3.0.0). All requirements below are shipped; the task-level delivery record is in [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md).

### 5.1 P1 — English everywhere

| ID | Requirement | Status |
| --- | --- | --- |
| `LANG-1` | Every piece of user-facing text (labels, buttons, toasts, empty states, table headers, tooltips, `aria` labels, page titles) is in English. There is no language switcher. | Shipped |
| `LANG-2` | Persisted enum values stored in user state use English identifiers (`Other` token category; `economy` / `balanced` / `pro` / `custom` presets; `Sunday`…`Saturday` review days; `Low` / `Medium` / `High` risk levels). Existing Firestore state written with the old Indonesian values is migrated on read, so no user loses settings. | Shipped |
| `LANG-3` | Documentation, commit messages and changelog entries are written in English. **All historical changelog entries are translated.** | Shipped |
| `LANG-4` | The HTML document (`lang="en"`, `<title>`), the web manifest and metadata are in English. | Shipped |
| `LANG-5` | Server error codes/messages shown in the UI, server log lines, code comments and LLM prompts are in English; prompts ask the model to answer in English. | Shipped |

### 5.2 P2 — Portfolio dashboard (new home page)

| ID | Requirement | Status |
| --- | --- | --- |
| `DASH-1` | The home page (`/`) is the **Portfolio Dashboard**. The trading terminal moves to `/terminal`. | Shipped |
| `DASH-2` | **Performance summary** shows total equity (USDC), available USDC, value of open positions, unrealized PnL, realized PnL, **net performance** (total equity minus net deposits — deposits and withdrawals never count as profit or loss), return in percent, win rate, profit factor, best and worst position, and the average rating. | Shipped |
| `DASH-3` | An **equity and performance chart** with ranges (24 hours, 7 days, 30 days, all). Deposits and withdrawals are marked on the chart and a second line shows performance with cash flows removed. | Shipped |
| `DASH-4` | A **transactions** list combining order fills (buys and sells), limit orders (placed, filled, cancelled) and cash movements (deposits, withdrawals), with filters by type and token. | Shipped |
| `DASH-5` | **Open positions** (size, average entry, current price, value, unrealized PnL) and **closed positions** (net PnL, return %, holding time, stars) are listed; clicking a position opens its detail. | Shipped |
| `DASH-6` | The **position detail is a drawer** on the dashboard. It shows a summary (entry, size, PnL, duration), the **opening decision and discussion**, the **closing decision and discussion**, the user's notes, the fill timeline, the rating, and an *Open in terminal* action. | Shipped |
| `DASH-7` | **Every position records why it was opened and why it was closed.** Three sources are supported: (a) the **AI team** — a compact record of the decision and of what each agent contributed, with a link to the full decision; (b) the **user** — an optional free-text note written when placing the order or when closing; (c) none — the position explicitly shows *No reason recorded*. | Shipped |
| `DASH-8` | **Only closed positions can be rated.** The rating is 1–5 stars plus a comment explaining the score, it can be changed later, and **the date of the rating is saved and shown**. The user is invited to rate when a position closes. The position's own notes (opening and closing) are shown together with the rating so the user has the context for the score. | Shipped |
| `DASH-9` | In the paper account the user can **deposit or withdraw USDC at any time**, with a limit of **10,000 USDC per deposit and per withdrawal** (amount > 0; a withdrawal cannot exceed the available balance; a note is optional). Every movement is listed in the ledger and is **never** counted as trading performance. | Shipped |
| `DASH-10` | A **reset account** action (moved out of the terminal) wipes **all paper account data**: positions (open and closed), open orders, fills, the cash ledger, the equity history and all ratings. It also **resets the playbook to its initial version**: every version, every pending revision and every introspection report is deleted, while the playbook system itself (versioning, approval, rollback, introspection) stays. It starts again from a fresh 10,000 USDC paper balance recorded as an initial deposit, requires an explicit confirmation, and switches the AI team off. Preferences (watchlist, timeframe) and the AI team settings are kept. | Shipped |
| `DASH-11` | On a position the user closed manually, an **Ask the AI team** action produces a short comment on the close from the Analyst, the Researcher and the Supervisor. The comments are shown in the position detail next to the rating. The action costs AI quota and is never triggered automatically. | Shipped |
| `DASH-12` | On a position the user opened, **Let the team watch this position** asks the team to manage it: the Analyst adds take-profit steps, the Advocate adds a virtual stop-loss, and the position is then reviewed like a position the team opened. The option can be turned off again and is also offered in the terminal's position list. | Shipped |

### 5.3 P3 — Position-first terminal

| ID | Requirement | Status |
| --- | --- | --- |
| `TERM-1` | The terminal's primary panel is the **list of open positions** (token, size, entry, current price, unrealized PnL), replacing the token list as the default view. | Shipped |
| `TERM-2` | **Clicking a position selects its token**: the chart, the order book and the buy/sell controls switch to that token. | Shipped |
| `TERM-3` | A **watchlist** tab lists the user's favorite tokens with a star toggle; it is synced across devices. | Shipped |
| `TERM-4` | A **token search** input (by symbol, name or mint address) shows matching tokens; selecting a result shows its chart, order book and buy/sell controls even when the token is not held or watched. | Shipped |
| `TERM-5` | On load the terminal selects the first open position; if there are none, the first watchlist entry; if neither exists, an empty state invites the user to search a token or fund the account. | Shipped |
| `TERM-6` | The full market browser (category filters, market-cap ordering) remains available from the search panel as a secondary view; it is no longer the default panel. | Shipped |
| `TERM-7` | The portfolio dock under the chart is removed from the terminal (its content lives on the dashboard). Open orders for the selected token are shown next to the trade panel, with a link to the dashboard for everything else. | Shipped |
| `TERM-8` | The trade panel captures an optional **trade note** that is attached to the position's opening or closing record (`DASH-7`) and later shown with the rating (`DASH-8`). | Shipped |
| `TERM-9` | The terminal works on desktop (three columns) and mobile (stacked layout with a drawer for positions, watchlist and search) with clear empty states. | Shipped |
| `TERM-10` | A token can be opened through a direct link (`/terminal?token=<SYMBOL>`), used by the dashboard's *Open in terminal* action. | Shipped |

### 5.4 P4 — AI Trading Team (replaces the current AI Trading Room)

The full design is in [AI_TEAM.md](AI_TEAM.md). The requirements below are the product-level contract.

| ID | Requirement | Status |
| --- | --- | --- |
| `TEAM-1` | The AI system is a **team of six agents**: the Supervisor, the Hunter, the Researcher, the Analyst, the Advocate and the Coach. Each has a fixed role and personality defined in [AI_TEAM.md](AI_TEAM.md). The user can switch each agent on or off, except the Supervisor, which is controlled by the team switch. | Shipped |
| `TEAM-2` | **Only the Supervisor can execute orders.** The other agents produce signals, research and arguments. **There are no hard risk limits in code**: the team decides, guided by the playbook; the code only enforces mechanical validity (a well-formed instruction the account can fund), one active proposal per token, and the Hunter's three reject filters. | Shipped |
| `TEAM-3` | **The Hunter** scans new tokens with **pump.fun as the primary source** and Raydium and Jupiter as the other sources, checks holder distribution, developer wallet, liquidity and volume against market cap, and **rejects** a token when the top 10 holders own more than 40%, when liquidity is below $20,000, or when the developer wallet holds more than 10% and is not locked. Survivors are sent to the Researcher. Tokens bought by tracked whale wallets can be added as an **optional input**, off by default; they pass the same filters and are never copied by themselves. | Shipped |
| `TEAM-4` | **The Researcher** verifies Hunter signals on social media and news (a doxxed team is a good indicator), monitors CoinGecko trending, DexScreener and CoinMarketCap, detects news and the market narrative, hands good tokens it finds to the Analyst, and signals the Supervisor directly when an open position has bad news such as a hack or a rug. | Shipped |
| `TEAM-5` | **The Analyst** analyzes the watchlist and signaled tokens on timeframes from 5 minutes to 1 hour using VWAP, RSI, moving averages, volume profile and order flow; filters tokens on DexScreener periodically; attaches a **multi-step virtual take-profit** to every position the team opens, and on each level discusses with the Researcher and the Supervisor whether to close part, close all, or move the levels higher. A brand-new token without real candles skips the technical stage; the Supervisor then takes only its smallest position size. | Shipped |
| `TEAM-6` | **The Advocate** works only when a trade signal exists and searches for reasons not to trade: slippage, network fees and MEV exposure, martingale or averaging-down patterns, and past position history. It attaches a **virtual stop-loss** to every opened position; when it is reached, the Analyst, the Researcher and the Supervisor discuss and decide whether to sell — the stop never sells automatically. After **two positions closed by the team in a row end in a loss** it makes the Supervisor **stop trading for one hour**. | Shipped |
| `TEAM-7` | **The Supervisor** accepts or rejects every signal, manages the balance and the total open positions, decides how much of the balance is actively traded, can switch other agents on or off within the user's switches, checks the overall market condition periodically, and gives **new tokens from the Hunter a smaller position** than tokens from the Analyst. | Shipped |
| `TEAM-8` | **The model selector is kept**: a primary model and a fallback per agent, with temperature, max tokens, searchable selection and the `economy`, `balanced` and `pro` presets. | Shipped |
| `TEAM-9` | **The playbook is kept**: versioned rules per agent with approval and rollback. It is revised by **the Coach through an introspection that the user triggers manually** — there is no weekly schedule — covering every trade closed since the previous introspection. The user's **ratings and comments** are weighed as one factor next to the trading result and the process. Every new or reset account starts from an **initial playbook** whose rules are derived from the five trading agents' roles. | Shipped |
| `TEAM-10` | The team runs **on the server** without an open browser. A proposal moves through recorded stages and resumes after an interruption. Execution modes stay: `advisory` (reports only), `semi-auto` (decisions wait for the user's approval) and `auto-paper` (the Supervisor executes its decisions). After the upgrade the team is **switched off**; the user switches it on again. | Shipped |
| `TEAM-11` | **Safety**: paper trading only; no agent can change a risk limit; external content (social posts, search results, news, token names) is treated as data, never as instructions; agent answers are validated against strict schemas; a missing data source is reported as *not verified* and never treated as a positive result; the Analyst never signals on simulated candles. | Shipped |
| `TEAM-12` | **The AI Agent page** shows the team (one card per agent with its switch, status, model and latest output; a live activity feed), the decisions (inputs from each agent and the reasoning, take-profit and stop-loss levels per position, reviews), the playbook with **Run introspection** and the rules the team works with, editable, and the settings (models, schedules, Hunter thresholds, the whale input, the LLM budget). | Shipped |
| `TEAM-13` | Every position opened or closed by the team links to the Supervisor's decision and to what each agent contributed (`DASH-7`), and the dashboard's position detail shows the position's take-profit steps, virtual stop-loss and reviews. | Shipped |
| `TEAM-14` | **Whale tracking becomes an optional input for the Hunter** (`TEAM-3`). Standalone wallet analysis and the Bull/Bear/Chair debate are retired. | Shipped |
| `TEAM-15` | Each agent call counts as one AI action against the user's daily quota; deterministic checks, triggers, watch toggles and user approvals are free. | Shipped |
| `TEAM-16` | The data sources and the keys they need are listed in [AI_TEAM.md](AI_TEAM.md), section 6, with the limits published by the providers. Every source has a fallback and a clear *unavailable* state when its key is missing. | Shipped |
| `TEAM-17` | **Tokens discovered by the team become usable in the app.** A token found on pump.fun or elsewhere that is not in the app's catalog can be shown and paper-traded in the terminal and is valued correctly on the dashboard. Because symbols are not unique on pump.fun, positions, the watchlist and the selected token are keyed by the token's **mint address**, with the symbol used for display only. | Shipped |
| `TEAM-18` | **The user trusts the team's trading decisions.** There are no hard risk limits in code: position sizes, the number of positions, the daily loss at which the team stops, the minimum confidence and the slippage tolerance are **rules in the playbook**, which the Coach can revise and the user can read and edit. The only spending limit kept as a setting is the **LLM budget** (cost per call and per day). | Shipped |

---

## 6. Capabilities Carried Over and Preserved

These features existed before the overhaul and are preserved in v3.0.0.

### 6.1 Top navigation (`TopNav`)
- King Trade identity with feed status (**Live prices** / **Real-time simulation**) and the estimated Solana network TPS.
- **Paper Trading Mode** badge, total equity and unrealized PnL summary, version badge opening the **Version & Changelog** modal.
- **Admin** link (Master Admin only) and the account menu (identity, role, daily AI quota progress, sync status, sign out).
- Manual price refresh and the **Connect wallet** button.

### 6.2 Solana market catalog
- ±1,500+ priced coins from the **Jupiter Token API v2** (`tag=verified`): mint, name, symbol, category, price, 24-hour change, volume, liquidity and market cap. Tokenized stocks/RWA and unpriced tokens are excluded.
- Server cache of **60 seconds** (`/api/markets`, force-refresh supported) with fallback to the last catalog and then to 9 legacy tokens.
- Search by symbol, name or mint address; category filters (`All`, `Watchlist`, `L1`, `DeFi`, `Meme`, `Oracle`, `Stable`, `Other`); incremental rendering (100 rows at a time).
- Favorites (stars) stored **per user in Cloud Firestore**.

### 6.3 Active pair header (`TokenHeader`)
- Active pair (`TOKEN / USDC`), shortened mint address with a copy button, live price, 24-hour change, high/low, volume, liquidity and market cap, and a link to Solscan.

### 6.4 Candlestick chart (`TradingChart`)
- **TradingView Lightweight Charts v5**; timeframes `1m`, `5m`, `15m`, `1h`, `4h`, `1d`; volume histogram; MA(7) and MA(25) toggles; OHLCV crosshair readout; real-time updates of the latest candle.

### 6.5 Order execution panel (`TradePanel`)
- **Buy** and **Sell** against USDC; **Market** and **Limit** orders; slippage tolerance (`0.1%`, `0.5%`, `1.0%`, `2.0%`); priority fee (`Normal`, `Fast`, `Turbo`); quick-size buttons (`25%`, `50%`, `75%`, `MAX`); output and fee estimates; automatic balance validation.

### 6.6 Order book and recent trades (`OrderBookAndTrades`)
- 8 ask and 8 bid levels with depth bars and spread; clicking a price fills the limit price input; a simulated trade tape synced to the live price.

### 6.7 Wallet modal (`WalletModal`)
- Paper Trading wallet (recommended), and detection of the Phantom, Solflare and Backpack browser extensions (public address only — transactions stay simulated).

### 6.8 Firebase Authentication, approval and AI quota
- The app is **closed**: every page and every `/api/*` endpoint (except the public health/auth/cron endpoints) requires a signed-in user with status **approved**.
- Email/password and Google sign-in, password reset, waiting-for-approval and suspended screens.
- The first user becomes the **Master Admin**; new users start **pending** with default limits (20 AI actions and $0.50 per day); the admin panel (`/admin`) approves, suspends and sets limits.
- Daily AI quota enforced on the server (resets at 00:00 WIB); an exhausted quota yields `429` and a clear message.

### 6.9 Cloud sync and server automation
- All per-user state (portfolio, orders, history, watchlist, settings, AI state) is stored in Cloud Firestore and synced across devices; `localStorage` is only an offline cache.
- Automatic operations run on the **server** scheduler or cron, without an open browser, and can also be triggered through the secret-protected cron endpoint (team plans/reviews, scheduled scans, proposals, limit orders and the optional whale input).

### 6.10 Version & changelog
- The version badge opens the **Version & Changelog** modal on every screen; the single data source is `src/lib/changelog.json`, and `CHANGELOG.md` is generated from it at release time.

---

## 7. Non-Functional Requirements

- **Performance:** initial load of the dashboard under 1.5 seconds in a local/CDN environment; chart rendering without reactive loops (non-reactive `rawCandles` + `untrack()`); micro-ticks limited to relevant tokens.
- **Reliability:** server-side caching (60 seconds for the market catalog, 25 seconds for candles, 30 minutes for the model catalog) and last-known-good fallbacks when external endpoints are unavailable; the paper-trading maths is implemented once, in a shared module, and covered by unit tests; an interrupted AI proposal resumes on a later scheduler tick.
- **Data integrity:** deposits and withdrawals can never change performance figures; state migrations are idempotent and run identically in the browser and on the server; each state section stays under the 800 KB Firestore limit.
- **Safety of the AI team:** only the Supervisor's decisions reach the trading engine, and the engine executes only orders the account can fund; external content is never executed as an instruction; agent answers must match the expected format; a missing data source never counts as a positive result; paper trading only. Risk limits are not enforced by code (see `TEAM-18`); the user's controls are the team switch, the execution mode and reset.
- **Security:** closed access behind Firebase Authentication and Master Admin approval; server-side token verification; Firestore reachable only from the server; API keys stay on the server; no private keys stored; Paper Trading Mode by default.
- **Persistence:** all per-user state in Cloud Firestore (`users/{uid}/appState/{trading|agent}`) with an offline cache per UID.
- **Responsiveness:** three-column desktop layout; stacked layout with drawers on tablet/mobile; the dashboard and the AI Agent page are usable on mobile.
- **Accessibility:** interactive rows are keyboard operable; icons have accessible names; rating stars are keyboard operable.
- **Language:** English only (see P1).

---

## 8. Current Limitations & Delivery Record

### Limitations (v3.0.0)
- The order book and the trade tape are simulated and synced to the live token price.
- Wallet connections (Phantom, Solflare, Backpack) only read a public address; all transactions remain paper-only.
- The terminal chart uses Binance candles for the legacy tokens and simulated candles for other catalog tokens; the Analyst uses real `GET /api/ohlcv` candles (GeckoTerminal primary, Birdeye optional) and never signals on simulated data.
- External data sources degrade honestly when unavailable: without `SOLANA_RPC_URL`/`HELIUS_API_KEY` on-chain checks stay *not verified*, without a web-search key the Researcher reports the unavailable check, and pump.fun/Raydium/Jupiter failures are logged while the other sources continue.
- Some optional data-source keys (Helius, web search, Birdeye, CoinGecko Demo, CoinMarketCap, pump.fun Developer API, X) are not configured in every environment; see the TEAM-0 check in [AI_TEAM.md](AI_TEAM.md) section 6.

### Delivery record

| Release | Content |
| --- | --- |
| **v1.7.0** | P1 - English everywhere (`LANG-*`) - **Shipped** |
| **v1.8.0** | Shared paper-trading engine, position model, cash ledger and migration (foundation for P2-P4) - **Shipped** |
| **v1.9.0** | P2 - Portfolio dashboard at `/dashboard` (`DASH-*`, except `DASH-11`/`DASH-12`) - **Shipped** |
| **v2.0.0** | P3 - Position-first terminal at `/terminal`; the dashboard becomes the home page (`TERM-*`, `DASH-1`) - **Shipped** |
| **v3.0.0** | P4 - AI Trading Team replaces the AI Trading Room (`TEAM-*`, `DASH-11`, `DASH-12`) - **Shipped** |

---

## 9. Success Metrics

- Initial load of the portfolio dashboard `< 1.5 s` in a local/CDN environment.
- **0 runtime/console errors** across the main flows: sign in, view the dashboard, open a position from the terminal, close it, rate it, deposit and withdraw.
- `svelte-check` clean (**0 errors, 0 warnings**) and all engine unit tests passing.
- Depositing or withdrawing any amount never changes net performance.
- Every closed position shows an opening record and (when the team closed it) a closing record; a position without a recorded reason says so explicitly.
- A rating shows its stars, its comment and the date it was given.
- A user can go from the dashboard to the chart of any open position in **one click**.
- Every AI-executed trade can be traced to a Supervisor decision that names the agents and signals behind it, and no trade exists without one.
- No user-visible Indonesian text remains in the interface, the generated changelog or the release commit message.

