# King Trade — Terminal Trading Solana

**Versi:** `1.0.0` (Semantic Versioning) — riwayat lengkap ada di [CHANGELOG.md](CHANGELOG.md) dan di modal **Versi & Changelog** dalam aplikasi.

Aplikasi web terminal trading ekosistem **Solana** dalam **Mode Paper Trading**, dibangun dengan **Bun**, **SvelteKit 3 (Svelte 5 Runes)**, **Tailwind CSS v4**, dan **TradingView Lightweight Charts v5**.

## Dokumentasi

- [CHANGELOG.md](CHANGELOG.md) — daftar changelog & versi rilis (format Keep a Changelog).
- [Panduan Git, Konvensi Commit, Rilis & Changelog](docs/GIT_WORKFLOW.md) — aturan commit message, branching, Semantic Versioning, release tag, dan kewajiban memperbarui changelog setiap perubahan.
- [Product Requirements Document (PRD)](docs/PRD.md) — visi produk, fitur utama, batasan, dan roadmap.
- [Dokumentasi Arsitektur](docs/ARCHITECTURE.md) — struktur proyek, alur data, API internal, manajemen state, dan catatan teknis.
- [Desain Agentic Auto-Trader (Multi-Agen & OpenRouter)](docs/AI_AGENT.md) — pemindai peluang harian, sinyal Whale Tracker ke auto-trade, analisa wallet, diskusi Bull/Bear/Chair, introspeksi & revisi mingguan (Playbook berversi), guardrails risiko, dan pemilihan model OpenRouter untuk 10 modul AI.

## Fitur Utama

- **Pasar & Watchlist Solana** (`SOL`, `JUP`, `RAY`, `WIF`, `BONK`, `JTO`, `PYTH`, `ORCA`, `POPCAT`) dengan pencarian, filter kategori, favorit, dan sparkline.
- **Grafik Candlestick Real-Time** dengan timeframe `1m`–`1H`, histogram volume, indikator `MA(7/25)`, dan OHLCV readout.
- **Trade Panel (Market & Limit)** dengan pengaturan slippage, biaya prioritas (`Normal`, `Cepat`, `Turbo`), dan estimasi output.
- **Order Book & Transaksi Terbaru** dengan klik harga untuk mengisi form Limit Order.
- **Portofolio Paper Trading** (`10,000 USDC`, `12.5 SOL`, `850 JUP`) tersimpan di `localStorage` lengkap dengan Unrealized/Realized PnL, Order Terbuka, Riwayat, dan tombol `Reset Demo`.
- **Modal Dompet Solana** mendukung mode Paper Trading serta deteksi ekstensi Phantom, Solflare, dan Backpack.
- **AI Trading Room (`/agent`)** — 10 modul agen OpenRouter: pemindai peluang harian, Whale Tracker, analisa wallet, debat Bull/Bear/Chair, guardrails risiko, auto-paper trading, dan introspeksi mingguan dengan Playbook berversi.
- **Versi & Changelog di Aplikasi** — badge versi di navigasi atas membuka modal riwayat rilis di halaman Terminal maupun AI Agent.

## Versi & Changelog di Aplikasi

- **Versi aplikasi** dibaca dari `package.json` (`version`) dan ditampilkan sebagai badge `v1.0.0` di `TopNav` (halaman `/` dan `/agent`). Klik badge tersebut untuk membuka modal **Versi & Changelog**.
- **Modal Versi & Changelog** menampilkan versi aktif, tanggal rilis terbaru, ringkasan rilis, serta daftar perubahan per kategori: `Ditambahkan`, `Diubah`, `Usang`, `Dihapus`, `Diperbaiki`, dan `Keamanan`.
- **Sumber data tunggal:** `src/lib/changelog.json`. File ini dipakai oleh modal aplikasi dan oleh skrip rilis untuk membuat ulang [CHANGELOG.md](CHANGELOG.md).
- **Setiap perubahan wajib dicatat** di bagian `Unreleased` pada `src/lib/changelog.json`. Saat rilis, `bun run release <patch|minor|major>` memindahkan entri tersebut menjadi versi baru, memperbarui `package.json`, membuat ulang `CHANGELOG.md`, membuat commit `chore(release): rilis vX.Y.Z`, dan annotated tag `vX.Y.Z`.

## Git & Rilis

Repositori memakai **Conventional Commits**, **Semantic Versioning**, dan **Keep a Changelog**; detail lengkap ada di [docs/GIT_WORKFLOW.md](docs/GIT_WORKFLOW.md).

```bash
# Sekali per clone: aktifkan hook validasi commit & template pesan
git config core.hooksPath .githooks
git config commit.template .gitmessage

# Format commit wajib: <tipe>(<scope>): <deskripsi>
# Contoh: feat(ui): tambahkan modal versi dan changelog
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

> Semua transaksi berjalan aman dalam **Mode Paper Trading** tanpa menarik dana asli.
