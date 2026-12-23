# Desain Modul Agen AI — King Trade Agentic Auto-Trader (OpenRouter)

**Produk:** King Trade  
**Versi Desain:** 2.2  
**Tanggal:** 22 Desember 2026  
**Status:** Rancangan Teknis (Siap Diimplementasikan)

---

## 1. Tujuan & Visi

Modul **King Trade Agentic Auto-Trader** adalah sistem multi-agen otonom yang secara proaktif **mencari peluang trading setiap hari**, **memantau pergerakan whale/smart money**, melakukan **analisa paralel & diskusi (roundtable debate)** lintas modul AI spesialis, memvalidasi risiko, **mengeksekusi order** (Paper Trading secara default), dan **melakukan introspeksi mingguan** untuk merevisi strategi serta memori tiap agen berdasarkan performa nyata 7 hari terakhir.

Seluruh penalaran LLM berjalan melalui **OpenRouter**, sehingga pengguna dapat menentukan **model AI berbeda untuk setiap modul** (total **10 modul**) sesuai kecepatan, biaya, dan kualitas reasoning.

> **Prinsip Keamanan:** Secara default eksekusi berjalan di **Mode Paper Trading**. Agen **tidak pernah** menyimpan private key/seed phrase, dan **revisi mingguan tidak pernah boleh melonggarkan hard safety guardrails** (seperti `riskVeto` dan `maxDailyLossPct`).

---

## 2. Arsitektur End-to-End Agentic Auto-Trader + Feedback Loop Mingguan

```mermaid
flowchart TD
    subgraph DISC["Tahap 0 — Discovery & Sinyal Peluang (Otomatis)"]
        CRON["Jadwal Harian / Interval (Bun Scheduler)"] --> SCAN["opportunity_scanner\n(DexScreener Trending + Watchlist)"]
        WHALE_EV["Webhook Helius\n(Notifikasi Trading Wallet)"] --> SM["smart_money / Whale Scrapper\n(Top 100 Wallet / 3 Hari + Filter USD)"]
        MANUAL["Input Manual / Trigger Chart"] --> QUEUE
        SCAN -- "Top 3-5 Kandidat" --> QUEUE["Antrean Peluang\n(Dedup & Cooldown)"]
        SM -- "Whale Opportunity Signal" --> QUEUE
    end

    QUEUE --> DATA["Layer Data On-Chain & Pasar"]
    DATA --> M1["wallet_profiler"]
    DATA --> M2["pnl_auditor"]
    DATA --> M3["token_risk (Hak VETO)"]
    DATA --> M4["technical_analyst"]
    DATA --> M5["smart_money (Konteks Whale)"]

    M1 & M2 & M3 & M4 & M5 --> DEBATE["Roundtable Debate Room (OpenRouter)"]
    DEBATE --> BULL["debate_bull\n(Argumen Peluang)"]
    DEBATE --> BEAR["debate_bear / Risk Officer\n(Argumen Risiko & Veto)"]
    BULL & BEAR --> CHAIR["trading_chair\n(Keputusan Akhir JSON)"]

    CHAIR --> GUARD{"Hard Risk Guardrails\n(Confidence, Max Size, Daily Loss, Veto)"}
    GUARD -- "Lolos (Auto-Paper)" --> EXEC["Execution Engine\n(Paper Store / Jupiter Swap Draft)"]
    GUARD -- "Ditolak / Veto" --> HOLD["HOLD + Log Alasan"]
    GUARD -- "Mode Semi-Auto" --> HITL["Notifikasi Persetujuan Pengguna"]

    EXEC --> LOG["Audit Log: Sumber Sinyal, Transkrip Debat, Biaya Token & PnL"]
    HOLD --> LOG

    LOG -- "Evaluasi 7 Hari (Cron Mingguan / Manual)" --> RETRO["weekly_retrospective\n(Introspeksi & Revisi Mingguan)"]
    RETRO --> PB["Agent Playbook & Memori Terversi (v1, v2, ...)\n+ Usulan Tuning Parameter"]
    PB -. "Konteks Pelajaran & Bobot Terbaru" .-> SCAN & SM & M1 & M2 & M3 & M4 & BULL & BEAR & CHAIR
```

---

