import fs from "node:fs";
import path from "node:path";

import { backupDir, pgBin, readConfig } from "./config";
import { migrate, pgToolEnv } from "./db";
import { run } from "./proc";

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
