# AI Agent Module Design — King Trade Agentic Auto-Trader (OpenRouter)

**Product:** King Trade  
**Design version:** 2.2  
**Last updated:** 2026-12-30  
**Status:** Design v2.2 — implemented in v1.6.0. **Superseded** by [AI_TEAM.md](AI_TEAM.md) (design v3.1, the six-agent team), which replaces it in Phase 5 of the development plan.

> **Read this document for what exists today.** It describes the ten-module system that currently runs: the opportunity scanner, the Whale Scrapper, the Bull/Bear/Chair debate, the weekly retrospective and the per-module model routing. The target design is [AI_TEAM.md](AI_TEAM.md): a team of six agents (Supervisor, Hunter, Researcher, Analyst, Advocate, Coach) in which only the Supervisor executes. The model selector with fallbacks and the playbook are kept; the Whale Scrapper becomes an optional input for the Hunter; wallet analysis and the debate are retired, and the weekly retrospective gives way to a manual introspection. Nothing in this document changes until Phase 5 ships.

---

## 1. Purpose & Vision

The **King Trade Agentic Auto-Trader** module is an autonomous multi-agent system that proactively **hunts for trading opportunities every day**, **tracks whale/smart-money activity**, runs **parallel analysis and discussion (a roundtable debate)** across specialist AI modules, validates risk, **executes orders** (Paper Trading by default), and **performs a weekly retrospective** to revise its strategy and each agent's memory based on the real performance of the last 7 days.

All LLM reasoning runs through **OpenRouter**, so the user can assign **a different AI model to each module** (10 modules in total) according to speed, cost and reasoning quality.

> **Safety principle:** execution runs in **Paper Trading Mode** by default. The agents **never** store a private key or seed phrase, and the **weekly revision is never allowed to loosen hard safety guardrails** (such as `riskVeto` and `maxDailyLossPct`).

---

## 2. End-to-End Agentic Auto-Trader Architecture + Weekly Feedback Loop

```mermaid
flowchart TD
    subgraph DISC["Stage 0 — Discovery & Opportunity Signals (Automatic)"]
        CRON["Daily schedule / Interval (Bun scheduler)"] --> SCAN["opportunity_scanner\n(DexScreener Trending + Watchlist)"]
        WHALE_EV["Helius webhook\n(wallet trade notification)"] --> SM["smart_money / Whale Scrapper\n(Top 100 wallets / 3 days + USD filter)"]
        MANUAL["Manual input / chart trigger"] --> QUEUE
        SCAN -- "Top 3-5 candidates" --> QUEUE["Opportunity queue\n(dedup & cooldown)"]
        SM -- "Whale opportunity signal" --> QUEUE
    end

    QUEUE --> DATA["On-chain & market data layer"]
    DATA --> M1["wallet_profiler"]
    DATA --> M2["pnl_auditor"]
    DATA --> M3["token_risk (VETO right)"]
    DATA --> M4["technical_analyst"]
    DATA --> M5["smart_money (whale context)"]

    M1 & M2 & M3 & M4 & M5 --> DEBATE["Roundtable debate room (OpenRouter)"]
    DEBATE --> BULL["debate_bull\n(opportunity arguments)"]
    DEBATE --> BEAR["debate_bear / Risk Officer\n(risk arguments & veto)"]
    BULL & BEAR --> CHAIR["trading_chair\n(final JSON decision)"]

    CHAIR --> GUARD{"Hard risk guardrails\n(confidence, max size, daily loss, veto)"}
    GUARD -- "Pass (auto-paper)" --> EXEC["Execution engine\n(paper store / Jupiter swap draft)"]
    GUARD -- "Rejected / veto" --> HOLD["HOLD + log reason"]
    GUARD -- "Semi-auto mode" --> HITL["User approval notification"]

    EXEC --> LOG["Audit log: signal source, debate transcript, token cost & PnL"]
    HOLD --> LOG

    LOG -- "7-day evaluation (weekly cron / manual)" --> RETRO["weekly_retrospective\n(weekly introspection & revision)"]
    RETRO --> PB["Versioned agent playbook & memory (v1, v2, ...)\n+ parameter tuning proposals"]
    PB -. "Latest lessons & weights" .-> SCAN & SM & M1 & M2 & M3 & M4 & BULL & BEAR & CHAIR
```

