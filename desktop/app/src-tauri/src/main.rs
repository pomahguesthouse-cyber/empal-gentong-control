// Aplikasi jendela Marem Flow (Windows).
// - Membuka aplikasi web dari server cabang lokal (egc-server) di jendela sendiri
//   memakai WebView2 bawaan Windows.
// - Ikon di tray Windows menampilkan status server (hijau/kuning/merah), memberi
//   notifikasi saat server mati/pulih, dan menu untuk backup, folder, alamat
//   HP/tablet, dan menyalakan ulang server.
// - Dijalankan otomatis saat Windows login dengan argumen --tray (jendela tersembunyi).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, UdpSocket};
use std::path::PathBuf;
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;

const IKON_HIJAU: &[u8] = include_bytes!("../icons/tray-hijau.png");
const IKON_KUNING: &[u8] = include_bytes!("../icons/tray-kuning.png");
const IKON_MERAH: &[u8] = include_bytes!("../icons/tray-merah.png");

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn folder_data() -> PathBuf {
    std::env::var("EGC_DATA").map(PathBuf::from).unwrap_or_else(|_| {
        let pd = std::env::var("ProgramData").unwrap_or_else(|_| "C:\\ProgramData".into());
        let baru = PathBuf::from(&pd).join("MaremFlow");
        // Data dari versi sebelum 0.10.0 yang gagal dipindahkan tetap di folder lama.
        let lama = PathBuf::from(&pd).join("EmpalGentong");
        if !baru.exists() && lama.exists() {
            lama
        } else {
            baru
        }
    })
}

/// Folder tempat MaremFlow.exe ({app}\app).
fn folder_exe() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

/// egc-server.exe ada satu tingkat di atas folder aplikasi jendela.
fn egc_server_exe() -> PathBuf {
    let d = folder_exe();
    d.parent().map(|p| p.to_path_buf()).unwrap_or(d).join("egc-server.exe")
}

