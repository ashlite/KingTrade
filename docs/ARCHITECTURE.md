# Dokumentasi Arsitektur — King Trade

Dokumen ini menjelaskan struktur teknis, alur data, API internal, manajemen state, serta cara pengembangan dan deployment aplikasi **King Trade**.

---

## 1. Tech Stack

| Lapisan | Teknologi | Peran |
| --- | --- | --- |
| **Runtime & Package Manager** | Bun `>= 1.4` | Menjalankan server dev, build Vite (`bun --bun`), instalasi paket, dan server produksi. |
| **Framework** | SvelteKit 3 + Svelte 5 (Runes mode) | Routing halaman, server API endpoints, SSR/CSR, dan reaktivitas berbasis `$state`/`$derived`/`$effect`. |
| **Adapter** | `@sveltejs/adapter-bun` | Menghasilkan server HTTP produksi native Bun. |
| **Styling** | Tailwind CSS v4 (`@tailwindcss/vite`) | Tema dark terminal, layout responsif, animasi flash harga. |
| **Grafik** | `lightweight-charts` v5 | Chart candlestick, volume histogram, overlay MA(7/25), crosshair OHLCV. |
| **Autentikasi (client)** | `firebase` (Firebase Web SDK — Auth) | Login email/kata sandi, Google, reset kata sandi, persistensi sesi, dan pengambilan ID token di browser. |
| **Verifikasi token (server)** | `jose` + JWKS publik Google | Verifikasi ID token Firebase Auth di server tanpa `firebase-admin`. |
| **Database pengguna** | Cloud Firestore (REST API + service account) | Menyimpan `meta/bootstrap` (Admin Master), `users/{uid}` (profil, approval, limit, pemakaian AI), dan `users/{uid}/appState/{trading\|agent}` (state trading & AI agent untuk sinkronisasi lintas perangkat). |
| **Ikon** | `@lucide/svelte` | Ikon UI terminal. |
| **Bahasa** | TypeScript 6 (`strict: true`) | Type-safety penuh dan pemeriksaan dengan `svelte-check`. |

---

## 2. Struktur Direktori

