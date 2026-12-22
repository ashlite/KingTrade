# King Trade — Terminal Trading Solana

Aplikasi web terminal trading ekosistem **Solana** dalam **Mode Paper Trading**, dibangun dengan **Bun**, **SvelteKit 3 (Svelte 5 Runes)**, **Tailwind CSS v4**, dan **TradingView Lightweight Charts v5**.

## Dokumentasi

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

## Menjalankan Proyek (Bun)

```bash
# Instal dependensi
bun install

# Jalankan server development
bun run dev -- --port 5173

# Cek tipe & diagnostik Svelte
bun run check

# Build produksi (@sveltejs/adapter-bun)
bun run build

# Pratinjau build produksi
bun run preview
```

> Semua transaksi berjalan aman dalam **Mode Paper Trading** tanpa menarik dana asli.