---

## 3. The 10 AI Modules and Their Tasks

### A. Opportunity Finder & Trigger Modules (Discovery)

| Module ID | Name | Main task | Data sources |
| --- | --- | --- | --- |
| `opportunity_scanner` | **Daily Opportunity Finder** | Scans the Solana market on a schedule (e.g. every morning or every 4 hours), filters for volume spikes, healthy liquidity and price momentum, and selects the **best 3–5 candidates** before they enter the multi-agent debate. | Jupiter Token API v2 via `/api/markets` (the top 250 coins by market cap are sent to the scanner), `/api/candles` |
| `smart_money` | **Whale Scrapper (Smart Money)** | Finds and refreshes the positions of the **top 100 wallets every 3 days** (automatic/manual), receives webhook notifications when a wallet trades, analyses the signal, and forwards significant signals to the **Opportunity Queue → Auto-Trade Pipeline**. | Helius Enhanced TX webhook (`/api/webhooks/whale`) / Whale Scrapper API / wallet watchlist |

### B. Analyst Modules (Round 1 — Parallel)

| Module ID | Name | Main task | Data tools |
| --- | --- | --- | --- |
| `wallet_profiler` | **Wallet Profiler** | Reads balance composition, age, transaction frequency, trading style (`Holder`, `Swing`, `Scalper`, `Sniper`) and the main protocols of a target wallet or the triggering whale. | Solana RPC / Helius TX API |
| `pnl_auditor` | **Portfolio & PnL Auditor** | Computes realized/unrealized PnL, win rate, drawdown, and *overtrading* or portfolio concentration patterns. | On-chain swap history / store |
| `token_risk` | **Token Risk Scanner** | Checks mint/freeze authority, top-10 holder concentration, LP depth and lock status, and signs of *wash trading*. Holds a **VETO** right when risk is critical. | DexScreener / mint metadata |
| `technical_analyst` | **Technical Analyst** | Reads price structure `MA(7/25)`, volume, order-book spread, multi-timeframe momentum, and support/resistance levels. | `/api/candles`, order book |

### C. Discussion & Decision Modules (Rounds 2–3)

| Module ID | Name | Main task |
| --- | --- | --- |
| `debate_bull` | **Bull Advocate** | Builds the best case for entering/holding a position based on all analyst reports and the trigger context. |
| `debate_bear` | **Bear Advocate / Risk Officer** | Rebuts the Bull thesis, highlights *exit liquidity* risk, FOMO, volume manipulation, and sets risk limits. |
| `trading_chair` | **Trading Chair (Final Decision)** | Weighs all arguments plus the rebuttal round and produces a structured JSON decision: `action`, `confidence`, `allocationPct`, `slippagePct`, `stopLossPct`, `takeProfitPct`, and `reasoning`. |

### D. Periodic Evaluation & Learning Module (Feedback Loop)

| Module ID | Name | Main task | Data sources |
| --- | --- | --- | --- |
| `weekly_retrospective` | **Weekly Introspection & Revision Engine** | Runs every **7 days** (or manually), audits all transactions, debate transcripts, whale signals, missed scanner opportunities and guardrail effectiveness. Produces a **weekly evaluation report**, **updated playbook/memory per agent**, and **parameter revision recommendations** (e.g. argument weights, the `minConfidence` threshold, `SL/TP`, and a blacklist of underperforming whales/tokens). | 7-day audit log, `trades`, debate transcripts, performance per trigger |

---

## 4. Automation Flow: Discovery → Debate → Auto-Trade → Introspection

### 4.1 Scheduled discovery path (`opportunity_scanner`)

