// Pemasangan service Windows, jadwal backup dan aturan firewall.
// Dipanggil oleh installer (Inno Setup) dengan hak administrator.
import fs from "node:fs";
import path from "node:path";

import { appDir, dataDir, IS_WINDOWS, logDir, pgBin, pgDataDir, readConfig } from "./config";
import { run } from "./proc";

// Nama internal sengaja tetap "EmpalGentong..." supaya instalasi lama bisa di-upgrade
// (service, jadwal backup dan aturan firewall dikenali dari nama ini).
export const SVC_DB = "EmpalGentongDB";
export const SVC_APP = "EmpalGentongServer";
const TASK_BACKUP = "Empal Gentong Backup Harian";
const FIREWALL_RULE = "Empal Gentong Server Cabang";

function mustWindows() {
  if (!IS_WINDOWS) throw new Error("Perintah ini hanya untuk Windows");
}

const winswExe = () => path.join(appDir(), "winsw", `${SVC_APP}.exe`);

function winswXml(): string {
  const exe = path.join(appDir(), "egc-server.exe");
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<service>
  <id>${SVC_APP}</id>
  <name>MAREM FLOW - Server Cabang</name>
  <description>Web server, login dan API data aplikasi MAREM FLOW (server cabang lokal).</description>
  <executable>${esc(exe)}</executable>
  <arguments>serve</arguments>
  <workingdirectory>${esc(appDir())}</workingdirectory>
  <env name="EGC_DATA" value="${esc(dataDir())}" />
  <depend>${SVC_DB}</depend>
  <startmode>Automatic</startmode>
  <delayedAutoStart>false</delayedAutoStart>
  <onfailure action="restart" delay="5 sec" />
  <onfailure action="restart" delay="20 sec" />
  <resetfailure>1 hour</resetfailure>
  <logpath>${esc(logDir())}</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>5120</sizeThreshold>
    <keepFiles>5</keepFiles>
  </log>
</service>
`;
}

export function installServices(opts: { lan: boolean }): void {
  mustWindows();
  const cfg = readConfig();
  fs.mkdirSync(logDir(), { recursive: true });

  // Folder data berisi password database: hanya SYSTEM, Administrators dan
  // NetworkService (akun service PostgreSQL, yang tidak boleh administrator).
  // Izin eksplisit hanya di folder induk; isinya lalu di-reset agar mewarisi
  // dari induk. (Dulu memakai /T: /inheritance:r mencabut izin warisan di tiap
  // file, sedangkan grant (OI)(CI) tidak berlaku untuk file, sehingga file
  // seperti pgdata\postgresql.conf tidak punya izin sama sekali.)
  run("icacls", [
    dataDir(),
    "/inheritance:r",
    "/grant:r",
    "*S-1-5-18:(OI)(CI)F",
    "*S-1-5-32-544:(OI)(CI)F",
    "*S-1-5-20:(OI)(CI)M",
    "/Q",
  ]);
  run("icacls", [path.join(dataDir(), "*"), "/reset", "/T", "/C", "/Q"]);
  // Folder log boleh dibaca pengguna biasa (menu "Buka folder log" di ikon tray).
  run("icacls", [logDir(), "/grant", "*S-1-5-32-545:(OI)(CI)RX", "/Q"], { allowFail: true });
  // Port untuk aplikasi jendela/ikon tray (config.json hanya bisa dibaca admin).
  try {
    fs.writeFileSync(path.join(appDir(), "app", "port.txt"), String(cfg.port));
  } catch {
    // folder app tidak ada (mis. paket tanpa aplikasi jendela)
  }
  // Hentikan dulu: unregister pada service yang masih jalan hanya menandainya
  // "akan dihapus" (Disabled), sehingga register gagal dan service tak bisa start.
  stopServices();
  run(pgBin("pg_ctl"), ["unregister", "-N", SVC_DB], { allowFail: true });
  waitServiceGone(SVC_DB, 30_000);
  run(pgBin("pg_ctl"), [
    "register",
    "-N",
    SVC_DB,
    "-U",
    "NT AUTHORITY\\NetworkService",
    "-D",
    pgDataDir(),
    "-S",
    "auto",
    "-w",
  ]);
  run("sc.exe", ["description", SVC_DB, "Database PostgreSQL untuk MAREM FLOW (server cabang)"], {
    allowFail: true,
  });
  run("sc.exe", ["failure", SVC_DB, "reset=", "3600", "actions=", "restart/5000/restart/20000"], {
    allowFail: true,
  });
  run("net", ["start", SVC_DB], { allowFail: true });

  fs.writeFileSync(winswExe().replace(/\.exe$/, ".xml"), winswXml());
  run(winswExe(), ["uninstall"], { allowFail: true });
  run(winswExe(), ["install"]);
  run(winswExe(), ["start"], { allowFail: true });

  const exe = path.join(appDir(), "egc-server.exe");
  run("schtasks", [
    "/Create",
    "/F",
    "/TN",
    TASK_BACKUP,
    "/SC",
    "DAILY",
    "/ST",
    "23:30",
    "/RU",
    "SYSTEM",
    "/TR",
    `"${exe}" backup`,
  ]);

  run("netsh", ["advfirewall", "firewall", "delete", "rule", `name=${FIREWALL_RULE}`], {
    allowFail: true,
  });
  if (opts.lan) {
    run("netsh", [
      "advfirewall",
      "firewall",
      "add",
      "rule",
      `name=${FIREWALL_RULE}`,
      "dir=in",
      "action=allow",
      "protocol=TCP",
      `localport=${cfg.port}`,
      // Semua profil: Windows menganggap WiFi baru sebagai jaringan "Public",
      // sehingga HP waiter tidak bisa membuka aplikasi bila hanya private.
      "profile=any",
    ]);
  }
}

function sleepMs(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Menunggu sampai service berstatus STOPPED (atau tidak ada). */
function waitServiceStopped(name: string, timeoutMs: number): boolean {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const r = run("sc.exe", ["query", name], { allowFail: true });
    if (r.code !== 0 || /STOPPED/.test(r.stdout)) return true;
    sleepMs(1000);
  }
  return false;
}

/** Menunggu sampai service benar-benar terhapus (sc query: 1060 = tidak ada). */
function waitServiceGone(name: string, timeoutMs: number): void {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (run("sc.exe", ["query", name], { allowFail: true }).code === 1060) return;
    sleepMs(500);
  }
}

export function stopServices(): void {
  mustWindows();
  // "net stop" menunggu sampai service benar-benar berhenti; /y menjawab
  // pertanyaan "hentikan juga service yang bergantung?" yang tanpa stdin
  // dijawab "tidak" sehingga database tetap menyala dan file-nya terkunci.
  run("net", ["stop", SVC_APP, "/y"], { allowFail: true });
  waitServiceStopped(SVC_APP, 30_000);
  run("net", ["stop", SVC_DB, "/y"], { allowFail: true });
  waitServiceStopped(SVC_DB, 60_000);
  // postmaster.pid hilang setelah semua proses postgres keluar.
  const pid = path.join(pgDataDir(), "postmaster.pid");
  const end = Date.now() + 30_000;
  while (fs.existsSync(pid) && Date.now() < end) sleepMs(500);
}

export function startServices(): void {
  mustWindows();
  run("net", ["start", SVC_DB], { allowFail: true });
  run(winswExe(), ["start"], { allowFail: true });
}

/** Status singkat service dari "sc query" (RUNNING, STOPPED, ... atau TIDAK ADA). */
function statusService(name: string): string {
  const r = run("sc.exe", ["query", name], { allowFail: true, quiet: true });
  if (r.code === 1060) return "TIDAK ADA";
  return /STATE\s*:\s*\d+\s+(\w+)/.exec(r.stdout)?.[1] ?? "TIDAK DIKETAHUI";
}

/**
 * Menunggu sampai web server menjawab /egc/health dengan database tersambung.
 * Gagal dengan pesan yang jelas bila tidak sehat dalam batas waktu.
 */
export async function tungguSehat(timeoutMs = 90_000): Promise<void> {
  mustWindows();
  const port = readConfig().port;
  const end = Date.now() + timeoutMs;
  let terakhir = "";
  while (Date.now() < end) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/egc/health`, {
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) {
        console.log(`Server berjalan normal di http://localhost:${port}`);
        return;
      }
      terakhir = `web server menjawab ${r.status} (database belum tersambung)`;
    } catch {
      terakhir = "web server belum menjawab";
    }
    await new Promise((ok) => setTimeout(ok, 2000));
  }
  throw new Error(
    `Server belum berjalan setelah ${Math.round(timeoutMs / 1000)} detik: ${terakhir}. ` +
      `Status service: ${SVC_DB}=${statusService(SVC_DB)}, ${SVC_APP}=${statusService(SVC_APP)}. ` +
      `Lihat log di ${logDir()}`,
  );
}

/** Hentikan lalu nyalakan lagi database dan web server, lalu pastikan sehat. */
export async function restartServices(): Promise<void> {
  stopServices();
  startServices();
  await tungguSehat();
}

export function uninstallServices(): void {
  mustWindows();
  run(winswExe(), ["stop"], { allowFail: true });
  run(winswExe(), ["uninstall"], { allowFail: true });
  run("net", ["stop", SVC_DB], { allowFail: true });
  run(pgBin("pg_ctl"), ["unregister", "-N", SVC_DB], { allowFail: true });
  run("schtasks", ["/Delete", "/F", "/TN", TASK_BACKUP], { allowFail: true });
  run("netsh", ["advfirewall", "firewall", "delete", "rule", `name=${FIREWALL_RULE}`], {
    allowFail: true,
  });
}