## 3. Daftar 10 Modul AI & Tugasnya

### A. Modul Pencari Peluang & Pemicu (Discovery)
| ID Modul | Nama | Tugas Utama | Sumber Data |
| --- | --- | --- | --- |
| `opportunity_scanner` | **Daily Opportunity Finder** | Memindai pasar Solana secara terjadwal (misal tiap pagi/interval 4 jam), menyaring lonjakan volume, likuiditas sehat, dan momentum harga untuk memilih **3–5 kandidat terbaik** sebelum masuk diskusi multi-agen. | Jupiter Token API v2 via `/api/markets` (250 koin market cap teratas dikirim ke scanner), `/api/candles` |
| `smart_money` | **Whale Scrapper (Smart Money)** | Mencari & memperbarui posisi **100 wallet top setiap 3 hari** (otomatis/manual), lalu menerima notifikasi webhook saat wallet trading, menganalisa sinyalnya, dan meneruskan sinyal signifikan ke **Antrean Peluang → Auto-Trade Pipeline**. | Webhook Helius Enhanced TX (`/api/webhooks/whale`) / Whale Scrapper API / Watchlist Wallet |

### B. Modul Analis (Round 1 — Paralel)
| ID Modul | Nama | Tugas Utama | Tool Data |
| --- | --- | --- | --- |
| `wallet_profiler` | **Wallet Profiler** | Membaca komposisi saldo, usia, frekuensi tx, gaya trading (`Holder`, `Swing`, `Scalper`, `Sniper`), dan protokol utama wallet target atau whale pemicu. | Solana RPC / Helius TX API |
| `pnl_auditor` | **Portfolio & PnL Auditor** | Menghitung realized/unrealized PnL, win rate, drawdown, dan pola *overtrading* atau konsentrasi portofolio. | Riwayat swap on-chain / Store |
| `token_risk` | **Token Risk Scanner** | Memeriksa Mint/Freeze Authority, konsentrasi Top 10 holders, kedalaman & status lock LP, serta indikasi *wash trading*. Memiliki hak **VETO** jika risiko kritis. | DexScreener / Mint metadata |
| `technical_analyst` | **Technical Analyst** | Membaca struktur harga `MA(7/25)`, volume, spread order book, momentum multi-timeframe, dan level support/resistance. | `/api/candles`, Order Book |

### C. Modul Diskusi & Pengambilan Keputusan (Round 2–3)
| ID Modul | Nama | Tugas Utama |
| --- | --- | --- |
| `debate_bull` | **Bull Advocate** | Menyusun tesis terbaik untuk masuk/menahan posisi berdasarkan laporan semua analis dan konteks pemicu. |
| `debate_bear` | **Bear Advocate / Risk Officer** | Membantah tesis Bull, menyoroti risiko *exit liquidity*, FOMO, manipulasi volume, dan menetapkan batas risiko. |
| `trading_chair` | **Trading Chair (Final Decision)** | Menimbang seluruh argumen + putaran sanggahan, lalu menghasilkan keputusan JSON terstruktur: `action`, `confidence`, `allocationPct`, `slippagePct`, `stopLossPct`, `takeProfitPct`, dan `reasoning`. |

### D. Modul Evaluasi & Pembelajaran Berkala (Feedback Loop)
| ID Modul | Nama | Tugas Utama | Sumber Data |
| --- | --- | --- | --- |
| `weekly_retrospective` | **Weekly Introspection & Revision Engine** | Berjalan setiap **7 hari** (atau manual), mengaudit seluruh transaksi, transkrip debat, sinyal whale, peluang scanner yang terlewat, dan efektivitas guardrails. Menghasilkan **laporan evaluasi mingguan**, **pembaruan Playbook/memori per agen**, dan **rekomendasi revisi parameter** (misal bobot argumen, ambang `minConfidence`, `SL/TP`, dan daftar hitam whale/token berkinerja buruk). | Audit Log 7 hari, `trades`, `debateTranscript`, performa per pemicu |

---

## 4. Alur Otomatisasi Discovery → Diskusi → Auto-Trade → Introspeksi

