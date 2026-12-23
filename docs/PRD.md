# Product Requirements Document (PRD) — King Trade

**Versi Dokumen:** 1.4  
**Tanggal:** 23 Desember 2026  
**Produk:** King Trade — Terminal Trading Solana  
**Status:** MVP Aktif (Mode Paper Trading)

---

## 1. Ringkasan Eksekutif

**King Trade** adalah aplikasi web terminal trading khusus ekosistem **Solana** yang dirancang untuk memberikan pengalaman pemantauan pasar dan simulasi eksekusi order (Market & Limit) secara real-time, cepat, dan aman tanpa risiko kehilangan dana asli.

Aplikasi dibangun menggunakan **Bun** dan **SvelteKit (Svelte 5)** dengan tampilan dark-mode profesional yang responsif di desktop maupun perangkat mobile.

---

## 2. Masalah & Tujuan Produk

### Masalah
- Banyak trader pemula maupun menengah di ekosistem Solana ingin menguji strategi eksekusi cepat (slippage, priority fee, limit order) pada token L1, DeFi, dan memecoin tanpa langsung mempertaruhkan dana asli.
- Antarmuka DEX swap sederhana sering tidak menyediakan grafik candlestick, kedalaman order book, dan ringkasan posisi/PnL dalam satu layar terminal.

### Tujuan
1. Menyediakan terminal trading terpadu untuk pair ekosistem Solana (`SOL`, `JUP`, `RAY`, `WIF`, `BONK`, `JTO`, `PYTH`, `ORCA`, `POPCAT`).
2. Menampilkan data harga live dengan fallback otomatis agar aplikasi tetap responsif saat API eksternal terkena rate-limit atau offline.
3. Memberikan lingkungan **Paper Trading** yang realistis (saldo virtual, perhitungan biaya router, prioritas jaringan, slippage, avg entry, unrealized & realized PnL).
4. Menyediakan fondasi arsitektur yang siap diperluas ke eksekusi on-chain via **Jupiter Swap API** dan wallet browser Solana.

---

## 3. Target Pengguna

| Segmen | Kebutuhan Utama |
| --- | --- |
| **Trader Pemula Solana** | Berlatih beli/jual token Solana, memahami slippage & order limit tanpa risiko rugi dana asli. |
| **Trader Aktif / Scalper** | Memantau beberapa token favorit, grafik timeframe pendek (`1m`–`15m`), MA(7/25), order book, dan kecepatan eksekusi. |
| **Builder / Developer Web3** | Fondasi antarmuka terminal Solana berbasis SvelteKit + Bun yang mudah dikembangkan ke transaksi on-chain. |

---

## 4. Fitur Utama (MVP v1.0)

### 4.1 Navigasi Atas (`TopNav`)
- Identitas **King Trade** dengan indikator status feed (**Harga Live** / **Simulasi Real-Time**) dan estimasi TPS jaringan Solana.
- Indikator badge **Mode Paper Trading**.
- Ringkasan **Total Ekuitas** dan **Unrealized PnL** secara real-time.
- Tombol badge versi aplikasi (`vX.Y.Z`) yang membuka modal **Versi & Changelog**.
- Navigasi **Admin** (khusus Admin Master) dan **menu akun** berisi identitas, peran, progres pemakaian kuota AI harian, tautan Panel Admin, serta tombol **Keluar**.
- Tombol sinkronisasi harga manual dan tombol **Hubungkan Dompet**.

