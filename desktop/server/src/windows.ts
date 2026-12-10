// Pemasangan service Windows, jadwal backup dan aturan firewall.
// Dipanggil oleh installer (Inno Setup) dengan hak administrator.
import fs from "node:fs";
import path from "node:path";

import { appDir, dataDir, IS_WINDOWS, logDir, pgBin, pgDataDir, readConfig } from "./config";
import { run } from "./proc";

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
  <name>Empal Gentong - Server Cabang</name>
  <description>Web server, login dan API data aplikasi Empal Gentong (server cabang lokal).</description>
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
  run(
    "sc.exe",
    ["description", SVC_DB, "Database PostgreSQL untuk Empal Gentong (server cabang)"],
    {
      allowFail: true,
    },
  );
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
      "profile=private,domain",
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
