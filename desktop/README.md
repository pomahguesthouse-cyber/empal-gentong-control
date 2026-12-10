# Empal Gentong — Server Cabang (Windows)

Versi aplikasi yang berjalan **di PC cabang sendiri**, tanpa internet. Satu
installer `.exe` memasang database, web server, dan tampilan aplikasi yang
sama persis dengan versi web (Lovable).

```
Browser / tablet di WiFi cabang
        │  http://<nama-pc>:8080
        ▼
egc-server.exe  (service "EmpalGentongServer")
  ├─ /            tampilan web (SPA hasil build desktop)
  ├─ /auth/v1/*   login (pengganti Supabase Auth)
  └─ /rest/v1/*   diteruskan ke PostgREST  ──►  PostgreSQL 16
                                              (service "EmpalGentongDB")
```

- **PostgreSQL 16** menyimpan data. Skema dan aturan akses (RLS) sama dengan Supabase di Lovable Cloud.
- **PostgREST** menggantikan API data Supabase, jadi kode aplikasi (`supabase.from(...)`, `supabase.rpc(...)`) tidak diubah.
- **egc-server** (TypeScript, dikompilasi Bun jadi satu `.exe`) menyajikan web, menangani login, menjalankan PostgREST, serta perintah setup/backup/restore.

## Aplikasi waiter (HP/tablet)

Waiter membuka **http://<ip-pc>:8080/waiter** di browser HP/tablet (alamatnya juga
tampil di halaman Data Cabang). Bisa dipasang ke layar utama lewat menu browser
"Tambahkan ke layar utama". Aplikasi ini hanya untuk mencatat pesanan tamu:

1. Login dengan akun berperan `waiter` (kasir/manager/owner juga boleh).
2. Pilih Makan di tempat + nomor meja, atau Bungkus; isi **atas nama** dan jumlah tamu.
3. Pilih menu (kategori, cari, varian, tambahan, catatan), lalu **Kirim**.
   Pesanan masuk ke tabel `orders` berstatus `open` dan diteruskan ke kasir.
4. Bila meja masih punya pesanan terbuka, menu baru **digabung** ke pesanan itu
   dengan catatan `TAMBAHAN`. Tab "Meja terbuka" menampilkan pesanan terbuka hari ini.

Kodenya di `waiter/` (HTML + JavaScript biasa, tanpa build), disajikan egc-server
di `/waiter/`. Pesanan dibuat lewat fungsi database `waiter_kirim_pesanan`
(`sql/003_waiter.sql`) yang menghitung harga sendiri (harga cabang, varian,
tambahan) dan pajak/service dari pengaturan cabang. Waiter tidak bisa menulis
langsung ke tabel pesanan, membayar, memberi diskon, atau membatalkan.

Membuat akun waiter:

```bat
egc-server akun --username waiter1 --password rahasia123 --nama "Waiter Satu" --peran waiter
```

Cabang baru otomatis diberi meja contoh "Meja 1" sampai "Meja 10" (bila belum punya meja).

## Pesanan Masuk

Menu **Pesanan masuk** di sidebar aplikasi cabang (atau langsung
`http://<ip-pc>:8080/pesanan`) membuka papan semua pesanan berstatus `open`
per meja/bungkus: isi pesanan, catatan, item `TAMBAHAN` ditandai, lama menunggu,
dan total. Diperbarui otomatis tiap 5 detik dengan bunyi saat ada pesanan baru
atau tambahan. Hanya baca; bisa dibuka owner, manager, kasir, dapur, waiter.
Kodenya di `pesanan/` (HTML + JS biasa), memakai sesi login aplikasi cabang.

## Aplikasi jendela (Tauri)

Shortcut "Empal Gentong" di Start menu dan desktop membuka `app\EmpalGentong.exe`:
jendela sendiri (WebView2 bawaan Windows, tanpa address bar) yang menampilkan
aplikasi dari server lokal. Port dibaca dari `app\port.txt` (ditulis saat
install-services). HP/tablet tetap membuka lewat browser di `http://<ip-pc>:8080`.

Tombol tutup (X) menyembunyikan jendela ke **ikon tray**. Ikon tray juga menyala
otomatis saat Windows login (shortcut `EmpalGentong.exe --tray` di Startup):

- warna ikon: hijau = normal, kuning = database tidak tersambung, merah = web server mati
  (dicek tiap 5 detik); notifikasi Windows saat server mati atau pulih
- klik ikon: buka aplikasi; klik kanan: menu
- menu: alamat HP/tablet (klik untuk salin), Backup sekarang, Buka folder backup,
  Buka folder log, Nyalakan ulang server (minta izin administrator/UAC), Keluar

