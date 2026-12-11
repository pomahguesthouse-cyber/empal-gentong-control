# Membangun installer Windows server cabang MAREM FLOW.
# Dijalankan di Windows (GitHub Actions windows-latest atau PC developer)
# dari folder root repo:  pwsh desktop/scripts/build-windows.ps1
#
# Butuh: Node.js 22, Bun, Inno Setup 6 (ISCC.exe), koneksi internet.
param(
  [string]$Version = "0.1.0",
  [string]$PostgrestVersion = "12.2.12",
  [string]$WinswVersion = "2.12.0",
  # Kosongkan untuk otomatis mencari rilis PostgreSQL 16 terbaru di EDB.
  [string]$PgVersion = ""
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$root = Resolve-Path (Join-Path $PSScriptRoot "../..")
$build = Join-Path $root "desktop/build"
$stage = Join-Path $build "stage"
$cache = Join-Path $build "cache"
New-Item -ItemType Directory -Force -Path $cache | Out-Null
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

function Get-File($url, $out) {
  if (-not (Test-Path $out)) {
    Write-Host "Mengunduh $url"
    # -UseBasicParsing: Windows PowerShell 5.1 tanpa ini butuh mesin IE (tidak ada di Windows 11).
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile "$out.part"
    Move-Item -Force "$out.part" $out
  }
}

Push-Location $root
try {
  Write-Host "== 1. Tampilan web (SPA) =="
  if (-not (Test-Path "node_modules")) { npm install --no-package-lock --no-audit --no-fund }
  $env:EGC_DESKTOP = "1"
  # Panggil vite lewat node langsung: lebih tahan bila "npx" di PATH tertimpa file lain.
  node node_modules/vite/bin/vite.js build
  if ($LASTEXITCODE -ne 0) { throw "vite build gagal" }
  Remove-Item Env:EGC_DESKTOP
  Copy-Item -Recurse "dist-desktop/client" (Join-Path $stage "web")

  Write-Host "== 2. egc-server.exe =="
  bun build desktop/server/src/main.ts --compile --target=bun-windows-x64 --outfile (Join-Path $stage "egc-server.exe")
  if ($LASTEXITCODE -ne 0) { throw "bun build gagal" }
  Copy-Item -Recurse "desktop/sql" (Join-Path $stage "sql")
  # Aplikasi waiter (HP/tablet), disajikan di /waiter/ tanpa proses build.
  Copy-Item -Recurse "desktop/waiter" (Join-Path $stage "waiter")
  Copy-Item -Recurse "desktop/pesanan" (Join-Path $stage "pesanan")
  Copy-Item -Recurse "desktop/kasir" (Join-Path $stage "kasir")
  # Menu contoh untuk "egc-server isi-menu" (pilihan di installer).
  Copy-Item -Recurse "desktop/data" (Join-Path $stage "data")

  Write-Host "== 3. PostgreSQL 16 =="
  $candidates = if ($PgVersion) { @($PgVersion) } else { (30..9 | ForEach-Object { "16.$_" }) }
  $pgZip = $null
  foreach ($v in $candidates) {
    $url = "https://get.enterprisedb.com/postgresql/postgresql-$v-1-windows-x64-binaries.zip"
    $out = Join-Path $cache "postgresql-$v.zip"
    if (Test-Path $out) { $pgZip = $out; break }
    try {
      Invoke-WebRequest -UseBasicParsing -Uri $url -Method Head | Out-Null
    } catch { continue }
    Get-File $url $out
    $pgZip = $out
    Write-Host "PostgreSQL $v"
    break
  }
  if (-not $pgZip) { throw "Tidak menemukan unduhan PostgreSQL 16 di EDB" }
  $pgTmp = Join-Path $build "pg-extract"
  if (Test-Path $pgTmp) { Remove-Item -Recurse -Force $pgTmp }
  Expand-Archive $pgZip $pgTmp
  $pgsql = Join-Path $stage "pgsql"
  New-Item -ItemType Directory -Force -Path $pgsql | Out-Null
  foreach ($d in "bin", "lib", "share") { Copy-Item -Recurse (Join-Path $pgTmp "pgsql/$d") (Join-Path $pgsql $d) }
  # Buang yang tidak dibutuhkan server supaya installer kecil.
  Get-ChildItem (Join-Path $pgsql "bin") -Filter "*.pdb" | Remove-Item -Force
  Get-ChildItem (Join-Path $pgsql "lib") -Filter "*.lib" | Remove-Item -Force -ErrorAction SilentlyContinue
  # PostgreSQL Windows butuh Visual C++ 2015-2022 Runtime. PC yang baru diinstal
  # sering belum punya, sehingga initdb gagal (VCRUNTIME140.dll tidak ditemukan).
  # Sertakan DLL runtime di samping postgres.exe (app-local) dari PC build.
  foreach ($dll in "vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll") {
    $dst = Join-Path $pgsql "bin/$dll"
    $src = Join-Path $env:SystemRoot "System32/$dll"
    if (-not (Test-Path $dst)) {
      if (-not (Test-Path $src)) { throw "Tidak ada $src. Pasang Visual C++ Redistributable x64 di PC build." }
      Copy-Item $src $dst
    }
  }

  Write-Host "== 4. PostgREST $PostgrestVersion =="
  $prZip = Join-Path $cache "postgrest-$PostgrestVersion.zip"
  Get-File "https://github.com/PostgREST/postgrest/releases/download/v$PostgrestVersion/postgrest-v$PostgrestVersion-windows-x86-64.zip" $prZip
  Expand-Archive $prZip (Join-Path $stage "postgrest")
  # postgrest.exe Windows butuh libpq.dll (dan dependensinya); tanpa ini keluar dengan 0xC0000135.
  foreach ($dll in "libpq.dll", "libssl-3-x64.dll", "libcrypto-3-x64.dll", "libintl-9.dll", "libiconv-2.dll", "zlib1.dll") {
    $src = Join-Path $pgsql "bin/$dll"
    if (Test-Path $src) { Copy-Item $src (Join-Path $stage "postgrest") }
  }

  Write-Host "== 5. WinSW $WinswVersion =="
  $winsw = Join-Path $cache "WinSW-$WinswVersion-x64.exe"
  Get-File "https://github.com/winsw/winsw/releases/download/v$WinswVersion/WinSW-x64.exe" $winsw
  New-Item -ItemType Directory -Force -Path (Join-Path $stage "winsw") | Out-Null
  Copy-Item $winsw (Join-Path $stage "winsw/EmpalGentongServer.exe")

  Write-Host "== 6. Aplikasi jendela (Tauri) =="
  # Dibangun dari Linux dengan desktop/app/build-cross.sh; hasilnya ada di desktop/app/prebuilt.
  $appDir = Join-Path $stage "app"
  New-Item -ItemType Directory -Force -Path $appDir | Out-Null
  foreach ($f in "MaremFlow.exe", "WebView2Loader.dll") {
    $src = Join-Path $root "desktop/app/prebuilt/$f"
    if (-not (Test-Path $src)) { throw "Tidak ada $src. Jalankan desktop/app/build-cross.sh dulu." }
    Copy-Item $src $appDir
  }

  Write-Host "== 7. Installer (Inno Setup) =="
  $iscc = (Get-Command iscc -ErrorAction SilentlyContinue).Source
  if (-not $iscc) {
    # winget bisa memasang Inno Setup per-user (LOCALAPPDATA) atau untuk semua user.
    $iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe") |
      Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $iscc) { throw "ISCC.exe (Inno Setup 6) tidak ditemukan" }
  }
  & $iscc "/DAppVersion=$Version" "/DStageDir=$stage" "/O$build" "desktop/installer/empal-gentong.iss"
  if ($LASTEXITCODE -ne 0) { throw "ISCC gagal" }
  Get-ChildItem $build -Filter "*.exe" | ForEach-Object { Write-Host "Installer: $($_.FullName)" }
} finally {
  Pop-Location
}