1. While **Auto-Trader is ON** and `dailyScanEnabled` is active, the **server scheduler** (SvelteKit `init` hook / the `/api/cron/automation` cron endpoint, see `src/lib/server/automation.ts`) runs discovery periodically for approved users as long as the number of **open positions < `maxConcurrentPositions`** — no open browser required.
2. **Search intensity** is set in the agent settings (`discoveryIntensity`): `low` = every 4 hours, `medium` = every 1 hour (default), `high` = every 15 minutes, or `custom` (5–1440 minutes). Turning on the Auto-Trader marks the first discovery to run on the next server tick; the status and countdown (`nextDiscoveryAt`) are stored in the agent state and shown on the **Opportunities** tab.
3. If all position slots are full, the daily LLM budget is exhausted, or the AI quota is exhausted (`429`), automatic discovery pauses (`discoveryPausedUntil`) and shows the reason. Discovery resumes automatically after a position closes / the quota resets at 00:00 WIB.
4. A deterministic *pre-filter* screens liquidity (`>= $200K`) and 24-hour volume (`>= $500K`).
5. `opportunity_scanner` scores opportunities (`0–100`) and summarizes the entry rationale for the **top 3–5 candidates**.
6. Candidates appear in **Top Opportunities**; if `autoDebateScanner` is active and the score is `>= minOpportunityScore`, candidates that are not already held and are not in the debate cooldown are forwarded to the multi-agent debate. In `auto-paper` mode a cycle processes candidates until all position slots are full; in `semi-auto`/`advisory` mode it is limited to 1 candidate per cycle so the queue is not flooded.

### 4.2 Whale Scrapper & trade webhook path (`smart_money` → Auto-Trade)