### 4.2 Pasar Solana & Watchlist (`TokenList`)
- Daftar komprehensif koin Solana dari **Jupiter Token API v2** (`tag=verified`): ±1.500+ koin unik berharga (mint, nama, simbol, kategori, harga, perubahan 24 jam, volume 24 jam, likuiditas, kapitalisasi pasar). Token saham/RWA tokenized dan token tanpa harga dikecualikan.
- Katalog di-cache server **60 detik** (endpoint `/api/markets`, bisa dipaksa segar dengan tombol refresh) dengan fallback ke katalog terakhir/9 token legacy.
- Selalu diurutkan berdasarkan **market cap terbesar**, termasuk saat memilih kategori; baris menampilkan kapitalisasi pasar di bawah simbol.
- Pencarian berdasarkan simbol, nama token, atau alamat mint Solana (mencakup seluruh koin di katalog).
- Filter kategori: `Semua`, `Favorit`, `L1`, `DeFi`, `Meme`, `Oracle`, `Stable`, `Lainnya`.
- Render bertahap 100 baris dengan tombol **Tampilkan lebih banyak** agar daftar ribuan koin tetap ringan; mini sparkline di sebelah harga dihapus agar nama token tidak terpotong.
- Fitur **Favorit** (bintang) tersimpan di **Cloud Firestore per pengguna** (cache lokal per-uid di `localStorage`), sehingga tetap sama di semua perangkat.
- Flash warna hijau/merah setiap terjadi perubahan tick harga (hanya token relevan: terpilih, dipegang, order terbuka, dan 40 market cap teratas).
- Drawer responsif pada tampilan mobile.

### 4.3 Header Pair Aktif (`TokenHeader`)
- Menampilkan pasangan aktif (`TOKEN / USDC`), alamat mint singkat dengan tombol **salin clipboard**.
- Harga live besar, perubahan 24 jam, tertinggi/terendah 24 jam, volume 24 jam, likuiditas, kapitalisasi pasar.
- Tautan cepat ke halaman token di **Solscan**.

### 4.4 Grafik Candlestick Interaktif (`TradingChart`)
- Dibangun dengan **TradingView Lightweight Charts v5**.
- Pilihan timeframe: `1m`, `5m`, `15m`, `1J` (`1h`), `4J` (`4h`), `1H` (`1d`).
- Histogram volume terintegrasi di bawah candlestick.
- Toggle indikator **MA(7)** dan **MA(25)**.
- Overlay readout OHLCV mengikuti posisi crosshair.
- Pembaruan candle terbaru secara real-time mengikuti micro-tick harga.
- Penyelarasan otomatis jika harga live berubah jauh dari baseline awal.

### 4.5 Panel Eksekusi Order (`TradePanel`)
- Mode **Beli** dan **Jual** untuk token aktif terhadap `USDC`.
- Tipe order **Market** dan **Limit**.
- Pengaturan **Toleransi Slippage** (`0.1%`, `0.5%`, `1.0%`, `2.0%`).
- Pengaturan **Biaya Prioritas** (`Normal`, `Cepat`, `Turbo` / simulasi Jito MEV).
- Tombol persentase cepat: `25%`, `50%`, `75%`, `MAX`.
- Estimasi output token/USDC, rincian biaya router (`0.1%`), dan biaya prioritas.
- Validasi otomatis jika saldo tidak mencukupi.

### 4.6 Order Book & Transaksi Terbaru (`OrderBookAndTrades`)
- Tab **Order Book**: 8 level ask & 8 level bid dengan visualisasi depth bar dan indikator spread.
- Klik baris harga pada Order Book langsung mengisi input **Harga Limit** di `TradePanel`.
- Tab **Transaksi**: feed transaksi terbaru (simulasi real-time tersinkronisasi harga aktif).

### 4.7 Dock Portofolio (`PortfolioDock`)
- **Posisi**: daftar token yang dimiliki, jumlah, average entry price, harga saat ini, nilai USDC, unrealized PnL ($ dan %), serta tombol **Tutup 100%**.
- **Saldo Aset**: kartu alokasi saldo `USDC` dan tiap posisi token dengan progress bar persentase portofolio.
- **Order Terbuka**: daftar Limit Order aktif beserta tombol **Batal** (dana otomatis dikembalikan ke saldo).
- **Riwayat**: log transaksi terekseskusi (hingga 100 terakhir) dengan realized PnL dan simulasi signature transaksi.
- **Reset Demo**: mengembalikan saldo awal dengan konfirmasi dua kali klik (`10,000 USDC`, `12.5 SOL`, `850 JUP`).

