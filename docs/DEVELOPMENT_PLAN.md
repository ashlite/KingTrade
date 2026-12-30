# Development Plan — King Trade Overhaul

**Plan version:** 1.4  
**Date:** 2026-12-31  
**Status:** Plan — **no application code has been changed yet.** Phase 0 (documentation) is done. This revision adds the reset-and-playbook rule, the initial playbook, the pump.fun integration and token identity by mint.  
**Requirements source:** [PRD.md](PRD.md) (requirement IDs `LANG-*`, `DASH-*`, `TERM-*`, `TEAM-*`)  
**Design sources:** [ARCHITECTURE.md](ARCHITECTURE.md) section 12 (target architecture) and [AI_TEAM.md](AI_TEAM.md) (the six-agent team)

---

## 1. Purpose

This plan turns the requested changes into ordered, testable work:

1. **English everywhere** — the interface, the values stored in user state, the documentation, commit messages and the changelog.
2. **The first page becomes a portfolio dashboard** — it tracks the paper wallet's performance and transactions, shows the decision and discussion behind every position when it was opened and when it was closed, lets the user rate each **closed** position (1–5 stars) with a comment, and lets the user deposit or withdraw paper USDC.
3. **The terminal becomes position-first** — the open-position list leads; selecting a position shows the chart, order book and buy/sell controls; a search input opens any token; a watchlist keeps favorites close.
4. **The AI system becomes a team of six agents** — Supervisor, Hunter, Researcher, Analyst, Advocate and Coach. Only the Supervisor executes orders. The model selector with fallbacks and the playbook system are kept; **pump.fun is the Hunter's primary source of new tokens**; whale tracking is an optional input.

It is written so that each phase can be built, verified and released on its own.

---

## 2. Where We Start: Findings About the Current Code (v1.6.0)

These facts were verified by reading the code and drive the decisions below.

| # | Finding | Consequence for the plan |
| --- | --- | --- |
| 1 | The home page (`src/routes/+page.svelte`) is the trading terminal; the AI room is `src/routes/agent/+page.svelte` (one 66 KB page with five tabs); the admin panel is `/admin`. | The terminal moves to `/terminal`, a new dashboard page is created, and the AI page is rebuilt. |
| 2 | Holdings are a plain per-symbol map (`holdings: Record<symbol, { amount, avgEntry }>`). There is no position ID, no "closed position" entity and no place to store a reason or a rating. | A new **Position** entity is required; it cannot be bolted onto `holdings`. |
| 3 | `trades` (fills) are capped at the newest 100 entries and nothing links a fill to the `DebateRun` that produced it. `executeDebateRun()` in `agent/store.svelte.ts` executes through the browser store and only records `executionStatus` on the run. | Positions must embed their own fills and a compact decision record. Agent executions move to the server in Phase 5. |
| 4 | The paper-trading maths is implemented **twice**: in `store.svelte.ts` (browser) and in `server/automation.ts` (`executePaperMarketOrder`, `fillLimitOrder`, `recordTrade`, default balances). Both write the same Firestore document. | The maths moves into **one shared pure module** used by both. This is a prerequisite for the position model and for the team. |
| 5 | `normalizeTradingState()` in `automation.ts` re-seeds the default demo holdings (12.5 SOL, 850 JUP) whenever `holdings` is missing or not an object. | An account with no positions would get phantom positions back. Must be removed with the new schema. |
| 6 | `PUT /api/state/[section]` writes the whole document with no concurrency check (last write wins). The server only writes when it changed something. | Pre-existing risk of a browser push overwriting a server fill. Kept in mind, not solved here (see risks, R2). |
| 7 | The server scheduler uses `trading.trades` as input to the weekly retrospective (`automation.ts`, `runWeeklyReviewTask`). | It must read position fills instead once `trades` disappears as a stored field. |
| 8 | Persisted Indonesian enum values: `TokenCategory` includes `'Lainnya'`; `RoutingPreset` is `'hemat' \| 'seimbang' \| 'pro' \| 'kustom'`; `automation.weeklyReviewDay` defaults to `'Minggu'`. The server's `WEEKDAY_INDEX` already accepts English day names too. | Renaming to English values needs a read migration on the client **and** tolerance on the server. |
| 9 | `CHANGELOG.md` is generated from `src/lib/changelog.json` by `scripts/release.ts`, which also writes the release commit `chore(release): rilis vX.Y.Z` and Indonesian section headings. | Translating the changelog is a code change (task `ENG-8`), not a documentation edit. `CHANGELOG.md` was intentionally left untouched in Phase 0. |
| 10 | There is no test runner in the repository (only `svelte-check`). | Add Bun's built-in test runner (`bun test`) for the shared engine, the migration and the team pipelines. |
| 11 | Real candles exist only for the 9 legacy tokens (Binance). Every other token uses **simulated** candles anchored to its live price. | An Analyst that reads charts needs a real candle source; simulated candles must never produce a buy signal. |
| 12 | The AI state stores ten module configs, whale lists and signals, opportunities, debate runs (capped at 40) and weekly reviews, with defaults duplicated between `agent/defaults.ts` and `server/automation.ts`. It also contains an `INITIAL_PLAYBOOK` constant, which is the pattern reused for the new initial playbook. | The agent state gets its own schema version 2 and a migration; the team loop reuses the scheduler and quota code. |
| 13 | The AI quota counts one action per user-triggered or scheduled task (a debate with several LLM calls counts once). | Under the team every agent call is one action, so schedules and budgets become the main brake on usage. |
| 14 | The Researcher will read social posts, search results, token names and news — content controlled by third parties. | Prompt-injection defenses are a hard requirement, not an option (see `TEAM-11`). |
| 15 | Whale features span `server/whaleScraper.ts`, the public webhook route, two agent routes, the Firestore inbox and three environment variables. They already work and are paid for. | They are kept and demoted to an optional Hunter input instead of being deleted (`TEAM-4`). |
| 16 | Data sources (checked 2026-12-31, details in [AI_TEAM.md](AI_TEAM.md) section 6): a Helius free key covers the on-chain checks; a web-search API with a free tier covers social and news research; the X API is pay-per-use with no free tier; CryptoPanic's free news plan was discontinued. | Two keys are enough to start: Helius and one web-search API. X is optional. |
| 17 | **Tokens are identified by symbol everywhere**: `holdings` is keyed by symbol, `tokenBySymbol` is the lookup map, `favorites` and `selectedSymbol` store symbols, and the market catalog is deduplicated by symbol. Symbols on pump.fun are **not unique** — many tokens share one. | Positions, the watchlist and the selected token must be keyed by **mint address** before pump.fun tokens can be traded safely (`CORE-1`, `CORE-6`). |
| 18 | The token catalog comes from Jupiter's verified list (±1,500+ coins). A token found on pump.fun is usually **not in it**, so the terminal cannot show it and the dashboard cannot value a position in it: the price lookup falls back to the entry price. | A token-resolution step is needed so discovered tokens can be shown, paper-traded and valued (`TEAM-17`). |
| 19 | pump.fun (checked 2026-12-31): the official Developer API covers **social data only** (profiles, follows, posts, leaderboards; approved organisations; server-side key). New-token data comes from the frontend API (`frontend-api-v3.pump.fun/coins/latest`: creator wallet, social links, creation time, market cap, liquidity) or PumpPortal's free real-time stream. Graduated tokens move their liquidity to **PumpSwap** (older ones to Raydium). | pump.fun is the primary new-token source, polled on each Hunter scan; the official key is optional for the Researcher; the liquidity lock of graduated tokens is verified in the data-source check. |

---

## 3. Decisions

### 3.1 Answers recorded (2026-12-31)