```text
d:\WEB\King Trade\
├── .githooks/
│   └── commit-msg                  # Hook validasi Conventional Commits
├── .gitmessage                     # Template pesan commit (git commit tanpa -m)
├── CHANGELOG.md                    # Riwayat rilis (dibuat dari src/lib/changelog.json)
├── firebase.json                   # Konfigurasi deploy Firestore rules (firebase CLI)
├── firestore.rules                 # Tolak seluruh akses Firestore langsung dari klien
├── docs/
│   ├── PRD.md                      # Dokumen kebutuhan produk & roadmap
│   ├── ARCHITECTURE.md             # Dokumentasi arsitektur & teknis
│   ├── AI_AGENT.md                 # Desain Agentic Auto-Trader (10 modul OpenRouter)
│   ├── AUTH_FIREBASE.md            # Panduan setup Firebase Auth, Firestore, approval & limit
│   └── GIT_WORKFLOW.md             # Konvensi commit, branching, SemVer, rilis & tag
├── scripts/
│   ├── automation-tick.ts          # Jalankan satu siklus otomasi server dari CLI (crontab host)
│   └── release.ts                  # Otomasi rilis: bump versi, changelog, commit, tag
├── src/
│   ├── app.d.ts                    # Tipe App.Locals (auth) & namespace App
│   ├── app.html                    # Shell HTML gelap + font Inter & JetBrains Mono
│   ├── env.ts                      # Definisi env publik (defineEnvVars) → $app/env/public
│   ├── hooks.server.ts             # Gerbang API: verifikasi ID token + status approved
│   ├── routes/
│   │   ├── layout.css              # Token Tailwind v4, scrollbar, utilitas flash
│   │   ├── +layout.svelte          # Root layout: gerbang auth, toast global, modal changelog
│   │   ├── +page.svelte            # Grid utama terminal + drawer mobile
│   │   ├── agent/+page.svelte      # Halaman AI Trading Room (/agent)
│   │   ├── admin/+page.svelte      # Panel Admin Master (/admin)
│   │   └── api/
│   │       ├── health/+server.ts   # Healthcheck publik (Docker)
│   │       ├── auth/               # config, session (bootstrap), me (polling profil)
│   │       ├── admin/users/        # GET daftar pengguna, PATCH [uid] status & limit
│   │       ├── state/[section]/    # GET/PUT state trading/agent pengguna di Firestore
│   │       ├── markets/+server.ts  # Katalog koin Solana (Jupiter Token API v2, cache 60s)
│   │       ├── prices/+server.ts   # Legacy: proxy harga CoinGecko 9 token fallback (cache 20s)
│   │       ├── candles/+server.ts  # Proxy kline Binance legacy / candle simulasi token lain
│   │       ├── agent/              # Endpoint model, scan, wallet, whale-scraper, whale-signals, whale-analyze, debate, weekly review
│   │       ├── cron/automation/    # Endpoint cron eksternal (verifikasi CRON_SECRET) untuk memicu siklus otomasi server
│   │       └── webhooks/whale/     # Endpoint publik webhook Helius (verifikasi secret) untuk notifikasi trading wallet
│   └── lib/
│       ├── types.ts                # Definisi tipe TypeScript domain trading
│       ├── tokens.ts               # 9 token legacy (fallback + metadata Binance/CoinGecko)
│       ├── market.ts               # Formatter angka, SMA, order book & candle generator
│       ├── store.svelte.ts         # State engine reaktif (Svelte 5 runes + cloud sync + cache lokal)
│       ├── cloudState.svelte.ts    # CloudStateSync: anti-debounce push, pull remote, status sinkron
│       ├── api.ts                  # apiFetch (Bearer ID token) + readApiError
│       ├── auth.svelte.ts          # AuthStore: sesi Firebase, status approval, aksi login
│       ├── auth/types.ts           # Tipe UserProfile, limit, usage, AuthContext, todayWib
│       ├── firebase/client.ts      # Inisialisasi Firebase Web SDK (lazy, browser-only)
│       ├── changelog.json          # Sumber data versi & changelog (UI + CHANGELOG.md)
│       ├── changelog.ts            # Tipe changelog, metadata kategori, APP_VERSION
│       ├── changelog.svelte.ts     # State global modal Versi & Changelog
│       ├── agent/                  # defaults.ts, store.svelte.ts, types.ts (agen AI)
│       ├── server/
│       │   ├── openrouter.ts       # Klien OpenRouter + katalog model + hasOpenRouterKey
│       │   ├── markets.ts          # Katalog koin Solana dari Jupiter Token API v2 (cache 60s)
│       │   ├── agentTasks.ts       # Logika tugas AI (scan, whale-analyze, debate, weekly review) dipakai route & cron
│       │   ├── automation.ts       # Engine otomasi server: limit order, Whale Scrapper, inbox webhook, discovery, weekly review
│       │   ├── automationScheduler.ts # Scheduler internal ala cron (init hook) + status
│       │   ├── state.ts            # Baca/tulis state pengguna di Firestore (maks. 800 KB)
│       │   ├── firebase.ts         # Verifikasi ID token (jose) + Firestore REST (service account)
│       │   └── auth.ts             # Bootstrap Admin Master, approval, kuota AI, admin user ops
│       └── components/
│           ├── TopNav.svelte       # Navigasi atas + badge versi + menu akun/kuota
│           ├── AuthScreen.svelte   # Layar masuk/daftar/Google/reset kata sandi
│           ├── AccessStatusScreen.svelte  # Layar menunggu persetujuan / ditangguhkan
│           ├── FirebaseSetupScreen.svelte # Layar panduan setup Firebase / error auth
│           ├── AdminUserCard.svelte       # Kartu pengguna di Panel Admin
│           ├── ChangelogModal.svelte      # Modal Versi & Changelog
│           ├── TokenList.svelte
│           ├── TokenHeader.svelte
│           ├── TradingChart.svelte
│           ├── OrderBookAndTrades.svelte
│           ├── TradePanel.svelte
│           ├── PortfolioDock.svelte
│           └── WalletModal.svelte
├── package.json                    # Script dev/build/check/release + deps firebase, jose
├── tsconfig.json
└── vite.config.ts
```

> **Catatan Konvensi Impor:** Proyek menggunakan subpath imports `#lib/*` dari `package.json`. Semua impor modul TypeScript/Svelte di `#lib` menggunakan ekstensi eksplisit (contoh: `#lib/store.svelte.ts`, `#lib/market.ts`) agar kompatibel penuh dengan SvelteKit 3, TypeScript 6, dan Bun.

---

## 3. Arsitektur Alur Data

```mermaid
flowchart LR
    U["Browser / UI"] -- "1. Login" --> FA["Firebase Auth Web SDK"]
    FA -- "2. Bearer ID token" --> HK["hooks.server.ts\nverifikasi token + status approved"]
    HK --> M["GET /api/markets (Cache 60s)"]
    HK --> C["GET /api/candles (Cache 25s)"]
    HK --> AG["/api/agent/*\n(cek kuota AI harian)"]
    JP["Jupiter Token API v2"] --> M
    BN["Binance Klines API"] --> C
    M --> S["TradingStore + AgentStore (store.svelte.ts)"]
    S <--> LS["localStorage cache per-uid\n(king-trade-*-v1:{uid})"]
    S <--> SY["CloudStateSync\n/api/state/{trading,agent}"]
    SY --> FS["Cloud Firestore\n(meta/bootstrap, users/{uid},\nappState/{trading,agent})"]
    S --> UI["Komponen UI (TopNav, TokenList, TradePanel, PortfolioDock)"]
    C --> CH["TradingChart (rawCandles + lightweight-charts)"]
    S -- "micro-tick 2s (untrack)" --> CH
    S --> OB["OrderBookAndTrades"]
    HK -. "profil, status, limit, usage" .-> FS
    FS -. "REST + service account" .-> HK
```

