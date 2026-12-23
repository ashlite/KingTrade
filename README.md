# King Trade — Terminal Trading Solana

**Versi:** `1.5.1` (Semantic Versioning) — riwayat lengkap ada di [CHANGELOG.md](CHANGELOG.md) dan di modal **Versi & Changelog** dalam aplikasi.

Aplikasi web terminal trading ekosistem **Solana** dalam **Mode Paper Trading**, dibangun dengan **Bun**, **SvelteKit 3 (Svelte 5 Runes)**, **Tailwind CSS v4**, dan **TradingView Lightweight Charts v5**. Aplikasi **tertutup untuk umum**: seluruh halaman dan API berada di balik login **Firebase Authentication** dan persetujuan **Admin Master** yang datanya tersimpan di **Cloud Firestore**.

## Dokumentasi

- [CHANGELOG.md](CHANGELOG.md) — daftar changelog & versi rilis (format Keep a Changelog).
- [Panduan Autentikasi Firebase, Approval & Limit AI](docs/AUTH_FIREBASE.md) — setup Firebase project, Authentication, Firestore, service account, env, alur Admin Master, limit kuota AI, endpoint, dan troubleshooting.
- [Panduan Git, Konvensi Commit, Rilis & Changelog](docs/GIT_WORKFLOW.md) — aturan commit message, branching, Semantic Versioning, release tag, dan kewajiban memperbarui changelog setiap perubahan.
- [Product Requirements Document (PRD)](docs/PRD.md) — visi produk, fitur utama, batasan, dan roadmap.
- [Dokumentasi Arsitektur](docs/ARCHITECTURE.md) — struktur proyek, alur data, API internal, manajemen state, dan catatan teknis.
- [Desain Agentic Auto-Trader (Multi-Agen & OpenRouter)](docs/AI_AGENT.md) — pemindai peluang berkala, Whale Scrapper (100 wallet top / 3 hari + webhook trading), analisa wallet, diskusi Bull/Bear/Chair, introspeksi & revisi mingguan (Playbook berversi), guardrails risiko, dan pemilihan model OpenRouter untuk 10 modul AI.

## Fitur Utama

- **Autentikasi Firebase & Akses Tertutup** — login email/kata sandi, Google, dan reset kata sandi. Pengguna baru berstatus *menunggu persetujuan*; hanya pengguna `approved` yang dapat mengakses Terminal, AI Trading Room, dan API.
- **Admin Master & Panel Admin (`/admin`)** — pengguna pertama otomatis menjadi Admin Master: menyetujui/menangguhkan pengguna, mencari & memfilter pengguna, memantau pemakaian AI harian, serta mengatur **limit kuota AI** (`dailyAiRuns`, `dailyAiCostUsd`) per pengguna.
- **Pasar Solana Lengkap** — ±1.500+ koin Solana dari Jupiter Token API v2 (cache 60 detik) lengkap dengan harga, perubahan 24 jam, volume, likuiditas, dan market cap; selalu diurutkan berdasarkan market cap terbesar per kategori (Semua, Favorit, L1, DeFi, Meme, Oracle, Stable, Lainnya), pencarian simbol/nama/mint, favorit, dan daftar bertahap tanpa mini sparkline.
- **Grafik Candlestick Real-Time** dengan timeframe `1m`–`1H`, histogram volume, indikator `MA(7/25)`, dan OHLCV readout.
- **Trade Panel (Market & Limit)** dengan pengaturan slippage, biaya prioritas (`Normal`, `Cepat`, `Turbo`), dan estimasi output.
- **Order Book & Transaksi Terbaru** dengan klik harga untuk mengisi form Limit Order.
- **Portofolio Paper Trading** (`10,000 USDC`, `12.5 SOL`, `850 JUP`) lengkap dengan Unrealized/Realized PnL, Order Terbuka, Riwayat, dan tombol `Reset Demo`.
- **Sinkronisasi Cloud per Pengguna (Cloud Firestore)** — favorit, pair aktif, timeframe, portofolio paper, order/riwayat trading, routing model (termasuk konfigurasi kustom), preset, guardrails, otomasi, whale watchlist, playbook, dan riwayat AI agent tersimpan di Firestore `users/{uid}/appState/{trading|agent}` sehingga tetap sama saat berpindah perangkat. `localStorage` hanya berfungsi sebagai cache offline per-uid; status sinkron & tombol sinkron manual ada di menu akun TopNav.
- **Modal Dompet Solana** mendukung mode Paper Trading serta deteksi ekstensi Phantom, Solflare, dan Backpack.
- **AI Trading Room (`/agent`)** - 10 modul agen OpenRouter: pemindai peluang berkala saat Auto-Trader aktif (intensitas dapat diatur), Whale Scrapper yang mencari & memperbarui posisi 100 wallet top setiap 3 hari beserta webhook notifikasi trading wallet (Helius), analisa wallet, debat Bull/Bear/Chair, guardrails risiko, auto-paper trading, dan introspeksi mingguan dengan Playbook berversi. Setiap aksi AI dihitung terhadap kuota harian pengguna.
- **Otomasi Server (Cron)** — seluruh operasi otomatis (discovery & auto-debate/auto-paper, Whale Scrapper, pemrosesan sinyal webhook whale, order limit paper, review mingguan) dijalankan **di server** oleh scheduler internal ala cron (aktif default) dan/atau endpoint `GET/POST /api/cron/automation` ber-secret (`CRON_SECRET`), sehingga tetap berjalan tanpa membuka webapp di browser. State hasil otomasi disimpan ke Firestore dan ditarik UI lewat sinkronisasi cloud.
- **Versi & Changelog di Aplikasi** — badge versi di navigasi atas membuka modal riwayat rilis di halaman Terminal maupun AI Agent.