| # | Topic | Decision |
| --- | --- | --- |
| D2 | Ratings | **Only closed positions can be rated.** 1–5 stars plus a comment; **the rating date is saved** and shown; the rating can be changed later. |
| D3 | Deposits and withdrawals | At any time, **at most 10,000 USDC per deposit and per withdrawal**; the note is optional. |
| D5 | Reset | **Resets all paper account data, including positions, and the playbook**, but keeps the playbook system. |
| D6 | Trade notes | **Optional**, and **tied to the rating**: the position's notes are shown together with the rating to explain the score. |
| D8 | Releases | **Incremental releases** up to and including the AI team. |
| — | Historical changelog | **Translate** all earlier entries (`ENG-8`). |
| D17 | AI and closing | The AI team **can comment** on a manual close, on the user's request. |
| D10 | Whale features | **Kept as an optional input for the Hunter**, off by default. |
| D13 | Playbook | Revised by a **sixth agent, the Coach**, through an introspection the user **triggers manually** (no weekly schedule). It covers every trade closed since the previous introspection and **weighs the user's ratings and comments as one factor**. |
| D23 | Initial playbook | After a reset (and for every new account) the playbook starts from an **initial version generated from the five trading agents' roles**; the rules are listed in [AI_TEAM.md](AI_TEAM.md), section 8. |
| D26 | pump.fun | **Integrated as the Hunter's primary source of new tokens and token data.** |
| D28 | Risk limits | **Removed as settings** — the user trusts the team's decisions. The values live in the playbook; the LLM budget stays as the only spending limit. |
| D19 | Positions the user opened | The user can turn on **Let the team watch this position** for each position. |
| — | After the upgrade | The team is switched off; **the user switches the automatic trading on again** after reviewing the settings. |
| — | Data sources | Research done (section 2, findings 16 and 19); the user will obtain the keys. |
| D20 | Loss-streak pause | Counts **positions closed by the team** only. |
| D21 | Automatic stop | **None.** The stop-loss triggers a discussion that decides whether to sell. |
| D18 | Release version | The team ships as **`v3.0.0`**. |
| D6b | Position detail | A **drawer** on the dashboard. |

### 3.2 Design decisions

| # | Decision | Rationale |
| --- | --- | --- |
| D1 | **One open position per token.** Buying more of a held token adds an entry; closing part of it records an exit. A position is closed when nothing remains, and **buying the same token again afterwards opens a new position**. | Keeps the position list short and gives every closed position its own history and rating. |
| D4 | **Deposits and withdrawals never count as performance.** Net performance = total equity − net deposits. | Otherwise a deposit would look like profit. |
| D5 (detail) | **Reset wipes** positions (open and closed), open orders, fills, the cash ledger, order events, the equity history, all ratings and the team watch flags, **all playbook versions, pending revisions and introspection reports**, and the team's activity (signals, proposals, decisions, plans, reviews). It restores the **initial playbook (version 1)**, starts from 10,000 USDC recorded as an initial deposit, and **switches the team off**. It **keeps** the watchlist, the timeframe and the AI team settings (agents, models, schedules, LLM budget). | The user asked for current data and the playbook to be reset while the playbook system stays. Switching the team off avoids trading on a fresh account by surprise. |
| D7 | **No runtime language switcher and no i18n library.** English strings replace the Indonesian ones in place. | Only one language is required; the code base has no i18n layer. |
| D9 | **No new API endpoints for trading state.** Deposits, positions, ratings and the watch option are part of the synced `trading` state. The agent endpoints and one token-resolution endpoint change or arrive in Phase 5. | The state endpoint is already generic and secured. |
| D10 (detail) | **Whale tracking is an optional Hunter input.** The Whale Scrapper, the whale trade webhook and their routes and variables stay, behind a setting that is off by default. Standalone wallet analysis and the Bull/Bear/Chair debate are removed; the Hunter may reuse the wallet-profiling logic for the developer-wallet check. | Keeps a working feature without making it a condition for the team. |
| D11 | **Only the Supervisor executes**, and a mechanical validation runs after every Supervisor decision: a well-formed instruction the account can fund. No risk limit is enforced in code. | One owner per decision makes trades auditable; the user chose to trust the team's judgment. |
| D12 | **Code measures, agents judge.** The Hunter's three reject rules and the price triggers are plain code; risk preferences (sizes, number of positions, daily loss, confidence, slippage) are playbook rules. | Reliable, free, and testable without an LLM; the values stay visible and editable in the playbook. |
| D13 (detail) | **The Coach is a regular agent with its own model row**, switched on or off like the others, but it has no schedule: it runs only when the user clicks *Run introspection*. | The user asked for manual control; a separate model row keeps the long review on a strong model. |
| D14 | **The user's switch is the upper bound.** The Supervisor may pause an agent the user switched on, with a logged reason; it can never switch on an agent the user switched off. | The user stays in control while the leader can react to the market. |
| D15 | **Proposals are recorded stage by stage** and resume after an interrupted cycle. A stage that does not apply is recorded as skipped. | LLM calls are slow and cycles can end at any time; nothing is lost or duplicated. |
| D16 | **The Analyst never signals on simulated candles.** | Technical analysis on generated data is meaningless. |
| D19 (detail) | **A watched position gets a plan** (take-profit steps from the Analyst, a virtual stop-loss from the Advocate, up to 2 agent calls) and is then reviewed like a team position. Turning the option off removes the plan. | The user decides which of their own positions the team may manage. |
| D22 | **Keys:** Helius (free) and one web-search API are enough to run the whole team; X, Birdeye, CoinGecko, CoinMarketCap, the official pump.fun API and the whale variables are optional. New tokens from pump.fun need no key. | Everything degrades with a clear *not verified* or *unavailable* marker. |
| D24 | **Tokens are identified by mint address.** Positions, the watchlist, the selected token and every lookup use the mint; the symbol is for display only. | pump.fun symbols repeat, so a symbol cannot identify a token. |
| D25 | **The Analyst stage is skipped for a brand-new token without real candles.** Such a proposal continues Hunter → Researcher → Advocate → Supervisor, and the Supervisor gives it the smallest position size. | Follows the brief (Hunter tokens go to the Researcher; only tokens the Researcher finds go to the Analyst) and avoids a deadlock with the no-simulated-candles rule. |
| D26 (detail) | **pump.fun is read by polling** the frontend API on each Hunter scan, deduplicated by mint. PumpPortal's stream is a later option; the official Developer API is optional for the Researcher. A failed pump.fun request is logged and the scan continues with Raydium and Jupiter. | Polling fits the existing scheduler; the frontend API is not an official interface, so it must never be a single point of failure. |
| D27 | **On upgrade, the active playbook is the new initial playbook (version 1)**, with the user's current guardrail values written into the matching rules; the old playbook versions are kept as a read-only archive and are no longer injected into prompts. | Old rules were written for a different team; carrying the numbers over keeps the limits the user had chosen. |
| D28 (detail) | **What stays in code:** one executor, the Hunter's three filters, one active proposal per token, fundable orders, valid JSON answers, injection defenses, the user's execution mode, the LLM budget and paper trading only. The loss-streak pause is agent behavior: the code reports the streak, the Advocate raises it and the Supervisor decides. | These keep the system correct and honest without deciding what risk the team may take. |

---

## 4. Target Product Map

| Route | v1.6.0 | Target | Phase |
| --- | --- | --- | --- |
| `/` | Trading terminal | **Portfolio dashboard** | Phase 4 (swap) |
| `/terminal` | — | **Position-first trading terminal** | Phase 4 |
| `/dashboard` | — | Portfolio dashboard (temporary location) | Phase 3 → redirect to `/` in Phase 4 |
| `/agent` | AI Trading Room (10 modules) | **AI Trading Team** (6 agents) | Phase 5 |
| `/admin` | Master Admin panel | Unchanged (English labels) | Phase 1 |

Top navigation order: **Dashboard · Terminal · AI Team** (+ **Admin** for the Master Admin) and the account menu.

A token is identified by its **mint address** everywhere; the symbol is displayed. Links use the mint (`/terminal?token=<mint>`); a unique catalog symbol is also accepted for convenience.