### Detail Endpoint Internal

#### `GET /api/markets` (dan `?refresh=1`)
- **Sumber utama:** Jupiter Token API v2 `https://lite-api.jup.ag/tokens/v2/tag?query=verified` (±3.800 token verified; difilter menjadi ±1.500+ koin kripto unik berharga).
- **Filter & normalisasi (`src/lib/server/markets.ts`):**
  - Token saham/RWA tokenized (tag `stocks`, `xstocks`, `equities`, `rwa`, `prestocks`, `commodities`, `ondo`) dikecualikan.
  - Token tanpa harga (`usdPrice <= 0`) / tanpa simbol dilewati; simbol dinormalisasi uppercase; duplikat simbol diambil market cap/volume terbesar.
  - 9 token legacy (`INITIAL_TOKENS`) dipetakan berdasarkan mint agar simbol (`WIF`, `BONK`, dll.), kategori, warna, `binanceSymbol`, dan `coingeckoId` tetap kompatibel dengan state trading/favorit lama.
  - Kategori dari tag Jupiter: `stable` → `Stable`, `meme` → `Meme`, `defi`/`lst` → `DeFi`, `major` → `L1`, sisanya `Lainnya` (PYTH legacy tetap `Oracle`).
  - `high24h`/`low24h` diperkirakan dari harga & perubahan 24 jam karena Jupiter tidak menyediakan high/low 24j.
- **Urutan:** market cap menurun, lalu volume 24 jam menurun.
- **Caching:** in-memory **60 detik** (`?refresh=1` memaksa ambil ulang); jika gagal, server memakai cache live terakhir (`stale: true`), lalu fallback 9 token legacy (`source: "fallback"`).
- **Timeout:** 12 detik.
- **Respons:** `{ timestamp, fetchedAt, source, cached, stale, tokens: SolanaToken[] }` dengan field `symbol`, `name`, `mint`, `category`, `accent`, `decimals`, `price`, `change24h`, `high24h`, `low24h`, `volume24h`, `liquidity`, `marketCap`, `lastDirection`.
- **Legacy:** `GET /api/prices` (CoinGecko, cache 20 detik) tetap ada untuk kompatibilitas 9 token fallback namun tidak lagi dipakai terminal.

#### `GET /api/candles?symbol=SOL&tf=15m&price=57.69`
- **Sumber utama:** Binance `api/v3/klines` (160 candle terakhir) hanya untuk 9 token legacy yang memiliki `binanceSymbol`.
- **Token lain:** seluruh koin lain memakai candle simulasi deterministik yang di-anchor ke `price` live token tersebut (tidak lagi meminjam candle SOL).
- **Timeframe yang didukung:** `1m`, `5m`, `15m`, `1h`, `4h`, `1d`.
- **Caching:** in-memory cache per `${symbol}:${tf}` selama **25 detik**.
- **Deteksi Drift Harga:** Jika sumber cache adalah `simulated` dan harga penutupan terakhir berbeda `> 5%` dari parameter `price`, server otomatis menghasilkan ulang rangkaian candle agar selaras dengan harga live terbaru.
- **Fallback:** Fungsi `generateCandles()` di `src/lib/market.ts` membentuk 160 candle deterministik dengan seed dari simbol token yang berakhir tepat pada `targetPrice`.

> **Proteksi:** Seluruh endpoint `/api/*` mewajibkan Bearer ID token Firebase pengguna berstatus `approved` melalui `src/hooks.server.ts`, kecuali endpoint publik yang memverifikasi rahasia sendiri: `/api/health`, `/api/auth/*`, `/api/webhooks/*` (`WHALE_WEBHOOK_SECRET`), dan `/api/cron/*` (`CRON_SECRET`). Rincian endpoint auth, admin, dan kuota AI ada di bagian 11.

#### Otomasi Server (`src/lib/server/automation.ts` + `automationScheduler.ts`)

Seluruh otomasi dijalankan **di server** tanpa memerlukan browser terbuka:

