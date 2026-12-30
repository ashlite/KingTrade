# Firebase Authentication, User Approval & AI Limits — King Trade

This document explains how to set up **Firebase Authentication** + **Cloud Firestore** for King Trade, how the **closed user approval flow** works, who the **Master Admin** is, and how the **per-user AI quota** is enforced.

> **Principle:** The browser only uses the Firebase Web SDK to sign in and send an ID token to the server. All access to user data and all AI usage accounting happens **on the server** through a service account (Firestore REST API). Firestore is never accessed directly from the browser; `firestore.rules` rejects every client read/write.

---

## 1. Architecture & Access Flow

```mermaid
flowchart TD
    A["User opens the app"] --> B{"Signed in with Firebase?"}
    B -- Not yet --> C["AuthScreen\nSign in / Register / Google / Reset password"]
    C --> D["POST /api/auth/session\n(Bearer ID token)"]
    B -- Already --> D
    D --> E{"Does meta/bootstrap exist?"}
    E -- Not yet --> F["First user = Master Admin\nrole admin, approved, no quota limit"]
    E -- Exists --> G{"Does users/{uid} exist?"}
    G -- Not yet --> H["Create profile\nstatus pending, default limits"]
    G -- Exists --> I["Read status, limits and usage"]
    F --> J["App unlocks\n(all pages and APIs)"]
    H --> K["Waiting for Approval screen\nstatus polled every 20 seconds"]
    I -- approved --> J
    I -- suspended --> L["Access Suspended screen"]
    J --> M["Master Admin opens /admin\napprove / suspend / set limits"]
```

Main building blocks:

| Part | Location | Role |
| --- | --- | --- |
| Firebase Web SDK | `src/lib/firebase/client.ts`, `src/lib/auth.svelte.ts` | Email/password sign-in, Google sign-in, password reset, session handling and ID token retrieval |
| Public env | `src/env.ts` (`$app/env/public`) | `PUBLIC_FIREBASE_*` read at runtime (no rebuild needed) |
| UI gate | `src/routes/+layout.svelte` | Renders AuthScreen / waiting / suspended / setup screens before any app content |
| API gate | `src/hooks.server.ts` | Protects every `/api/*` route except `/api/health`, `/api/auth/*`, `/api/cron/*` and `/api/webhooks/*` (those routes verify their own secret) |
| Token verification | `src/lib/server/firebase.ts` (`jose` + Google JWKS) | Verifies the Firebase ID token without `firebase-admin` |
| Firestore REST | `src/lib/server/firebase.ts`, `src/lib/server/state.ts` | Reads/writes `meta/bootstrap`, `users/{uid}` and the user state `users/{uid}/appState/{trading\|agent}` through the service account |
| Auth & quota logic | `src/lib/server/auth.ts` | Master Admin bootstrap, approval, limits, AI usage accounting |
| Admin panel | `src/routes/admin/+page.svelte`, `src/lib/components/AdminUserCard.svelte` | Approval, suspension, limit editing, statistics |

Because the gate lives in the root layout, **every page route added later inherits it automatically** (the planned `/terminal` route does not need its own auth code).

---

## 2. Setting Up the Firebase Project

Do this once per environment (development / production). You can use one Firebase project for both, or separate projects.

### 2.1 Create the project and a web app