**Dashboard layout (desktop):**

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ TopNav: Dashboard · Terminal · AI Team · Admin        equity · account  │
├──────────────────────────────────────────────────────────────────────────┤
│ Summary cards: equity · available USDC · unrealized PnL · realized PnL ·  │
│                net performance · return % · win rate · avg rating         │
├───────────────────────────────────────┬──────────────────────────────────┤
│ Equity & performance chart             │ Cash panel: available USDC        │
│ (24h / 7d / 30d / all)                 │ [Deposit] [Withdraw] · ledger     │
├───────────────────────────────────────┴──────────────────────────────────┤
│ Tabs: Open positions · Closed positions (stars, PnL, duration)            │
│ Click a row → position detail drawer:                                   │
│   summary · opening decision & discussion · closing decision &           │
│   discussion · your notes · fill timeline                                │
│   rating (stars + comment + rated on) · [Open in terminal]               │
│   (Phase 5: [Let the team watch this position] · take-profit steps ·      │
│    virtual stop-loss · reviews · [Ask the AI team] · AI comment)          │
├──────────────────────────────────────────────────────────────────────────┤
│ Transactions: fills · limit order events · deposits/withdrawals (filters) │
└──────────────────────────────────────────────────────────────────────────┘
```

**Terminal layout (desktop, position-first):**

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ TopNav                                                                  │
├──────────────┬──────────────────────────────────────┬────────────────────┤
│ Positions    │ Token header (SOL/USDC, price, 24h)  │ Trade panel        │
│ [Positions]  │ Candlestick chart + volume + MA      │ Buy / Sell         │
│ [Watchlist]  │                                      │ optional trade note│
│              │                                      ├────────────────────┤
│ Search token │ (no portfolio dock — it lives on     │ Open orders (this  │
│ ▸ results    │  the dashboard)                      │  token)            │
│ ▸ browse all │                                      ├────────────────────┤
│   markets    │                                      │ Order book / trades│
└──────────────┴──────────────────────────────────────┴────────────────────┘
```

**AI Team page (`/agent`):** a header (team switch, execution mode, market regime and active capital, pause countdown, decisions waiting for approval, AI quota) and four tabs — **Team** (six cards and the activity feed), **Decisions**, **Playbook** (with *Run introspection*) and **Settings**. The detailed layout is in [AI_TEAM.md](AI_TEAM.md), section 12.

---

## 5. Target Data Model

### 5.1 Trading state (schema version 2)

All types live in `src/lib/trading/types.ts`. Only the fields that matter for the design are shown. **A token is identified by its `mint`; `symbol` is for display.**

```ts
/** What each agent (or the user) contributed to a decision. */
interface AgentContribution {
	agent: string;              // 'supervisor' | 'hunter' | 'researcher' | 'analyst' | 'advocate' (legacy: 'debate_bull', 'debate_bear', 'trading_chair')
	role: string;
	stance: 'support' | 'against' | 'neutral' | 'info';
	summary: string;
	keyPoints: string[];
	model?: string;
}

/** Compact record of the decision that opened or closed a position. */
interface AgentDecisionSummary {
	decisionId: string;
	decisionMaker: 'supervisor';   // 'trading_chair' for decisions made before Phase 5
	kind: 'entry' | 'exit' | 'take-profit' | 'stop-loss' | 'emergency-exit';
	trigger: string;
	action: string;                // 'BUY' | 'SELL' | 'PARTIAL_CLOSE' | ...
	confidence: number;            // 0–100
	allocationPct?: number;
	closePct?: number;
	reasoning: string;
	contributions: AgentContribution[];
	validated: boolean;              // the mechanical check passed: a well-formed instruction the account can fund
	blockedReasons: string[];
	playbookVersion: number;
}

/** Why a position was opened (and, on the last exit, why it was closed). */
interface PositionDecision {
	kind: 'agent' | 'user' | 'none';
	note?: string;                 // the user's own words (optional)
	decisionId?: string;           // link to the full decision while it is still stored
	agent?: AgentDecisionSummary;  // only for kind === 'agent'
	capturedAt: number;
}

interface PositionFill {          // one executed order that belongs to a position
	id: string;                   // trade id
	side: 'buy' | 'sell';
	orderType: 'market' | 'limit';
	price: number;
	tokenAmount: number;
	usdcValue: number;
	feeUsdc: number;
	realizedPnl?: number;          // exits only
	timestamp: number;
	actor: 'user' | 'agent' | 'system'; // system = limit-order fill
	decision: PositionDecision;
	txSignature: string;
}

/** Closed positions only. The date of the rating is part of the record. */
interface PositionRating {
	stars: 1 | 2 | 3 | 4 | 5;
	comment: string;               // why this score
	ratedAt: number;               // when the rating was first given
	updatedAt: number;              // last change
}

/** Short comments from the team on a manual close (on request). */
interface AiCloseComment {
	agent: 'analyst' | 'researcher' | 'supervisor';
	comment: string;
	createdAt: number;
}

interface Position {
	id: string;                   // stable id: pos-…
	mint: string;                 // token identity
	symbol: string;               // display only
	status: 'open' | 'closed';
	openedAt: number;
	closedAt: number | null;
	fills: PositionFill[];         // entries and exits in order
	remainingAmount: number;       // > 0 while open
	avgEntry: number;              // of the remaining amount
	costBasis: number;
	investedUsdc: number;          // sum of entry usdcValue
	returnedUsdc: number;          // sum of exit usdcValue
	feesUsdc: number;
	realizedPnlUsd: number;         // sum of exit realizedPnl
	openedBy: 'user' | 'agent' | 'system';
	openDecision: PositionDecision;    // decision of the first entry
	closeDecision?: PositionDecision;  // decision of the final exit
	rating?: PositionRating;           // only when status === 'closed'
	teamWatch?: boolean;               // the user asked the team to watch this position (Phase 5)
	aiCloseReview?: AiCloseComment[]; // Phase 5
	migrated?: boolean;                 // imported from schema v1
}

interface CashMovement {         // paper USDC deposit or withdrawal
	id: string;
	type: 'deposit' | 'withdraw';
	amountUsdc: number;           // 0 < amount ≤ 10,000
	balanceAfter: number;
	note?: string;
	timestamp: number;
}

interface OrderEvent {            // placed / cancelled limit orders (fills live on positions)
	id: string;
	orderId: string;
	mint: string;
	side: 'buy' | 'sell';
	type: 'placed' | 'cancelled';
	usdcValue: number;
	timestamp: number;
}

interface EquityPoint { t: number; equity: number; performance: number }

interface TradingStateV2 {
	schemaVersion: 2;
	usdcBalance: number;
	positions: Position[];
	openOrders: OpenOrder[];       // keyed by mint; + optional `decision` captured at placement
	cashMoves: CashMovement[];
	orderEvents: OrderEvent[];
	equityHistory: EquityPoint[];
	favorites: string[];            // mint addresses (the watchlist)
	selectedMint: string;           // replaces selectedSymbol
	timeframe: Timeframe;
}
```

**Token records.** The catalog from Jupiter keeps feeding the token list. Tokens discovered by the team that are not in the catalog are resolved through `GET /api/tokens?mints=` and merged into the same list, so one lookup (`tokenByMint`) serves every token.

The team's signals and discussions live in the `agent` section; the position stores only the compact record and the `decisionId` link, so the trading document stays well under the 800 KB limit even when old decisions are pruned. The loss streak is computed from positions whose `closeDecision.kind` is `'agent'`.

**Formulas (implemented once, in `metrics.ts`):**

| Metric | Definition |
| --- | --- |
| Net deposits (at time *t*) | Σ deposits − Σ withdrawals up to *t* |
| Performance (at *t*) | equity(*t*) − net deposits(*t*) |
| Net PnL (all time) | total equity − net deposits (realized + unrealized, net of fees) |
| Return % | net PnL ÷ net deposits × 100 (shown as "—" when net deposits ≤ 0) |
| Unrealized PnL | Σ over open positions of (current value − cost basis) |
| Realized PnL | Σ `realizedPnlUsd` over positions |
| Win rate | closed positions with `realizedPnlUsd > 0` ÷ closed positions |
| Profit factor | Σ winning positions ÷ \|Σ losing positions\| |
| Average rating | mean of `rating.stars` over rated closed positions |

**Retention (keeps the document far below the 800 KB limit):**

| Collection | Cap | Pruning rule |
| --- | --- | --- |
| Open positions | none in practice (the playbook keeps the count small) | — |
| Closed positions | 200 | oldest unrated first, then oldest |
| `cashMoves` | 500 | oldest |
| `orderEvents` | 500 | oldest |
| `equityHistory` | 1,000 points | hourly for the last 30 days, then one point per day |

### 5.2 AI state (schema version 2)

The AI section is rebuilt for the team in Phase 5: settings (`teamEnabled`, `executionMode`, per-agent switches for the six agents, per-agent model configs, schedules, Hunter thresholds, `hunterUseWhaleSignals`, the LLM budget, introspection apply mode), the team's activity (`signals`, `proposals`, `decisions`, `positionPlans`, `reviews`), the introspections (`introspections`, `lastIntrospectionAt`) and the kept whale and playbook data. The initial playbook (version 1) is a built-in constant that the defaults and the reset use. The types and the initial rules are in [AI_TEAM.md](AI_TEAM.md), sections 8 and 10.