### 4.1 Jalur Discovery Berkala (`opportunity_scanner`)
1. Saat **Auto-Trader ON** dan `dailyScanEnabled` aktif, **scheduler server** (`init` hook SvelteKit / cron `/api/cron/automation`, lihat `src/lib/server/automation.ts`) menjalankan discovery secara berkala untuk pengguna approved selama jumlah **posisi terbuka < `maxConcurrentPositions`** — tanpa memerlukan browser terbuka.
2. **Intensitas pencarian** diatur di Agent Settings (`discoveryIntensity`): `low` = tiap 4 jam, `medium` = tiap 1 jam (default), `high` = tiap 15 menit, atau `custom` (5–1440 menit). Menyalakan Auto-Trader menandai discovery pertama untuk dijalankan pada tick server berikutnya; status & hitung mundur (`nextDiscoveryAt`) disimpan di state agen dan tampil di tab **Peluang**.
3. Jika slot posisi penuh, budget LLM harian habis, atau kuota AI habis (`429`), discovery otomatis dijeda (`discoveryPausedUntil`) dan menampilkan alasannya. Discovery dilanjutkan otomatis setelah posisi ditutup / reset kuota 00:00 WIB.
4. *Pre-filter* deterministik menyaring likuiditas (`>= $200K`) dan volume 24 jam (`>= $500K`).
5. `opportunity_scanner` memberi skor peluang (`0–100`) & merangkum alasan masuk untuk **3–5 kandidat teratas**.
6. Kandidat masuk ke **Top Opportunities**; jika `autoDebateScanner` aktif dan skor `>= minOpportunityScore`, kandidat yang belum dipegang/di-debat dalam cooldown diteruskan ke diskusi multi-agen. Pada mode `auto-paper`, siklus memproses kandidat sampai slot posisi penuh; pada `semi-auto`/`advisory` dibatasi 1 kandidat per siklus agar tidak membanjiri antrean.

### 4.2 Jalur Whale Scrapper & Webhook Trading (`smart_money` → Auto-Trade)
1. **Whale Scrapper** mencari & memperbarui posisi **100 wallet top** setiap **3 hari** (otomatis oleh scheduler server, atau tombol manual **Scrape Sekarang**). Data wallet, peringkat, posisi, dan waktu scrape terakhir disimpan di state agen dan disinkronkan ke cloud.
2. Jika `HELIUS_API_KEY`, `WHALE_WEBHOOK_SECRET`, dan `PUBLIC_APP_URL` (HTTPS publik) tersedia, saat scrape server mendaftarkan/memperbarui **webhook Helius** (`/api/webhooks/whale?uid=...&secret=...`) untuk seluruh wallet yang dipantau.
3. Saat wallet trading, webhook menerima transaksi (Helius enhanced `SWAP` atau format ringkas kustom), memfilter wallet aktif & nilai transaksi `>= minWhaleTxUsd`, lalu menyimpan sinyal ke inbox Firestore pengguna. **Scheduler server** memproses inbox secara berkala: **menganalisa sinyal otomatis** lewat modul `smart_money` (`runWhaleAnalyzeTask`), menyimpan hasil ke state agen, lalu melakukan ack inbox — klien tidak perlu polling.
4. Sinyal **tidak** langsung *blind copy-trade* — wajib melewati `token_risk`, `technical_analyst`, debat Bull vs Bear, `trading_chair`, dan guardrails (`whaleAntiChase`, dll.).
5. Jika `autoTradeWhaleSignals` aktif dan seluruh guardrails lolos, order dieksekusi server di **Mode Auto-Paper** (atau menunggu konfirmasi pengguna pada mode `Semi-Auto`).