1. Open the [Firebase Console](https://console.firebase.google.com) → **Add project** (or pick an existing project). Note the **Project ID**.
2. On the project page → **Add app** → choose **Web (`</>`)** → name it (e.g. `King Trade Web`) → **Register app**.
3. Copy the Firebase web config values: `apiKey`, `authDomain`, `projectId`, `appId`.

### 2.2 Enable Authentication

1. Menu **Build → Authentication → Get started**.
2. Tab **Sign-in method**:
   - **Email/Password** → **Enable** → Save (required).
   - **Google** → **Enable** → pick a support email → Save (optional; required for the **Continue with Google** button).
3. Tab **Settings → Authorized domains**: make sure `localhost` is listed (it is by default) and add your production domain (e.g. `trade.example.com`). Without this, Google sign-in fails with `auth/unauthorized-domain`.

### 2.3 Create Cloud Firestore and deploy the security rules

1. Menu **Build → Firestore Database → Create database** → choose **Production mode** → pick the closest region (e.g. `asia-southeast2` Jakarta) → Create.
2. Deploy `firestore.rules` from the repository root (it denies all direct client access):
   - **Console:** Firestore → **Rules** tab → paste the contents of `firestore.rules` → **Publish**.
   - **CLI:** `firebase deploy --only firestore:rules` (`firebase.json` is already in the repository).

### 2.4 Create a service account for the server

1. **Project settings (gear icon) → Service accounts** → **Generate new private key** → download the JSON file.
2. This file is **secret** — never commit it or send it to a browser. Its contents are used for the server env (section 3.2).

---

## 3. Environment Configuration

Copy `.env.example` to `.env` (`.env` is already Git-ignored) and fill in the variables below.

### 3.1 Public variables (Firebase Web SDK)

| Variable | Example | Source |
| --- | --- | --- |
| `PUBLIC_FIREBASE_API_KEY` | `AIzaSy...` | Web app config → `apiKey` |
| `PUBLIC_FIREBASE_AUTH_DOMAIN` | `king-trade-xxxx.firebaseapp.com` | Web app config → `authDomain` |
| `PUBLIC_FIREBASE_PROJECT_ID` | `king-trade-xxxx` | Web app config → `projectId` |
| `PUBLIC_FIREBASE_APP_ID` | `1:1234567890:web:abcdef123456` | Web app config → `appId` |

These public values are safe to expose in the browser and are **read at runtime** by `$app/env/public` — after editing `.env` you only need to restart the server (no rebuild).

### 3.2 Secret server variables (Firebase service account)

Pick **one** format:

| Format | Variables |
| --- | --- |
| **1. Single-line JSON (recommended)** | `FIREBASE_SERVICE_ACCOUNT_JSON` = the whole service account JSON on one line |
| **2. Base64** | `FIREBASE_SERVICE_ACCOUNT_BASE64` = base64 of the service account JSON file |
| **3. Split** | `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (+ optional `FIREBASE_PRIVATE_KEY_ID`) |

Example `.env`:

```env
# Public (Firebase Web App)
PUBLIC_FIREBASE_API_KEY=AIzaSyExampleApiKey
PUBLIC_FIREBASE_AUTH_DOMAIN=king-trade-xxxx.firebaseapp.com
PUBLIC_FIREBASE_PROJECT_ID=king-trade-xxxx
PUBLIC_FIREBASE_APP_ID=1:1234567890:web:abcdef123456

# Server secret — service account JSON on one line
FIREBASE_SERVICE_ACCOUNT_JSON={"type":"service_account","project_id":"king-trade-xxxx","private_key_id":"...","private_key":"-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n","client_email":"firebase-adminsdk-xxxx@king-trade-xxxx.iam.gserviceaccount.com","client_id":"..."}

# Optional: live AI agent & on-chain data
OPENROUTER_API_KEY=sk-or-v1-...
SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=...
```

Producing the single-line JSON / base64:

```powershell
# PowerShell — single-line JSON
Get-Content .\service-account.json -Raw | ConvertFrom-Json | ConvertTo-Json -Compress

# PowerShell — base64
[Convert]::ToBase64String([IO.File]::ReadAllBytes('.\service-account.json'))
```

```bash
# bash — single-line JSON
jq -c . service-account.json

# bash — base64
base64 -w0 service-account.json
```

> **Docker / Docker Compose:** `docker-compose.yml` already reads `.env` optionally (`env_file: .env`) and declares every variable from `.env.example` explicitly in its `environment` section using `${VAR:-default}` interpolation (`PUBLIC_FIREBASE_*`, `FIREBASE_SERVICE_ACCOUNT_JSON`, `FIREBASE_SERVICE_ACCOUNT_BASE64`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_PRIVATE_KEY_ID`, `OPENROUTER_*`, `HELIUS_API_KEY`, `SOLANA_RPC_URL`, `WHALE_WEBHOOK_SECRET`, `CRON_SECRET`, `AUTOMATION_*`, `HOST`, `PORT`). The Dockerfile does not copy `.env` into the image, so secrets only enter through runtime environment variables and it is enough to fill `.env` without editing `docker-compose.yml`. In production you can also inject values from your orchestrator's secret manager (variables already set on the host still take precedence in Compose interpolation).

If the env is incomplete, the app **shows no data** and instead renders the setup guide screen listing the missing variables.

---

## 4. Roles, Status and Limits

### 4.1 Master Admin (first user)

- The first user who successfully signs in (processed through `POST /api/auth/session`) automatically becomes the **Master Admin**.
- The bootstrap uses the `meta/bootstrap` document created with an `exists: false` precondition, so only **one** user can become Master Admin even if several people sign in at the same time.
- The Master Admin has `role: "admin"`, `isMaster: true`, `status: "approved"`, and **always bypasses** the AI quota limits.
- The Master Admin **cannot be suspended or have limits changed** through the API/panel (`403 MASTER_PROTECTED`) to prevent a lock-out.

