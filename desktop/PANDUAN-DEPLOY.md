# Panduan deploy Marem Flow di PC klien

Untuk memasang server cabang Marem Flow di PC Windows yang belum pernah dipasang.
Semua yang dibutuhkan (database PostgreSQL, web server, aplikasi jendela, runtime
Visual C++) sudah ada di dalam satu file installer. PC klien **tidak perlu internet**
dan tidak perlu memasang program lain.

## 1. Sebelum berangkat

- [ ] File installer terbaru, mis. `MaremFlow-ServerCabang-Setup-0.11.0.exe`, di flashdisk.
- [ ] Isi struk: **nama restoran**, alamat, telepon, dan kalimat penutup.
- [ ] Data cabang yang akan diisi: **kode cabang** (2–10 huruf/angka, mis. `KLN1`,
      dipakai di nomor struk) dan **nama cabang**.
- [ ] Nama dan username **owner**, serta password (minimal 6 karakter).
- [ ] Daftar akun yang perlu dibuat (kasir, waiter, dapur, manager) beserta password awalnya.
- [ ] Putuskan: cabang memakai **menu contoh masakan Cirebon** (128 menu siap pakai) atau
      menu sendiri yang diisi nanti dari aplikasi.

Syarat PC klien:

- Windows 10 atau 11 **64-bit**, akun dengan hak administrator.
- Ruang kosong minimal 1 GB.
- Bila HP/tablet waiter akan dipakai: PC dan HP tersambung ke **WiFi/router yang sama**.
  Sebaiknya PC memakai kabel LAN ke router dan alamat IP-nya dibuat tetap
  (DHCP reservation di router), supaya alamat untuk HP tidak berubah-ubah.

## 2. Memasang

1. Salin installer ke PC, klik kanan → **Run as administrator**.
2. Bila muncul layar biru SmartScreen "Windows protected your PC": klik
   **More info** → **Run anyway** (installer belum bersertifikat).
3. Halaman **Select Additional Tasks**:
   - centang **Izinkan PC/tablet lain di jaringan WiFi cabang...** bila waiter
     memakai HP/tablet (hampir selalu dicentang);
   - centang **Isi daftar menu contoh masakan Cirebon** bila cabang memakai
     menu itu. Biarkan kosong untuk restoran dengan menu sendiri;
   - **Buat ikon di desktop** sesuai selera.
4. Halaman **Restoran dan struk**: isi nama restoran (dicetak paling atas di struk),
   alamat, telepon, dan kalimat penutup. Bisa diubah lagi di halaman Data Cabang.
5. Halaman **Data cabang**: isi kode dan nama cabang.
6. Halaman **Akun pemilik**: nama lengkap, username (default `owner`), password dua kali.
   Catat dan serahkan ke pemilik.
7. Halaman **Port aplikasi**: biarkan `8080`, kecuali port itu sudah dipakai program lain.
8. Klik **Install** dan tunggu 1–3 menit. Installer membuat database, memasang dua
   service Windows (`MaremFlowDB` dan `MaremFlowServer`) yang menyala otomatis
   setiap PC hidup, membuat jadwal backup harian 23.30, dan membuka port firewall.
9. Selesai: aplikasi **Marem Flow** terbuka dan ikon tray hijau muncul di pojok kanan bawah.

Bila ada pesan "... gagal", buka `C:\ProgramData\MaremFlow\logs\installer.log`
dan kirimkan isinya.

## 3. Setelah terpasang (di PC klien)

1. Masuk dengan akun owner.
2. **Data cabang**: lengkapi alamat, telepon, header/footer struk, tarif PB1 dan
   service charge (default PB1 10%, service 0%). Halaman ini juga menampilkan
   **alamat untuk HP/tablet**, mis. `http://192.168.1.10:8080/waiter`.
3. **Meja**: sudah ada Meja 1 sampai Meja 10. Ubah nama/tambah/hapus sesuai denah.
4. **Menu**: periksa harga. Bila tidak memakai menu contoh, tambahkan kategori dan
   menu di sini (atau lewat Manajemen database).
