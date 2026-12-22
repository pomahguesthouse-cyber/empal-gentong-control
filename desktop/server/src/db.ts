import fs from "node:fs";
import path from "node:path";

import { pgBin, sqlDir, type Config } from "./config";
import { run } from "./proc";

function pgEnv(cfg: Pick<Config, "pgPort" | "superuserPassword">): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PGHOST: "127.0.0.1",
    PGPORT: String(cfg.pgPort),
    PGUSER: "postgres",
    PGPASSWORD: cfg.superuserPassword,
    PGCLIENTENCODING: "UTF8",
  };
}

/**
 * Menjalankan SQL lewat psql sebagai superuser. Nilai dari luar dikirim
 * sebagai variabel psql (:'nama') supaya aman dari SQL injection.
 * Mengembalikan keluaran mentah (-At: tanpa header, dipisah "|").
 */
export function psql(
  cfg: Pick<Config, "pgPort" | "superuserPassword" | "dbName">,
  sql: string,
  vars: Record<string, string> = {},
  db: string = cfg.dbName,
): string {
  const args = ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db];
  for (const [k, v] of Object.entries(vars)) args.push("-v", `${k}=${v}`);
  args.push("-f", "-");
  return run(pgBin("psql"), args, { input: sql, env: pgEnv(cfg) }).stdout.trim();
}

export function psqlFile(
  cfg: Pick<Config, "pgPort" | "superuserPassword" | "dbName">,
  file: string,
): void {
  run(pgBin("psql"), ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-1", "-d", cfg.dbName, "-f", file], {
    env: pgEnv(cfg),
  });
}

export function pgToolEnv(cfg: Pick<Config, "pgPort" | "superuserPassword">) {
  return pgEnv(cfg);
}

/** Menerapkan file sql/*.sql yang belum pernah dijalankan, berurutan menurut nama. */
export function migrate(cfg: Config): string[] {
  psql(
    cfg,
    `CREATE SCHEMA IF NOT EXISTS egc_meta;
     CREATE TABLE IF NOT EXISTS egc_meta.schema_migrations (
       name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());`,
  );
  const sudah = new Set(
    // psql di Windows memakai akhir baris CRLF: tanpa trim, "000_platform.sql\r"
    // tidak cocok sehingga migrasi yang sudah ada dijalankan ulang.
    psql(cfg, "SELECT name FROM egc_meta.schema_migrations")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const files = fs
    .readdirSync(sqlDir())
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort();
  const baru: string[] = [];
  for (const f of files) {
    if (sudah.has(f)) continue;
    psqlFile(cfg, path.join(sqlDir(), f));
    psql(cfg, "INSERT INTO egc_meta.schema_migrations (name) VALUES (:'nama')", { nama: f });
    baru.push(f);
  }
  // PostgREST yang sedang berjalan perlu memuat ulang daftar fungsi/tabel.
  if (baru.length) psql(cfg, "NOTIFY pgrst, 'reload schema'");
  return baru;
}