1. The **Whale Scrapper** finds and refreshes the positions of the **top 100 wallets** every **3 days** (automatically by the server scheduler, or with the manual **Scrape Now** button). Wallet data, ranking, positions and the last scrape time are stored in the agent state and synced to the cloud.
2. If `HELIUS_API_KEY`, `WHALE_WEBHOOK_SECRET` and `PUBLIC_APP_URL` (public HTTPS) are available, the server registers/updates a **Helius webhook** (`/api/webhooks/whale?uid=...&secret=...`) for every monitored wallet during the scrape.
3. When a wallet trades, the webhook receives the transaction (a Helius enhanced `SWAP` or a compact custom format), filters by active wallet and transaction value `>= minWhaleTxUsd`, and stores the signal in the user's Firestore inbox. The **server scheduler** processes the inbox periodically: it **analyses the signal automatically** through the `smart_money` module (`runWhaleAnalyzeTask`), stores the result in the agent state, and then acknowledges the inbox — the client does not need to poll.
4. Signals are **not** blindly copy-traded — they must pass `token_risk`, `technical_analyst`, the Bull vs Bear debate, `trading_chair` and the guardrails (`whaleAntiChase`, etc.).
5. If `autoTradeWhaleSignals` is active and every guardrail passes, the order is executed by the server in **Auto-Paper Mode** (or waits for the user's confirmation in `Semi-Auto` mode).

### 4.3 Weekly introspection & revision path (`weekly_retrospective`)

1. **Trigger:** the weekly server cron/scheduler according to `weeklyReviewEnabled`, `weeklyReviewDay` and `weeklyReviewHourWib` (default: **Sunday, 21:00 WIB**) or the **Run Weekly Review** button in the UI. The `auto-apply-bounded` mode is applied by the server; the `review-and-approve` mode stores the report with status `pending_approval` for approval in the UI.
2. **Data audited (last 7 days):**
   - Total trades, win rate, profit factor, max drawdown, realized/unrealized PnL, and OpenRouter cost.
   - Performance split by **trigger source**: `daily-scan`, `whale-signal`, and `manual`.
   - **Per-agent calibration:** how often `debate_bull` was too optimistic (*false positive*), how accurate `debate_bear`'s warnings were, and whether `trading_chair` was overconfident on certain tokens.
   - **Whale & token evaluation:** which whale wallets consistently produced profit vs. loss (candidates for *pause/demote*).
   - **Missed opportunities:** signals rejected by the guardrails that later rallied significantly (or conversely, losses that the `riskVeto` successfully prevented).
3. **Revision output (versioned):**
   - **Playbook / lessons learned (`vN`)**: concise rule notes per agent that are automatically injected into the agent's *system prompt* the following week (at most 5–8 active points per agent so the prompt stays focused and token-efficient).
   - **Parameter change proposals (bounded deltas)**: for example raising `minConfidence` from `70` → `75`, tightening `whaleAntiChase`, adjusting `stopLossPct`, or lowering the priority of a specific whale wallet.
4. **Approval & rollback mechanism:**
   - Default mode **`Review & Approve`**: proposed revisions are shown as a *diff* (`before → after`) for one-click approval by the user.
   - Optional mode **`Auto-Apply Bounded`**: playbook revisions and small parameter adjustments are applied automatically within safe bounds (locked *min/max bounds*).
   - **Versioning & rollback:** every revision stores a snapshot (`playbook_v1`, `playbook_v2`, …) so the user can **roll back** to the previous week's version at any time.
   - **Invariants (the AI may not change):** `weekly_retrospective` is **strictly forbidden** from disabling `riskVeto`, raising `maxDailyLossPct`, or raising `maxPositionPct` beyond the hard bounds set by the user.

---

## 5. OpenRouter Integration & Per-Module Model Selection

All LLM calls go to `POST https://openrouter.ai/api/v1/chat/completions` with the server-side `OPENROUTER_API_KEY`. The full list of active models and token prices is pulled from `GET https://openrouter.ai/api/v1/models` through `GET /api/agent/models`, sorted from newest to oldest, with a 30-minute in-memory cache (can be forced fresh with `?refresh=1`). If OpenRouter cannot be reached, the server uses the last live catalog kept in cache; if there is no cache at all, a local fallback list is used (`FALLBACK_OPENROUTER_MODELS`, containing current models). Models with negative/variable pricing are flagged `pricingUnknown` and are never auto-selected by presets.

In the **Primary model** and **Fallback** dropdowns (the `ModelSelect.svelte` component), users can search models by name, provider or ID; each item shows the prompt/completion price per 1M tokens and the context length. The `economy`, `balanced` and `pro` presets are built dynamically from the available catalog by `buildRoutingPreset(preset, models)`: the preferred model is used first, then automatically replaced based on price (economy/balanced) or novelty (pro) when the preferred ID is no longer in the catalog.

> **Naming note:** the current code and stored state still use the preset keys `hemat`, `seimbang` and `kustom`. They are renamed to `economy`, `balanced` and `custom` by the English migration task (`ENG-6` in [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md)), with a read migration for existing state.

### Example `ModelRoutingConfig` (10 AI modules)

> The example below reflects the `balanced` preset with the current catalog; the actual values are recomputed from the live catalog when a preset is applied or the catalog loads.

```json
{
  "provider": "openrouter",
  "modules": {
    "opportunity_scanner": { "model": "google/gemini-helium", "fallback": "deepseek/deepseek-v4.1-flash-1214", "temperature": 0.25, "maxTokens": 1100 },
    "smart_money": { "model": "google/gemini-helium", "fallback": "deepseek/deepseek-v4.1-flash-1214", "temperature": 0.25, "maxTokens": 900 },
    "wallet_profiler": { "model": "google/gemini-helium", "fallback": "deepseek/deepseek-v4.1-flash-1214", "temperature": 0.2, "maxTokens": 900 },
    "pnl_auditor": { "model": "google/gemini-helium", "fallback": "deepseek/deepseek-v4.1-flash-1214", "temperature": 0.2, "maxTokens": 900 },
    "token_risk": { "model": "anthropic/claude-sonnet-5.6", "fallback": "google/gemini-helium", "temperature": 0.1, "maxTokens": 1000 },
    "technical_analyst": { "model": "google/gemini-helium", "fallback": "deepseek/deepseek-v4.1-flash-1214", "temperature": 0.2, "maxTokens": 1200 },
    "debate_bull": { "model": "google/gemini-helium", "fallback": "deepseek/deepseek-v4.1-flash-1214", "temperature": 0.5, "maxTokens": 800 },
    "debate_bear": { "model": "google/gemini-helium", "fallback": "deepseek/deepseek-v4.1-flash-1214", "temperature": 0.4, "maxTokens": 800 },
    "trading_chair": { "model": "anthropic/claude-sonnet-5.6", "fallback": "google/gemini-helium", "temperature": 0.15, "maxTokens": 1400 },
    "weekly_retrospective": { "model": "anthropic/claude-sonnet-5.6", "fallback": "google/gemini-helium", "temperature": 0.15, "maxTokens": 2000 }
  },
  "automation": {
    "dailyScanEnabled": true,
    "discoveryIntensity": "medium",
    "scanIntervalMinutes": 60,
    "minOpportunityScore": 72,
    "autoDebateScanner": true,
    "autoTradeWhaleSignals": false,
    "minWhaleTxUsd": 5000,
    "whaleScraperEnabled": true,
    "executionMode": "semi-auto",
    "weeklyReviewEnabled": true,
    "weeklyReviewDay": "Sunday",
    "weeklyReviewHourWib": 21,
    "weeklyApplyMode": "review-and-approve"
  },
  "budget": {
    "maxCostPerRunUsd": 0.15,
    "maxDailyCostUsd": 2.0
  }
}
```

> **Naming note:** `weeklyReviewDay` currently stores Indonesian day names (`Minggu`, `Senin`, …). The server already accepts both English and Indonesian day names; the English migration task switches the stored values to `Sunday`…`Saturday`.

> **Quick presets in the UI:** **Economy (fast/low cost)**, **Balanced**, **Maximum reasoning (Pro)**, or **Custom per module**. *(A strong reasoning model is recommended specifically for `trading_chair`, `token_risk`, and `weekly_retrospective`.)*

---

## 6. Agentic Auto-Trader Execution Guardrails

Before execution is allowed, a deterministic (non-LLM) engine must validate:

1. **`minConfidence`:** minimum `trading_chair` confidence score (default `70/100`).
2. **`maxPositionPct`:** maximum order size as a share of total equity (default `10%`).
3. **`maxConcurrentPositions`:** maximum number of simultaneously open positions (default `5` tokens).
4. **`maxDailyLossPct`:** automatic *kill switch* when the daily loss exceeds the limit (default `5%`).
5. **`riskVeto`:** if `token_risk` detects critical risk (an active `mintAuthority` on a new token or liquidity `< $100K`), the automatic buy is blocked.
6. **`whaleAntiChase`:** for whale signals, block the buy when the price has already risen `> maxChasePct` (default `8%`) above the whale's entry price.
7. **`dedup & cooldownSeconds`:** prevent duplicate execution from stacked scanner/whale signals on the same token.
8. **`maxSlippagePct`:** hard cap on slippage tolerance (default `1.0%`).
9. **`playbookBounds`:** revisions from `weekly_retrospective` may only change playbook notes and shift soft parameters within safe bounds (they cannot disable the hard guardrails above).
10. **Full audit trail:** every decision stores the trigger, the active playbook version, the debate transcript, the OpenRouter models used, the estimated token cost, and the transaction ID.

---

## 7. Internal API Contract (plan)

> **Protection & quota (v1.1.0):** every `/api/agent/*` endpoint requires a **Firebase Authentication** session that is signed in and approved by the **Master Admin** (Bearer ID token verified in `src/hooks.server.ts`), including `/api/agent/models`. AI actions (`scan-opportunities`, `analyze-wallet`, `debate-trade`, `weekly-review`) are subject to the user's daily quota (`dailyAiRuns`, `dailyAiCostUsd`; resets at 00:00 WIB): each action counts as 1 run + the estimated OpenRouter cost, and when exhausted the server answers `429` (`AI_RUN_LIMIT` / `AI_COST_LIMIT`). Users with status `pending`/`suspended` are rejected with `403`. See [AUTH_FIREBASE.md](AUTH_FIREBASE.md).

| Endpoint | Method | Function |
| --- | --- | --- |
| `/api/agent/models` | `GET` | Full OpenRouter model & token price catalog (30-minute cache; `?refresh=1` to force an update). |
| `/api/agent/scan-opportunities` | `POST` | Runs `opportunity_scanner` and returns the top 3–5 daily opportunity candidates. |
| `/api/agent/whale-scraper` | `GET` / `POST` | `GET` returns webhook availability; `POST` runs the Whale Scrapper (top 100 wallets + updates positions) and registers/updates the Helius webhook when the env is available. |
| `/api/agent/whale-signals` | `GET` / `POST` | `GET` fetches the user's webhook signal queue; `POST` acknowledges (`ackIds`). The server scheduler processes and acknowledges the inbox automatically without a browser. |
| `/api/cron/automation` | `GET` / `POST` (public + `CRON_SECRET`) | Triggers one server automation cycle for all approved users (or a specific `?uid=`). Optional when using an external cron; the internal scheduler is active by default. `POST` with a form body needs `Content-Type: application/json` to pass the SvelteKit CSRF protection. |
| `/api/agent/whale-analyze` | `POST` | Analyses a single whale trade signal with the `smart_money` module (called automatically after a webhook/simulation). |
| `/api/webhooks/whale` | `POST` (public + secret) | Receives wallet trade notifications from Helius, filters by active wallet and USD threshold, and stores the signal in the user's Firestore inbox. |
| `/api/agent/analyze-wallet` | `POST` | Runs `wallet_profiler` + `pnl_auditor` + optional `token_risk`. |
| `/api/agent/scan-token` | `POST` | Runs `token_risk` for a specific SPL mint address. |
| `/api/agent/debate-trade` | `POST` | Runs the full Round 1→3 pipeline (loading the latest active playbook) and returns the debate transcript + a guardrail-validated order proposal. |
| `/api/agent/weekly-review` | `POST` / `GET` | Runs or fetches the `weekly_retrospective` report history + playbook revision proposals. |
| `/api/agent/playbook` | `GET` / `POST` | Fetches the active playbook version, approves a weekly revision, or performs a **rollback** to a previous version. |

> **Implementation status (v1.6.0):** every endpoint above exists as a route except `/api/agent/scan-token` and `/api/agent/playbook`. Approving a weekly revision and rolling back the playbook are client-side actions (`approveWeeklyReview()` and `rollbackPlaybook()` in `agent/store.svelte.ts`) that update the synced agent state, and token-risk analysis runs inside the debate pipeline rather than through its own endpoint.

### Example `POST /api/agent/weekly-review` response

```json
{
  "reviewId": "rev-2026-w51",
  "period": { "from": "2026-12-15", "to": "2026-12-22" },
  "summary": {
    "totalTrades": 19,
    "winRatePct": 57.9,
    "realizedPnlUsd": 412.8,
    "bestSource": "whale-signal",
    "worstToken": "POPCAT",
    "llmCostUsd": 1.18
  },
  "agentCalibration": [
    { "module": "debate_bull", "note": "Too aggressive on memecoins when volume drops more than 20%." },
    { "module": "debate_bear", "note": "Accurately prevented 2 high-risk entries (estimated savings of -$190)." }
  ],
  "proposedPlaybookVersion": 2,
  "playbookUpdates": [
    { "targetModule": "opportunity_scanner", "rule": "Prioritize tokens with liquidity >= $500K and a healthy volume/liquidity ratio." },
    { "targetModule": "debate_bull", "rule": "Must lower confidence when a memecoin has already risen more than 12% in 4 hours." }
  ],
  "proposedParameterChanges": [
    { "key": "minConfidence", "from": 70, "to": 74, "reason": "Trades with confidence 70-73 this week recorded a 33% win rate." },
    { "key": "whaleAntiChasePct", "from": 8, "to": 6, "reason": "Entries more than 6% above the whale's average hit fast pullbacks." }
  ],
  "status": "pending_approval",
  "source": "live"
}
```

---

## 8. UI Integration in King Trade

1. **`AI Trading Room` page (`/agent`)** — currently one page with five tabs (English names below; the current UI still shows the Indonesian labels until the English migration ships):
   - **Tab 1 — Opportunities:** the daily **Top Opportunities** queue, the **Scan Now** button, the **Automatic Discovery Status** panel (open position slots, intensity & interval, countdown to the next scan, pause reasons such as full slots/quota/budget, last scan summary, last server action status), and the **Auto-Trader** toggle in the header.
   - **Tab 2 — Wallet Analysis:** public Solana address input, wallet profile, risk score, PnL audit, **combined with the Whale Scrapper & Smart Money tracker**: last/next scrape status, trade webhook status, the **Scrape Now** button (top 100 wallets / 3 days), a manual wallet form, the list of top wallets with updated positions, and the trade signal feed (webhook/simulation) with automatic analysis results and the **Verify with AI** button.
   - **Tab 3 — AI Discussion & Execution:** pick a token/signal, the mode (`Advisory` / `Semi-Auto` / `Auto-Paper`), the debate transcript room (Bull vs Bear vs Chair), the active playbook version, the guardrail checklist, and the execute button.
   - **Tab 4 — Weekly Retrospective & Playbook:** the **Run 7-Day Review** button, performance summary cards per signal source and per-agent calibration, the revision *diff* (`before → after`), the **Approve Revision** button, and the version history with the **Rollback** button.
   - **Tab 5 — Model Settings (OpenRouter) & Guardrails:** primary and fallback model selection for the **10 AI modules** via a searchable dropdown (name/provider/ID, with price & context), the **Refresh catalog** button, dynamic quick presets (`economy`/`balanced`/`pro`) that adapt to the current catalog, the Automatic Discovery toggle, **Opportunity Search Intensity** (`Low` 4 hours / `Medium` 1 hour / `High` 15 minutes / `Custom` 5–1440 minutes), `minOpportunityScore`, the automatic Whale Scrapper toggle, the **Automatic Weekly Retrospective** toggle + day/time (WIB), guardrails including **Max open positions** (`maxConcurrentPositions`, 1–50) and **Max position (%)**, whale thresholds, cost limits, and the *kill switch*. The whole agent configuration, whale watchlist, playbook and debate/review history sync to Cloud Firestore (`users/{uid}/appState/agent`) so it is identical on every device signed in to the same account. All automatic operations run on the server scheduler/cron, not in the browser.
2. **Shortcuts in the main terminal (plan; partly implemented in v1.6.0):**
   - **Check AI risk** button in `TokenHeader.svelte` — not implemented.
   - **Discuss in AI Trading Room** link in `TradePanel.svelte` — implemented as a link to `/agent` for the selected token (it does not start a debate by itself).
   - **Analyze connected wallet** button in `WalletModal.svelte` — not implemented.
   - **Auto-Trader on** indicator in `TopNav.svelte` — implemented as a green dot next to the AI Agent link while the Auto-Trader is enabled; it is not a kill switch (the Auto-Trader is switched on and off in the AI Trading Room).

---

## 9. Environment Configuration (`.env`)

Never commit `.env` to the repository:

```env
# OpenRouter (one API key for all 10 multi-agent modules)
OPENROUTER_API_KEY=sk-or-v1-your_openrouter_key
OPENROUTER_SITE_URL=http://localhost:5173
OPENROUTER_APP_NAME=King Trade

# On-chain Solana data sources & Whale Scrapper webhook (optional)
HELIUS_API_KEY=your_helius_api_key
SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=your_helius_api_key
# Public HTTPS app URL used for Helius webhook registration
PUBLIC_APP_URL=https://kingtrade.example.com
# Secret for verifying the public endpoint /api/webhooks/whale
WHALE_WEBHOOK_SECRET=generate_random_secret_min_32_chars

# Server automation (cron) — runs without a browser
# Secret for the GET/POST /api/cron/automation endpoint (Authorization: Bearer / x-cron-secret / ?secret=)
CRON_SECRET=generate_random_secret_min_32_chars
# Internal cron-like scheduler (active by default; set to false when using only an external cron)
AUTOMATION_SCHEDULER_ENABLED=true
# Internal scheduler tick interval in seconds (10-3600, default 60)
AUTOMATION_TICK_SECONDS=60
```

Without `OPENROUTER_API_KEY`, the whole flow — **Automatic Discovery**, **Whale Scrapper**, **Roundtable Debate**, **Weekly Retrospection & Playbook Revision**, **per-module model selection**, and **Auto-Paper Execution** — can still be exercised in **deterministic simulation mode** (`source: "simulated"`). Without `HELIUS_API_KEY` + `WHALE_WEBHOOK_SECRET` + `PUBLIC_APP_URL` (public HTTPS), the Whale Scrapper still finds and refreshes the top 100 wallet positions in simulation mode; when only `WHALE_WEBHOOK_SECRET` is set, `/api/webhooks/whale` can still receive manual webhooks from another provider, while automatic Helius webhook registration needs `HELIUS_API_KEY` and a public HTTPS URL. Every agent feature stays behind **Firebase Authentication** sign-in and **Master Admin** approval and obeys the user's daily AI quota (see [AUTH_FIREBASE.md](AUTH_FIREBASE.md)); the Firebase env (`PUBLIC_FIREBASE_*` + service-account credentials) is mandatory.