5. **Buat akun karyawan** di menu **User & hak akses** → **Tambah pengguna**: isi nama,
   **username login**, **password** (dua kali, minimal 6 karakter), peran (Kasir,
   Pramusaji, Dapur, Manajer, dst.) dan centang cabangnya. Login di aplikasi, kasir
   dan HP waiter cukup dengan username itu. Lupa password: buka **Edit**, isi
   "Password baru". Pengguna yang ditandai **Belum bisa login** belum punya password:
   buka Edit, isi username dan password.

   Cara lama lewat Command Prompt (administrator) tetap bisa:

   ```bat
   cd "C:\Program Files\MaremFlow"
   egc-server akun --username pramusaji1 --password rahasia123 --nama "Pramusaji Satu" --peran waiter
   ```

6. Bila tadi lupa mencentang menu contoh, isi kapan saja (aman diulang):

   ```bat
   cd "C:\Program Files\MaremFlow"
   egc-server isi-menu
   ```

## 4. Uji sebelum ditinggal

- [ ] **Kasir** (di PC): login kasir1 → Buka shift dengan modal awal.
- [ ] **Waiter** (di HP, WiFi yang sama): buka alamat dari halaman Data cabang,
      login waiter1, kirim satu pesanan ke Meja 1. Bisa dipasang di layar utama lewat
      menu browser "Tambahkan ke layar utama".
- [ ] **Pesanan masuk** menampilkan pesanan itu dengan bunyi.
- [ ] **Kasir**: bayar tunai, cetak struk (atur 58/80 mm lewat ⚙).
- [ ] Tutup shift, cek muncul di Laporan keuangan → Arus kas per shift.
- [ ] Batalkan/hapus data uji lewat **Manajemen database** bila perlu.
- [ ] Klik kanan ikon tray → **Backup sekarang**, lalu **Buka folder backup** untuk
      memastikan file backup terbentuk.
- [ ] Nyalakan ulang PC sekali; pastikan ikon tray kembali hijau dan HP tetap bisa membuka.

Logo struk (opsional): login sebagai owner atau manager, buka **Data cabang** → **Struk** →
**Unggah logo**, atur bila perlu, lalu **Simpan perubahan**. Muat ulang halaman Kasir (F5)
dan cetak satu struk untuk memeriksa hasilnya.

## 5. Bila HP tidak bisa membuka aplikasi

1. Pastikan HP di WiFi yang sama dengan PC (bukan data seluler, bukan WiFi tamu yang terisolasi).
2. Di PC, buka `http://localhost:8080`. Bila di PC pun tidak terbuka, klik kanan ikon
   tray → **Nyalakan ulang server**.
3. Cek alamat IP PC: Command Prompt → `ipconfig`, lihat *IPv4 Address*. Pakai alamat
   itu di HP: `http://<ip>:8080/waiter`.
4. Bila saat instal lupa mencentang izin jaringan, jalankan installer yang sama lagi
   (data tidak hilang) lalu centang, atau di Command Prompt administrator:
   `cd "C:\Program Files\MaremFlow"` lalu `egc-server install-services --lan`.
5. Antivirus pihak ketiga (mis. firewall bawaan antivirus) bisa memblokir port 8080;
   izinkan `egc-server.exe` di pengaturannya.

## 6. Penting untuk pemilik

- Data tersimpan di `C:\ProgramData\MaremFlow` (tidak ikut terhapus saat uninstall).
- Backup otomatis tiap hari 23.30 ke `C:\ProgramData\MaremFlow\backups` (30 file terakhir).
  Salin rutin ke flashdisk/Google Drive: kalau hardisk PC rusak, backup di PC ikut hilang.
- Memulihkan backup: `egc-server restore --file "<path file .dump>"` (Command Prompt administrator).
- Pembaruan versi: jalankan installer versi baru di atas yang lama. Data tetap ada.
- Jangan matikan PC dengan mencabut listrik saat jam operasional; pakai UPS bila listrik sering padam.
