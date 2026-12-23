# Marem Flow — Server Cabang (Windows)

> Nama aplikasi: **Marem Flow** (sebelumnya "Empal Gentong"). Sejak 0.10.0 nama
> internal juga ikut: folder `C:\Program Files\MaremFlow` dan
> `C:\ProgramData\MaremFlow`, service `MaremFlowDB`/`MaremFlowServer`, jadwal
> "Marem Flow Backup Harian", dan aturan firewall "Marem Flow Server Cabang".
>
> Saat versi lama di-upgrade, installer menjalankan `egc-server ganti-nama`:
> service lama dihentikan dan dihapus, folder data dipindahkan (rename, isi dan
> izin tetap), lalu service didaftarkan dengan nama baru. Bila folder data sedang
> dibuka program lain dan tidak bisa dipindahkan, server tetap memakai folder
> lama. Folder program lama dihapus setelah versi baru berjalan sehat.
>
> Yang sengaja tetap:
> - AppId installer. Bila diganti, versi baru terpasang dobel, bukan meng-upgrade.
> - Nama teknis `egc` (database) dan `egc-server`.
> - Domain login cloud (Lovable) `@empalgentong.local`, karena akun yang sudah ada
>   memakainya. Versi Windows memakai `@maremflow.local` (`web/vite-desktop.ts`)
>   dan tetap menerima alamat lama.
>
> Versi aplikasi (tampil di bawah logo) diambil dari `VERSION` di
> `server/src/config.ts`; samakan juga `version` di `app/src-tauri/Cargo.toml` dan
> `tauri.conf.json` saat membangun ulang aplikasi jendela. Logo: `waiter/logo.png`,
> `waiter/icon.png`, `../public/logo-marem.png`, `../public/icon-marem.png`,
> ikon aplikasi/tray di `app/src-tauri/icons/`, ikon dan gambar installer di `installer/`.

Versi aplikasi yang berjalan **di PC cabang sendiri**, tanpa internet. Satu
installer `.exe` memasang database, web server, dan tampilan aplikasi yang
sama persis dengan versi web (Lovable).

```
Browser / tablet di WiFi cabang
        │  http://<nama-pc>:8080
        ▼
egc-server.exe  (service "MaremFlowServer")
  ├─ /            tampilan web (SPA hasil build desktop)
  ├─ /auth/v1/*   login (pengganti Supabase Auth)
  └─ /rest/v1/*   diteruskan ke PostgREST  ──►  PostgreSQL 16
                                              (service "MaremFlowDB")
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

## Kasir (pembayaran)

Menu **Kasir** di sidebar aplikasi cabang (atau `http://<ip-pc>:8080/kasir`), untuk
akun berperan `kasir` (manager/owner juga boleh):

1. **Buka shift** dengan modal awal (uang di laci). Pembayaran hanya bisa diterima
   saat akun punya shift terbuka.
2. Pilih **tagihan terbuka** (per meja/bungkus, diperbarui tiap 5 detik). Item
   `TAMBAHAN` ditandai; bila waiter menambah pesanan saat tagihan sedang dibuka,
   kasir diberi tahu dan total dihitung ulang.
3. **Diskon** nominal atau persen dengan alasan wajib (tercatat di audit log).
   Service dan PB1 dihitung dari tarif di Data Cabang.
4. **Bayar**: Tunai (tombol uang pas/pecahan + kembalian), QRIS, Debit, Kartu
   kredit, GoFood, GrabFood, ShopeeFood, dengan no. referensi. **Pisah pembayaran**
   untuk lebih dari satu metode.
5. **Struk** 58/80 mm (pengaturan ⚙), header/alamat/footer dari Data Cabang;
   cetak ulang dari tab "Lunas shift ini".
6. **⇄ Pindah meja**: pindah ke meja kosong; bila meja tujuan masih ada tagihan,
   kasir/waiter diminta konfirmasi untuk menggabungkan.
   **⊕ Gabung tagihan** (rombongan): centang beberapa tagihan lain, semua item
   dipindah ke tagihan yang sedang dibuka lalu dibayar sekali. Tombol yang sama
   ada di aplikasi waiter (tab Meja terbuka). Fungsi di `sql/006_pindah_meja.sql`.
7. **Batalkan pesanan** (void) dengan alasan, khusus manager/owner.
8. **Tutup shift**: hitung uang di laci, sistem menghitung kas seharusnya (modal +
   semua pembayaran tunai) dan selisihnya, lalu cetak laporan shift. Hasilnya
   muncul di Laporan keuangan > Arus kas per shift.

Semua perubahan data lewat fungsi database di `sql/004_kasir.sql`
(`kasir_bayar`, `kasir_batal`, `kasir_buka_shift`, `kasir_tutup_shift`,
`kasir_shift_aktif`); total selalu dihitung ulang di database.