1. **Pemicu:** hook `init` di `src/hooks.server.ts` memanggil `startAutomationScheduler()` saat proses server start (tick default 60 detik, `AUTOMATION_TICK_SECONDS`; bisa dimatikan dengan `AUTOMATION_SCHEDULER_ENABLED=false`). Pemicu eksternal tersedia lewat `GET/POST /api/cron/automation` (wajib `CRON_SECRET`) atau CLI `bun run automation:tick` untuk crontab host.
2. **Siklus (`runAutomationCycle`):** membaca daftar pengguna approved (`listAllUsers`), lalu untuk tiap pengguna membaca `appState/agent` & `appState/trading` dari Firestore. Satu siklus hanya boleh berjalan sekaligus (single-flight).
3. **Yang dijalankan:** (a) cek & isi order limit paper, (b) Whale Scrapper tiap 3 hari + sinkronisasi webhook Helius, (c) proses inbox `agentInbox/whaleWebhook` → analisa `smart_money` → opsional debat/auto-paper, (d) auto-discovery saat Auto-Trader ON + auto-debate/auto-paper sesuai guardrails/kuota/budget, (e) introspeksi mingguan terjadwal sesuai hari/jam WIB.
4. **Kuota & biaya:** tugas AI memakai `runOpportunityScanTask`, `runWhaleAnalyzeTask`, `runDebateTradeTask`, `runWeeklyReviewTask` di `src/lib/server/agentTasks.ts` — fungsi yang sama dengan endpoint `/api/agent/*` — sehingga `checkAiQuota` dan `recordAiUsage` tetap berlaku. Bila kuota habis, `discoveryPausedUntil` diset ke 00:00 WIB berikutnya.
5. **Persistensi:** hasil ditulis ke `users/{uid}/appState/{agent,trading}` via `saveUserState` (termasuk `lastDiscoveryAt`, `nextDiscoveryAt`, `discoveryPausedUntil`, `lastWeeklyReviewAt`, `nextWeeklyReviewAt`, `serverAutomation`). Klien menariknya lewat `CloudStateSync` (polling 60 detik/fokus) dan hanya menjalankan aksi manual; timer 1 detik di browser hanya memperbarui hitung mundur UI.

---

## 4. Manajemen State (`src/lib/store.svelte.ts`)

`TradingStore` menggunakan Svelte 5 runes (`$state` dan `$derived`):
- **Siklus Update Harga:**
  - `syncPricesFromApi(force?)` mengambil `GET /api/markets` saat inisialisasi dan setiap **60 detik** (tombol refresh TopNav memanggil dengan `force=true` / `?refresh=1`), lalu mengganti `tokens` dengan katalog terbaru dan mempertahankan arah harga (`prevPrice`, `lastDirection`). Lookup token memakai derived map `tokenBySymbol`.
  - `applyMicroTicks()` berjalan setiap **2 detik** hanya untuk token relevan (token terpilih, holdings, order terbuka, dan 40 market cap teratas) agar daftar ±1.500 token tetap ringan; sparkline sudah dihapus.
  - Harga live dari Jupiter langsung menggantikan baseline token legacy saat fetch pertama berhasil (`high24h`/`low24h` berasal dari server).
- **Eksekusi Order & Limit Auto-Fill:**
  - `executeMarketOrder()`: menghitung slippage simulasi, biaya router (`0.1%`), biaya prioritas dalam SOL→USDC, memperbarui saldo & `avgEntry`, lalu mencatat ke `trades`.
  - `placeLimitOrder()`: mengunci dana (USDC untuk beli / token untuk jual) dan menambahkan order ke `openOrders`.
  - `checkLimitOrders()`: dipanggil tiap sinkronisasi/tick dan otomatis mengeksekusi order ketika harga melewati `triggerPrice`.
- **Persistensi & Sinkronisasi Cloud:**
  - `CloudStateSync` (`src/lib/cloudState.svelte.ts`) menyinkronkan state per pengguna ke `GET/PUT /api/state/trading` dan `GET/PUT /api/state/agent` (Firestore `users/{uid}/appState/{section}`).
  - Cache lokal per-uid: `king-trade-solana-v1:{uid}`, `king-trade-agent-v1:{uid}`, `king-trade-sync-meta-v1:{uid}` (berisi `updatedAt` & `dirty`). Kunci global versi lama dimigrasikan sekali lalu dihapus.
  - Sinkron awal: jika cloud ada dan lokal tidak `dirty`/lebih baru → state cloud diterapkan; jika cloud kosong atau lokal `dirty`/lebih baru → state lokal di-push. Perubahan lokal di-debounce **600 ms** lalu di-PUT; perubahan dari perangkat lain ditarik saat fokus, online, atau polling **60 detik**. Kegagalan push mempertahankan flag `dirty` dan retry otomatis 15 detik.
  - Status sinkron (`cloudSyncInfo`: syncing/saving/synced/error + `lastSyncedAt`) ditampilkan di menu akun TopNav beserta tombol sinkron manual.
  - Riwayat trading dibatasi 100 entri, debate 40, playbook 20, review mingguan 12; ukuran state per section dibatasi 800 KB di server.

---

## 5. Catatan Penting Reaktivitas Svelte 5

Pada `TradingChart.svelte`:
- Buffer candle disimpan di array biasa non-reaktif (`let rawCandles: CandlePoint[] = []`), bukan `$state`, untuk menghindari overhead proxy pada 160+ objek dan mencegah error `effect_update_depth_exceeded`.
- Hanya `latestCandle` dan `hoverCandle` yang bersifat reaktif untuk tampilan readout OHLCV.
- Pemanggilan `loadCandles()`, `updateMASeries()`, dan update `candleSeries.update()` di dalam `$effect` dibungkus dengan `untrack()` agar tidak menciptakan siklus dependensi reaktif.

