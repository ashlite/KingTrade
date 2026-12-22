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
├── docs/
│   ├── PRD.md                      # Dokumen kebutuhan produk & roadmap
│   ├── ARCHITECTURE.md             # Dokumentasi arsitektur & teknis
│   ├── AI_AGENT.md                 # Desain Agentic Auto-Trader (10 modul OpenRouter)
│   └── GIT_WORKFLOW.md             # Konvensi commit, branching, SemVer, rilis & tag
├── scripts/
│   └── release.ts                  # Otomasi rilis: bump versi, changelog, commit, tag
├── src/
│   ├── app.html                    # Shell HTML gelap + font Inter & JetBrains Mono
│   ├── routes/
│   │   ├── layout.css              # Token Tailwind v4, scrollbar, utilitas flash
│   │   ├── +layout.svelte          # Root layout, favicon, toast global, modal changelog
│   │   ├── +page.svelte            # Grid utama terminal + drawer mobile
│   │   ├── agent/+page.svelte      # Halaman AI Trading Room (/agent)
│   │   └── api/
│   │       ├── prices/+server.ts   # Proxy harga CoinGecko (cache 20s + fallback)
│   │       ├── candles/+server.ts  # Proxy kline Binance (cache 25s + fallback)
│   │       └── agent/              # Endpoint model, scan, wallet, debate, weekly review
│   └── lib/
│       ├── types.ts                # Definisi tipe TypeScript domain trading
│       ├── tokens.ts               # Katalog kurasi 9 token ekosistem Solana
│       ├── market.ts               # Formatter angka, SMA, order book & candle generator
│       ├── store.svelte.ts         # State engine reaktif (Svelte 5 runes + localStorage)
│       ├── changelog.json          # Sumber data versi & changelog (UI + CHANGELOG.md)
│       ├── changelog.ts            # Tipe changelog, metadata kategori, APP_VERSION
│       ├── changelog.svelte.ts     # State global modal Versi & Changelog
│       ├── agent/                  # defaults.ts, store.svelte.ts, types.ts (agen AI)
│       ├── server/openrouter.ts    # Klien OpenRouter
│       └── components/
│           ├── TopNav.svelte       # Navigasi atas + badge versi aplikasi
│           ├── ChangelogModal.svelte # Modal Versi & Changelog
│           ├── TokenList.svelte
│           ├── TokenHeader.svelte
│           ├── TradingChart.svelte
│           ├── OrderBookAndTrades.svelte
│           ├── TradePanel.svelte
│           ├── PortfolioDock.svelte
│           └── WalletModal.svelte
├── package.json                    # Script dev/build/check/release
├── tsconfig.json
└── vite.config.ts
```

> **Catatan Konvensi Impor:** Proyek menggunakan subpath imports `#lib/*` dari `package.json`. Semua impor modul TypeScript/Svelte di `#lib` menggunakan ekstensi eksplisit (contoh: `#lib/store.svelte.ts`, `#lib/market.ts`) agar kompatibel penuh dengan SvelteKit 3, TypeScript 6, dan Bun.

---

## 3. Arsitektur Alur Data

```mermaid
flowchart LR
    CG["CoinGecko API"] --> P["GET /api/prices (Cache 20s)"]
    BN["Binance Klines API"] --> C["GET /api/candles (Cache 25s)"]
    P --> S["TradingStore (store.svelte.ts)"]
    S <--> LS["localStorage (king-trade-solana-v1)"]
    S --> UI["Komponen UI (TopNav, TokenList, TradePanel, PortfolioDock)"]
    C --> CH["TradingChart (rawCandles + lightweight-charts)"]
    S -- "micro-tick 2s (untrack)" --> CH
    S --> OB["OrderBookAndTrades"]
```

### Detail Endpoint Internal

#### `GET /api/prices`
- **Sumber utama:** CoinGecko `simple/price` untuk seluruh `coingeckoId` di `src/lib/tokens.ts`.
- **Caching:** In-memory cache selama **20 detik** untuk menghindari CORS dan rate limit.
- **Timeout:** 5 detik.
- **Respons:**
  ```json
  {
    "timestamp": 1797954835934,
    "source": "live",
    "prices": {
      "SOL": {
        "price": 57.69,
        "change24h": -0.02,
        "volume24h": 2120146410,
        "marketCap": 34373562913
      }
    }
  }
  ```
- **Fallback:** Jika API gagal dan cache kosong, mengembalikan baseline token dengan `source: "fallback"`.

#### `GET /api/candles?symbol=SOL&tf=15m&price=57.69`
- **Sumber utama:** Binance `api/v3/klines` (160 candle terakhir) untuk token yang memiliki `binanceSymbol`.
- **Timeframe yang didukung:** `1m`, `5m`, `15m`, `1h`, `4h`, `1d`.
- **Caching:** In-memory cache per `${symbol}:${tf}` selama **25 detik**.
- **Deteksi Drift Harga:** Jika sumber cache adalah `simulated` dan harga penutupan terakhir berbeda `> 5%` dari parameter `price`, server otomatis menghasilkan ulang rangkaian candle agar selaras dengan harga live terbaru.
- **Fallback:** Fungsi `generateCandles()` di `src/lib/market.ts` membentuk 160 candle deterministik yang berakhir tepat pada `targetPrice`.

---

## 4. Manajemen State (`src/lib/store.svelte.ts`)

`TradingStore` menggunakan Svelte 5 runes (`$state` dan `$derived`):
- **Siklus Update Harga:**
  - `syncPricesFromApi()` berjalan saat inisialisasi dan setiap **30 detik**.
  - `applyMicroTicks()` berjalan setiap **2 detik** untuk simulasi pergerakan real-time, pembaruan sparkline, dan estimasi TPS.
  - Jika harga live melompat `> 10%` dibanding `prevPrice` (misal dari baseline ke harga API pertama kali), `high24h`, `low24h`, dan `sparkline` otomatis disesuaikan ke skala harga live.
