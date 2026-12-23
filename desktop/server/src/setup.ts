import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  backupDir,
  dataDir,
  logDir,
  pgBin,
  pgDataDir,
  postgrestConfPath,
  secret,
  usernameKeEmail,
  writeConfig,
  configPath,
  readConfig,
  type Config,
} from "./config";
import { migrate, psql } from "./db";
import { run } from "./proc";

export interface SetupOptions {
  branchCode: string;
  branchName: string;
  /** Isi struk; semuanya bisa diubah lagi di halaman Data Cabang. */
  struk?: Struk;
  ownerUser: string;
  ownerPassword: string;
  ownerName: string;
  port: number;
  pgPort: number;
  postgrestPort: number;
}

export function writePostgrestConf(cfg: Config): void {
  const conf = [
    `db-uri = "postgres://authenticator:${cfg.authenticatorPassword}@127.0.0.1:${cfg.pgPort}/${cfg.dbName}"`,
    `db-schemas = "public, egc_auth"`,
    `db-anon-role = "anon"`,
    `jwt-secret = "${cfg.jwtSecret}"`,
    `server-host = "127.0.0.1"`,
    `server-port = ${cfg.postgrestPort}`,
    `db-pool = 10`,
    `log-level = "error"`,
    "",
  ].join("\n");
  fs.writeFileSync(postgrestConfPath(), conf, { mode: 0o600 });
}

export function pgStart(): void {
  fs.mkdirSync(logDir(), { recursive: true });
  const log = path.join(logDir(), "postgres-setup.log");
  // stdio "ignore": di Windows postgres mewarisi pipa keluaran pg_ctl dan tetap
  // memegangnya, sehingga run() menunggu selamanya walaupun pg_ctl sudah selesai.
  const r = run(pgBin("pg_ctl"), ["start", "-w", "-t", "60", "-D", pgDataDir(), "-l", log], {
    stdio: "ignore",
    allowFail: true,
  });
  if (r.code !== 0) throw new Error(`Database tidak mau menyala (kode ${r.code}). Lihat ${log}`);
}

export function pgStop(): void {
  run(pgBin("pg_ctl"), ["stop", "-w", "-m", "fast", "-D", pgDataDir()], { allowFail: true });
}

export interface Struk {
  restoran?: string;
  alamat?: string;
  telepon?: string;
  penutup?: string;
}

/** Membaca file "kunci=nilai" per baris yang ditulis installer (UTF-8). */
export function bacaFileStruk(file: string): Struk {
  const nilai = new Map<string, string>();
  for (const baris of fs
    .readFileSync(file, "utf8")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)) {
    const i = baris.indexOf("=");
    if (i > 0) nilai.set(baris.slice(0, i).trim(), baris.slice(i + 1).trim());
  }
  const ambil = (k: string) => nilai.get(k) || undefined;
  return {
    restoran: ambil("restoran"),
    alamat: ambil("alamat"),
    telepon: ambil("telepon"),
    penutup: ambil("penutup"),
  };
}

function simpanStruk(cfg: Config, s: Struk): void {
  // Ditulis langsung di SQL (lewat stdin, UTF-8), bukan argumen psql: di Windows
  // argumen dibaca memakai codepage sehingga huruf seperti "é" bisa rusak.
  const teks = (v?: string) => (v ? `'${v.replace(/'/g, "''")}'` : "NULL");
  psql(
    cfg,
    `UPDATE public.branches
        SET receipt_header = ${teks(s.restoran)}, address = ${teks(s.alamat)},
            phone = ${teks(s.telepon)}, receipt_footer = ${teks(s.penutup)}
      WHERE id = :'id'::uuid`,
    { id: cfg.branchId },
  );
}