### 4.8 Modal Dompet Solana (`WalletModal`)
- Pilihan koneksi: **Paper Trading Wallet** (direkomendasikan), **Phantom**, **Solflare**, dan **Backpack** (deteksi provider ekstensi browser).
- Tidak pernah menandatangani atau menarik dana asli pada versi v1.0.

### 4.9 Versi Aplikasi & Changelog (`ChangelogModal`)
- Badge versi (`vX.Y.Z`) di navigasi atas yang dapat diklik untuk membuka modal **Versi & Changelog** di halaman Terminal (`/`) maupun AI Agent (`/agent`).
- Menampilkan versi aktif (SemVer dari `package.json`), tanggal rilis terbaru, ringkasan rilis, serta daftar perubahan per kategori (`Ditambahkan`, `Diubah`, `Usang`, `Dihapus`, `Diperbaiki`, `Keamanan`).
- Modal dapat ditutup melalui tombol tutup, klik backdrop, atau tombol `Esc`.
- Sumber data tunggal: `src/lib/changelog.json`; `CHANGELOG.md` dibuat otomatis saat rilis dan setiap rilis diberi annotated tag Git `vX.Y.Z` (lihat [GIT_WORKFLOW.md](GIT_WORKFLOW.md)).

### 4.10 Autentikasi Firebase, Persetujuan Pengguna & Limit AI
- Aplikasi **tertutup untuk umum**: halaman Terminal (`/`), AI Trading Room (`/agent`), Panel Admin (`/admin`), dan seluruh endpoint `/api/*` (kecuali `/api/health` dan `/api/auth/*`) hanya dapat diakses pengguna Firebase yang sudah login dan berstatus **Aktif** (`approved`).
- Login memakai **Firebase Authentication**: email/kata sandi, Google, dan reset kata sandi via email. Layar login, layar menunggu persetujuan, layar akses ditangguhkan, dan layar panduan setup Firebase tampil sebelum konten aplikasi.
- **Admin Master** adalah pengguna pertama yang login (bootstrap atomik pada dokumen `meta/bootstrap` di Cloud Firestore). Admin Master memiliki `role: "admin"`, akses penuh tanpa batas kuota AI, dan tidak dapat ditangguhkan atau diubah limitnya.
- Pengguna baru berstatus **Menunggu** (`pending`) dengan limit default `20` aksi AI/hari dan `$0.50` biaya AI/hari; Admin Master dapat **Menyetujui**, **Menangguhkan**, atau **Mengaktifkan Kembali** pengguna.
- **Panel Admin (`/admin`)**: statistik pengguna (total, menunggu, aktif, ditangguhkan) dan pemakaian AI hari ini, filter status, pencarian nama/email/UID, serta pengaturan limit harian per pengguna (`dailyAiRuns` 0–100000, `dailyAiCostUsd` 0–1000).
- **Limit kuota AI harian** (reset pukul 00:00 WIB) ditegakkan di server untuk aksi scan peluang, analisa wallet, debat trade, dan review mingguan; jika habis server merespons `429` (`AI_RUN_LIMIT` / `AI_COST_LIMIT`) dan UI menampilkan toast yang jelas.
- Data pengguna, status persetujuan, limit, dan pemakaian AI harian disimpan di **Cloud Firestore** yang hanya diakses dari server melalui service account (panduan lengkap: [AUTH_FIREBASE.md](AUTH_FIREBASE.md)).

---

## 5. Persyaratan Non-Fungsional