- **Eksekusi Order & Limit Auto-Fill:**
  - `executeMarketOrder()`: menghitung slippage simulasi, biaya router (`0.1%`), biaya prioritas dalam SOL→USDC, memperbarui saldo & `avgEntry`, lalu mencatat ke `trades`.
  - `placeLimitOrder()`: mengunci dana (USDC untuk beli / token untuk jual) dan menambahkan order ke `openOrders`.
  - `checkLimitOrders()`: dipanggil tiap sinkronisasi/tick dan otomatis mengeksekusi order ketika harga melewati `triggerPrice`.
- **Persistensi:** Disimpan ke `localStorage` dengan kunci `king-trade-solana-v1` (riwayat dibatasi 100 entri terbaru).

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

Repository dilengkapi [Dockerfile](../Dockerfile) (multi-stage build berbasis `oven/bun:1.4-alpine` dengan user non-root `bun` dan healthcheck `/api/prices`), [docker-compose.yml](../docker-compose.yml), [.dockerignore](../.dockerignore), dan [.env.example](../.env.example).

```bash
# Salin konfigurasi environment (opsional, isi OPENROUTER_API_KEY & SOLANA_RPC_URL)
cp .env.example .env

# Build & jalankan container produksi
docker compose up -d --build

# Cek status & log
docker compose ps
docker compose logs -f king-trade
```

Aplikasi akan tersedia di `http://<SERVER_IP>:3000` (atau dibalik reverse proxy seperti Caddy/Nginx untuk HTTPS).

---

## 8. Opsi Persistensi Cloud: Firebase (Opsional)

Saat ini seluruh state trading dan agen berjalan lokal di `localStorage` (`king-trade-solana-v1` & `king-trade-agent-v1`) agar bisa langsung dipakai tanpa setup cloud. Bila nantinya diperlukan sinkronisasi lintas perangkat / multi-pengguna:
- **Firebase Authentication** dapat ditambahkan untuk login pengguna (Google / Email / Wallet-linked custom token).
- **Cloud Firestore** dapat menyimpan koleksi `users/{uid}/portfolio`, `users/{uid}/trades`, `users/{uid}/agentDebates`, `users/{uid}/playbooks`, dan `users/{uid}/weeklyReviews` dengan aturan keamanan ketat per `uid` (dibuat lewat `firestore.rules` saat proyek Firebase siap dihubungkan).

---

## 9. Pengujian & Verifikasi Dasar

Checklist sebelum merilis perubahan baru:
1. Jalankan `bun run check` — pastikan `0 errors` dan `0 warnings`.
2. Jalankan `bun run build` — pastikan SSR, client bundle, dan `@sveltejs/adapter-bun` selesai tanpa error.
3. Buka aplikasi di browser dan verifikasi:
   - Status HTTP `/`, `/agent`, `/api/prices`, dan `/api/candles` bernilai `200`.
   - Tidak ada error di console browser.
   - Pergantian pair dan timeframe memperbarui grafik candlestick dengan harga yang selaras.
   - Eksekusi Market Buy/Sell, pemasangan & pembatalan Limit Order, serta `Reset Demo` berfungsi benar dan tersimpan setelah refresh halaman.
   - Badge versi di `TopNav` membuka modal **Versi & Changelog** dan menampilkan rilis terbaru.
4. Pastikan `[Unreleased]` di `src/lib/changelog.json` sudah mencatat perubahan, lalu jalankan `bun run release patch|minor|major` dan `git push origin main --follow-tags` (lihat [GIT_WORKFLOW.md](GIT_WORKFLOW.md)).

---

## 10. Versi, Changelog & Alur Rilis

- **Sumber versi tunggal:** `package.json` (`version`). `src/lib/changelog.ts` mengekspor nilainya sebagai `APP_VERSION`, yang ditampilkan sebagai badge di `TopNav.svelte` pada halaman `/` dan `/agent`.
- **Sumber changelog tunggal:** `src/lib/changelog.json` berisi array `entries` (`version`, `date`, `title`, `changes[{ type, text }]`). Kategori: `added`, `changed`, `deprecated`, `removed`, `fixed`, `security`. Entri `Unreleased` yang masih kosong tidak ditampilkan di UI.
- **Tampilan aplikasi:** `ChangelogModal.svelte` dipasang sekali di `+layout.svelte` dan dikontrol oleh state global `changelogModal` (`src/lib/changelog.svelte.ts`). Tombol badge versi di `TopNav.svelte` memanggil `openChangelog()`; modal dapat ditutup lewat tombol, backdrop, atau tombol `Esc`.
- **Sinkronisasi dokumen:** `scripts/release.ts` (`bun run release <patch|minor|major|x.y.z>`) memindahkan entri `Unreleased` → rilis bertanggal, memperbarui `package.json`, membuat ulang `CHANGELOG.md`, menjalankan `bun run check` + `bun run build`, lalu membuat commit `chore(release): rilis vX.Y.Z` dan annotated tag `vX.Y.Z`.
- **Penegakan konvensi:** `.githooks/commit-msg` memvalidasi format Conventional Commits; `.gitmessage` menyediakan template. Aktifkan sekali per clone dengan `git config core.hooksPath .githooks` dan `git config commit.template .gitmessage`.
- **Dokumentasi lengkap:** [GIT_WORKFLOW.md](GIT_WORKFLOW.md) dan [CHANGELOG.md](../CHANGELOG.md).
