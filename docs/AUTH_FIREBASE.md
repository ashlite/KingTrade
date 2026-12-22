# Autentikasi Firebase, Persetujuan Pengguna & Limit AI — King Trade

Dokumen ini menjelaskan cara menyiapkan **Firebase Authentication** + **Cloud Firestore** untuk King Trade, cara kerja **approval pengguna tertutup**, **Admin Master**, serta **limit kuota AI** per pengguna.

> **Prinsip:** Browser hanya memakai Firebase Web SDK untuk login dan mengirim ID token ke server. Seluruh akses data pengguna & pemakaian AI dilakukan **di server** melalui service account (Firestore REST API). Firestore tidak pernah diakses langsung dari browser; `firestore.rules` menolak semua baca/tulis klien.

---

## 1. Arsitektur & Alur Akses

```mermaid
flowchart TD
    A["Pengguna membuka aplikasi"] --> B{"Sudah login Firebase?"}
    B -- Belum --> C["AuthScreen\nMasuk / Daftar / Google / Reset Kata Sandi"]
    C --> D["POST /api/auth/session\n(Bearer ID token)"]
    B -- Sudah --> D
    D --> E{"meta/bootstrap ada?"}
    E -- Belum --> F["Pengguna pertama = Admin Master\nrole admin, approved, bebas kuota"]
    E -- Sudah --> G{"users/{uid} ada?"}
    G -- Belum --> H["Buat profil baru\nstatus pending, limit default"]
    G -- Sudah --> I["Baca status, limit, dan pemakaian"]
    F --> J["Aplikasi terbuka\n(/ dan /agent)"]
    H --> K["Layar Menunggu Persetujuan\npolling status tiap 20 detik"]
    I -- approved --> J
    I -- suspended --> L["Layar Akses Ditangguhkan"]
    J --> M["Admin Master di /admin\nsetujui / tangguhkan / atur limit"]
```

Komponen utama:

| Bagian | Lokasi | Peran |
| --- | --- | --- |
| Firebase Web SDK | `src/lib/firebase/client.ts`, `src/lib/auth.svelte.ts` | Login email/kata sandi, Google, reset kata sandi, kelola sesi & ID token |
| Env publik | `src/env.ts` (`$app/env/public`) | `PUBLIC_FIREBASE_*` dibaca saat runtime (tanpa rebuild) |
| Gerbang UI | `src/routes/+layout.svelte` | Menampilkan AuthScreen / layar menunggu / ditangguhkan / setup sebelum konten aplikasi |
| Gerbang API | `src/hooks.server.ts` | Melindungi seluruh `/api/*` kecuali `/api/health`, `/api/auth/*`, dan `/api/webhooks/*` (webhook wajib memverifikasi `WHALE_WEBHOOK_SECRET` sendiri) |
| Verifikasi token | `src/lib/server/firebase.ts` (`jose` + JWKS Google) | Memverifikasi ID token Firebase tanpa `firebase-admin` |
| Firestore REST | `src/lib/server/firebase.ts`, `src/lib/server/state.ts` | Baca/tulis `meta/bootstrap`, `users/{uid}`, dan state pengguna `users/{uid}/appState/{trading\|agent}` via service account |
| Logika auth & kuota | `src/lib/server/auth.ts` | Bootstrap Admin Master, approval, limit, pencatatan pemakaian AI |
| Panel Admin | `src/routes/admin/+page.svelte`, `src/lib/components/AdminUserCard.svelte` | Persetujuan, penangguhan, pengaturan limit, statistik |

---

## 2. Menyiapkan Firebase Project

Lakukan sekali untuk setiap lingkungan (development / produksi). Anda bisa memakai satu project Firebase untuk keduanya atau project terpisah.

### 2.1 Buat project & aplikasi web

