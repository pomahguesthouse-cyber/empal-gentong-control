import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";

import { backupDir, kasirDir, pesananDir, VERSION, waiterDir, webDir, type Config } from "./config";
import { backupAsync, daftarBackup } from "./ops";
import { sign, verify } from "./jwt";

const ACCESS_TTL = 60 * 60; // 1 jam
const REFRESH_TTL = 30 * 24 * 60 * 60; // 30 hari

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

type Json = Record<string, unknown>;

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(data),
    "cache-control": "no-store",
  });
  res.end(data);
}

function authError(res: http.ServerResponse, status: number, code: string, msg: string) {
  sendJson(res, status, {
    code: status,
    error_code: code,
    msg,
    error: code,
    error_description: msg,
  });
}

async function readBody(req: http.IncomingMessage, limit = 1_000_000): Promise<Json> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error("Body terlalu besar");
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Json;
  } catch {
    return {};
  }
}

function bearer(req: http.IncomingMessage): string | null {
  const h = req.headers.authorization;
  if (!h || !h.toLowerCase().startsWith("bearer ")) return null;
  return h.slice(7).trim();
}

export function createGateway(cfg: Config) {
  const rest = `http://127.0.0.1:${cfg.postgrestPort}`;
  const now = () => Math.floor(Date.now() / 1000);
  const serviceToken = () =>
    sign({ role: "service_role", iat: now(), exp: now() + 300 }, cfg.jwtSecret);

  /** Memanggil fungsi di skema egc_auth lewat PostgREST sebagai service_role. */
  async function rpc(fn: string, args: Json): Promise<unknown> {
    const r = await fetch(`${rest}/rpc/${fn}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-profile": "egc_auth",
        authorization: `Bearer ${serviceToken()}`,
      },
      body: JSON.stringify(args),
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`rpc ${fn} gagal (${r.status}): ${text}`);
    return text ? JSON.parse(text) : null;
  }

  function session(user: Json) {
    const t = now();
    const access = sign(
      {
        aud: "authenticated",
        role: "authenticated",
        sub: String(user.id),
        email: user.email,
        iat: t,
        exp: t + ACCESS_TTL,
        session_id: crypto.randomUUID(),
      },
      cfg.jwtSecret,
    );
    const refresh = sign(
      { typ: "refresh", sub: String(user.id), iat: t, exp: t + REFRESH_TTL },
      cfg.jwtSecret,
    );
    return {
      access_token: access,
      token_type: "bearer",
      expires_in: ACCESS_TTL,
      expires_at: t + ACCESS_TTL,
      refresh_token: refresh,
      user,
    };
  }

  async function handleAuth(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    const p = url.pathname.replace(/^\/auth\/v1/, "");
    if (p === "/health" || p === "/settings") {
      return sendJson(res, 200, {
        name: "egc-auth",
        external: { email: true },
        disable_signup: true,
      });
    }
    if (p === "/token" && req.method === "POST") {
      const body = await readBody(req);
      const grant = url.searchParams.get("grant_type");
      if (grant === "password") {
        const email = String(body.email ?? "");
        const password = String(body.password ?? "");
        if (!email || !password) {
          return authError(res, 400, "validation_failed", "Email dan password wajib diisi");
        }
        const user = (await rpc("login", { p_email: email, p_password: password })) as Json | null;
        if (!user) return authError(res, 400, "invalid_credentials", "Invalid login credentials");
        return sendJson(res, 200, session(user));
      }
      if (grant === "refresh_token") {
        const claims = verify(String(body.refresh_token ?? ""), cfg.jwtSecret);
        if (!claims || claims.typ !== "refresh" || !claims.sub) {
          return authError(res, 400, "refresh_token_not_found", "Invalid Refresh Token");
        }
        const user = (await rpc("get_user", { p_id: claims.sub })) as Json | null;
        if (!user) return authError(res, 400, "user_not_found", "User not found");
        return sendJson(res, 200, session(user));
      }
      return authError(res, 400, "unsupported_grant_type", "Grant type tidak didukung");
    }
    if (p === "/user" && req.method === "GET") {
      const claims = verify(bearer(req) ?? "", cfg.jwtSecret);
      if (!claims || claims.role !== "authenticated" || !claims.sub) {
        return authError(res, 401, "bad_jwt", "Invalid JWT");
      }
      const user = (await rpc("get_user", { p_id: claims.sub })) as Json | null;
      if (!user) return authError(res, 404, "user_not_found", "User not found");
      return sendJson(res, 200, user);
    }
    if (p === "/logout" && req.method === "POST") {
      res.writeHead(204).end();
      return;
    }
    return authError(res, 404, "not_found", "Tidak tersedia di server lokal");
  }

  function proxyRest(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    const target = new URL(url.pathname.replace(/^\/rest\/v1/, "") + url.search, rest);
    const headers: http.OutgoingHttpHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (
        [
          "host",
          "apikey",
          "authorization",
          "connection",
          "content-profile",
          "accept-profile",
        ].includes(k)
      )
        continue;
      headers[k] = v;
    }
    // Skema egc_auth hanya untuk server ini sendiri; browser hanya boleh ke public.
    const profile = req.headers["content-profile"] ?? req.headers["accept-profile"];
    if (profile && profile !== "public") {
      return sendJson(res, 403, { message: "Skema tidak diizinkan" });
    }
    const token = bearer(req);
    const claims = token ? verify(token, cfg.jwtSecret) : null;
    // Token yang tidak sah (mis. kunci publik "egc-local") dibuang → diperlakukan sebagai anon.
    if (token && claims && claims.role === "authenticated")
      headers.authorization = `Bearer ${token}`;

    const up = http.request(target, { method: req.method, headers }, (upRes) => {
      res.writeHead(upRes.statusCode ?? 502, upRes.headers);
      upRes.pipe(res);
    });
    up.on("error", () => {
      if (!res.headersSent)
        sendJson(res, 502, { message: "Database belum siap. Coba lagi sebentar." });
      else res.destroy();
    });
    req.pipe(up);
  }

  function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    // Aplikasi waiter (HP/tablet), papan Pesanan Masuk, dan halaman Kasir ada di
    // folder terpisah, disajikan di /waiter/, /pesanan/, /kasir/ (HTML + JS biasa, tanpa build).
    const terpisah: Record<string, () => string> = {
      waiter: waiterDir,
      pesanan: pesananDir,
      kasir: kasirDir,
    };
    const segmen = url.pathname.split("/")[1] ?? "";
    if (terpisah[segmen] && url.pathname === `/${segmen}`) {
      res.writeHead(302, { location: `/${segmen}/` + url.search }).end();
      return;
    }
    const waiter = !!terpisah[segmen] && url.pathname.startsWith(`/${segmen}/`);
    const root = path.resolve(waiter ? terpisah[segmen]!() : webDir());
    let rel: string;
    try {
      rel = decodeURIComponent(waiter ? url.pathname.slice(segmen.length + 1) : url.pathname);
    } catch {
      rel = "/";
    }
    let file = path.resolve(path.join(root, rel));
    if (!file.startsWith(root)) file = path.join(root, "index.html");
    let stat = fs.existsSync(file) ? fs.statSync(file) : null;
    if (!stat || stat.isDirectory()) {
      // Rute aplikasi (/menu, /laporan-penjualan, ...) dilayani oleh index.html (SPA).
      file = path.join(root, "index.html");
      stat = fs.existsSync(file) ? fs.statSync(file) : null;
    }
    if (!stat) return sendJson(res, 404, { message: "Tampilan aplikasi tidak ditemukan" });
    const ext = path.extname(file).toLowerCase();
    const immutable = !waiter && rel.startsWith("/assets/");
    res.writeHead(200, {
      "content-type": MIME[ext] ?? "application/octet-stream",
      "content-length": stat.size,
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  }

  async function health(res: http.ServerResponse) {
    // Kode & nama cabang diambil dari tabel branches (Data Cabang) supaya ikut
    // berubah saat diedit; config.json hanya cadangan bila database belum siap.
    let db = false;
    let cabang = { code: cfg.branchCode, name: cfg.branchName };
    try {
      const r = await fetch(
        `${rest}/branches?select=code,name&id=eq.${encodeURIComponent(cfg.branchId)}`,
        { headers: { authorization: `Bearer ${serviceToken()}` } },
      );
      db = r.ok;
      if (r.ok) {
        const rows = (await r.json()) as { code: string; name: string }[];
        if (rows[0]) cabang = rows[0];
      }
    } catch {
      db = false;
    }
    sendJson(res, db ? 200 : 503, {
      ok: db,
      cabang: cabang.code,
      nama: cabang.name,
      versi: VERSION,
    });
  }

  /** Peran pengguna dari token (lewat fungsi app_role di database), atau null. */
  async function peran(req: http.IncomingMessage): Promise<string | null> {
    const token = bearer(req);
    const claims = token ? verify(token, cfg.jwtSecret) : null;
    if (!token || !claims || claims.role !== "authenticated") return null;
    try {
      const r = await fetch(`${rest}/rpc/app_role`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: "{}",
      });
      if (!r.ok) return null;
      const v = (await r.json()) as unknown;
      return typeof v === "string" ? v : null;
    } catch {
      return null;
    }
  }

  /** Alamat IPv4 PC ini di jaringan lokal, untuk dibuka dari HP/tablet. */
  function alamatLan(): string[] {
    const hasil: string[] = [];
    for (const daftar of Object.values(os.networkInterfaces())) {
      for (const a of daftar ?? []) {
        if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) {
          hasil.push(`http://${a.address}:${cfg.port}`);
        }
      }
    }
    return hasil;
  }

  async function handleEgc(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    const p = url.pathname;
    if (p === "/egc/health") return health(res);
    const role = await peran(req);
    if (!role) return sendJson(res, 401, { message: "Silakan masuk dulu" });
    const bolehKelola = role === "owner" || role === "manager";

    if (p === "/egc/info" && req.method === "GET") {
      let db = false;
      try {
        db = (await fetch(`${rest}/`, { headers: { authorization: `Bearer ${serviceToken()}` } }))
          .ok;
      } catch {
        db = false;
      }
      const backups = bolehKelola ? daftarBackup() : [];
      return sendJson(res, 200, {
        versi: VERSION,
        branch_id: cfg.branchId,
        branch_code: cfg.branchCode,
        hostname: os.hostname(),
        port: cfg.port,
        alamat_lokal: `http://localhost:${cfg.port}`,
        alamat_lan: alamatLan(),
        database_ok: db,
        backup_folder: bolehKelola ? backupDir() : null,
        backup_terakhir: backups[0] ?? null,
      });
    }
    if (!bolehKelola) return sendJson(res, 403, { message: "Hanya owner atau manager" });
    if (p === "/egc/backups" && req.method === "GET") {
      return sendJson(res, 200, daftarBackup());
    }
    if (p === "/egc/backup" && req.method === "POST") {
      try {
        const file = await backupAsync();
        return sendJson(res, 200, { ok: true, file: path.basename(file) });
      } catch (e) {
        console.error(e);
        return sendJson(res, 500, { message: "Backup gagal. Lihat log server." });
      }
    }
    return sendJson(res, 404, { message: "Tidak ditemukan" });
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (url.pathname.startsWith("/rest/v1")) return proxyRest(req, res, url);
      if (url.pathname.startsWith("/auth/v1")) return await handleAuth(req, res, url);
      if (url.pathname.startsWith("/egc/")) return await handleEgc(req, res, url);
      if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res, url);
      sendJson(res, 405, { message: "Metode tidak didukung" });
    } catch (e) {
      console.error(e);
      if (!res.headersSent) sendJson(res, 500, { message: "Terjadi kesalahan di server lokal" });
      else res.destroy();
    }
  });
}