Membuat akun kasir:

```bat
egc-server akun --username kasir1 --password rahasia123 --nama "Kasir Satu" --peran kasir
```

## Manajemen database

Menu **Manajemen database** (khusus owner/manager) untuk melihat, mencari,
menambah, mengubah dan menghapus data tabel utama: menu, kategori, varian,
tambahan, harga ojol, promo, meja, perangkat, pesanan, item pesanan,
pembayaran, shift kas, biaya dan kategori biaya. Akun, cabang dan audit log
tidak bisa diubah dari sini.

- Isian mengikuti tipe kolom (nominal dengan titik ribuan, pilihan relasi,
  tanggal/jam, aktif/nonaktif). Tombol "Lihat ..." membuka data terkait,
  mis. item dan pembayaran sebuah pesanan.
- Mengubah item pesanan menghitung ulang total baris dan total pesanan.
- Sebelum menghapus, ditampilkan data turunan yang ikut terhapus. Baris dan
  turunannya disalin ke audit log, sehingga tab **Riwayat** bisa
  **Pulihkan** penghapusan maupun mengembalikan nilai sebelum diubah.
- Semua lewat fungsi database `kelola_*` di `sql/007_kelola_data.sql`.

## Aplikasi jendela (Tauri)

Shortcut "Marem Flow" di Start menu dan desktop membuka `app\MaremFlow.exe`:
jendela sendiri (WebView2 bawaan Windows, tanpa address bar) yang menampilkan
aplikasi dari server lokal. Port dibaca dari `app\port.txt` (ditulis saat
install-services). HP/tablet tetap membuka lewat browser di `http://<ip-pc>:8080`.

Tombol tutup (X) menyembunyikan jendela ke **ikon tray**. Ikon tray juga menyala
otomatis saat Windows login (shortcut `MaremFlow.exe --tray` di Startup):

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
| `kasir/`     | Halaman Kasir: shift, pembayaran, struk (disajikan di `/kasir/`)                                                                           |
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

Panduan lengkap untuk PC baru: [`PANDUAN-DEPLOY.md`](PANDUAN-DEPLOY.md).

1. Jalankan `MaremFlow-ServerCabang-Setup-x.y.z.exe` sebagai administrator.
2. Centang "Izinkan PC/tablet lain..." bila aplikasi dibuka dari HP/tablet di WiFi cabang
   (aturan firewall berlaku untuk semua profil jaringan, termasuk "Public").
   Centang "Isi daftar menu contoh" bila cabang memakai menu itu.
3. Isi kode & nama cabang, akun owner, dan port (default 8080).
4. Buka **http://localhost:8080** (atau `http://<ip-pc>:8080` dari perangkat lain).

Runtime Visual C++ yang dibutuhkan PostgreSQL ikut dalam installer (`pgsql\bin`),
jadi PC yang baru diinstal ulang tidak perlu memasang apa pun lagi.

Data disimpan di `C:\ProgramData\MaremFlow` (database, `config.json`,
`backups\`, `logs\`). Folder ini tidak ikut terhapus saat uninstall.

## Operasional (Command Prompt sebagai administrator)

```bat
cd "C:\Program Files\MaremFlow"

:: Tambah akun login (atau ganti password). Peran: owner, manager, kasir, waiter, dapur, akunting
egc-server akun --username kasir1 --password rahasia --nama "Kasir Satu" --peran kasir

:: Backup manual (otomatis juga setiap hari 23.30, 30 file terakhir disimpan)
egc-server backup
egc-server backup --file D:\backup-flashdisk.dump

:: Pulihkan dari backup (backup pengaman dibuat otomatis dulu)
egc-server restore --file "C:\ProgramData\MaremFlow\backups\egc-PLR1-20261209-233000.dump"

:: Nyalakan ulang database + web server dan tunggu sampai sehat
egc-server restart-services
```

Halaman **User & hak akses** versi Windows (`web/pengguna.tsx`, menggantikan
`src/routes/pengguna.tsx`) juga mengatur **username dan password** login lewat
fungsi `egc_atur_login` (`sql/008_akun_login.sql`, khusus owner). Username
disimpan sebagai email `username@maremflow.local`. `egc-server akun` tetap bisa
dipakai dan ditautkan ke baris user yang emailnya sama.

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
dengan pusat. Aman dijalankan ulang (upsert, tidak menghapus). Ikut dalam
installer (`{app}\data`) dan diterapkan bila pilihan "Isi daftar menu contoh"
dicentang saat pemasangan pertama. Bisa juga dijalankan kapan saja:

```bat
cd "C:\Program Files\MaremFlow"
egc-server isi-menu
```