1. Buka [Firebase Console](https://console.firebase.google.com) → **Add project** (atau pilih project yang ada). Catat **Project ID**.
2. Di halaman project → **Add app** → pilih **Web (`</>`)** → beri nama (mis. `King Trade Web`) → **Register app**.
3. Salin nilai konfigurasi Firebase Web: `apiKey`, `authDomain`, `projectId`, `appId`.

### 2.2 Aktifkan Authentication

1. Menu **Build → Authentication → Get started**.
2. Tab **Sign-in method**:
   - **Email/Password** → **Enable** → Save (wajib).
   - **Google** → **Enable** → pilih project support email → Save (opsional; diperlukan untuk tombol **Lanjutkan dengan Google**).
3. Tab **Settings → Authorized domains**: pastikan `localhost` terdaftar (default) dan tambahkan domain produksi Anda (mis. `trade.example.com`). Tanpa ini login Google akan gagal dengan error `auth/unauthorized-domain`.

### 2.3 Buat Cloud Firestore & terapkan aturan keamanan

1. Menu **Build → Firestore Database → Create database** → pilih **Production mode** → pilih region terdekat (mis. `asia-southeast2` Jakarta) → Create.
2. Terapkan `firestore.rules` dari root repositori (isinya menolak seluruh akses langsung dari klien):
   - **Cara console:** Firestore → tab **Rules** → tempel isi `firestore.rules` → **Publish**.
   - **Cara CLI:** `firebase deploy --only firestore:rules` (file `firebase.json` sudah tersedia di repositori).

### 2.4 Buat service account untuk server

1. **Project settings (ikon gerigi) → Service accounts** → **Generate new private key** → unduh file JSON.
2. File ini **rahasia** — jangan pernah di-commit atau dikirim ke browser. Isinya dipakai untuk env server (bagian 3.2).

---

## 3. Konfigurasi Environment

Salin `.env.example` menjadi `.env` (file `.env` sudah di-ignore Git) lalu isi variabel berikut.

### 3.1 Variabel publik (Firebase Web SDK)

| Variabel | Contoh | Sumber |
| --- | --- | --- |
| `PUBLIC_FIREBASE_API_KEY` | `AIzaSy...` | Config Web App → `apiKey` |
| `PUBLIC_FIREBASE_AUTH_DOMAIN` | `king-trade-xxxx.firebaseapp.com` | Config Web App → `authDomain` |
| `PUBLIC_FIREBASE_PROJECT_ID` | `king-trade-xxxx` | Config Web App → `projectId` |
| `PUBLIC_FIREBASE_APP_ID` | `1:1234567890:web:abcdef123456` | Config Web App → `appId` |

Nilai publik ini aman terlihat di browser dan **dibaca saat runtime** oleh `$app/env/public` — setelah mengubah `.env` cukup restart server (tidak perlu build ulang).

### 3.2 Variabel rahasia server (Firebase Admin / service account)

Pilih **salah satu** format:

| Format | Variabel |
| --- | --- |
| **1. JSON satu baris (disarankan)** | `FIREBASE_SERVICE_ACCOUNT_JSON` = seluruh isi file JSON service account dalam satu baris |
| **2. Base64** | `FIREBASE_SERVICE_ACCOUNT_BASE64` = hasil base64 dari file JSON service account |
| **3. Terpisah** | `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (+ opsional `FIREBASE_PRIVATE_KEY_ID`) |

Contoh `.env`:

```env
# Publik (Firebase Web App)
PUBLIC_FIREBASE_API_KEY=AIzaSyContohApiKey
PUBLIC_FIREBASE_AUTH_DOMAIN=king-trade-xxxx.firebaseapp.com
PUBLIC_FIREBASE_PROJECT_ID=king-trade-xxxx
PUBLIC_FIREBASE_APP_ID=1:1234567890:web:abcdef123456

# Rahasia server — JSON service account dalam satu baris
FIREBASE_SERVICE_ACCOUNT_JSON={"type":"service_account","project_id":"king-trade-xxxx","private_key_id":"...","private_key":"-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n","client_email":"firebase-adminsdk-xxxx@king-trade-xxxx.iam.gserviceaccount.com","client_id":"..."}

# Opsional: AI Agent live & data on-chain
OPENROUTER_API_KEY=sk-or-v1-...
SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=...
```

Membuat JSON satu baris / base64:

```powershell
# PowerShell — JSON satu baris
Get-Content .\service-account.json -Raw | ConvertFrom-Json | ConvertTo-Json -Compress

# PowerShell — base64
[Convert]::ToBase64String([IO.File]::ReadAllBytes('.\service-account.json'))
```

```bash
# bash — JSON satu baris
jq -c . service-account.json

# bash — base64
base64 -w0 service-account.json
```

> **Docker / Docker Compose:** `docker-compose.yml` sudah membaca `.env` secara opsional (`env_file: .env`) dan mendeklarasikan seluruh variabel dari `.env.example` secara eksplisit di bagian `environment` dengan interpolasi `${VAR:-default}` (`PUBLIC_FIREBASE_*`, `FIREBASE_SERVICE_ACCOUNT_JSON`, `FIREBASE_SERVICE_ACCOUNT_BASE64`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_PRIVATE_KEY_ID`, `OPENROUTER_*`, `HELIUS_API_KEY`, `SOLANA_RPC_URL`, `HOST`, `PORT`). Dockerfile tidak meng-copy `.env` ke image, jadi rahasia hanya masuk lewat environment runtime dan cukup diisi di `.env` tanpa mengubah `docker-compose.yml`. Di produksi, Anda juga bisa menyuntikkan nilai dari secret manager orkestrator (variabel environment yang sudah di-set di host tetap dipakai oleh interpolasi Compose).