> The current UI label is "Admin Master"; the English UI uses "Master Admin" (see the glossary in [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md)).

### 4.2 Subsequent users

- Everyone who registers afterwards is created with `role: "user"`, `status: "pending"`, and default limits:
  - `dailyAiRuns`: **20** AI actions per day
  - `dailyAiCostUsd`: **$0.50** estimated OpenRouter cost per day
- While `pending`, the user only sees the **Waiting for Master Admin Approval** screen; every `/api/*` route (except `/api/health`, `/api/auth/*`, and the secret-protected `/api/cron/*` and `/api/webhooks/*`) returns `403 ACCOUNT_PENDING`.
- After the Master Admin clicks **Approve Access** in `/admin`, the status becomes `approved`. The user's page re-checks the status automatically every 20 seconds (or via the **Check Status Now** button) and immediately unlocks the app.
- If the Master Admin clicks **Suspend**, the status becomes `suspended`; the user's next API request is rejected with `403 ACCOUNT_SUSPENDED` and the UI switches to the **Access Suspended** screen.

### 4.3 Firestore data layout

```text
meta/bootstrap                 → { adminUid, adminEmail, initializedAt }
users/{uid}                    → {
  uid, email, displayName, photoURL,
  role: "admin" | "user",
  isMaster: boolean,
  status: "pending" | "approved" | "suspended",
  limits: { dailyAiRuns: number, dailyAiCostUsd: number },
  usage:  { date: "YYYY-MM-DD", aiRuns: number, aiCostUsd: number },
  createdAt, updatedAt, lastLoginAt, approvedAt, approvedBy
}
users/{uid}/appState/trading  → { json: "<trading state>", updatedAt, schemaVersion }
users/{uid}/appState/agent    → { json: "<AI agent state>", updatedAt, schemaVersion }
users/{uid}/agentInbox/whaleWebhook → { signals: [...], updatedAt }
```

The `appState/trading` document stores the balance, positions, open orders, trade history, watchlist (favorites), active pair and timeframe; `appState/agent` stores model routing, presets, guardrails, automation settings (including discovery intensity and the Whale Scrapper), the top-100 whale watchlist with positions, whale signals and their analyses, the playbook, debates and weekly reviews, and the last scrape/webhook status. The whale webhook signal inbox is stored separately in `users/{uid}/agentInbox/whaleWebhook`. Only the server (service account) accesses these documents; the `/api/state/[section]` endpoint takes the UID from the ID token, so a user can never read or write another user's state. The client keeps a per-UID cache in `localStorage` (`king-trade-solana-v1:{uid}`, `king-trade-agent-v1:{uid}`, `king-trade-sync-meta-v1:{uid}`) and migrates legacy data once on first sign-in.

> **Planned change:** the `trading` state will move to a position-based schema (version 2) with a cash ledger — see [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md), section "Target data model". Approval, limits and the auth flow described here do not change.

### 4.4 AI limit enforcement

| Rule | Detail |
| --- | --- |
| Reset timezone | **WIB (UTC+7)** — the quota resets every day at **00:00 WIB** (`todayWib()`) |
| Covered actions | AI actions on `/api/agent/scan-opportunities`, `/api/agent/analyze-wallet`, `/api/agent/whale-analyze`, `/api/agent/debate-trade`, `/api/agent/weekly-review` |
| Accounting | Every action = **1 run** + the estimated OpenRouter cost (`estimatedCostUsd`; a debate sums all of its LLM calls). In simulation mode (no `OPENROUTER_API_KEY`) the cost is $0 but the run still counts. |
| Not AI actions | `/api/agent/models`, `/api/agent/whale-scraper`, `/api/agent/whale-signals`, `/api/markets`, `/api/prices`, `/api/candles`, `/api/state/*` do not consume quota |
| Check | Runs before the AI action starts; when exhausted → `429` with code `AI_RUN_LIMIT` or `AI_COST_LIMIT` and a message shown as a toast in the UI |
| Value bounds | `dailyAiRuns`: integer `0–100000`; `dailyAiCostUsd`: number `0–1000`. A value of `0` blocks the user's AI actions |
| Master Admin | Not limited (still counted in statistics) |

### 4.5 Where usage is shown in the app

- **Account menu in TopNav** (click the avatar/initials at the top right): name, email, role, progress of **AI actions today** and **AI cost today** against the limits, the **Admin Panel** link (Master Admin only) and the **Sign out** button.
- **`/agent` page**: **Daily AI Quota** badge next to the LLM cost today (for non-admin users).
- **`/admin` page**: totals for pending/active/suspended, total AI actions and estimated AI cost today, status filter, search by name/email/UID, user cards with usage progress, and the limit form plus the approve/suspend buttons.

