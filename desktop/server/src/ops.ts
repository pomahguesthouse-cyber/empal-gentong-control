import fs from "node:fs";
import path from "node:path";

import { backupDir, pgBin, readConfig } from "./config";
import { migrate, pgToolEnv } from "./db";
import { run, spawn } from "./proc";

const stamp = () => {
  const d = new Date(Date.now() + 7 * 3600 * 1000); // WIB
  return d.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
};

export function backup(target?: string): string {
  const cfg = readConfig();
  fs.mkdirSync(backupDir(), { recursive: true });
  const file = target ?? path.join(backupDir(), `egc-${cfg.branchCode}-${stamp()}.dump`);
  run(pgBin("pg_dump"), ["-Fc", "-d", cfg.dbName, "-f", file], { env: pgToolEnv(cfg) });
  // Simpan hanya N backup terbaru di folder bawaan.
  if (!target) {
    const files = fs
      .readdirSync(backupDir())
      .filter((f) => f.endsWith(".dump"))
      .sort()
      .reverse();
    for (const f of files.slice(cfg.backupKeep))
      fs.rmSync(path.join(backupDir(), f), { force: true });
  }
  return file;
}

export function restore(file: string): void {
  if (!fs.existsSync(file)) throw new Error(`File tidak ditemukan: ${file}`);
  const cfg = readConfig();
  // Backup otomatis dulu sebelum menimpa, untuk jaga-jaga.
  const pengaman = backup(path.join(backupDir(), `sebelum-restore-${stamp()}.dump`));
  console.log(`Backup pengaman dibuat: ${pengaman}`);
  run(
    pgBin("pg_restore"),
    ["--clean", "--if-exists", "--no-owner", "--single-transaction", "-d", cfg.dbName, file],
    { env: pgToolEnv(cfg) },
  );
}

export function migrateCli(): string[] {
  return migrate(readConfig());
}

export interface InfoBackup {
  file: string;
  size: number;
  created_at: string;
}

/** Daftar file backup di folder bawaan, terbaru dulu. */
export function daftarBackup(): InfoBackup[] {
  if (!fs.existsSync(backupDir())) return [];
  return fs
    .readdirSync(backupDir())
    .filter((f) => f.endsWith(".dump"))
    .map((f) => {
      const st = fs.statSync(path.join(backupDir(), f));
      return { file: f, size: st.size, created_at: st.mtime.toISOString() };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

let backupBerjalan: Promise<string> | null = null;

/** Versi async dari backup() untuk dipanggil dari web server tanpa memblokir permintaan lain. */
export function backupAsync(): Promise<string> {
  if (backupBerjalan) return backupBerjalan;
  const cfg = readConfig();
  fs.mkdirSync(backupDir(), { recursive: true });
  const file = path.join(backupDir(), `egc-${cfg.branchCode}-${stamp()}.dump`);
  backupBerjalan = new Promise<string>((resolve, reject) => {
    const p = spawn(pgBin("pg_dump"), ["-Fc", "-d", cfg.dbName, "-f", file], {
      env: pgToolEnv(cfg),
      windowsHide: true,
    });
    let err = "";
    p.stderr?.on("data", (d: Buffer) => (err += d.toString()));
    p.on("error", reject);
    p.on("exit", (code) => {
      if (code === 0) {
        hapusBackupLama(cfg.backupKeep);
        resolve(file);
      } else {
        fs.rmSync(file, { force: true });
        reject(new Error(`pg_dump gagal (kode ${code}): ${err.trim()}`));
      }
    });
  }).finally(() => {
    backupBerjalan = null;
  });
  return backupBerjalan;
}

function hapusBackupLama(keep: number) {
  const files = fs
    .readdirSync(backupDir())
    .filter((f) => f.startsWith("egc-") && f.endsWith(".dump"))
    .sort()
    .reverse();
  for (const f of files.slice(keep)) fs.rmSync(path.join(backupDir(), f), { force: true });
}