- **Performa**: Rendering chart lancar tanpa loop reaktif (`rawCandles` non-reaktif + `untrack()`), build produksi cepat dengan Bun.
- **Reliabilitas**: API server melakukan caching (60 detik untuk katalog pasar, 25 detik untuk candle, 30 menit untuk katalog model) serta memiliki fallback/cache terakhir bila endpoint eksternal tidak tersedia atau rate-limited.
- **Keamanan**: Akses tertutup di balik Firebase Authentication + persetujuan Admin Master; semua endpoint `/api/*` memverifikasi ID token Firebase (JWKS Google) dan status pengguna di server; Firestore hanya diakses server via service account dan `firestore.rules` menolak seluruh akses langsung browser; state pengguna hanya dapat diakses pemiliknya melalui token; kredensial server (service account, `OPENROUTER_API_KEY`) tidak pernah diekspos ke klien; Mode Paper Trading aktif secara default; tautan eksternal menggunakan `rel="noopener noreferrer"`; tidak ada penyimpanan private key.
- **Persistensi**: Seluruh state pengguna (saldo, posisi, order terbuka, riwayat, favorit, pair aktif, timeframe, routing model/preset, guardrails, otomasi, whale watchlist, playbook, debate & review AI) disimpan di **Cloud Firestore** `users/{uid}/appState/{trading|agent}` dan disinkronkan lintas perangkat; `localStorage` per-uid hanya cache offline + antrean perubahan (`dirty`) yang di-push otomatis saat online.
- **Responsivitas**: Grid 3 kolom penuh pada desktop (`lg+`), dan susunan vertikal + drawer pasar pada tablet/mobile.

---

## 6. Batasan Saat Ini & Roadmap

### Batasan v1.0
- Order Book dan Trade Tape menggunakan data simulasi yang disinkronkan ke harga live token.
- Koneksi dompet Phantom/Solflare/Backpack hanya membaca alamat publik; transaksi tetap disimulasikan (paper trading).
- Katalog pasar memakai daftar **verified Jupiter Token API v2** (±1.500+ koin kripto unik berharga; token saham/RWA tokenized & token tanpa harga dikecualikan).

### Roadmap v2.0 (Rencana Lanjutan)
- **Integrasi Jupiter Quote & Swap API** untuk estimasi rute likuiditas on-chain asli.
- **Data OHLCV & Pair Dinamis** dari DexScreener / Birdeye / Helius RPC untuk memecoin baru.
- **Transaksi On-Chain Opsional** (toggle eksplisit antara `Paper Mode` dan `Live Wallet Mode`).
- **Export Riwayat Trading (CSV)** dan halaman analitik performa (Win Rate, Max Drawdown, Equity Curve).
- **Alert Harga** via notifikasi browser/webhook.
- **King Trade Agentic Auto-Trader (OpenRouter)** — pemindai peluang berkala saat Auto-Trader aktif (`opportunity_scanner`, intensitas diatur di Agent Settings), **Whale Scrapper** (`smart_money`) yang mencari & memperbarui posisi 100 wallet top setiap 3 hari dan menerima webhook trading wallet untuk dianalisa, diskusi multi-agen (Bull vs Bear vs Trading Chair), **Introspeksi & Revisi Mingguan (`weekly_retrospective`)** dengan Playbook berversi & rollback, pemilihan model OpenRouter untuk 10 modul AI, guardrails risiko, dan eksekusi Auto-Paper. **Seluruh otomasi dijalankan scheduler/cron server** (tanpa perlu browser terbuka), dengan state tersinkron ke Firestore. Lihat rancangan lengkap di [AI_AGENT.md](AI_AGENT.md).

---

## 7. Indikator Keberhasilan (KPI)

- Waktu muat awal halaman `< 1.5 detik` pada lingkungan lokal/CDN.
- **0 error runtime/console** pada alur pilih token, ganti timeframe, pasang order Market/Limit, tutup posisi, dan reset demo.
- Transisi visual antar pair dan update tick harga berjalan mulus tanpa freeze UI.
- Status `svelte-check` bersih (**0 error, 0 warning**).