Kodenya di `app/`. Hasil build (`app/prebuilt/`) dibuat dari Linux dengan
`app/build-cross.sh` (target `x86_64-pc-windows-gnu`), jadi PC Windows tidak
perlu Rust atau Visual Studio. Jalankan ulang skrip itu bila `app/` diubah.

## Isi folder

| Folder       | Isi                                                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `server/`    | Kode `egc-server`                                                                                                                          |
| `waiter/`    | Aplikasi waiter untuk HP/tablet (disajikan di `/waiter/`)                                                                                  |
| `pesanan/`   | Papan Pesanan Masuk (disajikan di `/pesanan/`)                                                                                             |
| `sql/`       | Skema database lokal. `000_platform.sql` = pengganti Supabase (role, `auth.uid()`, login). `001_schema.sql` = salinan skema Lovable Cloud. |
| `web/`       | Konfigurasi build desktop: klien Supabase diarahkan ke server lokal                                                                        |
| `installer/` | Script Inno Setup                                                                                                                          |
| `scripts/`   | `build-windows.ps1` (membangun installer), `smoke-test-windows.ps1`                                                                        |

## Membangun installer

Otomatis lewat GitHub Actions **"Installer server cabang (Windows)"**:
jalankan manual (Run workflow) atau push tag `cabang-v0.1.0`. File installer ada
di bagian _Artifacts_ hasil run.

Manual di PC Windows (butuh Node 22, Bun, Inno Setup 6):

```powershell
pwsh desktop/scripts/build-windows.ps1 -Version 0.1.0
```

Untuk mencoba tampilan desktop di Linux/Mac: `EGC_DESKTOP=1 npx vite build`
menghasilkan `dist-desktop/client`.

## Memasang di cabang

1. Jalankan `EmpalGentong-ServerCabang-Setup-x.y.z.exe` sebagai administrator.
2. Isi kode & nama cabang, akun owner, dan port (default 8080).
3. Centang "Izinkan PC/tablet lain..." bila aplikasi dibuka dari perangkat lain di WiFi cabang.
4. Buka **http://localhost:8080** (atau `http://<nama-pc>:8080` dari perangkat lain).

Data disimpan di `C:\ProgramData\EmpalGentong` (database, `config.json`,
`backups\`, `logs\`). Folder ini tidak ikut terhapus saat uninstall.

## Operasional (Command Prompt sebagai administrator)

```bat
cd "C:\Program Files\EmpalGentong"

:: Tambah akun login (atau ganti password). Peran: owner, manager, kasir, waiter, dapur, akunting
egc-server akun --username kasir1 --password rahasia --nama "Kasir Satu" --peran kasir

:: Backup manual (otomatis juga setiap hari 23.30, 30 file terakhir disimpan)
egc-server backup
egc-server backup --file D:\backup-flashdisk.dump

:: Pulihkan dari backup (backup pengaman dibuat otomatis dulu)
egc-server restore --file "C:\ProgramData\EmpalGentong\backups\egc-PLR1-20261209-233000.dump"

:: Nyalakan ulang database + web server dan tunggu sampai sehat
egc-server restart-services
```

Halaman **User & hak akses** di aplikasi mengatur nama, peran dan cabang,
tetapi belum bisa membuat password. Untuk sementara pakai `egc-server akun`;
username yang sama akan ditautkan ke baris user yang emailnya
`username@empalgentong.local`.

## Pembaruan

Jalankan installer versi baru di atas yang lama. Data tetap ada; file skema
baru di `sql/` diterapkan otomatis (`egc-server migrate`).

**Penting saat mengubah skema di Lovable:** perubahan tabel/fungsi di Lovable
Cloud tidak otomatis ikut ke versi Windows. Tambahkan file baru
`sql/003_xxx.sql` dengan perubahan yang sama. Jangan ubah file lama yang sudah
pernah terpasang.

## Belum termasuk

- Sinkronisasi ke pusat (Supabase cloud) — tahap berikutnya.
- Installer belum ditandatangani sertifikat, jadi Windows SmartScreen akan
  memberi peringatan ("More info" → "Run anyway").

## Data menu awal

`data/menu-lovable.sql` berisi salinan menu dari Lovable Cloud (kategori, menu,
varian, level pedas/tambahan, harga GoFood/GrabFood) dengan UUID yang sama
dengan pusat. Aman dijalankan ulang (upsert, tidak menghapus). Tidak diterapkan
otomatis; jalankan sekali di cabang baru:

```bat
"C:\Program Files\EmpalGentong\pgsql\bin\psql.exe" -h 127.0.0.1 -p 54329 -U postgres -d egc -f menu-lovable.sql
```