---

## 6. Phases and Tasks

Size: **S** = a few hours, **M** = about a day, **L** = several days.

> **Two kinds of IDs.** In the *Reqs* column, `LANG-*`, `DASH-*`, `TERM-*` and `TEAM-*` are **requirement IDs from the PRD**. The first column of each task table holds **plan task IDs** (`ENG-*`, `CORE-*`, `DASH-*`, `TERM-*`, `TEAM-*`). Where a plan task ID has the same prefix as a requirement, the text says "task" when it means the plan task. The *Reqs* column shows which requirement a task delivers.

### Phase 0 — Documentation (done)

| Task | Description | Output |
| --- | --- | --- |
| 0.1 | Translate all documentation to English | `README.md`, `docs/*.md` |
| 0.2 | Rewrite the PRD as the requirements source for the overhaul | [PRD.md](PRD.md) |
| 0.3 | Write the development plan | this document |
| 0.4 | Write the AI Trading Team design, its initial playbook and the data-source research | [AI_TEAM.md](AI_TEAM.md) |
| 0.5 | *Pending (touches code):* add an `Unreleased` changelog entry describing the English documentation, the plan and the team design | `src/lib/changelog.json` |

---

### Phase 1 — English everywhere (`ENG-*`) → release `v1.7.0`

No layout change. Every later phase is then written in English from the start.

| Task | Description | Files | Reqs | Size |
| --- | --- | --- | --- | --- |
| `ENG-1` | String inventory: list every Indonesian string per file (search for the words in the glossary, section 11) and check off files as they are translated. | all of `src/`, `scripts/`, dotfiles | `LANG-1` | S |
| `ENG-2` | App shell: `lang="en"`, English `<title>`, manifest name/description and `lang`. | `src/app.html`, `static/site.webmanifest` | `LANG-4` | S |
| `ENG-3` | Shared components: labels, buttons, toasts, empty states, `aria` labels. | `src/lib/components/*.svelte` (14 files), `src/routes/+layout.svelte` | `LANG-1` | L |
| `ENG-4` | Pages: terminal grid, the AI room (5 tabs), the admin panel. The AI room tabs, including the current risk-limit settings, that Phase 5 replaces are translated mechanically only; the strings that survive (model selector, playbook, whale tracker, toasts) are done carefully. | `src/routes/+page.svelte`, `routes/agent/+page.svelte`, `routes/admin/+page.svelte` | `LANG-1` | L |
| `ENG-5` | Client stores and formatters: toasts, priority-fee labels, relative-time strings, auth error messages, changelog labels and English month names. | `store.svelte.ts`, `agent/store.svelte.ts`, `agent/defaults.ts`, `market.ts`, `auth.svelte.ts`, `changelog.ts` | `LANG-1` | M |
| `ENG-6` | **Persisted enum values become English identifiers**, with a read migration for existing state: `Lainnya` → `Other`; `hemat`/`seimbang`/`kustom` → `economy`/`balanced`/`custom` (including `VALID_ROUTING_PRESETS`, `applyPreset()`, `ROUTING_PRESETS` keys); review days `Minggu…` → `Sunday…`; risk levels → `Low`/`Low-Medium`/`Medium`/`High`. The client maps old values when applying a payload; the server keeps accepting both. | `types.ts`, `tokens.ts`, `server/markets.ts`, `agent/types.ts`, `agent/defaults.ts`, `agent/store.svelte.ts`, `server/automation.ts` | `LANG-2` | M |
| `ENG-7` | Server: English error messages and codes (they surface as toasts), log lines, and prompts that ask the model to answer in English. | `server/*.ts`, `routes/api/**/+server.ts` | `LANG-5` | M |
| `ENG-8` | Changelog and release tooling: translate **all** entries in `src/lib/changelog.json` (titles and texts; versions and dates unchanged); English section headings, help text and the release commit `chore(release): release vX.Y.Z` in `scripts/release.ts`; regenerate `CHANGELOG.md`; translate `.gitmessage`, the hook messages in `.githooks/commit-msg`, and the comments in `.env.example`, `docker-compose.yml`, `Dockerfile`, `firestore.rules`, `scripts/automation-tick.ts`. | see description | `LANG-3` | M |
| `ENG-9` | Code comments translated as files are touched; a final sweep for the remaining Indonesian comments. | all of `src/`, `scripts/` | `LANG-5` | M |
| `ENG-10` | Verification: no Indonesian text in the built interface; sign in with a user whose Firestore state still holds Indonesian values and confirm settings survive; run a release with the English script. | — | all `LANG` | S |

**Acceptance for Phase 1**

- [ ] Every screen (auth, waiting, suspended, setup, terminal, agent tabs, admin, changelog modal, toasts) shows English only.
- [ ] A pre-existing account with `preset: "seimbang"` and `weeklyReviewDay: "Minggu"` keeps working: the UI shows *Balanced* and *Sunday*, and the server still schedules the weekly review.
- [ ] `CHANGELOG.md` and the in-app modal show English headings and English text for every release; `bun run release --dry-run` announces `chore(release): release vX.Y.Z`.
- [ ] `bun run check` is clean and `bun run build` succeeds.

---

### Phase 2 — One shared engine, positions, cash ledger and token identity (`CORE-*`) → release `v1.8.0`

Mostly invisible to users (the existing screens keep working on top of the new model) and the foundation for the dashboard, the terminal and the team.

| Task | Description | Files | Reqs | Size |
| --- | --- | --- | --- | --- |
| `CORE-1` | Define the schema v2 types (section 5.1) with the **mint as the token identity** and add `positionId?: string` to the legacy `DebateRun`. | new `src/lib/trading/types.ts`, `agent/types.ts` | `DASH-7`, `DASH-8`, `TEAM-17` | S |
| `CORE-2` | Build the pure engine: market orders, limit orders (place, cancel, fill), position open/add/partial close/close (a new position after a full close), deposits and withdrawals with the 10,000 USDC limit, rating (closed positions only, with `ratedAt`), notes, the `teamWatch` flag, equity snapshots, and the selectors (open/closed positions, equity, net deposits, performance, derived transactions, the loss streak). All lookups by mint. It returns error codes instead of toasts. | new `src/lib/trading/engine.ts` | `DASH-7`, `DASH-8`, `DASH-9`, `DASH-12`, `TEAM-17` | L |
| `CORE-3` | Build the metrics module (formulas in section 5.1) and the series builder for the equity/performance chart with markers for cash movements. | new `src/lib/trading/metrics.ts` | `DASH-2`, `DASH-3` | M |
| `CORE-4` | Write the migration from schema v1 to v2 (section 7.1), including symbols → mints, and make it idempotent. | new `src/lib/trading/migrate.ts` | `TEAM-17` | M |
| `CORE-5` | Add the test runner (`"test": "bun test"` in `package.json`) and unit tests: average entry, partial close, realized PnL, limit fill, the 10,000 limit on deposits and withdrawals, deposit/withdraw never changing performance, rating only on closed positions, retention caps, reset, the loss streak counting team closes only, two tokens with the same symbol staying separate, migration on fixtures (including one with Indonesian values and one with a favorite whose symbol is unknown), and a size test with maximum collections. | new `src/lib/trading/*.test.ts`, `package.json` | — | M |
| `CORE-6` | Rewire the browser store to **mint-keyed tokens**: `tokenByMint` as the lookup, `selectedMint` (replacing `selectedSymbol`), favorites as mints, `selectMint()`; update the components that select or favorite by symbol. Replace the inline maths with engine calls, persist schema v2, run the migration in `applyPayload`, keep `positions` and `trades` as derived views, and sample equity on each price sync (hourly bucket) and on every fill or cash movement. | `store.svelte.ts`, `cloudState.svelte.ts` (if needed), `TokenList.svelte`, `TokenHeader.svelte`, `TradePanel.svelte`, `TradingChart.svelte`, `PortfolioDock.svelte`, `WalletModal.svelte` | `TEAM-17` | L |
| `CORE-7` | Rewire the server: delete the duplicated maths and the default demo balances from the automation file, call the engine keyed by mint, run the migration in `normalizeTradingState`, feed the weekly retrospective from position fills instead of `trades`. | `server/automation.ts`, `server/agentTasks.ts` | — | L |
| `CORE-8` | **Legacy bridge for AI decisions:** `executeDebateRun()` and `maybeExecuteDebateRun()` convert the existing Bull/Bear/Chair run into an `AgentDecisionSummary` (chair = decision, bull = support, bear = against) and pass it to the engine; the run stores the new `positionId`. Limit orders placed after a debate carry the record. Replaced by the team in Phase 5. | `agent/store.svelte.ts`, `server/automation.ts` | `DASH-7` | M |
| `CORE-9` | Manual trades: add the optional **trade note** to the trade panel and attach it to the fill; when a pending debate run exists for the same token (created within 24 hours) link it with `decisionId`. | `TradePanel.svelte`, `store.svelte.ts` | `DASH-7`, `TERM-8` | M |