## Autentikasi Firebase & Kontrol Akses

Aplikasi **wajib** terhubung ke Firebase Authentication + Cloud Firestore sebelum dapat digunakan. Ringkasan alurnya:

1. Browser login via Firebase Web SDK (email/kata sandi, Google, atau reset kata sandi) lalu mengirim **ID token** ke server.
2. Server memverifikasi ID token (JWKS Google via `jose`) dan membaca/menulis Firestore melalui **service account** (REST API) — browser tidak pernah mengakses Firestore langsung (`firestore.rules` menolak semua akses klien).
3. **Pengguna pertama** yang login otomatis menjadi **Admin Master** (bootstrap atomik di `meta/bootstrap`). Pengguna berikutnya dibuat dengan status `pending` + limit default `20 aksi AI/hari` & `$0.50/hari`.
4. Admin Master menyetujui/menangguhkan pengguna dan mengatur limit di **`/admin`**. Kuota AI ditegakkan di server (reset 00:00 WIB) pada endpoint scan, analisa wallet, debat trade, dan review mingguan; jika habis server membalas `429` (`AI_RUN_LIMIT` / `AI_COST_LIMIT`).
5. Seluruh endpoint `/api/*` kecuali `/api/health` dan `/api/auth/*` diproteksi di `src/hooks.server.ts`. Pengguna `pending`/`suspended` ditolak `403`.

### Environment yang Diperlukan

Salin `.env.example` → `.env` lalu isi:

