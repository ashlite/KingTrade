# Panduan Git, Konvensi Commit, Rilis & Changelog — King Trade

**Berlaku untuk:** seluruh perubahan di repositori King Trade  
**Standar:** [Conventional Commits 1.0.0](https://www.conventionalcommits.org/id/v1.0.0/), [Semantic Versioning 2.0.0](https://semver.org/lang/id/), [Keep a Changelog 1.1.0](https://keepachangelog.com/id-ID/1.1.0/)

Dokumen ini adalah acuan wajib setiap kali melakukan **commit**, **merge**, dan **rilis**. Tujuannya agar riwayat Git mudah dibaca, setiap perubahan terdokumentasi di changelog aplikasi, dan setiap rilis memiliki versi serta tag yang jelas.

---

## 1. Ringkasan Alur Kerja

```mermaid
flowchart LR
    A["Branch fitur/fix\ndari main"] --> B["Commit kecil & atomik\n(Conventional Commits)"]
    B --> C["Perbarui [Unreleased]\ndi src/lib/changelog.json"]
    C --> D["bun run check\n& build"]
    D --> E["Merge ke main"]
    E --> F["bun run release\npatch|minor|major"]
    F --> G["Commit rilis +\nannotated tag vX.Y.Z"]
    G --> H["git push origin main\n--follow-tags"]
```

Aturan inti:

1. **Setiap commit** wajib memakai format Conventional Commits: `<tipe>(<scope>): <deskripsi>`.
2. **Setiap perubahan** wajib dicatat di bagian `[Unreleased]` pada `src/lib/changelog.json` (sekaligus tampil di modal **Versi & Changelog** aplikasi).
3. **Setiap rilis** wajib memiliki versi SemVer, entri changelog bertanggal, commit rilis, dan **annotated tag** `vX.Y.Z`.
4. **`main` selalu stabil** dan siap dirilis: semua pemeriksaan (`bun run check`, `bun run build`) harus lolos sebelum merge.

---

## 2. Setup Repositori (Sekali per Clone)

Repositori lokal di mesin pengembang perlu mengaktifkan hook validasi dan template pesan commit:

```bash
git clone <url-repositori> king-trade
cd king-trade
git config core.hooksPath .githooks
git config commit.template .gitmessage
bun install
```

- `core.hooksPath .githooks` mengaktifkan hook `.githooks/commit-msg` yang menolak pesan commit yang tidak sesuai format.
- `commit.template .gitmessage` menampilkan panduan format saat menjalankan `git commit` tanpa `-m`.
- Konfigurasi ini bersifat lokal per clone (tidak ikut ter-commit), sehingga setiap kontributor perlu menjalankannya sekali.

Verifikasi setup:

```bash
git config --get core.hooksPath    # .githooks
git config --get commit.template   # .gitmessage
```

> **Pengguna Windows:** hook berjalan memakai `sh` bawaan Git for Windows, tidak perlu memasang shell tambahan.

---

## 3. Branch & Alur Kerja Harian

- Branch utama: **`main`** (dilindungi dari force-push).
- Buat branch pendek dari `main` untuk setiap pekerjaan, lalu merge kembali setelah lolos pemeriksaan.

| Jenis pekerjaan | Pola nama branch | Contoh |
| --- | --- | --- |
| Fitur baru | `feat/<ringkas>` | `feat/modal-changelog` |
| Perbaikan bug | `fix/<ringkas>` | `fix/timeout-coingecko` |
| Dokumentasi | `docs/<ringkas>` | `docs/panduan-git` |
| Refactor | `refactor/<ringkas>` | `refactor/store-harga` |
| Tooling / rutin | `chore/<ringkas>` | `chore/update-deps` |
| Perbaikan darurat produksi | `hotfix/<ringkas>` | `hotfix/harga-negatif` |

Alur harian:

```bash
# 1. Pastikan main terbaru
git switch main
git pull --ff-only

# 2. Buat branch pekerjaan
git switch -c feat/modal-changelog

# 3. Commit kecil yang atomik (lihat bagian 4 & 6)
git add src/lib/components/ChangelogModal.svelte
git commit -m "feat(ui): tambahkan modal versi dan changelog"

# 4. Verifikasi lokal
bun run check
bun run build

# 5. Sinkronkan dengan main sebelum merge
git fetch origin
git rebase origin/main

# 6. Push branch & buat Pull Request (judul PR mengikuti format commit)
git push -u origin feat/modal-changelog
```

Setelah di-merge ke `main`, hapus branch pekerjaan (`git branch -d feat/modal-changelog`). Jangan commit file yang sudah diabaikan `.gitignore` (`node_modules`, `build`, `.svelte-kit`, `.env*` kecuali `.env.example`).

---

## 4. Konvensi Commit Message (Wajib)

Setiap commit harus mengikuti **Conventional Commits**:

```text
<tipe>(<scope>): <deskripsi>

[body opsional: jelaskan APA dan MENGAPA, bungkus 72 kolom]

[footer opsional: BREAKING CHANGE: ... / Refs: #123 / Closes: #123]
```

### 4.1 Aturan penulisan

| Aturan | Benar | Salah |
| --- | --- | --- |
| Tipe & scope huruf kecil | `feat(ui): tambahkan modal changelog` | `Feat(UI): Tambahkan modal changelog` |
| Deskripsi memakai Bahasa Indonesia, kata kerja imperatif | `fix(api): tangani timeout CoinGecko` | `fix(api): menangani timeout` |
| Huruf awal deskripsi kecil, tanpa titik di akhir | `docs(git): perjelas alur rilis` | `docs(git): Perjelas alur rilis.` |
| Baris pertama maksimal **72 karakter** | `perf(chart): kurangi render ulang candle` | baris > 72 karakter |
| Satu baris kosong antara subjek dan body | subjek → baris kosong → body | body langsung di baris kedua |
| Satu commit = satu tujuan logis | commit fitur terpisah dari commit dokumentasi | satu commit berisi fitur + refactor + dokumen |
| Breaking change memakai `!` dan footer `BREAKING CHANGE:` | lihat contoh di bawah | mengubah API tanpa penanda |

### 4.2 Tipe commit

| Tipe | Kapan dipakai | Contoh |
| --- | --- | --- |
| `feat` | Fitur baru yang terlihat pengguna atau kemampuan baru | `feat(ui): tambahkan indikator versi di navigasi atas` |
| `fix` | Perbaikan bug | `fix(api): tangani timeout saat CoinGecko tidak merespons` |
| `docs` | Perubahan dokumentasi saja | `docs(git): tambahkan panduan workflow dan rilis` |
| `style` | Format, spasi, urutan impor; tidak mengubah perilaku | `style(ui): rapikan format kelas Tailwind` |
| `refactor` | Restrukturisasi kode tanpa mengubah perilaku | `refactor(store): pisahkan sinkronisasi harga` |
| `perf` | Peningkatan performa | `perf(chart): batasi pembaruan candle ke tick terbaru` |
| `test` | Menambah atau memperbaiki pengujian | `test(api): tambah kasus fallback harga` |
| `build` | Sistem build, dependensi, Docker | `build(docker): perkecil image produksi` |
| `ci` | Pipeline integrasi berkelanjutan | `ci: jalankan svelte-check pada pull request` |
| `chore` | Pekerjaan rutin, tooling, konfigurasi | `chore(git): tambahkan hook validasi commit` |
| `revert` | Membatalkan commit sebelumnya | `revert: batalkan perubahan format respons harga` |

### 4.3 Scope yang disarankan

Gunakan scope yang paling dekat dengan area yang diubah:

| Scope | Area |
| --- | --- |
| `ui` | Komponen antarmuka umum, navigasi, modal, layout |
| `chart` | Grafik candlestick, indikator, timeframe |
| `trade` | Trade Panel, eksekusi order, slippage, biaya |
| `portfolio` | Portofolio, posisi, order terbuka, riwayat, PnL |
| `wallet` | Modal dompet & koneksi wallet |
| `agent` | AI Trading Room, 10 modul agen, guardrails, playbook |
| `api` | Endpoint `/api/*` dan integrasi eksternal |
| `store` | State engine (`store.svelte.ts`, `agent/store.svelte.ts`) |
| `docs` | Dokumentasi & changelog |
| `git` | Hook, template, skrip rilis, alur Git |
| `release` | Commit rilis versi |
| `deps` | Pembaruan dependensi |
| `docker` | Dockerfile, docker-compose, deployment |

### 4.4 Contoh body, footer, dan breaking change

```text
fix(api): tangani timeout saat CoinGecko tidak merespons

Endpoint /api/prices sebelumnya menunggu hingga 30 detik ketika CoinGecko
tidak merespons sehingga fallback harga terlambat ditampilkan. Batas waktu
diturunkan menjadi 5 detik agar data fallback muncul lebih cepat.

Refs: #42
```

```text
feat(api)!: ubah struktur respons /api/prices

BREAKING CHANGE: field prices kini berupa array objek { symbol, price }
sehingga konsumen lama perlu menyesuaikan parsing.
```

### 4.5 Penegakan otomatis

Hook `.githooks/commit-msg` otomatis menolak commit jika:

- baris pertama tidak sesuai format `<tipe>(<scope>): <deskripsi>` (tipe atau scope tidak dikenal);
- baris pertama diakhiri titik atau lebih dari 72 karakter;
- ada body tanpa baris kosong setelah subjek.

Pesan otomatis Git seperti `Merge ...`, `Revert "..."`, `fixup!`, `squash!`, `amend!`, dan `Reapply ...` diizinkan. Jangan gunakan `git commit --no-verify` kecuali dalam keadaan darurat.

Template `.gitmessage` akan muncul otomatis saat menjalankan `git commit` tanpa `-m`:

```bash
git commit          # membuka editor dengan panduan format
git commit -m "fix(ui): perbaiki tombol tutup modal changelog"
```

---

## 5. Versioning (Semantic Versioning)

Format versi: **`MAJOR.MINOR.PATCH`** (contoh `1.0.0`), tag Git selalu berawalan `v` (contoh `v1.0.0`).

| Komponen | Kapan dinaikkan | Contoh perubahan |
| --- | --- | --- |
| **MAJOR** | Ada perubahan yang tidak kompatibel ke belakang (breaking change) | bentuk respons API berubah, format `localStorage` berubah tanpa migrasi |
| **MINOR** | Ada fitur baru yang kompatibel ke belakang | menambah modal changelog, menambah tab AI Agent |
| **PATCH** | Perbaikan bug atau perubahan kecil kompatibel ke belakang | memperbaiki timeout API, memperbaiki tampilan mobile |

Contoh urutan rilis: `1.0.0` → `1.0.1` (patch) → `1.1.0` (fitur baru) → `2.0.0` (breaking change). Pratinjau opsional boleh memakai sufiks pra-rilis, misal `v1.1.0-rc.1`.

**Sumber versi tunggal:** `package.json` (`version`). Nilai ini dibaca oleh `src/lib/changelog.ts` sebagai `APP_VERSION` dan ditampilkan pada badge versi di `TopNav.svelte` serta modal **Versi & Changelog**. Versi pada `package.json`, entri terbaru `src/lib/changelog.json`, heading `CHANGELOG.md`, dan tag Git **harus sama**.

---

## 6. Changelog — Wajib untuk Setiap Perubahan

Seluruh perubahan dicatat di **satu sumber data**: `src/lib/changelog.json`. File ini dipakai oleh aplikasi (modal **Versi & Changelog**) dan oleh skrip rilis untuk membuat ulang `CHANGELOG.md`.

### 6.1 Kapan menulis changelog

Setiap kali melakukan perubahan (fitur, perbaikan, dokumentasi, tooling, dependensi, atau keamanan), tambahkan minimal satu entri ke bagian `Unreleased` **pada commit yang sama** dengan perubahan tersebut:

```json
{
	"entries": [
		{
			"version": "Unreleased",
			"date": null,
			"title": "",
			"changes": [
				{
					"type": "fixed",
					"text": "Tombol tutup modal changelog kini merespons tombol Escape di semua browser."
				}
			]
		}
	]
}
```

### 6.2 Kategori perubahan

| Nilai `type` | Heading di `CHANGELOG.md` | Label di aplikasi | Gunakan untuk |
| --- | --- | --- | --- |
| `added` | `### Ditambahkan` | Ditambahkan | Fitur atau kemampuan baru |
| `changed` | `### Diubah` | Diubah | Perubahan perilaku yang sudah ada |
| `deprecated` | `### Usang` | Usang | Fitur yang akan dihapus |
| `removed` | `### Dihapus` | Dihapus | Fitur yang dihapus |
| `fixed` | `### Diperbaiki` | Diperbaiki | Perbaikan bug |
| `security` | `### Keamanan` | Keamanan | Perbaikan/peningkatan keamanan |

Tulis entri dari sudut pandang pengguna (dampak yang terasa), bukan sekadar daftar file yang diubah. `title` rilis diisi ringkasan singkat saat memindahkan `Unreleased` menjadi versi (boleh dikosongkan untuk entri `Unreleased`).

### 6.3 Aturan file

- `src/lib/changelog.json` adalah **satu-satunya sumber yang diedit manual**.
- `CHANGELOG.md` **dibuat ulang otomatis** oleh `bun run release ...` — jangan diedit manual agar tidak berbeda dari data aplikasi.
- Urutan entri: `Unreleased` selalu di paling atas, diikuti rilis terbaru → terlama.
- Entri `Unreleased` yang masih kosong (`changes: []`) tidak ditampilkan di modal aplikasi.

---

## 7. Proses Rilis & Release Tag

Setiap rilis menghasilkan **satu commit rilis** dan **satu annotated tag**. Jalankan dari branch `main` dengan working tree bersih.

### 7.1 Langkah rilis (disarankan — otomatis)

```bash
# 1. Pastikan berada di main dan working tree bersih
git switch main
git status

# 2. Pastikan [Unreleased] di src/lib/changelog.json sudah berisi perubahan
#    (opsional) isi field "title" dengan ringkasan rilis

# 3. Jalankan skrip rilis
bun run release patch          # perbaikan bug:       1.0.0 -> 1.0.1
bun run release minor          # fitur baru:           1.0.0 -> 1.1.0
bun run release major          # breaking change:      1.0.0 -> 2.0.0
bun run release 1.2.0          # atau tetapkan versi secara eksplisit

# 4. Push commit dan tag ke remote
git push origin main --follow-tags
```

Yang dilakukan `scripts/release.ts` (`bun run release`):

1. Memvalidasi argumen versi dan memastikan versi baru lebih tinggi dari `package.json`.
2. Memastikan working tree bersih, branch aktif `main`, tag `vX.Y.Z` belum ada, dan `[Unreleased]` berisi minimal satu perubahan.
3. Menjalankan `bun run check` lalu `bun run build`; jika gagal, rilis dibatalkan sebelum file diubah.
4. Memindahkan entri `Unreleased` menjadi rilis bertanggal (`version`, `date`, `title`) dan mengosongkan `Unreleased` baru di `src/lib/changelog.json`.
5. Memperbarui `version` di `package.json` dan membuat ulang `CHANGELOG.md`.
6. Membuat commit `chore(release): rilis vX.Y.Z` dan annotated tag `vX.Y.Z` dengan pesan `release: vX.Y.Z — <ringkasan rilis>`.

Opsi skrip:

```bash
bun run release minor --dry-run     # tampilkan rencana tanpa mengubah file/Git
bun run release patch --no-verify   # lewati check + build (hanya darurat)
bun run release --help              # bantuan
```

### 7.2 Langkah rilis manual (cadangan)

Jika skrip tidak dapat dipakai:

```bash
# 1. Ubah versi di package.json (mis. 1.1.0)
#    dan pindahkan entri Unreleased -> "1.1.0" dengan tanggal hari ini di src/lib/changelog.json

# 2. Buat ulang CHANGELOG.md dari data
bun -e "import { readFileSync, writeFileSync } from 'node:fs'; import { renderChangelog } from './scripts/release.ts'; writeFileSync('CHANGELOG.md', renderChangelog(JSON.parse(readFileSync('src/lib/changelog.json', 'utf8'))));"

# 3. Verifikasi dan commit rilis
bun run check
bun run build
git add package.json src/lib/changelog.json CHANGELOG.md
git commit -m "chore(release): rilis v1.1.0"

# 4. Annotated tag (wajib -a)
git tag -a v1.1.0 -m "release: v1.1.0 — <ringkasan rilis>"

# 5. Push
git push origin main --follow-tags
```

### 7.3 Aturan release tag

- Gunakan **annotated tag** (`git tag -a`), bukan lightweight tag, agar menyimpan pembuat, tanggal, dan pesan rilis.
- Nama tag selalu `vX.Y.Z` dan sama persis dengan `version` di `package.json` serta entri terbaru `src/lib/changelog.json`.
- Tag yang sudah di-push **tidak boleh dihapus atau dipindahkan**; untuk memperbaiki rilis, buat rilis patch baru.
- Perintah inspeksi:

```bash
git tag -l 'v*'                      # daftar tag rilis
git show v1.0.0                      # detail annotated tag + commit rilis
git describe --tags --abbrev=0       # tag terdekat dari HEAD
git log --oneline --decorate -10     # riwayat commit & posisi tag
git push origin v1.1.0               # push satu tag tertentu (opsional)
```

---

## 8. Hotfix & Rollback

**Hotfix produksi:**

```bash
git switch main
git switch -c hotfix/<ringkas>
# perbaiki bug + tambahkan entri "fixed" di [Unreleased] src/lib/changelog.json
bun run check && bun run build
git commit -am "fix(<scope>): <deskripsi perbaikan>"
git switch main
git merge --ff-only hotfix/<ringkas>
bun run release patch
git push origin main --follow-tags
```

**Rollback perubahan:**

```bash
git revert <sha-commit>       # membuat commit revert baru, riwayat tetap utuh
# tambahkan entri changelog (fixed/changed), lalu rilis patch:
bun run release patch
```

Hindari `git reset --hard` atau `git push --force` pada `main` karena akan merusak riwayat yang sudah dipublikasikan.

---

## 9. Checklist Sebelum Commit & Rilis

**Setiap commit:**

- [ ] Pesan mengikuti `<tipe>(<scope>): <deskripsi>` (≤ 72 karakter, tanpa titik akhir).
- [ ] Perubahan sudah dicatat di `[Unreleased]` pada `src/lib/changelog.json` (commit yang sama).
- [ ] `bun run check` selesai dengan **0 error, 0 warning**.
- [ ] Tidak ada file rahasia/terabaikan yang ikut ter-stage (`.env`, `node_modules`, `build`).

**Setiap rilis:**

- [ ] Berada di `main` dengan working tree bersih.
- [ ] `bun run build` berhasil.
- [ ] `bun run release patch|minor|major` selesai tanpa error (commit `chore(release): rilis vX.Y.Z` + tag `vX.Y.Z`).
- [ ] `git show vX.Y.Z` menampilkan annotated tag dan commit yang benar.
- [ ] Modal **Versi & Changelog** di aplikasi menampilkan versi dan daftar perubahan terbaru.
- [ ] `git push origin main --follow-tags` berhasil.

---

## 10. Referensi Perintah Git Cepat

| Kebutuhan | Perintah |
| --- | --- |
| Cek status & perubahan | `git status` / `git diff` |
| Stage sebagian file | `git add <file>` |
| Commit sesuai konvensi | `git commit -m "feat(scope): deskripsi"` |
| Commit dengan template | `git commit` |
| Lihat riwayat ringkas | `git log --oneline --decorate` |
| Sinkronkan branch dengan main | `git fetch origin && git rebase origin/main` |
| Rilis versi baru | `bun run release patch\|minor\|major` |
| Push kode + tag | `git push origin main --follow-tags` |
| Lihat daftar tag | `git tag -l 'v*'` |
| Batalkan commit dengan aman | `git revert <sha>` |