### 4.3 Jalur Introspeksi & Revisi Mingguan (`weekly_retrospective`)
1. **Pemicu:** Cron/scheduler server mingguan sesuai `weeklyReviewEnabled`, `weeklyReviewDay`, dan `weeklyReviewHourWib` (default: **Minggu, 21:00 WIB**) atau tombol **Jalankan Review Mingguan** di UI. Mode `auto-apply-bounded` diterapkan server; mode `review-and-approve` menyimpan laporan berstatus `pending_approval` untuk disetujui di UI.
2. **Data yang Diaudit (jendela 7 hari terakhir):**
   - Total trade, Win Rate, Profit Factor, Max Drawdown, Realized/Unrealized PnL, dan biaya OpenRouter.
   - Performa dipisah per **sumber pemicu**: `daily-scan`, `whale-signal`, dan `manual`.
   - **Kalibrasi per agen:** seberapa sering argumen `debate_bull` terlalu optimistis (*false positive*), seberapa akurat peringatan `debate_bear`, dan apakah `trading_chair` overconfident pada token tertentu.
   - **Evaluasi Whale & Token:** wallet whale mana yang konsisten memberi profit vs rugi (kandidat *pause/demote*).
   - **Missed Opportunities:** sinyal yang ditolak guardrails namun ternyata naik signifikan (atau sebaliknya, kerugian yang berhasil dicegah oleh `riskVeto`).
3. **Output Revisi (Berversi):**
   - **Playbook / Lessons Learned (`vN`)**: catatan aturan ringkas per agen yang otomatis disuntikkan ke *system prompt* agen pada minggu berikutnya (maksimal 5–8 poin aktif per agen agar prompt tetap fokus dan hemat token).
   - **Usulan Perubahan Parameter (Delta Terbatas)**: misalnya menaikkan `minConfidence` dari `70` → `75`, memperketat `whaleAntiChase`, menyesuaikan `stopLossPct`, atau menurunkan prioritas wallet whale tertentu.
4. **Mekanisme Persetujuan & Rollback:**
   - Default mode **`Review & Approve`**: usulan revisi tampil sebagai *diff* (`sebelum → sesudah`) agar disetujui pengguna sekali klik.
   - Opsi mode **`Auto-Apply Bounded`**: menerapkan revisi Playbook & penyesuaian parameter kecil otomatis di dalam batas aman (*min/max bounds* yang dikunci).
   - **Versioning & Rollback:** setiap revisi menyimpan snapshot (`playbook_v1`, `playbook_v2`, …) sehingga pengguna bisa **mengembalikan (rollback)** ke versi minggu sebelumnya kapan saja.
   - **Invariants (Tidak Boleh Diubah AI):** `weekly_retrospective` **dilarang keras** mematikan `riskVeto`, menaikkan `maxDailyLossPct`, atau menaikkan `maxPositionPct` melampaui batas keras yang ditetapkan pengguna.

---

## 5. Integrasi OpenRouter & Pemilihan Model per Modul

Semua panggilan LLM diarahkan ke `POST https://openrouter.ai/api/v1/chat/completions` dengan `OPENROUTER_API_KEY` di server. Daftar model aktif & harga token ditarik **penuh** dari `GET https://openrouter.ai/api/v1/models` melalui `GET /api/agent/models`, diurutkan dari model terbaru, dengan cache in-memory **30 menit** (bisa dipaksa segar via `?refresh=1`). Jika OpenRouter gagal dihubungi, server memakai katalog live terakhir yang tersimpan di cache; bila belum ada cache sama sekali, dipakai daftar fallback lokal (`FALLBACK_OPENROUTER_MODELS`, berisi model terkini). Model dengan harga negatif/variabel ditandai `pricingUnknown` dan tidak dipilih otomatis oleh preset.

Pada dropdown **Model Utama** dan **Fallback** (komponen `ModelSelect.svelte`), pengguna dapat mencari model berdasarkan nama, provider, atau ID; setiap item menampilkan harga prompt/completion per 1M token dan panjang konteks. Preset `hemat`, `seimbang`, dan `pro` dibangun dinamis dari katalog yang tersedia oleh `buildRoutingPreset(preset, models)`: model preferensi dipakai lebih dulu, lalu diganti otomatis berdasarkan harga (hemat/seimbang) atau kebaruan (pro) bila ID preferensi tidak ada di katalog.

### Contoh `ModelRoutingConfig` (10 Modul AI)