---

## 6. Perintah Pengembangan & Build

Semua perintah dijalankan menggunakan **Bun** di folder `d:\WEB\King Trade`:

```bash
# Instalasi dependensi
bun install

# Menjalankan server development (default http://localhost:5173)
bun run dev -- --port 5173

# Pemeriksaan tipe TypeScript & diagnostik Svelte
bun run check

# Build produksi (menggunakan @sveltejs/adapter-bun)
bun run build

# Pratinjau hasil build produksi
bun run preview

# Rilis versi baru (bump versi, regenerate CHANGELOG.md, commit rilis + annotated tag)
bun run release patch   # atau: minor | major | versi eksplisit (mis. 1.2.0)
bun run release minor --dry-run   # simulasi tanpa mengubah file/Git
```

> **Catatan Adapter Bun:** Skrip `dev`, `build`, dan `preview` di `package.json` dikonfigurasi dengan `bun --bun vite ...` karena `@sveltejs/adapter-bun` mengharuskan build berjalan di atas runtime Bun.

---

## 7. Deployment dengan Docker (Server Mandiri)

Repository dilengkapi [Dockerfile](../Dockerfile) (multi-stage build berbasis `oven/bun:1.4-alpine` dengan user non-root `bun` dan healthcheck publik `/api/health`), [docker-compose.yml](../docker-compose.yml), [.dockerignore](../.dockerignore), dan [.env.example](../.env.example).

```bash
# Salin konfigurasi environment — WAJIB isi Firebase (publik + service account),
# opsional OPENROUTER_API_KEY & SOLANA_RPC_URL. Lihat docs/AUTH_FIREBASE.md.
cp .env.example .env

# Build & jalankan container produksi
docker compose up -d --build

# Cek status & log
docker compose ps
docker compose logs -f king-trade
```

Aplikasi akan tersedia di `http://<SERVER_IP>:3000` (atau dibalik reverse proxy seperti Caddy/Nginx untuk HTTPS). `docker-compose.yml` meneruskan isi `.env` sebagai environment runtime (`env_file`, opsional) dan mendeklarasikan seluruh variabel `.env.example` di bagian `environment` dengan interpolasi `${VAR:-default}` (`HOST`, `PORT`, `PUBLIC_APP_URL`, `PUBLIC_FIREBASE_*`, kredensial service account Firebase, `OPENROUTER_*`, `HELIUS_API_KEY`, `SOLANA_RPC_URL`, `WHALE_WEBHOOK_SECRET`, `CRON_SECRET`, `AUTOMATION_SCHEDULER_ENABLED`, `AUTOMATION_TICK_SECONDS`). Dengan begitu `PUBLIC_FIREBASE_*` dan rahasia server tidak perlu di-bake ke dalam image; perubahan `.env` cukup diikuti restart container.

### Cron Eksternal (opsional)

Scheduler internal sudah menjalankan otomasi tiap tick tanpa konfigurasi tambahan. Bila ingin dikendalikan cron job eksternal (crontab server, Coolify Scheduled Task, dsb.), isi `CRON_SECRET` lalu panggil:

```bash
* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" \
  https://domain-anda.example/api/cron/automation >> /var/log/king-trade-cron.log 2>&1
```

Tambahkan `?uid=<firebase-uid>` untuk memproses satu akun saja. Endpoint menerima `GET` maupun `POST` (untuk `POST` dengan body form, sertakan `Content-Type: application/json` agar lolos proteksi CSRF SvelteKit), dan verifikasi `Authorization: Bearer <secret>`, header `x-cron-secret`, atau query `?secret=`. Bila hanya memakai cron eksternal, set `AUTOMATION_SCHEDULER_ENABLED=false`. Alternatif tanpa HTTP di host Bun: `* * * * * cd /path/king-trade && bun run automation:tick`.

---

## 8. Persistensi Data: Cloud Firestore (Sumber Utama) + Cache localStorage per-UID

- **Cloud Firestore (server-side via service account):** sumber data utama lintas perangkat.
  - `meta/bootstrap` (Admin Master pertama).
  - `users/{uid}` (identitas, role, status approval, limit kuota AI, pemakaian AI harian, waktu login/persetujuan).
  - `users/{uid}/appState/trading` & `users/{uid}/appState/agent`: field `json` (state terserialisasi), `updatedAt` (server ms), `schemaVersion`. Hanya diakses server via REST API; `firestore.rules` menolak seluruh akses langsung browser.