| Variabel | Sifat | Keterangan |
| --- | --- | --- |
| `PUBLIC_FIREBASE_API_KEY`, `PUBLIC_FIREBASE_AUTH_DOMAIN`, `PUBLIC_FIREBASE_PROJECT_ID`, `PUBLIC_FIREBASE_APP_ID` | Publik (runtime) | Konfigurasi Firebase Web App. Dibaca saat runtime — cukup restart server setelah diubah. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` **atau** `FIREBASE_SERVICE_ACCOUNT_BASE64` **atau** `FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` | Rahasia server | Kredensial service account untuk verifikasi ID token & akses Firestore. Jangan pernah di-commit. |
| `OPENROUTER_API_KEY`, `OPENROUTER_SITE_URL`, `OPENROUTER_APP_NAME` | Opsional | Inferensi LLM live di AI Trading Room (tanpa ini → mode simulasi deterministik). |
| `SOLANA_RPC_URL` | Opsional | URL RPC Solana lengkap untuk data on-chain live analisa wallet. |
| `HELIUS_API_KEY`, `WHALE_WEBHOOK_SECRET`, `PUBLIC_APP_URL` | Opsional | Integrasi Whale Scrapper: mendaftarkan/memperbarui webhook Helius untuk 100 wallet top ke `PUBLIC_APP_URL/api/webhooks/whale` dan memverifikasi secret notifikasi trading wallet. Tanpa ini Whale Scrapper tetap berjalan dalam mode simulasi tanpa webhook. |
| `CRON_SECRET` | Rahasia server (opsional) | Secret untuk memicu cron eksternal `GET/POST /api/cron/automation` (`Authorization: Bearer <secret>`, `x-cron-secret`, atau `?secret=`). Scheduler internal tetap berjalan tanpa ini. |
| `AUTOMATION_SCHEDULER_ENABLED` | Opsional | Default `true`. Set `false` bila ingin mematikan scheduler internal dan hanya mengandalkan cron eksternal. |
| `AUTOMATION_TICK_SECONDS` | Opsional | Interval tick scheduler internal dalam detik (10–3600, default `60`). |

Jika env Firebase belum lengkap, aplikasi menampilkan layar panduan setup dan **tidak membuka akses data**. Panduan langkah demi langkah (membuat project, mengaktifkan provider, Firestore rules, service account, membuat `.env` satu baris/base64, troubleshooting) ada di **[docs/AUTH_FIREBASE.md](docs/AUTH_FIREBASE.md)**.

## Versi & Changelog di Aplikasi

- **Versi aplikasi** dibaca dari `package.json` (`version`) dan ditampilkan sebagai badge `v1.5.1` di `TopNav` (halaman `/`, `/agent`, `/admin`), pada layar login, dan di footer Panel Admin. Klik badge tersebut untuk membuka modal **Versi & Changelog**.
- **Modal Versi & Changelog** tersedia di semua layar (termasuk sebelum login) dan menampilkan versi aktif, tanggal rilis terbaru, ringkasan rilis, serta daftar perubahan per kategori: `Ditambahkan`, `Diubah`, `Usang`, `Dihapus`, `Diperbaiki`, dan `Keamanan`.
- **Sumber data tunggal:** `src/lib/changelog.json`. File ini dipakai oleh modal aplikasi dan oleh skrip rilis untuk membuat ulang [CHANGELOG.md](CHANGELOG.md).
- **Setiap perubahan wajib dicatat** di bagian `Unreleased` pada `src/lib/changelog.json`. Saat rilis, `bun run release <patch|minor|major>` memindahkan entri tersebut menjadi versi baru, memperbarui `package.json`, membuat ulang `CHANGELOG.md`, membuat commit `chore(release): rilis vX.Y.Z`, dan annotated tag `vX.Y.Z`.

## Git & Rilis

Repositori memakai **Conventional Commits**, **Semantic Versioning**, dan **Keep a Changelog**; detail lengkap ada di [docs/GIT_WORKFLOW.md](docs/GIT_WORKFLOW.md).

```bash
# Sekali per clone: aktifkan hook validasi commit & template pesan
git config core.hooksPath .githooks
git config commit.template .gitmessage

# Format commit wajib: <tipe>(<scope>): <deskripsi>
# Contoh: feat(auth): tambahkan login Firebase dan gerbang approval
```

| Tipe commit | Kapan dipakai |
| --- | --- |
| `feat` | Fitur baru |
| `fix` | Perbaikan bug |
| `docs` | Dokumentasi saja |
| `style` / `refactor` / `perf` | Format, restrukturisasi, atau optimasi tanpa fitur baru |
| `test` / `build` / `ci` | Pengujian, build/dependensi, pipeline CI |
| `chore` | Tooling, konfigurasi, pekerjaan rutin |
| `revert` | Membatalkan commit sebelumnya |

Perubahan breaking ditandai `!` pada header dan footer `BREAKING CHANGE: ...`. Hook `.githooks/commit-msg` menolak pesan commit yang tidak sesuai format.

### Merilis Versi Baru

```bash
# 1. Pastikan branch main & working tree bersih
git switch main
git status

# 2. Pastikan [Unreleased] di src/lib/changelog.json sudah berisi perubahan
#    (opsional) isi "title" dengan ringkasan rilis

# 3. Jalankan rilis: bump versi, regenerate CHANGELOG.md, check + build,
#    commit "chore(release): rilis vX.Y.Z", dan annotated tag "vX.Y.Z"
bun run release patch    # atau: minor | major | versi eksplisit (mis. 1.2.0)

# 4. Push commit beserta tag
git push origin main --follow-tags
```

Opsi tambahan: `bun run release minor --dry-run` (simulasi tanpa mengubah file/Git), `bun run release patch --no-verify` (lewati `check` + `build`, hanya darurat), dan `bun run release --help`.

## Menjalankan Proyek (Bun)

```bash
# Instal dependensi
bun install

# Siapkan environment (wajib untuk Firebase; lihat docs/AUTH_FIREBASE.md)
cp .env.example .env
# edit .env → isi PUBLIC_FIREBASE_* dan FIREBASE_SERVICE_ACCOUNT_JSON