Jika env belum lengkap, aplikasi **tidak menampilkan data apa pun** dan menampilkan layar panduan setup yang mencantumkan variabel yang belum terisi.

---

## 4. Peran, Status, dan Limit

### 4.1 Admin Master (pengguna pertama)

- Pengguna pertama yang berhasil login (diproses lewat `POST /api/auth/session`) otomatis menjadi **Admin Master**.
- Bootstrap memakai dokumen `meta/bootstrap` yang dibuat dengan precondition `exists: false`, sehingga hanya **satu** pengguna yang bisa menjadi Admin Master meskipun beberapa orang login bersamaan.
- Admin Master memiliki `role: "admin"`, `isMaster: true`, `status: "approved"`, dan **selalu melewati batas kuota** AI.
- Admin Master **tidak dapat ditangguhkan atau diubah limitnya** lewat API/panel (`403 MASTER_PROTECTED`) untuk mencegah sistem terkunci.

### 4.2 Pengguna berikutnya

- Semua pendaftar setelahnya dibuat dengan `role: "user"`, `status: "pending"`, dan limit default:
  - `dailyAiRuns`: **20** aksi AI per hari
  - `dailyAiCostUsd`: **$0.50** estimasi biaya OpenRouter per hari
- Selama `pending`, pengguna hanya melihat layar **Menunggu Persetujuan Admin Master**; semua endpoint `/api/*` (kecuali `/api/health`, `/api/auth/*`, dan `/api/webhooks/*` yang memakai secret) mengembalikan `403 ACCOUNT_PENDING`.
- Setelah Admin Master menekan **Setujui Akses** di `/admin`, status menjadi `approved`. Halaman pengguna memeriksa status otomatis setiap 20 detik (atau lewat tombol **Cek Status Sekarang**) lalu langsung membuka aplikasi.
- Jika Admin Master menekan **Tangguhkan**, status menjadi `suspended`; request API berikutnya dari pengguna tersebut ditolak `403 ACCOUNT_SUSPENDED` dan UI beralih ke layar **Akses Ditangguhkan**.

