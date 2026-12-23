import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const VERSION = "0.10.0";

export const IS_WINDOWS = process.platform === "win32";

/** Folder instalasi: tempat egc-server.exe, pgsql\, postgrest\, web\, sql\. */
export function appDir(): string {
  if (process.env.EGC_HOME) return path.resolve(process.env.EGC_HOME);
  return path.dirname(process.execPath);
}

const programData = () => process.env.ProgramData ?? "C:\\ProgramData";
export const dataDirBaru = () => path.join(programData(), "MaremFlow");
/** Folder data sebelum 0.10.0; dipindahkan oleh "egc-server ganti-nama". */
export const dataDirLama = () => path.join(programData(), "EmpalGentong");

/** Folder data: database, konfigurasi, backup, log. */
export function dataDir(): string {
  if (process.env.EGC_DATA) return path.resolve(process.env.EGC_DATA);
  if (!IS_WINDOWS) return path.join(process.env.HOME ?? "/var/lib", ".marem-flow");
  // Folder lama tetap dipakai selama datanya belum (atau gagal) dipindahkan.
  const ada = (dir: string) => fs.existsSync(path.join(dir, "config.json"));
  return !ada(dataDirBaru()) && ada(dataDirLama()) ? dataDirLama() : dataDirBaru();
}

export interface Config {
  port: number;
  pgPort: number;
  postgrestPort: number;
  dbName: string;
  superuserPassword: string;
  authenticatorPassword: string;
  jwtSecret: string;
  branchId: string;
  branchCode: string;
  branchName: string;
  backupKeep: number;
}

export const configPath = () => path.join(dataDir(), "config.json");

export function readConfig(): Config {
  const p = configPath();
  if (!fs.existsSync(p)) {
    throw new Error(`Konfigurasi tidak ditemukan di ${p}. Jalankan "egc-server setup" dulu.`);
  }
  return JSON.parse(fs.readFileSync(p, "utf8")) as Config;
}

export function writeConfig(cfg: Config): void {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

export const secret = (bytes = 32) => crypto.randomBytes(bytes).toString("hex");

const exe = (name: string) => (IS_WINDOWS ? `${name}.exe` : name);

/** Lokasi biner PostgreSQL. Bisa ditimpa dengan EGC_PG_BIN (berguna saat uji di Linux). */
export function pgBin(name: string): string {
  const dir = process.env.EGC_PG_BIN ?? path.join(appDir(), "pgsql", "bin");
  return path.join(dir, exe(name));
}

export function postgrestBin(): string {
  return process.env.EGC_POSTGREST_BIN ?? path.join(appDir(), "postgrest", exe("postgrest"));
}

export const webDir = () => process.env.EGC_WEB_DIR ?? path.join(appDir(), "web");
export const waiterDir = () => process.env.EGC_WAITER_DIR ?? path.join(appDir(), "waiter");
export const pesananDir = () => process.env.EGC_PESANAN_DIR ?? path.join(appDir(), "pesanan");
export const kasirDir = () => process.env.EGC_KASIR_DIR ?? path.join(appDir(), "kasir");
export const sqlDir = () => process.env.EGC_SQL_DIR ?? path.join(appDir(), "sql");
export const pgDataDir = () => path.join(dataDir(), "pgdata");
export const backupDir = () => path.join(dataDir(), "backups");
export const logDir = () => path.join(dataDir(), "logs");
export const postgrestConfPath = () => path.join(dataDir(), "postgrest.conf");

export const DOMAIN_INTERNAL = "maremflow.local";
export const usernameKeEmail = (u: string) => {
  const b = u.trim().toLowerCase();
  return b.includes("@") ? b : `${b}@${DOMAIN_INTERNAL}`;
};
