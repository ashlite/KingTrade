# Changelog

Semua perubahan penting pada **King Trade** didokumentasikan di file ini.

Format mengikuti [Keep a Changelog](https://keepachangelog.com/id-ID/1.1.0/) dan penomoran versi mengikuti [Semantic Versioning](https://semver.org/lang/id/). File ini dibuat otomatis dari `src/lib/changelog.json` (sumber data yang juga tampil di modal **Versi & Changelog** aplikasi) melalui `bun run release <patch|minor|major>` — jangan diedit manual.

## [Unreleased]

## [1.6.0] - 2026-12-23

Otomasi dipindahkan ke server: scheduler internal + cron job berjalan tanpa browser.

### Ditambahkan

- Engine otomasi server (src/lib/server/automation.ts) menjalankan seluruh operasi otomatis untuk pengguna approved langsung dari state Firestore: auto-discovery & auto-debate/auto-paper, Whale Scrapper tiap 3 hari, pemrosesan inbox webhook whale (analisa smart_money + opsional debat/auto-trade), eksekusi order limit paper, dan introspeksi mingguan terjadwal beserta auto-apply aman.
- Scheduler internal ala cron dinyalakan dari hook init SvelteKit (tick default 60 detik, dapat diatur lewat AUTOMATION_TICK_SECONDS / dimatikan lewat AUTOMATION_SCHEDULER_ENABLED=false) serta endpoint publik terproteksi GET/POST /api/cron/automation dengan secret CRON_SECRET untuk cron eksternal (crontab/Coolify Scheduled Task). Tersedia juga perintah CLI bun run automation:tick untuk crontab host.
- UI AI Trading Room kini menampilkan status aksi terakhir server, jadwal berikutnya, serta kontrol toggle Introspeksi Mingguan Otomatis beserta pilihan hari dan jam WIB; state jadwal (nextDiscoveryAt, discoveryPausedUntil, nextWeeklyReviewAt, serverAutomation) disinkronkan ke Firestore.

### Diubah

- AgentStore di browser tidak lagi menjalankan timer otomasi (auto-discovery, Whale Scrapper, polling webhook whale). Klien hanya memperbarui jam hitung mundur, menarik state hasil otomasi server lewat CloudStateSync, dan tetap menyediakan aksi manual (Scan Sekarang, Scrape Sekarang, debat, review, simulasi sinyal).
- Logika tugas AI (scan-opportunities, whale-analyze, debate-trade, weekly-review) diekstrak ke src/lib/server/agentTasks.ts sehingga endpoint /api/agent/* dan scheduler server memakai implementasi, kuota, serta pencatatan biaya yang sama.

### Keamanan

- Endpoint /api/cron/automation mewajibkan CRON_SECRET (header Authorization: Bearer, x-cron-secret, atau query secret) dan menolak permintaan tanpa secret yang valid; /api/cron/* dikecualikan dari gerbang Firebase hanya karena verifikasi secret dilakukan di route. Variabel CRON_SECRET ditambahkan ke .env.example dan docker-compose.yml.

## [1.5.1] - 2026-12-23

Rilis v1.5.1: input guardrail Max Posisi Terbuka (maxConcurrentPositions).

### Diperbaiki

- Tambahkan input guardrail Max Posisi Terbuka (jumlah / maxConcurrentPositions, 1–50) di tab Model & Guardrails agar batas posisi terbuka simultan dapat diatur langsung dari UI.

## [1.5.0] - 2026-12-23

Rilis v1.5.0: discovery otomatis berkala, Whale Scrapper 100 wallet + webhook trading, dan penataan ulang tab AI Agent.

### Ditambahkan

- Auto-Trader kini menjalankan Discovery otomatis berkala selama posisi terbuka masih di bawah maxConcurrentPositions: menyalakan Auto-Trader langsung memulai siklus pertama, panel status menampilkan slot posisi, intensitas, hitung mundur scan berikutnya, ringkasan scan terakhir, serta alasan jeda (slot penuh/kuota/budget). Intensitas pencarian dapat diatur di Agent Settings (Rendah 4 jam, Sedang 1 jam, Tinggi 15 menit, Kustom 5–1440 menit).
- Whale Tracker diganti menjadi Whale Scrapper (modul smart_money): mencari dan memperbarui posisi 100 wallet top setiap 3 hari secara otomatis/manual, lengkap dengan peringkat, win rate, dan posisi tiap wallet yang disinkronkan ke cloud. Section Whale & Smart Money Tracker dipindahkan ke subhalaman Analisa Wallet agar menjadi satu kesatuan.
- Integrasi webhook trading wallet Helius: endpoint publik /api/webhooks/whale (verifikasi WHALE_WEBHOOK_SECRET), pendaftaran/pembaruan webhook otomatis saat scrape bila HELIUS_API_KEY + PUBLIC_APP_URL HTTPS tersedia, inbox sinyal Firestore, polling di klien, serta analisa otomatis tiap sinyal lewat modul smart_money (/api/agent/whale-analyze) sebelum opsi auto-debate/auto-trade.

### Diubah

- TradingStore & AgentStore diinisialisasi dari root layout sehingga Auto-Trader, discovery berkala, Whale Scrapper, dan polling webhook tetap berjalan saat berpindah halaman; tab Peluang kini fokus ke scanner + status discovery, sedangkan Analisa Wallet memuat wallet analyzer dan Whale Scrapper dalam satu halaman.

## [1.4.0] - 2026-12-23

Rilis v1.4.0: sinkronisasi state trading & AI agent ke Cloud Firestore per pengguna.

### Ditambahkan

- Sinkronisasi cloud per pengguna: favorit, pair aktif, timeframe, portofolio paper, order & riwayat trading, routing model/preset/kustom, guardrails, otomasi, whale watchlist, playbook, debate, dan review mingguan disimpan di Cloud Firestore users/{uid}/appState/{trading|agent} melalui endpoint /api/state/[section], sehingga pengaturan tetap sama saat berpindah perangkat.
- Indikator status sinkron cloud dan tombol sinkron manual di menu akun TopNav (Menyimpan ke cloud / Tersinkron ke cloud / gagal sinkron dengan data tetap aman di lokal).

### Diubah

- localStorage kini menjadi cache offline per-uid (king-trade-solana-v1:{uid}, king-trade-agent-v1:{uid}, king-trade-sync-meta-v1:{uid}); data lama dimigrasikan sekali ke akun yang login dan di-seed ke cloud. Perubahan lokal di-push otomatis (debounce 600 ms) dan state cloud ditarik saat fokus, online, atau polling 60 detik.

### Keamanan

- Endpoint /api/state/[section] memakai UID dari ID token Firebase sehingga pengguna hanya dapat membaca/menulis state miliknya; penyimpanan hanya lewat server (service account) dengan validasi section dan batas ukuran 800 KB, sementara firestore.rules tetap menolak seluruh akses klien.

## [1.3.0] - 2026-12-23

Rilis v1.3.0: daftar lengkap koin Solana dari Jupiter API, urut market cap, dan penghapusan mini sparkline.

### Ditambahkan

- Pasar Solana di terminal kini memuat ±1.500+ koin verified dari Jupiter Token API v2 melalui endpoint /api/markets (cache server 60 detik, bisa dipaksa segar lewat tombol refresh): harga, perubahan 24 jam, volume, likuiditas, market cap, kategori, dan pencarian simbol/nama/mint.

### Diubah

- Daftar pasar selalu diurutkan berdasarkan market cap terbesar — termasuk saat memilih kategori (Semua, Favorit, L1, DeFi, Meme, Oracle, Stable, Lainnya). Baris menampilkan kapitalisasi pasar di bawah simbol dan dirender bertahap 100 baris dengan tombol Tampilkan lebih banyak.

### Dihapus

- Mini sparkline di sebelah harga dihapus dari TokenList beserta data sparkline di tipe dan store, sehingga nama/simbol token tidak lagi terpotong.

### Diperbaiki

- Grafik token baru memakai candle simulasi yang di-anchor ke harga live token masing-masing (tidak lagi meminjam candle SOL), format harga mikro menampilkan hingga 14 desimal, dan scanner AI hanya mengirim 250 koin bermarket cap terbesar agar prompt tetap ringkas.

## [1.2.0] - 2026-12-23

Rilis v1.2.0: katalog model OpenRouter terbaru dengan cache berkala, dropdown model yang bisa dicari, dan preset dinamis.

### Ditambahkan

- Dropdown Model Utama & Fallback di halaman AI Agent kini mendukung pencarian (nama, provider, ID model), menampilkan harga prompt/completion per 1M token dan panjang konteks, navigasi keyboard, serta penanda bila model tidak ada lagi di katalog.

### Diubah

- Katalog model OpenRouter kini diambil penuh dari GET https://openrouter.ai/api/v1/models (tidak lagi dipotong 80 model), diurutkan dari model terbaru, dengan cache 30 menit, tombol Refresh katalog (?refresh=1), penyajian cache live terakhir saat refresh gagal, dan daftar fallback yang diperbarui ke model terkini.
- Preset model hemat/seimbang/pro kini dibangun dinamis dari katalog yang tersedia; ID model lama yang sudah tidak ada di OpenRouter (gemini-2.5, gpt-4o, o3-mini, claude-3.x, deepseek-r1) diganti otomatis dengan model terkini yang valid saat preset/katalog dimuat.

### Diperbaiki

- Harga model variabel/negatif dari OpenRouter (mis. router otomatis) ditandai pricingUnknown sehingga tidak merusak estimasi biaya dan tidak dipilih otomatis oleh preset.

## [1.1.2] - 2026-12-23

Rilis v1.1.2: perbaikan gerbang login, logout, grafik candlestick, dan favicon logo King Trade.

### Diubah

- Favicon dan ikon aplikasi diganti dari logo Svelte menjadi logo King Trade (mahkota di atas gradient ungu-hijau): favicon.ico, favicon.svg, apple-touch-icon, icon-192, icon-512, dan site.webmanifest.

### Diperbaiki

- Gerbang autentikasi di +layout.svelte dipulihkan (sebelumnya terlewati oleh {#if true}) sehingga halaman Terminal, AI Agent, dan Panel Admin hanya tampil untuk pengguna Firebase yang sudah login dan disetujui.
- Grafik candlestick kembali termuat: request /api/candles dan /api/prices tidak lagi dikirim tanpa ID token (401) karena konten aplikasi tidak dirender sebelum sesi approved.
- Tombol Keluar kini mengakhiri sesi Firebase lalu mengarahkan pengguna ke layar login dengan window.location.replace sehingga tidak kembali ke tampilan aplikasi.

## [1.1.1] - 2026-12-23

Rilis v1.1.1: seluruh variabel env dari .env.example dideklarasikan di docker-compose.yml.

### Diubah

- docker-compose.yml kini mendeklarasikan seluruh variabel env dari .env.example (HOST, PORT, PUBLIC_FIREBASE_*, kredensial service account Firebase, OpenRouter, dan Solana) dengan nilai default, sehingga konfigurasi container cukup diisi melalui file .env.

## [1.1.0] - 2026-12-22

Rilis v1.1.0: autentikasi Firebase, persetujuan pengguna tertutup, Panel Admin Master, dan limit kuota AI harian.

### Ditambahkan

- Autentikasi Firebase (email/kata sandi, Google, dan reset kata sandi) yang membungkus seluruh aplikasi — halaman Terminal, AI Trading Room, serta endpoint /api/* hanya dapat diakses pengguna yang sudah login dan disetujui.
- Bootstrap Admin Master otomatis untuk pengguna pertama melalui dokumen meta/bootstrap atomik di Cloud Firestore.
- Panel Admin (/admin) untuk menyetujui atau menangguhkan pengguna, mencari dan memfilter pengguna, memantau pemakaian AI harian, serta mengatur limit kuota per pengguna.
- Limit kuota AI harian per pengguna (dailyAiRuns dan dailyAiCostUsd) yang ditegakkan di server untuk aksi scan peluang, analisa wallet, debat trade, dan review mingguan.
- Layar status akses (menunggu persetujuan / ditangguhkan), menu akun dengan progres pemakaian kuota, dan layar panduan setup Firebase bila environment belum lengkap.
- Endpoint baru: /api/health, /api/auth/config, /api/auth/session, /api/auth/me, /api/admin/users, dan /api/admin/users/[uid].
- Panduan setup Firebase (docs/AUTH_FIREBASE.md), firestore.rules yang menolak akses langsung klien, firebase.json, serta variabel Firebase di .env.example.

### Diubah

- Seluruh request API dari klien kini otomatis menyertakan ID token Firebase; endpoint /api/prices, /api/candles, dan /api/agent/* dilindungi gerbang autentikasi di hooks.server.ts.
- Healthcheck Docker beralih ke endpoint publik /api/health.

### Keamanan

- Firestore hanya diakses dari server melalui service account (REST API + verifikasi ID token via JWKS Google); aturan Firestore menolak seluruh baca/tulis langsung dari browser.
- Admin Master dilindungi dari penangguhan dan perubahan limit; pengguna berstatus menunggu atau ditangguhkan langsung ditolak server.

## [1.0.0] - 2026-12-22

Rilis publik pertama King Trade: terminal trading Solana Mode Paper Trading lengkap dengan AI Trading Room multi-agen.

### Ditambahkan

- Terminal trading Solana Mode Paper Trading dengan watchlist 9 token (SOL, JUP, RAY, WIF, BONK, JTO, PYTH, ORCA, POPCAT), pencarian, filter kategori, favorit, dan sparkline.
- Grafik candlestick real-time dengan timeframe 1m–1H, histogram volume, indikator MA(7/25), readout OHLCV, serta fallback data deterministik saat API eksternal tidak tersedia.
- Trade Panel Market & Limit dengan pengaturan slippage, biaya prioritas (Normal, Cepat, Turbo), estimasi output, Order Book interaktif, dan feed transaksi terbaru.
- Portofolio Paper Trading bersaldo awal 10,000 USDC, 12.5 SOL, dan 850 JUP lengkap dengan posisi, average entry, unrealized/realized PnL, order terbuka, riwayat transaksi, dan Reset Demo.
- Modal dompet Solana (Paper Trading Wallet, Phantom, Solflare, Backpack) dan persistensi state trading di localStorage.
- Halaman AI Trading Room (/agent) dengan 10 modul agen OpenRouter: pemindai peluang harian, Whale Tracker, analisa wallet, debat Bull/Bear/Chair, guardrails risiko, auto-paper trading, dan introspeksi mingguan dengan Playbook berversi.
- Endpoint API internal untuk harga, candle, katalog model OpenRouter, scan peluang, analisa wallet, debat trade, dan review mingguan.
- Dukungan deployment mandiri melalui Dockerfile multi-stage, docker-compose.yml, dan .env.example, serta dokumentasi PRD, arsitektur, dan desain agen AI.
- Indikator versi aplikasi di navigasi atas dan modal Versi & Changelog yang menampilkan riwayat rilis langsung di dalam aplikasi.
- Alur kerja Git: panduan docs/GIT_WORKFLOW.md, template pesan commit (.gitmessage), hook validasi commit (.githooks/commit-msg), dan skrip rilis (bun run release).

### Keamanan

- Mode Paper Trading aktif secara default; aplikasi tidak menyimpan private key maupun seed phrase dan seluruh transaksi berjalan dengan saldo virtual.