/** Pemasangan pertama: membuat cluster database, skema, cabang dan akun owner. */
export function setup(o: SetupOptions): Config {
  if (fs.existsSync(path.join(pgDataDir(), "PG_VERSION"))) {
    throw new Error(
      `Database sudah ada di ${pgDataDir()}. Untuk pembaruan jalankan "egc-server migrate", bukan setup.`,
    );
  }
  if (!/^[A-Za-z0-9_-]{2,10}$/.test(o.branchCode)) throw new Error("Kode cabang 2–10 huruf/angka");
  if (o.ownerPassword.length < 6) throw new Error("Password owner minimal 6 karakter");

  fs.mkdirSync(dataDir(), { recursive: true });
  fs.mkdirSync(backupDir(), { recursive: true });
  fs.mkdirSync(logDir(), { recursive: true });

  const cfg: Config = {
    port: o.port,
    pgPort: o.pgPort,
    postgrestPort: o.postgrestPort,
    dbName: "egc",
    superuserPassword: secret(24),
    authenticatorPassword: secret(24),
    jwtSecret: secret(32),
    branchId: "",
    branchCode: o.branchCode.toUpperCase(),
    branchName: o.branchName,
    backupKeep: 30,
  };

  console.log("1/5 Membuat database...");
  const pwFile = path.join(os.tmpdir(), `egc-pw-${process.pid}`);
  fs.writeFileSync(pwFile, cfg.superuserPassword, { mode: 0o600 });
  try {
    run(pgBin("initdb"), [
      "-D",
      pgDataDir(),
      "-U",
      "postgres",
      "-E",
      "UTF8",
      "--no-locale",
      "--auth=scram-sha-256",
      `--pwfile=${pwFile}`,
    ]);
  } finally {
    fs.rmSync(pwFile, { force: true });
  }
  fs.appendFileSync(
    path.join(pgDataDir(), "postgresql.conf"),
    [
      "",
      "# --- Marem Flow ---",
      "listen_addresses = '127.0.0.1'",
      `port = ${cfg.pgPort}`,
      "timezone = 'UTC'",
      "log_timezone = 'Asia/Jakarta'",
      "max_connections = 50",
      "",
    ].join("\n"),
  );

  pgStart();
  try {
    console.log("2/5 Menyiapkan skema...");
    psql(cfg, `CREATE DATABASE ${cfg.dbName}`, {}, "postgres");
    const applied = migrate(cfg);
    console.log(`   ${applied.length} file skema diterapkan`);
    psql(cfg, "ALTER ROLE authenticator WITH LOGIN PASSWORD :'pw'", {
      pw: cfg.authenticatorPassword,
    });

    console.log("3/5 Membuat cabang dan akun owner...");
    cfg.branchId = psql(
      cfg,
      `INSERT INTO public.branches (code, name) VALUES (:'kode', :'nama') RETURNING id`,
      { kode: cfg.branchCode, nama: cfg.branchName },
    );
    if (o.struk) simpanStruk(cfg, o.struk);
    // Meja contoh (Meja 1-10) supaya aplikasi waiter langsung bisa dipakai.
    psql(cfg, `SELECT public.egc_isi_meja_contoh(:'cabang'::uuid)`, { cabang: cfg.branchId });
    buatAkun(cfg, {
      username: o.ownerUser,
      password: o.ownerPassword,
      nama: o.ownerName,
      peran: "owner",
    });

    console.log("4/5 Menyimpan konfigurasi...");
    writeConfig(cfg);
    writePostgrestConf(cfg);
  } finally {
    pgStop();
  }
  console.log("5/5 Selesai.");
  console.log(`Konfigurasi: ${configPath()}`);
  return cfg;
}

export interface AkunOptions {
  username: string;
  password: string;
  nama?: string;
  peran?: string;
}

/**
 * Membuat (atau memperbarui password) akun login dan menautkannya ke baris
 * public.users dengan email username@maremflow.local. Bila baris belum ada,
 * dibuat dengan peran yang diminta dan diberi akses ke cabang ini.
 */
export function buatAkun(cfg: Config, a: AkunOptions): void {
  const email = usernameKeEmail(a.username);
  const peran = a.peran ?? "kasir";
  psql(
    cfg,
    `WITH u AS (
       INSERT INTO public.users (name, email, role)
       SELECT :'nama', :'email', :'peran'
       WHERE NOT EXISTS (SELECT 1 FROM public.users WHERE lower(email) = :'email')
       RETURNING id
     ), target AS (
       SELECT id FROM u UNION ALL SELECT id FROM public.users WHERE lower(email) = :'email' LIMIT 1
     ), cabang AS (
       INSERT INTO public.user_branches (user_id, branch_id)
       SELECT id, :'cabang'::uuid FROM target
       ON CONFLICT DO NOTHING
       RETURNING user_id
     )
     SELECT egc_auth.set_account(:'email', :'pw', (SELECT id FROM target));`,
    {
      nama: a.nama ?? a.username,
      email,
      peran,
      pw: a.password,
      cabang: cfg.branchId,
    },
  );
}

export function akunDariCli(a: AkunOptions): void {
  const cfg = readConfig();
  buatAkun(cfg, a);
}