### 4.3 Struktur data Firestore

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
users/{uid}/appState/trading  → { json: "<state trading>", updatedAt, schemaVersion }
users/{uid}/appState/agent    → { json: "<state AI agent>", updatedAt, schemaVersion }
```

Dokumen `appState/trading` menyimpan saldo/posisi/order/riwayat/favorit/pair aktif/timeframe; `appState/agent` menyimpan routing model, preset, guardrails, otomasi (termasuk intensitas discovery & Whale Scrapper), whale watchlist top 100 beserta posisi, whale signals & analisa, playbook, debate, review mingguan, serta status scrape/webhook terakhir. Inbox sinyal webhook whale disimpan terpisah di `users/{uid}/agentInbox/whaleWebhook`. Hanya server (service account) yang mengaksesnya; endpoint `/api/state/[section]` memakai UID dari ID token sehingga pengguna tidak dapat membaca/menulis state pengguna lain. Klien menyimpan cache per-UID di `localStorage` (`king-trade-solana-v1:{uid}`, `king-trade-agent-v1:{uid}`, `king-trade-sync-meta-v1:{uid}`) dan memigrasikan data lama sekali saat pertama login.

### 4.4 Penegakan limit AI

| Aturan | Detail |
| --- | --- |
| Zona waktu reset | **WIB (UTC+7)** — kuota direset setiap pukul **00:00 WIB** (`todayWib()`). |
| Cakupan limit | Aksi AI di `/api/agent/scan-opportunities`, `/api/agent/analyze-wallet`, `/api/agent/whale-analyze`, `/api/agent/debate-trade`, `/api/agent/weekly-review`. |
| Penghitungan | Setiap aksi = **1 run** + estimasi biaya OpenRouter (`estimatedCostUsd`; debat menjumlahkan seluruh panggilan LLM). Dalam mode simulasi (tanpa `OPENROUTER_API_KEY`) biaya = $0 namun run tetap dihitung. |
| Bukan aksi AI | `/api/agent/models`, `/api/agent/whale-scraper`, `/api/agent/whale-signals`, `/api/markets`, `/api/prices`, `/api/candles`, `/api/state/*` tidak mengurangi kuota. |
| Pemeriksaan | Sebelum aksi AI dimulai; jika habis → `429` dengan kode `AI_RUN_LIMIT` atau `AI_COST_LIMIT` dan pesan yang tampil sebagai toast di UI. |
| Batas nilai | `dailyAiRuns`: bilangan bulat `0–100000`; `dailyAiCostUsd`: angka `0–1000`. Nilai `0` memblokir aksi AI pengguna. |
| Admin Master | Bebas kuota (tetap tercatat di statistik). |

### 4.5 Tampilan pemakaian di aplikasi

- **Menu akun di TopNav** (klik avatar/inisial di kanan atas): nama, email, peran, progres **Aksi AI hari ini** dan **Biaya AI hari ini** terhadap limit, tautan **Panel Admin** (untuk Admin Master), dan tombol **Keluar**.
- **Halaman `/agent`**: badge **Kuota AI Harian** di samping Biaya LLM Hari Ini (untuk non-admin).
- **Halaman `/admin`**: statistik total/menunggu/aktif/ditangguhkan, total aksi & estimasi biaya AI hari ini, filter status, pencarian nama/email/UID, kartu pengguna dengan progres pemakaian, serta form edit limit & tombol persetujuan/penangguhan.

---

## 5. Endpoint & Proteksi

| Endpoint | Akses | Keterangan |
| --- | --- | --- |
| `GET /api/health` | Publik | Healthcheck Docker (`{ ok: true }`) |
| `GET /api/auth/config` | Publik | Status konfigurasi server (`serverConfigured`, `projectId`) untuk layar setup |
| `POST /api/auth/session` | ID token valid | Bootstrap Admin Master / buat profil `pending` / perbarui `lastLoginAt`; mengembalikan profil |
| `GET /api/auth/me` | ID token valid | Polling status persetujuan, limit, dan pemakaian terbaru |
| `GET /api/admin/users` | Approved + `role: admin` | Daftar seluruh pengguna + statistik |
| `PATCH /api/admin/users/[uid]` | Approved + `role: admin` | Ubah `status` (`approved`/`suspended`) dan/atau `limits` |
| `GET /api/markets`, `GET /api/candles` | Approved | Katalog koin Solana dari Jupiter Token API v2 (cache 60 detik) & candle Binance/simulasi; `GET /api/prices` (legacy CoinGecko) tetap tersedia |
| `GET /api/prices` | Approved | Endpoint legacy harga CoinGecko untuk 9 token fallback |
| `GET /api/state/[section]`, `PUT /api/state/[section]` | Approved (hanya state milik sendiri) | Baca/tulis state pengguna `trading` atau `agent` di Firestore `users/{uid}/appState/{section}` (maks. 800 KB) |
| `GET /api/agent/models` | Approved | Katalog model OpenRouter |
| `POST /api/agent/scan-opportunities` | Approved + kuota | Aksi AI (1 run + biaya) |
| `POST /api/agent/analyze-wallet` | Approved + kuota | Aksi AI (1 run + biaya) |
| `GET/POST /api/agent/whale-scraper` | Approved | Scrape 100 wallet top + update posisi + registrasi webhook Helius (tanpa kuota AI) |
| `GET/POST /api/agent/whale-signals` | Approved | Ambil & ack antrean sinyal webhook whale milik pengguna |
| `POST /api/agent/whale-analyze` | Approved + kuota | Aksi AI analisa sinyal trading whale (1 run + biaya) |
| `POST /api/webhooks/whale` | Publik + `WHALE_WEBHOOK_SECRET` | Terima notifikasi trading wallet dari Helius & simpan ke inbox pengguna berdasarkan `uid` |
| `POST /api/agent/debate-trade` | Approved + kuota | Aksi AI (1 run + total biaya banyak panggilan LLM) |
| `POST /api/agent/weekly-review` | Approved + kuota | Aksi AI (1 run + biaya) |

**Kode error penting:**

| HTTP | `code` | Arti |
| --- | --- | --- |
| 401 | `UNAUTHENTICATED` | Tidak ada Bearer token |
| 401 | `INVALID_TOKEN` | Token tidak valid/kedaluwarsa — klien otomatis logout |
| 403 | `ACCOUNT_PENDING` | Akun menunggu persetujuan Admin Master |
| 403 | `ACCOUNT_SUSPENDED` | Akun ditangguhkan |
| 403 | `FORBIDDEN` | Bukan Admin Master (endpoint `/api/admin/*`) |
| 403 | `MASTER_PROTECTED` | Percobaan mengubah status/limit Admin Master |
| 429 | `AI_RUN_LIMIT` / `AI_COST_LIMIT` | Kuota aksi AI / batas biaya AI harian habis |
| 503 | `AUTH_NOT_CONFIGURED` | Env service account server belum lengkap |
| 503 | `FIREBASE_CONFIG_INVALID` / `FIREBASE_AUTH_FAILED` / `FIRESTORE_*` | Masalah kredensial atau koneksi ke Google/Firestore |

> Halaman `/`, `/agent`, dan `/admin` dirender di balik gerbang klien di root layout; tidak ada data sensitif yang di-SSR sebelum sesi terverifikasi. Semua data & aksi nyata melewati endpoint `/api/*` yang diproteksi `src/hooks.server.ts`.

---

## 6. Setup Pertama Kali & Alur Admin

```bash
# 1. Isi .env (lihat .env.example)
# 2. Jalankan aplikasi
bun run dev -- --port 5173
#    atau produksi: docker compose up -d --build
```

1. Buka aplikasi → klik **Daftar** (email + kata sandi minimal 6 karakter) atau **Lanjutkan dengan Google**.
2. **Pengguna pertama** langsung masuk sebagai **Admin Master** — navigasi **Admin** muncul di TopNav.
3. Buka **Panel Admin** (`/admin`):
   - **Setujui Akses** pada pengguna berstatus *Menunggu*.
   - **Tangguhkan** / **Aktifkan Kembali** untuk mengatur akses.
   - Ubah **Maks. aksi AI / hari** dan **Maks. biaya AI / hari (USD)** lalu klik **Simpan Limit**.
   - Gunakan filter status / pencarian untuk menemukan pengguna.
4. Bagikan URL aplikasi ke pengguna lain; mereka mendaftar dan menunggu persetujuan Anda.

> **Penting:** karena pengguna pertama otomatis menjadi Admin Master, segera daftarkan akun admin Anda sendiri setelah deployment pertama sebelum membagikan URL aplikasi.

**Manual override darurat (Firebase Console):** jika akun yang salah menjadi Admin Master, ubah di Firestore:
- dokumen `meta/bootstrap`: ganti `adminUid` dan `adminEmail` ke UID/email admin yang benar;
- dokumen `users/{uidBaru}`: set `role: "admin"`, `isMaster: true`, `status: "approved"`;
- dokumen `users/{uidLama}`: set `role: "user"` dan `isMaster: false` (atau `status: "suspended"`);
- **restart server** (cache UID Admin Master & token Google disimpan di memori proses).

---

## 7. Troubleshooting

| Gejala | Penyebab umum | Solusi |
| --- | --- | --- |
| Layar **Firebase belum dikonfigurasi** | `PUBLIC_FIREBASE_*` kosong atau server belum di-restart | Isi `.env`, restart server (container), muat ulang halaman |
| `503 AUTH_NOT_CONFIGURED` | Env service account server belum lengkap | Isi `FIREBASE_SERVICE_ACCOUNT_JSON` (atau base64 / 3 variabel terpisah), restart |
| `503 FIREBASE_CONFIG_INVALID` | JSON service account tidak valid / private key rusak | Cek format satu baris / escape `\n` / base64; generate ulang key bila perlu |
| `503 FIREBASE_AUTH_FAILED` | Google menolak service account (key dicabut, jam server tidak sinkron) | Generate key baru, sinkronkan jam server (NTP) |
| `503 FIRESTORE_UNAVAILABLE` / `FIRESTORE_ERROR` | Firestore belum dibuat, API belum aktif, atau izin service account kurang | Buat Cloud Firestore; pastikan service account berasal dari project yang sama dan punya akses (role Editor / Firebase Admin) |
| `401 INVALID_TOKEN` berulang | `FIREBASE_PROJECT_ID` server berbeda dari project Web App | Samakan project ID; logout lalu login kembali |
| Login Google gagal `auth/unauthorized-domain` | Domain belum terdaftar | Authentication → Settings → Authorized domains → tambah domain |
| `auth/operation-not-allowed` | Provider belum diaktifkan | Authentication → Sign-in method → aktifkan Email/Password dan/atau Google |
| Popup Google diblokir | Browser memblokir popup | Izinkan popup untuk domain aplikasi |
| `403 ACCOUNT_PENDING` | Akun belum disetujui | Admin Master klik **Setujui Akses** di `/admin` |
| `403 ACCOUNT_SUSPENDED` | Akun ditangguhkan | Admin Master klik **Aktifkan Kembali** |
| `403 MASTER_PROTECTED` | Mencoba mengubah akun Admin Master | Disengaja demi keamanan; ubah manual lewat Firestore bila perlu (bagian 6) |
| `429 AI_RUN_LIMIT` / `AI_COST_LIMIT` | Kuota aksi/biaya AI harian habis | Naikkan limit di `/admin` atau tunggu reset 00:00 WIB |
| Email reset kata sandi tidak diterima | Email masuk spam / template belum diatur | Cek spam; atur template di Authentication → Templates → Password reset |

---

## 8. Catatan Keamanan & Operasional

- **Jangan pernah commit** `.env`, file JSON service account, atau `OPENROUTER_API_KEY`. Jika bocor, segera rotasi key di Firebase Console / OpenRouter.
- `firestore.rules` sengaja menolak **semua** akses klien; jangan melonggarkannya karena browser tidak membutuhkan akses Firestore langsung.
- `OPENROUTER_API_KEY` kini berada di balik login + persetujuan + kuota per pengguna; pengguna yang belum/tidak disetujui tidak dapat memanggil endpoint AI.
- **Tidak ada multi-admin**: hanya Admin Master (pengguna pertama) yang dapat mengelola pengguna. Untuk memindahkan admin, gunakan prosedur manual di bagian 6.
- **Tidak ada hapus akun** dari panel; untuk menghapus akun dari Firebase Authentication gunakan Firebase Console (dokumen `users/{uid}` dapat dihapus manual juga).
- **Cache memori** (`meta/bootstrap` admin UID dan token OAuth Google) bersifat per proses server; restart setelah perubahan manual di Firestore.
- **Kuota harian** dihitung di server dengan zona waktu WIB (UTC+7).
- **Backup** data Firestore secara berkala melalui Google Cloud Console / `gcloud firestore export`.
- **Verifikasi & build:** jalankan `bun run check` dan `bun run build` sebelum rilis; ikuti alur commit & rilis di [GIT_WORKFLOW.md](GIT_WORKFLOW.md).
