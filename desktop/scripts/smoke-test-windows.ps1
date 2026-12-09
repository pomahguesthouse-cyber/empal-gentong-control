# Uji cepat hasil build di Windows tanpa memasang service:
# setup database ke folder sementara, jalankan server, coba login dan ambil data.
$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "../..")
$stage = Join-Path $root "desktop/build/stage"
$env:EGC_HOME = $stage
$env:EGC_DATA = Join-Path $env:RUNNER_TEMP "egc-data"
if (-not $env:RUNNER_TEMP) { $env:EGC_DATA = Join-Path $env:TEMP "egc-data" }
if (Test-Path $env:EGC_DATA) { Remove-Item -Recurse -Force $env:EGC_DATA }
$exe = Join-Path $stage "egc-server.exe"

& $exe setup --branch-code UJI1 --branch-name "Cabang Uji" --owner-user owner --owner-password rahasia123 --port 18080
if ($LASTEXITCODE -ne 0) { throw "setup gagal" }

$proc = Start-Process -FilePath $exe -ArgumentList "serve", "--with-db" -PassThru -NoNewWindow
try {
  $ok = $false
  foreach ($i in 1..30) {
    Start-Sleep -Seconds 2
    try { $h = Invoke-RestMethod "http://127.0.0.1:18080/egc/health"; if ($h.ok) { $ok = $true; break } } catch { }
  }
  if (-not $ok) { throw "server tidak sehat" }

  $login = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:18080/auth/v1/token?grant_type=password" `
    -ContentType "application/json" -Body '{"email":"owner@empalgentong.local","password":"rahasia123"}'
  $hdr = @{ Authorization = "Bearer $($login.access_token)" }
  $cabang = Invoke-RestMethod -Uri "http://127.0.0.1:18080/rest/v1/branches?select=code" -Headers $hdr
  if ($cabang[0].code -ne "UJI1") { throw "data cabang tidak sesuai" }
  $html = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:18080/laporan-penjualan"
  if ($html.StatusCode -ne 200) { throw "halaman web gagal" }

  & $exe backup
  if ($LASTEXITCODE -ne 0) { throw "backup gagal" }
  Write-Host "Uji cepat berhasil"
} finally {
  Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  & (Join-Path $stage "pgsql/bin/pg_ctl.exe") stop -m fast -D (Join-Path $env:EGC_DATA "pgdata") 2>$null
}