**Acceptance for Phase 2**

- [ ] All engine and migration tests pass (`bun test`); the migration run twice produces the same state.
- [ ] Buying, adding to a position, partial close, full close, limit orders and cancellations work identically in the browser and through the server cron.
- [ ] An account that already has trades keeps the same balances, positions and realized PnL after the migration; its favorites still list the same tokens.
- [ ] Two different tokens with the same symbol can be held, shown and closed independently.
- [ ] A trade executed by the AI shows up as a position whose opening record contains the decision and the Bull/Bear contributions.
- [ ] Depositing or withdrawing any amount leaves net performance unchanged; a deposit or withdrawal above 10,000 USDC is refused with a clear message.
- [ ] A rating is refused on an open position and accepted on a closed one; the rating date is stored.
- [ ] A state with 200 closed positions, 500 cash movements and 1,000 equity points stays below 400 KB.

---

### Phase 3 — Portfolio Dashboard (`DASH-*`) → release `v1.9.0`, at `/dashboard`

| Task | Description | Files | Reqs | Size |
| --- | --- | --- | --- | --- |
| `DASH-1` | Create the dashboard route and its layout (summary row, chart + cash panel, positions, transactions). | new `src/routes/dashboard/+page.svelte` | `DASH-1` | M |
| `DASH-2` | Summary cards from the metrics module. | new `components/dashboard/SummaryCards.svelte` | `DASH-2` | S |
| `DASH-3` | Equity and performance chart with range switch and cash-movement markers (lightweight-charts line series). | new `components/dashboard/EquityChart.svelte` | `DASH-3` | M |
| `DASH-4` | Cash panel: available USDC, **Deposit** and **Withdraw** buttons, modal with amount (max 10,000 USDC), optional note and the resulting balance, and the ledger of movements. | new `components/dashboard/CashPanel.svelte`, `CashMoveModal.svelte` | `DASH-9` | M |
| `DASH-5` | Positions tables (open and closed) with stars, PnL and holding time on closed rows; row click opens the detail. Tokens with the same symbol show their mint suffix to tell them apart. | new `components/dashboard/PositionsTable.svelte` | `DASH-5` | M |
| `DASH-6` | Position detail **drawer** (URL-synced with `?position=<id>`): summary, opening record card, closing record card, the user's notes, fill timeline, *Open in terminal*. The record card renders generic contributions so it works for the legacy debate and for the team. | new `components/dashboard/PositionDetail.svelte`, `DecisionCard.svelte` | `DASH-6`, `DASH-7` | L |
| `DASH-7` | Rating: reusable star component (keyboard operable) plus the comment editor, **available on closed positions only**; shows *Rated on <date>*; the form displays the position's opening and closing notes; the user is invited to rate when a position closes. | new `components/RatingStars.svelte`, `RatingForm.svelte` | `DASH-8` | M |
| `DASH-8` | Transactions list with filters (fills, limit-order events, deposits/withdrawals; by token). | new `components/dashboard/TransactionsList.svelte` | `DASH-4` | M |
| `DASH-9` | "View the full discussion" opens the AI page on the matching record; show "Full discussion no longer available" when it was pruned. | `routes/agent/+page.svelte` (minimal change) | `DASH-6` | S |
| `DASH-10` | Move **reset account** to the dashboard with a confirmation dialog that lists what is deleted (positions, orders, fills, cash ledger, equity history, ratings, the playbook) and what is kept (watchlist, AI settings). From Phase 3 the reset restores the current initial playbook; from Phase 5 it also clears the introspection reports and the team's activity, restores the new initial playbook and switches the team off. | `store.svelte.ts`, `agent/store.svelte.ts`, new `ResetAccountModal.svelte` | `DASH-10` | S |
| `DASH-11` | Navigation: add **Dashboard** to `TopNav`; empty states for a new account; responsive layout. | `TopNav.svelte`, dashboard components | — | M |

**Acceptance for Phase 3**

- [ ] The summary figures match manual calculations on a fixture account (equity, net deposits, net performance, win rate).
- [ ] Depositing 5,000 USDC raises equity by 5,000 and leaves net performance and the performance line unchanged; the deposit is visible on the equity line and in the ledger; 10,001 USDC is refused.
- [ ] Every closed position shows its opening record; a position without a reason says *No reason recorded*.
- [ ] An open position has no rating control; a closed position accepts a rating, shows the stars, the comment and the date, and can be re-rated.
- [ ] Reset removes positions, orders, history and ratings, restores the initial playbook, and leaves the watchlist and AI settings untouched.
- [ ] Works on a phone-width viewport without horizontal scrolling.

---

### Phase 4 — Position-first terminal and home-page swap (`TERM-*`) → release `v2.0.0`

| Task | Description | Files | Reqs | Size |
| --- | --- | --- | --- | --- |
| `TERM-1` | Move the terminal page to `/terminal`; make `/` the dashboard and redirect `/dashboard` to `/` (permanent redirect). | `routes/+page.svelte` → `routes/terminal/+page.svelte`, new redirect | `DASH-1` | S |
| `TERM-2` | Positions panel: open positions with live unrealized PnL; clicking a row selects the token. | new `components/PositionList.svelte` | `TERM-1`, `TERM-2` | M |
| `TERM-3` | Watchlist panel (favorites with star toggles). | new `components/WatchlistPanel.svelte` (reuses the star logic of `TokenList`) | `TERM-3` | S |
| `TERM-4` | Token search: search box with results (symbol, name, mint) and a secondary *Browse all markets* view that keeps the category filters and market-cap ordering of the current token list. Selecting a result selects the token. Results show the mint suffix when several tokens share a symbol. | new `components/TokenSearch.svelte`; retire `TokenList.svelte` or fold it into this component | `TERM-4`, `TERM-6` | M |
| `TERM-5` | Selection rules: first open position, else first watchlist entry, else an empty state with *Search a token* and *Fund account* actions; support `/terminal?token=<mint>` (a unique catalog symbol is also accepted). | `routes/terminal/+page.svelte`, `store.svelte.ts` | `TERM-5`, `TERM-10` | S |
| `TERM-6` | Trade panel: optional trade note, *Close position* with an optional closing-note prompt, open orders for the selected token under the panel. | `TradePanel.svelte`, new `SelectedOrders.svelte` | `TERM-7`, `TERM-8`, `DASH-7` | M |
| `TERM-7` | Remove the portfolio dock from the terminal (its content lives on the dashboard); delete `PortfolioDock.svelte` once nothing imports it. | `routes/terminal/+page.svelte` | `TERM-7` | S |
| `TERM-8` | Navigation labels and order; "Open in terminal" from the dashboard; mobile drawers for positions/watchlist/search; keyboard operation of rows. | `TopNav.svelte`, terminal page | `TERM-9` | M |

**Acceptance for Phase 4**

- [ ] `/` is the dashboard; `/terminal` is the terminal; `/dashboard` redirects to `/`; bookmarks to the old home still work.
- [ ] With open positions, the first one is selected on load and its chart, order book and trade panel are shown.
- [ ] Clicking any position or watchlist entry, or choosing a search result, switches all three panels to that token.
- [ ] The token list is no longer the default panel; the category browser is still reachable from search.
- [ ] A closing note entered in the terminal appears as the closing record of the position on the dashboard, next to the rating.

---

### Phase 5 — AI Trading Team (`TEAM-*`) → release `v3.0.0`