- **Endpoint `/api/state/[section]`:** `GET` mengembalikan `{ section, exists, data, updatedAt }`; `PUT` menerima `{ data: object }`, menyimpan JSON (maks. 800 KB) dan mengembalikan `{ ok, section, updatedAt }`. UID diambil dari `locals.auth` (Bearer ID token) sehingga setiap pengguna hanya bisa mengakses state miliknya; section divalidasi hanya `trading` atau `agent`.
- **State yang disinkronkan:**
  - `trading`: saldo USDC, holdings, open orders, riwayat trade, favorit, pair aktif, timeframe.
  - `agent`: routing model/preset/kustom, automation (termasuk intensitas discovery, Whale Scrapper, jadwal review mingguan), guardrails, whale watchlist top 100 beserta posisi, whale signals (+ analisa), opportunities, debate runs, playbook & versi aktif, weekly reviews, status scrape/webhook terakhir, jadwal discovery (`lastDiscoveryAt`, `nextDiscoveryAt`, `discoveryPausedUntil`), jadwal review (`lastWeeklyReviewAt`, `nextWeeklyReviewAt`), dan status aksi server (`serverAutomation`). State ini juga ditulis oleh scheduler/cron server, lalu ditarik klien via `CloudStateSync`.
- **`localStorage` (cache offline per-uid):** `king-trade-solana-v1:{uid}`, `king-trade-agent-v1:{uid}`, `king-trade-sync-meta-v1:{uid}`. Data lama (`king-trade-solana-v1` / `king-trade-agent-v1` tanpa uid) dimigrasikan sekali saat login pertama lalu dihapus dari kunci global, dan otomatis di-seed ke Firestore bila cloud masih kosong.
- **Resolusi konflik:** last-write-wins terkontrol — perubahan lokal menandai `dirty=true` dan di-push setelah debounce; saat load, state lokal `dirty`/lebih baru menang dan di-push, selain itu state cloud diterapkan. Perubahan lain ditarik saat fokus/online/polling 60 detik.

---

## 9. Pengujian & Verifikasi Dasar

Checklist sebelum merilis perubahan baru:
1. Jalankan `bun run check` — pastikan `0 errors` dan `0 warnings`.
2. Jalankan `bun run build` — pastikan SSR, client bundle, dan `@sveltejs/adapter-bun` selesai tanpa error.
3. Buka aplikasi di browser dan verifikasi:
   - Tanpa login: `/api/markets`, `/api/prices`, `/api/candles`, `/api/agent/models`, & `/api/state/trading` mengembalikan `401 UNAUTHENTICATED`; `/api/health` & `/api/auth/config` mengembalikan `200`.
   - Jika env Firebase belum lengkap: tampil layar panduan setup, bukan konten aplikasi.
   - Login pengguna pertama → otomatis menjadi Admin Master dan dapat membuka `/admin`; pengguna kedua → layar menunggu persetujuan; setelah disetujui → aplikasi terbuka.
   - Badge kuota AI di menu akun & `/agent` bertambah setelah aksi AI; limit yang habis menghasilkan toast `429` (`AI_RUN_LIMIT` / `AI_COST_LIMIT`).
   - Otomasi server: dengan `AUTOMATION_SCHEDULER_ENABLED=true`, log server menampilkan `[automation] Scheduler internal aktif...` saat start; tanpa membuka browser, state di Firestore (mis. Whale Scrapper/`nextDiscoveryAt`/order limit) tetap diperbarui sesuai jadwal. Uji cron eksternal: `curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/automation` → `200` dengan ringkasan siklus; tanpa secret → `401`/`503`.
   - Status HTTP `/`, `/agent`, `/admin`, `/api/markets`, `/api/prices`, dan `/api/candles` bernilai `200` setelah login approved.
   - Daftar Pasar Solana memuat ±1.500+ koin, urut market cap terbesar per kategori, pencarian menemukan token apa pun, tombol **Tampilkan lebih banyak** bekerja, dan tidak ada sparkline di samping harga.
   - Tidak ada error di console browser.
   - Pergantian pair dan timeframe memperbarui grafik candlestick dengan harga yang selaras.
   - Eksekusi Market Buy/Sell, pemasangan & pembatalan Limit Order, serta `Reset Demo` berfungsi benar dan tersimpan setelah refresh halaman.
   - Ubah favorit/model/preset/guardrails → status di menu akun berubah menjadi *Menyimpan ke cloud...* lalu *Tersinkron ke cloud*; buka akun yang sama di browser/device lain (localStorage kosong) → pengaturan dan portofolio yang sama muncul. Cek riwayat per-uid di `localStorage` dan dokumen `users/{uid}/appState/{trading|agent}` di Firestore.
   - Badge versi di `TopNav` serta layar login membuka modal **Versi & Changelog** dan menampilkan rilis terbaru.
4. Pastikan `[Unreleased]` di `src/lib/changelog.json` sudah mencatat perubahan, lalu jalankan `bun run release patch|minor|major` dan `git push origin main --follow-tags` (lihat [GIT_WORKFLOW.md](GIT_WORKFLOW.md)).

---

## 10. Versi, Changelog & Alur Rilis