---

## 5. Endpoints & Protection

| Endpoint | Access | Description |
| --- | --- | --- |
| `GET /api/health` | Public | Docker healthcheck (`{ ok: true }`) |
| `GET /api/auth/config` | Public | Server configuration status (`serverConfigured`, `projectId`) for the setup screen |
| `POST /api/auth/session` | Valid ID token | Bootstrap the Master Admin / create a `pending` profile / update `lastLoginAt`; returns the profile |
| `GET /api/auth/me` | Valid ID token | Polls approval status, limits and usage |
| `GET /api/admin/users` | Approved + `role: admin` | List of all users + statistics |
| `PATCH /api/admin/users/[uid]` | Approved + `role: admin` | Change `status` (`approved`/`suspended`) and/or `limits` |
| `GET /api/markets`, `GET /api/candles` | Approved | Solana token catalog from the Jupiter Token API v2 (60-second cache) and Binance/simulated candles; `GET /api/prices` (legacy CoinGecko) remains available |
| `GET /api/prices` | Approved | Legacy CoinGecko price endpoint for the 9 fallback tokens |
| `GET /api/state/[section]`, `PUT /api/state/[section]` | Approved (own state only) | Read/write the user's `trading` or `agent` state in Firestore `users/{uid}/appState/{section}` (max 800 KB) |
| `GET /api/agent/models` | Approved | OpenRouter model catalog |
| `POST /api/agent/scan-opportunities` | Approved + quota | AI action (1 run + cost) |
| `POST /api/agent/analyze-wallet` | Approved + quota | AI action (1 run + cost) |
| `GET/POST /api/agent/whale-scraper` | Approved | Scrape the top 100 wallets + update positions + register the Helius webhook (no AI quota) |
| `GET/POST /api/agent/whale-signals` | Approved | Fetch and acknowledge the user's whale webhook signal queue |
| `POST /api/agent/whale-analyze` | Approved + quota | AI action analysing a whale trade signal (1 run + cost) |
| `POST /api/webhooks/whale` | Public + `WHALE_WEBHOOK_SECRET` | Receive whale trade notifications from Helius and store them in the inbox of the matching `uid` |
| `POST /api/agent/debate-trade` | Approved + quota | AI action (1 run + the total cost of several LLM calls) |
| `POST /api/agent/weekly-review` | Approved + quota | AI action (1 run + cost) |
| `GET/POST /api/cron/automation` | Public + `CRON_SECRET` | Trigger one server automation cycle for all approved users (optionally `?uid=`) |

**Important error codes:**

| HTTP | `code` | Meaning |
| --- | --- | --- |
| 401 | `UNAUTHENTICATED` | No Bearer token |
| 401 | `INVALID_TOKEN` | Token invalid/expired — the client signs out automatically |
| 403 | `ACCOUNT_PENDING` | Account is waiting for Master Admin approval |
| 403 | `ACCOUNT_SUSPENDED` | Account is suspended |
| 403 | `FORBIDDEN` | Not a Master Admin (endpoint under `/api/admin/*`) |
| 403 | `MASTER_PROTECTED` | Attempt to change the Master Admin's status/limits |
| 429 | `AI_RUN_LIMIT` / `AI_COST_LIMIT` | Daily AI action quota / AI cost limit exhausted |
| 503 | `AUTH_NOT_CONFIGURED` | Server service-account env is incomplete |
| 503 | `FIREBASE_CONFIG_INVALID` / `FIREBASE_AUTH_FAILED` / `FIRESTORE_*` | Credential or connectivity problem with Google/Firestore |

> The pages `/`, `/agent` and `/admin` are rendered behind the client-side gate in the root layout; no sensitive data is server-rendered before the session is verified. All data and real actions go through the `/api/*` endpoints protected by `src/hooks.server.ts`.

> **Planned change:** the AI Trading Team ([AI_TEAM.md](AI_TEAM.md)) replaces the `/api/agent/*` endpoints above: `run`, decision `approve`/`reject`, position `watch` and `review`, `introspect` and `playbook` are added; the `scan-opportunities`, `debate-trade`, `analyze-wallet`, `whale-analyze` and `weekly-review` routes are removed; the whale tracker endpoints and the public whale webhook stay as an optional Hunter input. A token-resolution endpoint, `GET /api/tokens`, is added for tokens discovered by the team. The quota then counts **one action per agent call**. The authentication, approval and limit rules on this page do not change.

---

## 6. First-Time Setup & Admin Flow

```bash
# 1. Fill in .env (see .env.example)
# 2. Start the app
bun run dev -- --port 5173
#    or in production: docker compose up -d --build
```

