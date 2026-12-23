// egc-server: server cabang lokal Marem Flow.
// Menyajikan tampilan web, menangani login, dan meneruskan permintaan data ke
// PostgREST (yang dijalankan sebagai proses anak) di atas PostgreSQL lokal.
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import {
  IS_WINDOWS,
  VERSION,
  appDir,
  logDir,
  postgrestBin,
  postgrestConfPath,
  readConfig,
} from "./config";
import { psqlFile } from "./db";
import { createGateway } from "./gateway";
import { backup, migrateCli, restore } from "./ops";
import { spawn } from "./proc";
import { akunDariCli, bacaFileStruk, pgStart, pgStop, setup, writePostgrestConf } from "./setup";
import {
  gantiNama,
  installServices,
  restartServices,
  startServices,
  stopServices,
  stopServerWeb,
  tungguSehat,
  uninstallServices,
  SVC_DB,
} from "./windows";
import { run } from "./proc";

const BANTUAN = `egc-server ${VERSION} — server cabang Marem Flow

Perintah:
  serve [--with-db]            Jalankan server (default). --with-db ikut menyalakan PostgreSQL.
  setup --branch-code KODE --branch-name NAMA --owner-user USER --owner-password PASS
        [--owner-name NAMA] [--struk-file PATH] [--port 8080] [--pg-port 54329] [--postgrest-port 54330]
                               Pemasangan pertama: database, skema, cabang, akun owner.
  migrate                      Terapkan pembaruan skema database.
  akun --username USER --password PASS [--nama NAMA] [--peran kasir]
                               Buat akun login atau ganti password.
  isi-menu [--file PATH]       Isi daftar menu contoh (data\\menu-lovable.sql). Aman diulang.
  backup [--file PATH]         Backup database (default ke folder backups, simpan 30 terakhir).
  restore --file PATH          Pulihkan database dari file backup.
  ganti-nama                   (Windows) Pindahkan service & folder data lama ke nama Marem Flow.
  install-services [--lan]     (Windows) Pasang service, jadwal backup, aturan firewall.
  stop-services | start-services | restart-services | uninstall-services   (Windows)
`;

function ensureDbRunning() {
  if (IS_WINDOWS) run("net", ["start", SVC_DB], { allowFail: true });
}

async function serve(withDb: boolean) {
  const cfg = readConfig();
  if (withDb) pgStart();
  writePostgrestConf(cfg);
  fs.mkdirSync(logDir(), { recursive: true });

  let child: ReturnType<typeof spawn> | null = null;
  let stopping = false;
  let delay = 1000;
  const startPostgrest = () => {
    const log = fs.createWriteStream(path.join(logDir(), "postgrest.log"), { flags: "a" });
    const started = Date.now();
    child = spawn(postgrestBin(), [postgrestConfPath()], { windowsHide: true });
    child.stdout?.pipe(log);
    child.stderr?.pipe(log);
    child.on("exit", (code) => {
      child = null;
      if (stopping) return;
      // Bila PostgREST berhenti (mis. database belum siap), nyalakan ulang dengan jeda bertahap.
      delay = Date.now() - started > 60_000 ? 1000 : Math.min(delay * 2, 30_000);
      console.error(`PostgREST berhenti (kode ${code}); mencoba lagi dalam ${delay / 1000} detik`);
      setTimeout(startPostgrest, delay);
    });
  };
  startPostgrest();

  const server = createGateway(cfg);
  server.listen(cfg.port, "0.0.0.0", () => {
    console.log(`Marem Flow ${cfg.branchName} siap di http://localhost:${cfg.port}`);
  });

  const shutdown = () => {
    stopping = true;
    server.close();
    (child as ReturnType<typeof spawn> | null)?.kill();
    if (withDb) pgStop();
    setTimeout(() => process.exit(0), 500);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

/** Password owner dari --owner-password atau --owner-password-file (dipakai installer). */
function passwordOwner(v: Record<string, unknown>): string {
  const file = v["owner-password-file"];
  if (typeof file === "string" && file) {
    const pw = fs.readFileSync(file, "utf8").replace(/\r?\n$/, "");
    fs.rmSync(file, { force: true });
    return pw;
  }
  const pw = v["owner-password"];
  if (typeof pw !== "string" || !pw) throw new Error("--owner-password wajib diisi");
  return pw;
}

async function main() {
  const [cmd = "serve", ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      "with-db": { type: "boolean" },
      lan: { type: "boolean" },
      "branch-code": { type: "string" },
      "branch-name": { type: "string" },
      "owner-user": { type: "string" },
      "owner-password": { type: "string" },
      "owner-password-file": { type: "string" },
      "owner-name": { type: "string" },
      port: { type: "string" },
      "pg-port": { type: "string" },
      "postgrest-port": { type: "string" },
      username: { type: "string" },
      password: { type: "string" },
      nama: { type: "string" },
      peran: { type: "string" },
      file: { type: "string" },
      "struk-file": { type: "string" },
    },
  });
  const wajib = (k: keyof typeof values) => {
    const v = values[k];
    if (typeof v !== "string" || !v) throw new Error(`--${k} wajib diisi`);
    return v;
  };

  switch (cmd) {
    case "serve":
      return serve(!!values["with-db"]);
    case "setup":
      setup({
        branchCode: wajib("branch-code"),
        branchName: wajib("branch-name"),
        ownerUser: wajib("owner-user"),
        ownerPassword: passwordOwner(values),
        struk: values["struk-file"] ? bacaFileStruk(values["struk-file"] as string) : undefined,
        ownerName: (values["owner-name"] as string) || "Owner",
        port: Number(values.port ?? 8080),
        pgPort: Number(values["pg-port"] ?? 54329),
        postgrestPort: Number(values["postgrest-port"] ?? 54330),
      });
      return;
    case "migrate": {
      ensureDbRunning();
      const baru = migrateCli();
      console.log(baru.length ? `Diterapkan: ${baru.join(", ")}` : "Skema sudah terbaru");
      return;
    }
    case "akun":
      ensureDbRunning();
      akunDariCli({
        username: wajib("username"),
        password: wajib("password"),
        nama: values.nama as string | undefined,
        peran: values.peran as string | undefined,
      });
      console.log("Akun tersimpan");
      return;
    case "isi-menu": {
      ensureDbRunning();
      const file = (values.file as string) || path.join(appDir(), "data", "menu-lovable.sql");
      if (!fs.existsSync(file)) throw new Error(`File menu tidak ditemukan: ${file}`);
      psqlFile(readConfig(), file);
      console.log("Daftar menu terisi");
      return;
    }
    case "backup":
      ensureDbRunning();
      console.log(`Backup tersimpan: ${backup(values.file as string | undefined)}`);
      return;
    case "restore": {
      const file = wajib("file");
      if (IS_WINDOWS) {
        stopServerWeb();
        ensureDbRunning();
      }
      try {
        restore(file);
      } finally {
        if (IS_WINDOWS) startServices();
      }
      console.log("Database berhasil dipulihkan");
      return;
    }
    case "ganti-nama":
      gantiNama();
      return;
    case "install-services":
      installServices({ lan: !!values.lan });
      await tungguSehat();
      return;
    case "stop-services":
      stopServices();
      return;
    case "start-services":
      startServices();
      await tungguSehat();
      return;
    case "restart-services":
      await restartServices();
      return;
    case "uninstall-services":
      uninstallServices();
      return;
    case "version":
    case "--version":
      console.log(VERSION);
      return;
    default:
      console.log(BANTUAN);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