- **Sumber versi tunggal:** `package.json` (`version`). `src/lib/changelog.ts` mengekspor nilainya sebagai `APP_VERSION`, yang ditampilkan sebagai badge di `TopNav.svelte` (halaman `/`, `/agent`, `/admin`), layar autentikasi, dan footer Panel Admin.
- **Sumber changelog tunggal:** `src/lib/changelog.json` berisi array `entries` (`version`, `date`, `title`, `changes[{ type, text }]`). Kategori: `added`, `changed`, `deprecated`, `removed`, `fixed`, `security`. Entri `Unreleased` yang masih kosong tidak ditampilkan di UI.
- **Tampilan aplikasi:** `ChangelogModal.svelte` dipasang sekali di `+layout.svelte` dan dikontrol oleh state global `changelogModal` (`src/lib/changelog.svelte.ts`). Tombol badge versi di `TopNav.svelte` memanggil `openChangelog()`; modal dapat ditutup lewat tombol, backdrop, atau tombol `Esc`.
- **Sinkronisasi dokumen:** `scripts/release.ts` (`bun run release <patch|minor|major|x.y.z>`) memindahkan entri `Unreleased` → rilis bertanggal, memperbarui `package.json`, membuat ulang `CHANGELOG.md`, menjalankan `bun run check` + `bun run build`, lalu membuat commit `chore(release): rilis vX.Y.Z` dan annotated tag `vX.Y.Z`.
- **Penegakan konvensi:** `.githooks/commit-msg` memvalidasi format Conventional Commits; `.gitmessage` menyediakan template. Aktifkan sekali per clone dengan `git config core.hooksPath .githooks` dan `git config commit.template .gitmessage`.
- **Dokumentasi lengkap:** [GIT_WORKFLOW.md](GIT_WORKFLOW.md) dan [CHANGELOG.md](../CHANGELOG.md).

---

## 11. Autentikasi Firebase, Approval & Limit AI

Aplikasi tertutup untuk umum: hanya pengguna Firebase yang **login** dan berstatus **approved** yang dapat memakai halaman maupun API. Panduan operasional lengkap ada di [AUTH_FIREBASE.md](AUTH_FIREBASE.md).

### 11.1 Alur Autentikasi

1. **Login (browser):** `src/lib/firebase/client.ts` menginisialisasi Firebase Web SDK secara lazy memakai `PUBLIC_FIREBASE_*` dari `src/env.ts` (`$app/env/public`). `AuthStore` (`src/lib/auth.svelte.ts`) berlangganan `onAuthStateChanged` dan memanggil `POST /api/auth/session` dengan Bearer ID token.
2. **Bootstrap & profil (server):** `ensureUserProfile()` di `src/lib/server/auth.ts`:
   - Memverifikasi ID token via `verifyFirebaseIdToken()` (`jose` + JWKS `securetoken@system.gserviceaccount.com`; issuer `https://securetoken.google.com/{projectId}`, audience `projectId`, algoritma `RS256`).
   - Membuat `meta/bootstrap` dengan precondition `exists: false` secara atomik. Pembuat pertama = **Admin Master** (`role: "admin"`, `isMaster: true`, `status: "approved"`).
   - Pengguna berikutnya dibuat `status: "pending"` dengan limit default `20` aksi AI & `$0.50` per hari.
   - Sinkronisasi `email`/`displayName`/`photoURL`/`lastLoginAt` dari token; Admin Master selalu dipulihkan sebagai admin approved.
3. **Gerbang UI:** `+layout.svelte` memanggil `authStore.init()` dan merender `AuthScreen`, `AccessStatusScreen` (pending/suspended), `FirebaseSetupScreen` (unconfigured/error), atau konten aplikasi hanya saat `status === 'approved'`. Selama `pending`, `AuthStore` melakukan polling `GET /api/auth/me` setiap 20 detik.
4. **Gerbang API:** `src/hooks.server.ts` mencegat semua `/api/*` kecuali `isPublicApiPath()` (`/api/health`, `/api/auth/*`, dan `/api/webhooks/*` yang memverifikasi secret sendiri di route). `authenticateApprovedRequest()` memverifikasi token + membaca profil, mengembalikan `401` / `403 ACCOUNT_PENDING` / `403 ACCOUNT_SUSPENDED` / `503`, lalu menempelkan `AuthContext` ke `event.locals.auth`.
5. **Request klien:** `apiFetch()` (`src/lib/api.ts`) menyisipkan header `Authorization: Bearer <ID token>` untuk semua panggilan `/api/*` dari `TradingStore`, `TradingChart`, `AgentStore`, dan panel admin; respons `401/403` memicu event `king-trade:auth-check` untuk menyegarkan status akun, sedangkan `POST /api/agent/*` memicu `king-trade:usage-updated`.

### 11.2 Akses Firestore & Data