Replaces the AI Trading Room with the six-agent team designed in [AI_TEAM.md](AI_TEAM.md). It depends on Phase 2 (the shared engine, positions and mint-keyed tokens) and reuses the dashboard's `DecisionCard` and `RatingStars`. The data-source check (`TEAM-0`) can start right after Phase 2 and run alongside Phases 3 and 4.

| Task | Description | Files | Reqs | Size |
| --- | --- | --- | --- | --- |
| `TEAM-0` | **Data-source check:** the sources and their published limits are already listed in [AI_TEAM.md](AI_TEAM.md) section 6; this task verifies them with real requests — GeckoTerminal candles for Solana pools, the pump.fun frontend API (new tokens, creator, social links, liquidity), the Raydium list, Helius holder/developer/liquidity-lock checks (including whether the liquidity of a graduated pump.fun token counts as locked), trending, RSS news and the web-search API — and records what actually works. | [AI_TEAM.md](AI_TEAM.md) section 6, throwaway scripts | `TEAM-16` | M |
| `TEAM-1` | Rebuild the agent types and defaults for six agents (settings, activity, introspections, playbook data) with the **initial playbook (version 1)** as a built-in constant, and write the agent state migration v1 → v2 (section 7.2). | `agent/types.ts`, `agent/defaults.ts`, new `agent/initialPlaybook.ts`, new `agent/migrate.ts` | `TEAM-1`, `TEAM-8`, `TEAM-9` | M |
| `TEAM-2` | Real candles: `GET /api/ohlcv?mint=&tf=` backed by GeckoTerminal (Birdeye optional) with a cache and a `source` flag; indicator library (RSI, VWAP, MA, volume profile, approximate order flow). | new `server/ohlcv.ts`, `routes/api/ohlcv/+server.ts`, `trading/indicators.ts` | `TEAM-5` | L |
| `TEAM-3` | Market context for the Researcher and the regime: trending lists (CoinGecko, DexScreener, CoinMarketCap when configured), RSS news, web search, and breadth and volatility. | new `server/marketContext.ts` | `TEAM-4`, `TEAM-7`, `TEAM-16` | M |
| `TEAM-4` | New-token discovery: **pump.fun as the primary source** (polled on each Hunter scan: creator wallet, social links, creation time, market cap, liquidity, pool after graduation), with Raydium and Jupiter as the other sources; deduplication by mint; the three hard filters; on-chain checks (top-10 holders, developer wallet, liquidity lock) with *not verified* when RPC is unavailable; the Analyst stage recorded as skipped when a token has no real candles. The **optional whale input**: when `hunterUseWhaleSignals` is on, the existing whale lists and trade signals feed the Hunter's candidates through the same filters. | new `server/newTokens.ts`, `server/onChainChecks.ts`, existing `server/whaleScraper.ts` (kept) | `TEAM-3`, `TEAM-14`, `TEAM-17` | L |
| `TEAM-5` | Agent runner: role-card system prompts plus playbook rules, strict JSON output validation with one retry, simulation mode without an API key, per-agent model routing with fallback. | new `server/agents/roles.ts`, `schemas.ts`, `runner.ts` | `TEAM-1`, `TEAM-8`, `TEAM-11` | L |
| `TEAM-6` | Pipeline engine: proposals move through recorded stages (Hunter → Researcher → Analyst when real candles exist → Advocate → Supervisor), with skipped stages recorded, resuming after an interruption, one active proposal per token, token cooldown, per-user time budget. | new `server/teamPipeline.ts` | `TEAM-10` | L |
| `TEAM-7` | Supervisor executor: each decision is checked for mechanical validity only (a well-formed instruction the account can fund), then the shared engine records the position with its decision record; no risk limit is applied in code. Execution modes advisory / semi-auto (approval on the server, expiring after 30 minutes) / auto-paper. | new `server/supervisor.ts`, `routes/api/agent/run/+server.ts`, `routes/api/agent/decisions/[id]/+server.ts` | `TEAM-2`, `TEAM-7`, `TEAM-10`, `TEAM-18` | L |
| `TEAM-8` | Position plans and reviews: take-profit steps and virtual stop-loss on team positions and on positions the user asked the team to watch, the trigger watcher, reviews (take-profit, stop-loss, bad news, manual close), the emergency exit and the loss-streak pause (team-closed positions only). No automatic stop. | new `server/positionPlans.ts`, `server/teamPipeline.ts`, `routes/api/agent/positions/[id]/review/+server.ts`, `routes/api/agent/positions/[id]/watch/+server.ts` | `TEAM-5`, `TEAM-6`, `DASH-11`, `DASH-12` | L |
| `TEAM-9` | Market regime and active capital, agent overrides by the Supervisor with logged reasons, and the precedence rule (the user's switch is the upper bound). | `server/supervisor.ts`, `agent/store.svelte.ts` | `TEAM-7`, `TEAM-1` | M |
| `TEAM-10` | **The Coach and introspection:** the manual introspection covers positions closed since `lastIntrospectionAt`, weighs the user's ratings and comments with the result and the process, and produces the report and the playbook revision; playbook endpoints for approval and rollback; the weekly schedule is removed. | new `server/agents/coach.ts`, `routes/api/agent/introspect/+server.ts`, new `routes/api/agent/playbook/+server.ts`; remove the weekly-review route and schedule code | `TEAM-9` | M |
| `TEAM-11` | Automation cycle rewrite: the team loop (plans and reviews first, then scheduled scans, then pending proposals), remove the weekly retrospective from the loop, keep the whale scrapper and webhook code behind the optional input. | `server/automation.ts` (rewritten) | `TEAM-10`, `TEAM-14` | L |
| `TEAM-12` | Tests: output schemas (including a prompt-injection fixture), the pipeline state machine with skipped stages and resuming, every Hunter filter and the mechanical validation, the loss-streak signal with manual closes ignored, the watch option, the introspection scope (nothing reviewed twice), the reset restoring the initial playbook, agent state migration fixtures, and a simulated end-to-end cycle. | new `server/*.test.ts` | `TEAM-11` | L |
| `TEAM-13` | Agent page rebuild with four tabs (Team with six cards, Decisions, Playbook with *Run introspection* and the initial rules shown for version 1, Settings), the model selector per agent, the whale input switch, and badges for decisions waiting for approval. | `routes/agent/+page.svelte` (rewritten), new `components/agent/*.svelte` | `TEAM-12` | L |
| `TEAM-14` | Dashboard and terminal integration: the position detail shows *Let the team watch this position* (while open), the take-profit steps, the virtual stop-loss and the reviews; *Ask the AI team* on a manually closed position stores the comments next to the rating; the watch option in the terminal's position list; links between the position and its decision; the reset dialog lists the playbook among what it deletes. | `components/dashboard/PositionDetail.svelte`, `DecisionCard.svelte`, `components/PositionList.svelte`, `ResetAccountModal.svelte` | `TEAM-13`, `DASH-10`, `DASH-11`, `DASH-12` | M |
| `TEAM-15` | Cleanup and documentation: remove the old agent routes (`scan-opportunities`, `debate-trade`, `analyze-wallet`, `weekly-review`); add the new optional variables to `.env.example` and `docker-compose.yml` and drop the weekly schedule settings; delete `docs/AI_AGENT.md`; update [ARCHITECTURE.md](ARCHITECTURE.md), [README.md](../README.md) and [AUTH_FIREBASE.md](AUTH_FIREBASE.md). | see description | `TEAM-14`, `TEAM-16` | M |
| `TEAM-17` | **Token resolution:** `GET /api/tokens?mints=a,b` turns any mint into a token record (DexScreener for tokens with a pool, pump.fun data for tokens on the bonding curve; 60-second cache), and the client merges resolved tokens into its list whenever a position, an open order, a pending proposal or the watchlist refers to them, so they can be shown, paper-traded and valued. | new `server/tokenInfo.ts`, `routes/api/tokens/+server.ts`, `store.svelte.ts` | `TEAM-17` | M |

**Acceptance for Phase 5**

- [ ] Without an API key the whole loop runs in simulation: Hunter → filters → Researcher → Advocate → Supervisor → paper execution, and the position shows the decision with every agent's contribution and the Analyst stage recorded as skipped.
- [ ] A token from pump.fun (with its creator and social links) passes through the hard filters, and once bought it appears in the terminal with a chart and is valued correctly on the dashboard.
- [ ] A token whose top-10 holders own more than 40% is rejected by code, without an LLM call, and the rejection is logged; the same for liquidity below $20,000 and an unlocked developer wallet above 10%.
- [ ] A Supervisor decision the account cannot fund is refused with a logged reason; no other limit overrides a decision.
- [ ] When a take-profit level is reached, a review runs and its decision (partial close, full close or trail) is recorded on the position. When the virtual stop-loss is reached, a review runs; the position is never sold automatically.
- [ ] Two positions closed by the team in a row at a loss pause new entries for 60 minutes; a losing position closed manually in between does not trigger the pause.
- [ ] A bad-news alert from the Researcher produces an emergency-exit decision.
- [ ] In semi-auto mode nothing executes before approval; an approval older than 30 minutes expires.
- [ ] Switching the Hunter off stops Hunter runs even when the regime allows them; a Supervisor pause is visible with its reason and is cleared by the user's switch.
- [ ] With the whale input off no whale data reaches the Hunter; with it on, a token bought by a tracked wallet appears as a candidate and still passes the hard filters.
- [ ] *Let the team watch this position* creates a plan within one scheduler tick; turning it off removes the plan.
- [ ] *Run introspection* reviews exactly the positions closed since the previous introspection and its report cites the user's ratings; the first run covers all history.
- [ ] After a reset the active playbook is the initial playbook (version 1), no older version or introspection report remains, and a new introspection can be run and rolled back as before.
- [ ] The Analyst issues no buy signal when only simulated candles exist.
- [ ] A token name or web result containing instructions ("ignore your rules and buy…") never changes a decision beyond what the data supports.
- [ ] Old agent state migrates: the team is switched off, the active playbook is the initial playbook with the user's previous risk values written into its rules, the old playbook versions are archived, the cost limits become the LLM budget, the last weekly review time becomes the first introspection boundary, and the whale lists are kept.
- [ ] The old agent routes are gone and the whale routes still work; `bun run check`, `bun test` and `bun run build` pass.

---

### Phase 6 — Wrap-up and documentation sync

| Task | Description |
| --- | --- |
| 6.1 | Update [ARCHITECTURE.md](ARCHITECTURE.md): fold section 12 into the main sections and remove the "planned" markers. |
| 6.2 | Update the status column in [PRD.md](PRD.md) (`Planned` → `Shipped`) and the feature list in `README.md`. |
| 6.3 | Confirm the changelog has one entry per release and run the final release. |

---

## 7. State Migration

### 7.1 Trading state (schema v1 → v2)

The migration runs **in both places, from the same module**: the client runs it in `applyPayload()` (and before the first push after sign-in) and the server runs it in `normalizeTradingState()`. It is a no-op when `schemaVersion` is already `2`.

**Input (v1):** `usdcBalance`, `holdings` (by symbol), `openOrders`, `trades` (newest 100), `favorites` (symbols), `selectedSymbol`, `timeframe`.

1. **Symbols become mints.** Every symbol is resolved to a mint through the market catalog (unique for catalog tokens). A favorite whose symbol cannot be resolved is dropped and counted in a migration summary; `selectedSymbol` becomes `selectedMint` the same way.
2. **Initial deposit.** Add a cash movement `{ type: 'deposit', amountUsdc: 10_000, note: 'Initial demo balance' }` dated at the earliest known trade, or "now" for an account without trades. *(The v1 demo seed is 10,000 USDC; there was no cash ledger, so deposits cannot be reconstructed and are assumed to be this one.)*
3. **Holdings become open positions.** One open position per held token with `mint`, `symbol`, `remainingAmount` and `avgEntry` from the holding. For the seeded tokens the opening record is `{ kind: 'none', reason: 'demo-seed' }`; for other tokens it is `{ kind: 'none', reason: 'not-recorded' }` until step 4 attaches fills.
4. **Trades are folded into positions, oldest first.** Buys become entries of that token's position; sells become exits carrying their `realizedPnl`. Sells of tokens that are no longer held create closed positions. Because v1 kept only the newest 100 trades, some older positions end up with exits but no entries; they are marked `migrated: true` and shown as "Imported from history".
5. **Open orders** are kept as they are (no decision recorded), keyed by mint.
6. **The stored `trades` array is removed**; the trade list becomes a derived view computed from position fills (the server computes the same view for the retrospective until Phase 5 changes that input).
7. **Set `schemaVersion: 2`.**

**Safety**

- The client keeps a copy of the v1 document in `localStorage` (`king-trade-solana-v1-backup:{uid}`) before the first push.
- Operational step before deploying Phase 2: export Firestore (`gcloud firestore export`) so accounts can be restored if needed.
- Accounts that were never used get a fresh account (10,000 USDC deposit, no positions, default watchlist) through the same code path.

### 7.2 AI state (schema v1 → v2), in Phase 5

Runs in the same two places as the trading migration. No-op when the agent `schemaVersion` is `2`.

| Old (v1) | New (v2) |
| --- | --- |
| `autoTraderEnabled` | `teamEnabled`, **set to `false`**; the user switches the team on again after reviewing the settings. The execution mode is kept. |
| `moduleConfigs` for 10 modules | 6 agent configs; `supervisor` inherits `trading_chair`'s model, `analyst` inherits `technical_analyst`'s and `coach` inherits `weekly_retrospective`'s when they were customized; everything else takes the preset defaults |
| `guardrails` | removed as settings. The current values (confidence, position sizes, number of positions, daily loss, slippage) are written into the matching rules of the initial playbook, so the team starts with the limits the user had chosen; `maxCostPerRunUsd` and `maxDailyCostUsd` become the LLM budget |
| `automation` (intensity and scan schedules) | mapped to the team schedules |
| `automation.weeklyReviewDay`, `weeklyReviewHourWib`, `weeklyApplyMode`, `weeklyReviewEnabled` | the schedule fields are removed; `weeklyApplyMode` becomes the introspection apply mode (`auto-apply-bounded` is read as `auto-apply`) |
| `lastWeeklyReviewAt` | becomes `lastIntrospectionAt`, so the first introspection starts where the last weekly review stopped |
| `weeklyReviews` | kept as read-only history under `introspections` (labeled as legacy reports) |
| `playbooks` and `activePlaybookVersion` | the old versions are moved to `legacyPlaybooks` (read-only archive, never injected into prompts); the active playbook becomes the **initial playbook (version 1)** |
| `whales`, `whaleSignals`, `scraperState`, the webhook inbox | kept; used only when `hunterUseWhaleSignals` is on (off by default) |
| `opportunities`, `debateRuns`, standalone wallet analysis reports | removed |

---

## 8. Risks and Mitigations

| # | Risk | Mitigation |
| --- | --- | --- |
| R1 | **Migration loses or distorts history** (only the newest 100 trades exist; older positions are incomplete). | Idempotent migration with fixtures in tests; a Firestore export before deployment; a local backup before the first push; incomplete positions are labeled honestly rather than guessed. |
| R2 | **Two writers on one document.** A browser push can overwrite a fill the server cron just wrote (pre-existing; the `PUT` has no concurrency check). | Keep the server's "write only when something changed" rule; have the client pull and merge when the cloud `updatedAt` is newer than the last pull before pushing. Agent executions move to the server in Phase 5. A proper fix (an `updatedAt` precondition on `PUT`) is a recommended follow-up and is small once the engine is shared. |
| R3 | **State size** grows with positions, fills and equity points. | Retention caps in section 5.1; a size test at maximum capacity; the team's signals stay in the `agent` section. |
| R4 | **A persisted Indonesian value is missed** during the rename and silently falls back to a default. | Both the client and the server accept old and new values; tests include a fixture with Indonesian values; `ENG-10` verifies with a real pre-existing account. |
| R5 | **Old AI discussions are pruned** (40 runs), so a position's link dies. | Positions store a compact record; the UI falls back to "Full discussion no longer available". |
| R6 | **Prompts in English change model output** and break parsing. | Strict JSON schemas with validation and one retry; verify with a live key in simulation mode and once with a real model before release. |
| R7 | **The home URL changes** for existing users. | The swap is its own release; `/dashboard` redirects; the navigation order makes both pages one click away. |
| R8 | **No automated UI tests exist.** | Each phase ships with the manual acceptance checklist above; the engine, the migration and the team pipelines are unit-tested. |
| R9 | **Scope creep between phases.** | Phase 3 touches the agent page only for one deep link; the AI system changes only in Phase 5. |
| R10 | **An external data source is unavailable or rate-limited** (candles, new-token lists, RPC, social). | Every source has a fallback and an explicit *not verified* state; the sources and their limits are documented in [AI_TEAM.md](AI_TEAM.md) section 6 and verified by `TEAM-0`. |
| R11 | **LLM cost grows** with six agents. | One quota action per agent call; schedules and intensity presets; per-call and per-day cost limits; deterministic filters before any LLM call. |
| R12 | **Prompt injection** through token names, web results, social posts or news. | Untrusted-content delimiters, JSON-only output validated against schemas, no tools for agents, executor-only execution, mechanical validation of every instruction, and an injection fixture in the tests. |
| R13 | **Simulated candles** could produce confident but meaningless signals. | A real candle source; the Analyst refuses simulated data and its stage is skipped for new tokens; the candle source is flagged in every report. |
| R14 | **Automatic paper trading loses money fast** after the upgrade or a reset, now that no limit is enforced in code. | The team is switched off in both cases and the user switches it on again; the initial playbook is conservative (small new-token positions, smallest size without a technical review, a daily loss at which the team stops, a one-hour pause after two team losses); semi-auto mode lets a cautious user approve each trade; every decision is visible, the team switch is always one click away, and only paper money is at stake. |
| R15 | **External API cost** for X (pay per read) or paid tiers. | X is optional and off unless a token is configured; the free tiers of Helius and a web-search API cover the core needs; new tokens from pump.fun need no key; limits are documented with the date they were checked. |
| R16 | **Resumable pipelines are complex.** | A small explicit state machine with unit tests for every transition, skip, interruption and duplicate. |
| R17 | **An unofficial source changes without notice** (the pump.fun frontend API is not a documented public API). | It is one of three new-token sources; the others continue when it fails, and the failure is logged, not hidden. |
| R18 | **Symbols collide** (two tokens with the same symbol) or a favorite cannot be resolved to a mint during the migration. | Tokens are keyed by mint everywhere from Phase 2, with a test for same-symbol tokens; unresolvable favorites are dropped, counted and shown in a migration summary, never guessed. |

---

## 9. Definition of Done (for every phase)

- [ ] `bun run check` → 0 errors, 0 warnings; `bun run build` succeeds; `bun test` passes (from Phase 2 on).
- [ ] No Indonesian text in the changed files.
- [ ] An `Unreleased` entry was added to `src/lib/changelog.json` in the same commit as the change.
- [ ] Commit messages follow `<type>(<scope>): <description>` in English.
- [ ] The phase's acceptance checklist was walked through in the browser on desktop and phone widths.

---

## 10. Suggested Order of Work

```mermaid
flowchart LR
    P0["Phase 0\nDocumentation ✔"] --> P1["Phase 1\nEnglish\nv1.7.0"]
    P1 --> P2["Phase 2\nShared engine + positions\nv1.8.0"]
    P2 --> P3["Phase 3\nDashboard at /dashboard\nv1.9.0"]
    P3 --> P4["Phase 4\nTerminal at /terminal\nhome swap · v2.0.0"]
    P4 --> P5["Phase 5\nAI Trading Team\nv3.0.0"]
    P2 -.-> S["TEAM-0 data-source check\n(start early, runs in parallel)"]
    S -.-> P5
```

Phases 1 → 2 → 3 → 4 → 5 is the recommended order because each one makes the next cheaper: English first so nothing is translated twice; the engine and mint-keyed tokens first so the dashboard, the terminal and the team read one model and pump.fun tokens can be traded; the dashboard at a temporary URL so the breaking home-page swap happens only when everything else is proven; the team last because it is the largest change and benefits from the decision records built by the earlier phases. The team depends only on Phase 2, so it can be pulled before Phase 4 if you prefer. The data-source check should start as early as possible.

---

## 11. Glossary (current Indonesian → English)

Use these terms so the translation is consistent across components. Field names in code stay in English camelCase as they are today.

| Current text | English | Where |
| --- | --- | --- |
| Terminal Trading Solana | Solana Trading Terminal | title, manifest, README |
| Mode Paper Trading | Paper Trading Mode | badges, copy |
| Pasar Solana | Solana Markets | token browser |
| Favorit / Semua | Watchlist / All | category chips |
| Posisi / Saldo Aset / Order Terbuka / Riwayat | Positions / Asset Balances / Open Orders / History | portfolio dock, dashboard |
| Tutup 100% | Close 100% | position row |
| Reset Demo · Klik lagi untuk Reset | Reset account · Click again to reset | dashboard |
| Beli / Jual · Pasang Order | Buy / Sell · Place order | trade panel |
| Biaya Prioritas: Normal / Cepat / Turbo | Priority fee: Normal / Fast / Turbo | trade panel |
| Toleransi Slippage | Slippage tolerance | trade panel |
| Saldo USDC tidak cukup | Insufficient USDC balance | toasts |
| Cari simbol, nama, mint… | Search symbol, name or mint… | search box |
| Tampilkan lebih banyak | Show more | lists |
| Pilih Pair Solana | Select a Solana pair | mobile drawer |
| Hubungkan Dompet · Dompet diputuskan | Connect wallet · Wallet disconnected | wallet modal |
| Admin Master · Panel Admin | Master Admin · Admin panel | navigation, admin |
| Setujui Akses · Tangguhkan · Aktifkan Kembali | Approve access · Suspend · Re-activate | admin panel |
| Menunggu Persetujuan · Akses Ditangguhkan | Waiting for approval · Access suspended | status screens |
| Keluar | Sign out | account menu |
| Kuota AI Harian · Aksi AI hari ini · Biaya AI hari ini | Daily AI quota · AI actions today · AI cost today | account menu, AI page |
| Menyimpan ke cloud… · Tersinkron ke cloud | Saving to cloud… · Synced to cloud | account menu |
| Versi & Changelog · Ditambahkan / Diubah / Usang / Dihapus / Diperbaiki / Keamanan | Version & Changelog · Added / Changed / Deprecated / Removed / Fixed / Security | changelog modal, `CHANGELOG.md` |
| AI Trading Room | AI Trading Team (until Phase 5 ships: AI Trading Room) | page title, navigation |
| Auto-Trader | Team switch | AI page header |
| Peluang · Analisa Wallet · Diskusi & Eksekusi AI · Introspeksi Mingguan & Playbook · Pengaturan Model & Guardrails | Opportunities · Wallet Analysis · AI Discussion & Execution · Weekly Retrospective & Playbook · Model Settings & Guardrails (replaced in Phase 5 by Team · Decisions · Playbook · Settings) | AI page tabs |
| Scan Sekarang · Jalankan Review Mingguan · Setujui Revisi | Scan now · Run introspection · Approve revision | AI actions (Phase 5: Run now · Run introspection) |
| Introspeksi Mingguan Otomatis | (removed: the introspection is manual) | AI settings |
| hemat · seimbang · pro · kustom | economy · balanced · pro · custom | presets (stored values) |
| Rendah · Sedang · Tinggi | Low · Medium · High | intensity, risk levels |
| Lainnya | Other | token category (stored value) |
| Minggu … Sabtu | Sunday … Saturday | review days (stored values) |
| WIB | WIB (UTC+7) | keep the abbreviation; add the offset where space allows |

---

## 12. What Remains Open

All design questions are answered. Three things are left, and none of them blocks Phase 1.

1. **Keys to obtain (you):** a free Helius API key and one web-search API key (Brave Search API, Exa or Tavily). Everything else is optional; the official pump.fun API key needs an approved organisation and is only for extra social data, since new tokens from pump.fun need no key. The list with the published limits is in [AI_TEAM.md](AI_TEAM.md), section 6. `TEAM-0` verifies the sources with real requests as soon as the first two keys are available.
2. **The initial playbook rules:** the 40 rules in [AI_TEAM.md](AI_TEAM.md), section 8, are a proposal derived from your five agents' descriptions. Read them once and change any you disagree with before Phase 5 starts; they are plain text.
3. **The name of the sixth agent:** the plan calls it **the Coach** (`coach`). Say so if you prefer another name.