1. Open the app → click **Register** (email + password of at least 6 characters) or **Continue with Google**.
2. The **first user** signs in directly as the **Master Admin** — the **Admin** link appears in TopNav.
3. Open the **Admin Panel** (`/admin`):
   - Click **Approve Access** for users in the *Pending* state.
   - Use **Suspend** / **Re-activate** to manage access.
   - Change **Max AI actions / day** and **Max AI cost / day (USD)**, then click **Save Limits**.
   - Use the status filter / search to find a user.
4. Share the app URL with other users; they register and wait for your approval.

> **Important:** because the first user automatically becomes the Master Admin, register your own admin account right after the first deployment, before sharing the app URL.

**Emergency manual override (Firebase Console):** if the wrong account became Master Admin, change it in Firestore:
- document `meta/bootstrap`: replace `adminUid` and `adminEmail` with the correct admin's UID/email;
- document `users/{newUid}`: set `role: "admin"`, `isMaster: true`, `status: "approved"`;
- document `users/{oldUid}`: set `role: "user"` and `isMaster: false` (or `status: "suspended"`);
- **restart the server** (the Master Admin UID and the Google OAuth token are cached in process memory).

---

## 7. Troubleshooting

| Symptom | Common cause | Fix |
| --- | --- | --- |
| **Firebase not configured** screen | `PUBLIC_FIREBASE_*` empty or server not restarted | Fill `.env`, restart the server (container), reload the page |
| `503 AUTH_NOT_CONFIGURED` | Server service-account env incomplete | Fill `FIREBASE_SERVICE_ACCOUNT_JSON` (or base64 / 3 split variables), restart |
| `503 FIREBASE_CONFIG_INVALID` | Service account JSON invalid / private key broken | Check the single-line format / `\n` escaping / base64; regenerate the key if needed |
| `503 FIREBASE_AUTH_FAILED` | Google rejected the service account (key revoked, server clock out of sync) | Generate a new key, sync the server clock (NTP) |
| `503 FIRESTORE_UNAVAILABLE` / `FIRESTORE_ERROR` | Firestore not created, API not enabled, or insufficient service-account permissions | Create Cloud Firestore; make sure the service account belongs to the same project and has access (Editor / Firebase Admin role) |
| Repeated `401 INVALID_TOKEN` | Server `FIREBASE_PROJECT_ID` differs from the web app's project | Use the same project ID; sign out and sign in again |
| Google sign-in fails with `auth/unauthorized-domain` | Domain not registered | Authentication → Settings → Authorized domains → add the domain |
| `auth/operation-not-allowed` | Provider not enabled | Authentication → Sign-in method → enable Email/Password and/or Google |
| Google popup blocked | Browser blocks popups | Allow popups for the app domain |
| `403 ACCOUNT_PENDING` | Account not yet approved | Master Admin clicks **Approve Access** in `/admin` |
| `403 ACCOUNT_SUSPENDED` | Account suspended | Master Admin clicks **Re-activate** |
| `403 MASTER_PROTECTED` | Trying to change the Master Admin account | Intentional for security; change manually in Firestore if needed (section 6) |
| `429 AI_RUN_LIMIT` / `AI_COST_LIMIT` | Daily AI action/cost quota exhausted | Raise the limit in `/admin` or wait for the 00:00 WIB reset |
| Password reset email not received | Email in spam / template not configured | Check spam; configure the template under Authentication → Templates → Password reset |

---

## 8. Security & Operational Notes

- **Never commit** `.env`, the service account JSON file, or `OPENROUTER_API_KEY`. If leaked, rotate the key immediately in the Firebase Console / OpenRouter.
- `firestore.rules` deliberately rejects **all** client access; do not relax it — the browser never needs direct Firestore access.
- `OPENROUTER_API_KEY` sits behind sign-in + approval + a per-user quota; users who are not approved cannot call the AI endpoints.
- **No multi-admin:** only the Master Admin (first user) can manage users. To transfer admin rights, use the manual procedure in section 6.
- **No account deletion** from the panel; delete accounts from Firebase Authentication in the Firebase Console (the `users/{uid}` document can also be deleted manually).
- The in-memory cache (Master Admin UID from `meta/bootstrap` and the Google OAuth token) is per server process; restart after manual Firestore changes.
- The **daily quota** is computed on the server in WIB (UTC+7).
- **Back up** Firestore regularly via the Google Cloud Console / `gcloud firestore export`.
- **Verify & build:** run `bun run check` and `bun run build` before a release; follow the commit & release flow in [GIT_WORKFLOW.md](GIT_WORKFLOW.md).