/// Port server: port.txt (ditulis installer, bisa dibaca semua pengguna),
/// lalu config.json (hanya admin), lalu 8080.
fn port_server() -> u16 {
    if let Some(p) = std::fs::read_to_string(folder_exe().join("port.txt"))
        .ok()
        .and_then(|s| s.trim().parse::<u16>().ok())
    {
        return p;
    }
    std::fs::read_to_string(folder_data().join("config.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("port").and_then(|p| p.as_u64()))
        .and_then(|p| u16::try_from(p).ok())
        .unwrap_or(8080)
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Status {
    Mulai,
    Normal,
    DatabaseMati,
    ServerMati,
}

/// Cek /egc/health: 200 = normal, jawaban lain = web server hidup tapi database
/// bermasalah, tidak tersambung = web server mati.
fn cek_server(port: u16) -> Status {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut s = match TcpStream::connect_timeout(&addr, Duration::from_secs(2)) {
        Ok(s) => s,
        Err(_) => return Status::ServerMati,
    };
    let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = s.set_write_timeout(Some(Duration::from_secs(2)));
    let req = format!("GET /egc/health HTTP/1.0\r\nHost: localhost:{port}\r\n\r\n");
    if s.write_all(req.as_bytes()).is_err() {
        return Status::ServerMati;
    }
    let mut buf = [0u8; 64];
    match s.read(&mut buf) {
        Ok(n) if n > 12 => {
            let baris = String::from_utf8_lossy(&buf[..n]);
            if baris.starts_with("HTTP/1.1 200") || baris.starts_with("HTTP/1.0 200") {
                Status::Normal
            } else {
                Status::DatabaseMati
            }
        }
        _ => Status::ServerMati,
    }
}

/// Alamat IP komputer ini di jaringan lokal (tanpa mengirim paket apa pun).
fn ip_lan() -> Option<String> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("8.8.8.8:80").ok()?;
    let ip = s.local_addr().ok()?.ip();
    if ip.is_loopback() || ip.is_unspecified() {
        None
    } else {
        Some(ip.to_string())
    }
}

fn perintah(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c
}

fn kutip_ps(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// Menjalankan egc-server.exe dengan hak administrator (muncul jendela UAC).
/// Mengembalikan true bila perintah selesai dengan sukses.
fn jalankan_admin(arg: &str) -> bool {
    let exe = egc_server_exe();
    let skrip = format!(
        "try {{ $p = Start-Process -FilePath {} -ArgumentList {} -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode }} catch {{ exit 1223 }}",
        kutip_ps(&exe.to_string_lossy()),
        kutip_ps(arg)
    );
    perintah("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", &skrip])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn salin_teks(teks: &str) {
    let _ = perintah("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", &format!("Set-Clipboard -Value {}", kutip_ps(teks))])
        .status();
}

fn buka_folder(p: PathBuf) {
    let _ = Command::new("explorer.exe").arg(p).spawn();
}

fn beri_tahu(app: &AppHandle, judul: &str, isi: &str) {
    let _ = app.notification().builder().title(judul).body(isi).show();
}

fn tampilkan_jendela(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn main() {
    let port = port_server();
    let mode_tray = std::env::args().any(|a| a == "--tray");
    let alamat: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // Dibuka lagi (mis. dari ikon desktop) saat sudah berjalan: tampilkan jendela.
            if !args.iter().any(|a| a == "--tray") {
                tampilkan_jendela(app);
            }
        }))
        .plugin(tauri_plugin_notification::init())
        .setup(move |app| {
            // Halaman awal lokal menunggu server siap, lalu berpindah ke aplikasi.
            let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Marem Flow")
                .inner_size(1366.0, 820.0)
                .min_inner_size(1024.0, 640.0)
                .maximized(true)
                .visible(!mode_tray)
                .initialization_script(&format!(
                    "window.__EGC_PORT__ = {port}; window.__EGC_VERSI__ = \"{}\";",
                    env!("CARGO_PKG_VERSION")
                ))
                .build()?;
            // Tombol tutup (X) menyembunyikan jendela ke tray; keluar lewat menu tray.
            let w2 = w.clone();
            w.on_window_event(move |e| {
                if let WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    let _ = w2.hide();
                }
            });

            let m_status = MenuItem::with_id(app, "status", "Server: memeriksa...", false, None::<&str>)?;
            let m_buka = MenuItem::with_id(app, "buka", "Buka Marem Flow", true, None::<&str>)?;
            let m_alamat = MenuItem::with_id(app, "alamat", "Alamat HP/tablet: mencari...", true, None::<&str>)?;
            let m_backup = MenuItem::with_id(app, "backup", "Backup sekarang", true, None::<&str>)?;
            let m_f_backup = MenuItem::with_id(app, "folder_backup", "Buka folder backup", true, None::<&str>)?;
            let m_f_log = MenuItem::with_id(app, "folder_log", "Buka folder log", true, None::<&str>)?;
            let m_restart = MenuItem::with_id(app, "restart", "Nyalakan ulang server", true, None::<&str>)?;
            let m_keluar = MenuItem::with_id(app, "keluar", "Keluar dari ikon tray", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[
                    &m_status,
                    &PredefinedMenuItem::separator(app)?,
                    &m_buka,
                    &m_alamat,
                    &PredefinedMenuItem::separator(app)?,
                    &m_backup,
                    &m_f_backup,
                    &m_f_log,
                    &m_restart,
                    &PredefinedMenuItem::separator(app)?,
                    &m_keluar,
                ],
            )?;

            let alamat_menu = alamat.clone();
            let tray = TrayIconBuilder::with_id("egc")
                .icon(Image::from_bytes(IKON_KUNING)?)
                .tooltip("Marem Flow - memeriksa server...")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, ev| match ev.id().as_ref() {
                    "buka" => tampilkan_jendela(app),
                    "alamat" => {
                        if let Some(a) = alamat_menu.lock().unwrap().clone() {
                            salin_teks(&a);
                            beri_tahu(app, "Alamat disalin", &format!("{a}\nBuka alamat ini di browser HP/tablet yang tersambung ke WiFi yang sama."));
                        }
                    }
                    "backup" => {
                        let app = app.clone();
                        std::thread::spawn(move || {
                            if jalankan_admin("backup") {
                                beri_tahu(&app, "Backup selesai", "File backup tersimpan di folder backup.");
                            } else {
                                beri_tahu(&app, "Backup gagal", "Backup dibatalkan atau gagal. Lihat folder log untuk detailnya.");
                            }
                        });
                    }
                    "folder_backup" => buka_folder(folder_data().join("backups")),
                    "folder_log" => buka_folder(folder_data().join("logs")),
                    "restart" => {
                        let app = app.clone();
                        std::thread::spawn(move || {
                            if !jalankan_admin("restart-services") {
                                beri_tahu(&app, "Server belum menyala ulang", "Dibatalkan atau gagal. Lihat folder log untuk detailnya.");
                            }
                        });
                    }
                    "keluar" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, ev| {
                    if let TrayIconEvent::DoubleClick { button: MouseButton::Left, .. }
                    | TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev
                    {
                        tampilkan_jendela(tray.app_handle());
                    }
                })
                .build(app)?;

            // Pemantau server: cek tiap 5 detik, perbarui ikon, menu dan notifikasi.
            let app_h = app.handle().clone();
            let alamat_cek = alamat.clone();
            std::thread::spawn(move || {
                let ikon_hijau = Image::from_bytes(IKON_HIJAU).ok();
                let ikon_kuning = Image::from_bytes(IKON_KUNING).ok();
                let ikon_merah = Image::from_bytes(IKON_MERAH).ok();
                let mut tampil = Status::Mulai; // status yang sedang ditampilkan
                let mut kandidat = Status::Mulai;
                let mut ulang = 0u32;
                let mut pernah_normal = false;
                loop {
                    let s = cek_server(port);
                    if s == kandidat {
                        ulang += 1;
                    } else {
                        kandidat = s;
                        ulang = 1;
                    }
                    // Perubahan dianggap nyata setelah 2 kali cek berturut-turut
                    // (kecuali yang pertama), supaya tidak berkedip saat restart singkat.
                    let siap = tampil == Status::Mulai || ulang >= 2;
                    if siap && s != tampil {
                        let (ikon, teks, tip) = match s {
                            Status::Normal => (&ikon_hijau, "Server: berjalan normal", "Marem Flow - server berjalan normal"),
                            Status::DatabaseMati => (&ikon_kuning, "Server: database tidak tersambung", "Marem Flow - database tidak tersambung"),
                            _ => (&ikon_merah, "Server: web server mati", "Marem Flow - server mati"),
                        };
                        if let Some(t) = app_h.tray_by_id("egc") {
                            if let Some(i) = ikon.clone() {
                                let _ = t.set_icon(Some(i));
                            }
                            let _ = t.set_tooltip(Some(tip));
                        }
                        let _ = m_status.set_text(teks);
                        match s {
                            Status::Normal if pernah_normal => {
                                beri_tahu(&app_h, "Server kembali normal", "Aplikasi Marem Flow bisa dipakai lagi.")
                            }
                            Status::DatabaseMati if pernah_normal || tampil != Status::Mulai => beri_tahu(
                                &app_h,
                                "Database tidak tersambung",
                                "Klik kanan ikon Marem Flow di tray, pilih \"Nyalakan ulang server\".",
                            ),
                            Status::ServerMati if pernah_normal || tampil != Status::Mulai => beri_tahu(
                                &app_h,
                                "Server mati",
                                "Klik kanan ikon Marem Flow di tray, pilih \"Nyalakan ulang server\".",
                            ),
                            _ => {}
                        }
                        if s == Status::Normal {
                            pernah_normal = true;
                        }
                        tampil = s;
                    }

                    let a = ip_lan().map(|ip| format!("http://{ip}:{port}"));
                    let mut g = alamat_cek.lock().unwrap();
                    if *g != a {
                        let teks = match &a {
                            Some(x) => format!("Alamat HP/tablet: {x} (klik untuk salin)"),
                            None => "Alamat HP/tablet: tidak ada jaringan".into(),
                        };
                        let _ = m_alamat.set_text(teks);
                        let _ = m_alamat.set_enabled(a.is_some());
                        *g = a;
                    }
                    drop(g);
                    std::thread::sleep(Duration::from_secs(5));
                }
            });
            let _ = tray;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("gagal menjalankan aplikasi");
}
