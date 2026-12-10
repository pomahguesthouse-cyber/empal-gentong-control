// Aplikasi jendela Empal Gentong (Windows).
// Membuka aplikasi web dari server cabang lokal (egc-server) di jendela sendiri,
// tanpa address bar, memakai WebView2 bawaan Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;

use tauri::{WebviewUrl, WebviewWindowBuilder};

/// Port server dibaca dari config.json yang dibuat installer.
fn port_server() -> u16 {
    let base = std::env::var("EGC_DATA").map(PathBuf::from).unwrap_or_else(|_| {
        let pd = std::env::var("ProgramData").unwrap_or_else(|_| "C:\\ProgramData".into());
        PathBuf::from(pd).join("EmpalGentong")
    });
    std::fs::read_to_string(base.join("config.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("port").and_then(|p| p.as_u64()))
        .and_then(|p| u16::try_from(p).ok())
        .unwrap_or(8080)
}

fn main() {
    let port = port_server();
    tauri::Builder::default()
        .setup(move |app| {
            // Halaman awal lokal menunggu server siap, lalu berpindah ke aplikasi.
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Empal Gentong")
                .inner_size(1366.0, 820.0)
                .min_inner_size(1024.0, 640.0)
                .maximized(true)
                .initialization_script(&format!("window.__EGC_PORT__ = {port};"))
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("gagal menjalankan aplikasi");
}