> Contoh berikut adalah hasil preset `seimbang` dengan katalog saat ini; nilai aktual dihitung ulang dari katalog live ketika preset diterapkan atau katalog dimuat.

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
    "weeklyReviewDay": "Minggu",
    "weeklyReviewHourWib": 21,
    "weeklyApplyMode": "review-and-approve"
  },
  "budget": {
    "maxCostPerRunUsd": 0.15,
    "maxDailyCostUsd": 2.0
  }
}
```

> **Preset Cepat di UI:** **Hemat (Fast/Low Cost)**, **Seimbang (Balanced)**, **Reasoning Maksimal (Pro)**, atau **Kustom per Modul**. *(Disarankan memakai model reasoning kuat khusus untuk `trading_chair`, `token_risk`, dan `weekly_retrospective`.)*

---

## 6. Guardrails Eksekusi Agentic Auto-Trader

Sebelum eksekusi diizinkan, mesin deterministik (non-LLM) wajib memvalidasi:
1. **`minConfidence`:** Skor keyakinan `trading_chair` minimal (default `70/100`).
2. **`maxPositionPct`:** Batas maksimum ukuran per order terhadap total ekuitas (default `10%`).
3. **`maxConcurrentPositions`:** Batas jumlah posisi terbuka simultan (default `5` token).
4. **`maxDailyLossPct`:** *Kill switch* otomatis jika kerugian harian melebihi batas (default `5%`).
5. **`riskVeto`:** Jika `token_risk` mendeteksi risiko kritis (`mintAuthority` aktif pada token baru atau likuiditas `< $100K`), order beli otomatis diblokir.
6. **`whaleAntiChase`:** Untuk sinyal whale, blokir pembelian jika harga sudah naik `> maxChasePct` (default `8%`) dari harga entry whale.
7. **`dedup & cooldownSeconds`:** Cegah eksekusi ganda dari sinyal scanner/whale yang bertumpuk pada token yang sama.
8. **`maxSlippagePct`:** Batas keras toleransi slippage (default `1.0%`).
9. **`playbookBounds`:** Revisi dari `weekly_retrospective` hanya boleh mengubah catatan Playbook dan menggeser parameter lunak di dalam batas aman (tidak bisa menonaktifkan guardrails keras di atas).
10. **Audit Trail Lengkap:** Setiap keputusan menyimpan pemicu, versi Playbook aktif, transkrip debat, model OpenRouter yang dipakai, estimasi biaya token, dan ID transaksi.

---

## 7. Kontrak API Internal (Rencana)

> **Proteksi & Kuota (v1.1.0):** Seluruh endpoint `/api/agent/*` mewajibkan sesi **Firebase Authentication** yang sudah login dan disetujui **Admin Master** (Bearer ID token diverifikasi di `src/hooks.server.ts`), termasuk `/api/agent/models`. Aksi AI (`scan-opportunities`, `analyze-wallet`, `debate-trade`, `weekly-review`) tunduk pada limit kuota harian pengguna (`dailyAiRuns`, `dailyAiCostUsd`; reset 00:00 WIB): setiap aksi dihitung 1 run + estimasi biaya OpenRouter, dan bila habis server membalas `429` (`AI_RUN_LIMIT` / `AI_COST_LIMIT`). Pengguna berstatus `pending`/`suspended` ditolak `403`. Lihat [AUTH_FIREBASE.md](AUTH_FIREBASE.md).

| Endpoint | Metode | Fungsi |
| --- | --- | --- |
| `/api/agent/models` | `GET` | Katalog penuh model & harga token dari OpenRouter (cache 30 menit; `?refresh=1` untuk memaksa pembaruan). |
| `/api/agent/scan-opportunities` | `POST` | Menjalankan `opportunity_scanner` dan mengembalikan Top 3–5 kandidat peluang harian. |
| `/api/agent/whale-scraper` | `GET` / `POST` | `GET` status ketersediaan webhook; `POST` menjalankan Whale Scrapper (100 wallet top + update posisi) dan mendaftarkan/memperbarui webhook Helius bila env tersedia. |
| `/api/agent/whale-signals` | `GET` / `POST` | `GET` mengambil antrean sinyal webhook pengguna; `POST` ack (`ackIds`). Scheduler server memproses & meng-ack inbox secara otomatis tanpa browser. |
| `/api/cron/automation` | `GET` / `POST` (publik + `CRON_SECRET`) | Memicu satu siklus otomasi server untuk seluruh pengguna approved (atau `?uid=` tertentu). Opsional bila memakai cron eksternal; scheduler internal sudah aktif default. `POST` dengan body form perlu `Content-Type: application/json` agar lolos CSRF SvelteKit. |
| `/api/agent/whale-analyze` | `POST` | Menganalisa satu sinyal trading whale dengan modul `smart_money` (dipanggil otomatis setelah webhook/simulasi). |
| `/api/webhooks/whale` | `POST` (publik + secret) | Menerima notifikasi trading wallet dari Helius, memfilter wallet aktif & ambang USD, lalu menyimpan sinyal ke inbox Firestore pengguna. |
| `/api/agent/analyze-wallet` | `POST` | Menjalankan `wallet_profiler` + `pnl_auditor` + opsi `token_risk`. |
| `/api/agent/scan-token` | `POST` | Menjalankan `token_risk` untuk alamat mint SPL tertentu. |
| `/api/agent/debate-trade` | `POST` | Menjalankan pipeline penuh Round 1→3 (memuat Playbook aktif terbaru) dan mengembalikan transkrip debat + proposal order tervalidasi guardrails. |
| `/api/agent/weekly-review` | `POST` / `GET` | Menjalankan atau mengambil riwayat laporan `weekly_retrospective` + usulan revisi Playbook. |
| `/api/agent/playbook` | `GET` / `POST` | Mengambil versi Playbook aktif, menyetujui revisi mingguan, atau melakukan **rollback** ke versi sebelumnya. |

### Contoh Response `POST /api/agent/weekly-review`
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
    { "module": "debate_bull", "note": "Terlalu agresif pada memecoin saat volume turun >20%." },
    { "module": "debate_bear", "note": "Akurat mencegah 2 entry berisiko tinggi (hemat estimasi -$190)." }
  ],
  "proposedPlaybookVersion": 2,
  "playbookUpdates": [
    { "targetModule": "opportunity_scanner", "rule": "Prioritaskan token dengan likuiditas >= $500K dan rasio volume/likuiditas sehat." },
    { "targetModule": "debate_bull", "rule": "Wajib turunkan keyakinan jika harga memecoin sudah naik >12% dalam 4 jam." }
  ],
  "proposedParameterChanges": [
    { "key": "minConfidence", "from": 70, "to": 74, "reason": "Trade dengan confidence 70-73 minggu ini mencatat win rate 33%." },
    { "key": "whaleAntiChasePct", "from": 8, "to": 6, "reason": "Entry >6% di atas whale rata-rata terkena pullback cepat." }
  ],
  "status": "pending_approval",
  "source": "live"
}
```

---

## 8. Rencana Integrasi UI di King Trade

1. **Halaman / Drawer `AI Trading Room` (`/agent`):**
   - **Tab 1 — Peluang:** antrean **Top Opportunities** harian, tombol **Scan Sekarang**, panel **Status Discovery Otomatis** (slot posisi terbuka, intensitas & interval, hitung mundur scan berikutnya, alasan jeda seperti slot penuh/kuota/budget, ringkasan scan terakhir, status aksi terakhir scheduler server), dan toggle **Auto-Trader** di header.
   - **Tab 2 — Analisa Wallet:** input alamat publik Solana, profil wallet, skor risiko, audit PnL, **satu kesatuan dengan Whale Scrapper & Smart Money Tracker**: status scrape terakhir/berikutnya, status webhook trading, tombol **Scrape Sekarang** (100 wallet top / 3 hari), form wallet manual, daftar wallet top beserta posisi terupdate, dan feed sinyal trading (webhook/simulasi) dengan hasil analisa otomatis serta tombol **Verifikasi AI**.
   - **Tab 3 — Diskusi & Eksekusi AI:** pilih token/sinyal, mode (`Advisory` / `Semi-Auto` / `Auto-Paper`), ruang transkrip debat (Bull vs Bear vs Chair), versi Playbook aktif, checklist guardrails, dan tombol eksekusi.
   - **Tab 4 — Introspeksi Mingguan & Playbook:** tombol **Jalankan Review 7 Hari**, kartu ringkasan performa per sumber sinyal & kalibrasi tiap agen, *diff* usulan revisi (`sebelum → sesudah`), tombol **Setujui Revisi**, dan riwayat versi dengan tombol **Rollback**.
   - **Tab 5 — Pengaturan Model (OpenRouter) & Guardrails:** pemilihan model utama & fallback untuk **10 modul AI** lewat dropdown yang bisa dicari (nama/provider/ID, lengkap dengan harga & konteks), tombol **Refresh katalog** untuk mengambil daftar terbaru dari OpenRouter API, preset cepat dinamis (`hemat`/`seimbang`/`pro`) yang menyesuaikan katalog terkini, toggle Discovery Otomatis, **Intensitas Pencarian Peluang** (`Rendah` 4 jam / `Sedang` 1 jam / `Tinggi` 15 menit / `Kustom` 5–1440 menit), `minOpportunityScore`, toggle Whale Scrapper otomatis, toggle **Introspeksi Mingguan Otomatis** + hari/jam WIB, guardrail termasuk **Max Posisi Terbuka (jumlah / `maxConcurrentPositions`, 1–50)** dan **Max Posisi (%)**, ambang whale, batas biaya, dan *kill switch*. Seluruh konfigurasi agen, watchlist whale, playbook, dan riwayat debate/review disinkronkan ke Cloud Firestore (`users/{uid}/appState/agent`) sehingga sama di semua perangkat yang login dengan akun yang sama. Semua operasi otomatis dijalankan scheduler/cron server, bukan browser.
2. **Shortcut di Terminal Utama:**
   - Tombol **Cek Risiko AI** di `TokenHeader.svelte`.
   - Tombol **Minta Diskusi AI** di `TradePanel.svelte`.
   - Tombol **Analisa Wallet Terhubung** di `WalletModal.svelte`.
   - Badge status & *kill switch* **Auto-Trader ON/OFF** di `TopNav.svelte`.

---

## 9. Konfigurasi Environment (`.env`)

Jangan pernah commit `.env` ke repository:

```env
# OpenRouter (satu API key untuk seluruh 10 model multi-agen)
OPENROUTER_API_KEY=sk-or-v1-your_openrouter_key
OPENROUTER_SITE_URL=http://localhost:5173
OPENROUTER_APP_NAME=King Trade

# Sumber data on-chain Solana & webhook Whale Scrapper (opsional)
HELIUS_API_KEY=your_helius_api_key
SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=your_helius_api_key
# URL publik HTTPS aplikasi untuk pendaftaran webhook Helius
PUBLIC_APP_URL=https://kingtrade.example.com
# Secret verifikasi endpoint publik /api/webhooks/whale
WHALE_WEBHOOK_SECRET=generate_random_secret_min_32_chars

# Otomasi server (cron) — berjalan tanpa browser
# Secret endpoint GET/POST /api/cron/automation (Authorization: Bearer / x-cron-secret / ?secret=)
CRON_SECRET=generate_random_secret_min_32_chars
# Scheduler internal ala cron (default aktif; set false bila memakai cron eksternal saja)
AUTOMATION_SCHEDULER_ENABLED=true
# Interval tick scheduler internal (detik, 10–3600, default 60)
AUTOMATION_TICK_SECONDS=60
```

Tanpa `OPENROUTER_API_KEY`, seluruh alur **Discovery Otomatis**, **Whale Scrapper**, **Roundtable Debate**, **Introspeksi Mingguan & Revisi Playbook**, **pemilihan model per modul**, dan **Auto-Paper Execution** tetap dapat diuji dalam mode **simulasi deterministik** (`source: "simulated"`). Tanpa `HELIUS_API_KEY` + `WHALE_WEBHOOK_SECRET` + `PUBLIC_APP_URL` (HTTPS publik), Whale Scrapper tetap mencari & memperbarui posisi 100 wallet top dalam mode simulasi; jika hanya `WHALE_WEBHOOK_SECRET` yang diisi, endpoint `/api/webhooks/whale` tetap dapat menerima webhook manual dari provider lain, sedangkan pendaftaran webhook otomatis ke Helius membutuhkan `HELIUS_API_KEY` dan URL publik HTTPS. Namun seluruh fitur agen tetap berada di balik login **Firebase Authentication** dan persetujuan **Admin Master** serta tunduk pada limit kuota AI harian pengguna (lihat [AUTH_FIREBASE.md](AUTH_FIREBASE.md)); env Firebase (`PUBLIC_FIREBASE_*` + kredensial service account) wajib diisi.