- `src/lib/server/firebase.ts` mengakses Firestore lewat REST API (`https://firestore.googleapis.com/v1/projects/{projectId}/databases/(default)/documents`) memakai OAuth2 JWT service account (`jose` `SignJWT` + `importPKCS8`), dengan encoder/decoder nilai Firestore (`stringValue`, `integerValue`, `doubleValue`, `mapValue`, dll.).
- Kredensial service account dibaca dari `FIREBASE_SERVICE_ACCOUNT_JSON`, `FIREBASE_SERVICE_ACCOUNT_BASE64`, atau `FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`.
- Koleksi: `meta/bootstrap` (`adminUid`, `adminEmail`, `initializedAt`), `users/{uid}` (`role`, `isMaster`, `status`, `limits`, `usage`, timestamp), dan `users/{uid}/appState/{trading|agent}` (`json`, `updatedAt`, `schemaVersion`). `firestore.rules` melarang seluruh baca/tulis klien.
- Bila env belum lengkap/valid, server merespons `503` dengan kode `AUTH_NOT_CONFIGURED`/`FIREBASE_CONFIG_INVALID` dan UI menampilkan daftar env yang kurang.

### 11.3 Limit Kuota AI Harian

- **Tipe & helper bersama:** `src/lib/auth/types.ts` (`UserLimits`, `UserUsage`, `DEFAULT_USER_LIMITS`, `LIMIT_BOUNDS`, `todayWib()` berbasis WIB UTC+7, `normalizeUsage()`).
- **Pemeriksaan:** `checkAiQuota(context)` — Admin Master selalu lolos; pengguna lain ditolak `429 AI_RUN_LIMIT` bila `usage.aiRuns >= limits.dailyAiRuns` atau `429 AI_COST_LIMIT` bila `usage.aiCostUsd >= limits.dailyAiCostUsd`.
- **Pencatatan:** `recordAiUsage(uid, costUsd)` di akhir endpoint `scan-opportunities`, `analyze-wallet`, `whale-analyze`, `debate-trade`, dan `weekly-review`, serta otomatis oleh tugas yang sama saat dijalankan scheduler/cron server (1 run per aksi + akumulasi estimasi biaya OpenRouter; biaya 0 saat simulasi). `/api/agent/models` dan `/api/agent/whale-scraper` (tanpa LLM) tidak dihitung. Webhook publik `/api/webhooks/whale` diverifikasi dengan `WHALE_WEBHOOK_SECRET` dan menyimpan sinyal ke `users/{uid}/agentInbox/whaleWebhook`.
- **Reset harian:** `normalizeUsage()` menganggap pemakaian bertanggal selain hari ini (WIB) sebagai nol; penulisan berikutnya menyimpan tanggal baru.

### 11.4 Endpoint Auth & Admin

| Endpoint | Akses | Fungsi |
| --- | --- | --- |
| `GET /api/health` | Publik | Healthcheck Docker `{ ok: true, service, timestamp }` |
| `GET /api/auth/config` | Publik | Status `serverConfigured`, `projectId`, `error` untuk layar setup |
| `POST /api/auth/session` | ID token valid | Bootstrap Admin Master / buat profil pending / update `lastLoginAt`; mengembalikan `{ user }` |
| `GET /api/auth/me` | ID token valid | Profil terbaru untuk polling status, limit, dan pemakaian |
| `GET /api/admin/users` | Approved + `role: admin` | Daftar semua pengguna + statistik (`total`, `pending`, `approved`, `suspended`, `aiRunsToday`, `aiCostUsdToday`) |
| `PATCH /api/admin/users/[uid]` | Approved + `role: admin` | Ubah `status` (`approved`/`suspended`) dan/atau `limits`; menolak perubahan Admin Master (`403 MASTER_PROTECTED`) |
| `GET /api/state/[section]` | Approved (pemilik) | Baca state `trading`/`agent` milik pengguna dari Firestore (`{ section, exists, data, updatedAt }`) |
| `PUT /api/state/[section]` | Approved (pemilik) | Simpan state `trading`/`agent` milik pengguna (`{ data: object }`, maks. 800 KB) dan kembalikan `{ ok, section, updatedAt }` |
| `GET/POST /api/cron/automation` | Publik + `CRON_SECRET` | Pemicu cron eksternal: jalankan satu siklus otomasi server untuk semua pengguna approved (opsional `?uid=`); respons ringkasan siklus |

### 11.5 Keamanan & Batasan

- Admin Master hanya satu (pengguna pertama) dan dilindungi dari penangguhan/perubahan limit; pemindahan admin manual melalui Firestore + restart server.
- Token Firebase diverifikasi penuh (signature RS256, issuer, audience, `sub`, `iat`, `auth_time`, `exp`) sebelum profil dibaca.
- Tidak ada penghapusan akun dari panel admin (gunakan Firebase Console) dan belum ada notifikasi otomatis ke admin saat ada pendaftar baru (status pending terlihat di `/admin`).
- Cache memori proses: UID Admin Master (`meta/bootstrap`) dan token OAuth Google; restart server setelah intervensi manual di Firestore.