# Jalankan server development
bun run dev -- --port 5173

# Cek tipe & diagnostik Svelte
bun run check

# Buat ulang CHANGELOG.md dari src/lib/changelog.json (tanpa rilis)
bun -e "import { readFileSync, writeFileSync } from 'node:fs'; import { renderChangelog } from './scripts/release.ts'; writeFileSync('CHANGELOG.md', renderChangelog(JSON.parse(readFileSync('src/lib/changelog.json', 'utf8'))));"

# Build produksi (@sveltejs/adapter-bun)
bun run build

# Pratinjau build produksi
bun run preview
```

## Otomasi Server (Cron Job)

Aplikasi ini tidak perlu dibuka di browser agar otomasi berjalan. Saat proses server start, hook `init` (`src/hooks.server.ts`) menyalakan scheduler internal yang mengecek state pengguna approved setiap `AUTOMATION_TICK_SECONDS` (default 60 detik):

- **Auto-Discovery & Auto-Debate/Auto-Paper** saat Auto-Trader ON dan `dailyScanEnabled` (slot posisi, kuota AI, budget LLM, dan guardrails tetap ditegakkan).
- **Whale Scrapper** otomatis tiap 3 hari + sinkronisasi webhook Helius.
- **Inbox webhook whale** diproses server: analisa `smart_money`, lalu opsional debat/auto-paper bila `autoTradeWhaleSignals` aktif.
- **Order limit paper** dicek dan diisi otomatis saat harga menyentuh trigger.
- **Introspeksi mingguan** sesuai hari/jam WIB di Agent Settings (mode `review-and-approve` atau `auto-apply-bounded`).

State hasil otomasi ditulis ke Firestore (`users/{uid}/appState/{agent,trading}`), dan kuota/biaya AI tetap dicatat ke profil pengguna. Karena aplikasi tertutup, scheduler hanya memeriksa akun berstatus `approved`.

### Cron Eksternal (opsional)

Jika ingin memakai cron job eksternal (crontab host, Coolify Scheduled Task, atau container cron), isi `CRON_SECRET` di `.env` lalu panggil:

```bash
# tiap menit — jalankan semua pengguna approved
* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" \
  https://domain-anda.example/api/cron/automation >> /var/log/king-trade-cron.log 2>&1
```

> Endpoint menerima `GET` maupun `POST`. Jika memakai `POST` dari klien yang mengirim body form, sertakan header `Content-Type: application/json` (mis. `curl -X POST -H "Content-Type: application/json" -d '{}' ...`) agar tidak ditolak proteksi CSRF SvelteKit; contoh `GET` di atas tidak terpengaruh.

Target satu akun: tambahkan `?uid=<firebase-uid>`. Bila memakai cron eksternal saja, set `AUTOMATION_SCHEDULER_ENABLED=false` agar tidak ada dua pemicu (meski scheduler internal & endpoint sudah saling mengunci dengan single-flight per proses).

Alternatif di host yang menjalankan Bun langsung (tanpa HTTP):

```cron
* * * * * cd "/path/ke/king-trade" && /usr/local/bin/bun run automation:tick >> /var/log/king-trade-automation.log 2>&1
```

Di Docker (`docker compose up -d --build`), scheduler internal sudah aktif otomatis di dalam container `king-trade`; tidak perlu cron tambahan.

### Docker (healthcheck memakai endpoint publik `/api/health`)

```bash
cp .env.example .env   # isi env Firebase & opsional OpenRouter / CRON_SECRET
docker compose up -d --build
docker compose logs -f king-trade
```

`docker-compose.yml` sudah mendeklarasikan seluruh variabel dari `.env.example` (`HOST`, `PORT`, `PUBLIC_FIREBASE_*`, kredensial service account Firebase, OpenRouter, Solana, serta `CRON_SECRET`, `AUTOMATION_SCHEDULER_ENABLED`, `AUTOMATION_TICK_SECONDS`) dengan nilai default. Cukup isi `.env` lalu jalankan/restart container — tidak perlu mengubah `docker-compose.yml`.

> **Pengguna pertama yang mendaftar otomatis menjadi Admin Master.** Segera daftarkan akun admin Anda setelah deployment pertama sebelum membagikan URL aplikasi. Semua transaksi berjalan aman dalam **Mode Paper Trading** tanpa menarik dana asli.
