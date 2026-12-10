#!/usr/bin/env bash
# Membangun aplikasi jendela (Tauri) untuk Windows dari Linux, tanpa perlu
# Rust/Visual Studio di PC Windows. Hasilnya disalin ke desktop/app/prebuilt/
# lalu dipaketkan oleh desktop/scripts/build-windows.ps1.
#
# Butuh: rustup, target x86_64-pc-windows-gnu, dan mingw-w64:
#   rustup target add x86_64-pc-windows-gnu
#   apt-get install gcc-mingw-w64-x86-64
set -euo pipefail
cd "$(dirname "$0")/src-tauri"
cargo build --release --target x86_64-pc-windows-gnu
out=target/x86_64-pc-windows-gnu/release
mkdir -p ../prebuilt
cp "$out/EmpalGentong.exe" "$out/WebView2Loader.dll" ../prebuilt/
ls -la ../prebuilt
