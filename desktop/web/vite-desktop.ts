import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopClient = path.join(here, "supabase-client.ts");
const halamanDataCabang = path.join(here, "data-cabang.tsx");
const logoStruk = path.join(here, "logo-struk.tsx");
const halamanKelolaData = path.join(here, "kelola-data.tsx");
const halamanPengguna = path.join(here, "pengguna.tsx");
// Versi aplikasi = versi server cabang (satu sumber: desktop/server/src/config.ts).
const versiApp =
  /VERSION = "([^"]+)"/.exec(
    fs.readFileSync(path.join(here, "..", "server", "src", "config.ts"), "utf8"),
  )?.[1] ?? "";

// Mengganti klien Supabase bawaan Lovable dengan klien yang menunjuk ke server
// cabang lokal (alamat yang sama dengan halaman yang sedang dibuka), tanpa
// menyentuh file yang dibuat otomatis oleh Lovable.
const norm = (id: string) => (id.split("?")[0] ?? id).replace(/\\/g, "/");

// Penyesuaian khusus versi Windows, tanpa mengubah file sumber Lovable:
// - klien Supabase diarahkan ke server cabang lokal;
// - domain login internal @maremflow.local (src/lib/auth.ts);
// - halaman /cabang diganti "Data Cabang" (satu cabang, plus info server & backup);
// - halaman /database diisi "Manajemen database" (desktop/web/kelola-data.tsx);
// - halaman /pengguna bisa mengatur username & password (desktop/web/pengguna.tsx);
// - label menu "Manajemen cabang" diganti "Data cabang", plus menu "Kasir",
//   "Pesanan masuk" dan "Manajemen database".
function penyesuaianDesktop(): Plugin {
  return {
    name: "egc-desktop-overrides",
    enforce: "pre",
    load(id) {
      const p = norm(id);
      if (p.endsWith("/src/integrations/supabase/client.ts")) {
        return `export { supabase } from ${JSON.stringify(desktopClient.replace(/\\/g, "/"))};\n`;
      }
      if (p.endsWith("/src/styles.css") && !id.includes("?url")) {
        // Tailwind hanya memindai src/; tambahkan folder halaman khusus desktop.
        // (lewat load, karena plugin Tailwind memproses CSS sebelum transform kita)
        const css = fs.readFileSync(p, "utf8");
        return css.replace(
          '@source "../src";',
          `@source "../src";\n@source ${JSON.stringify(here.replace(/\\/g, "/"))};`,
        );
      }
      if (p.endsWith("/src/lib/auth.ts")) {
        // Domain login internal versi Windows (cloud tetap @empalgentong.local).
        const src = fs.readFileSync(p, "utf8");
        const baru = src.replace(
          'DOMAIN_INTERNAL = "empalgentong.local"',
          'DOMAIN_INTERNAL = "maremflow.local"',
        );
        if (baru === src)
          this.error("[egc-desktop] DOMAIN_INTERNAL di src/lib/auth.ts tidak ditemukan");
        return baru;
      }
      if (p.endsWith("/src/routes/cabang.tsx")) {
        this.addWatchFile(halamanDataCabang);
        // Halaman ini dimuat seolah-olah ada di src/routes, jadi impor relatifnya diarahkan.
        return fs
          .readFileSync(halamanDataCabang, "utf8")
          .replace('"./logo-struk"', JSON.stringify(logoStruk.replace(/\\/g, "/")));
      }
      if (p.endsWith("/src/routes/pengguna.tsx")) {
        this.addWatchFile(halamanPengguna);
        return fs.readFileSync(halamanPengguna, "utf8");
      }
      if (p.endsWith("/src/routes/database.tsx")) {
        this.addWatchFile(halamanKelolaData);
        return fs.readFileSync(halamanKelolaData, "utf8");
      }
      return null;
    },
    transform(code, id) {
      if (norm(id).endsWith("/src/components/layout/app-sidebar.tsx")) {
        return tambahMenuPesanan(code.replace(/"Manajemen cabang"/g, '"Data cabang"'));
      }
      return null;
    },
  };
}

// Menu "Kasir" dan "Pesanan masuk" (halaman /kasir/ dan /pesanan/ di egc-server).
// Halaman itu di luar SPA, jadi tautannya memuat ulang dokumen.
function tambahMenuPesanan(code: string): string {
  const ganti: [string, string][] = [
    [
      '{ title: "Dashboard", url: "/", icon: LayoutDashboard }',
      '{ title: "Dashboard", url: "/", icon: LayoutDashboard },\n      { title: "Kasir", url: "/kasir/", icon: Banknote },\n      { title: "Pesanan masuk", url: "/pesanan/", icon: ClipboardList }',
    ],
    [
      '{ title: "Kontrol & audit", url: "/kontrol", icon: ShieldAlert }',
      '{ title: "Kontrol & audit", url: "/kontrol", icon: ShieldAlert },\n      { title: "Manajemen database", url: "/database", icon: Database }',
    ],
    [
      '  ShieldAlert,\n} from "lucide-react";',
      '  ShieldAlert,\n  ClipboardList,\n  Banknote,\n  Database,\n} from "lucide-react";',
    ],
    [
      "diizinkan.includes(i.url)",
      '((i.url === "/kasir/" && ["owner", "manager", "kasir"].includes(profil?.role ?? "")) || (i.url === "/database" && ["owner", "manager"].includes(profil?.role ?? "")) || i.url === "/pesanan/" || diizinkan.includes(i.url))',
    ],
    [
      "<Link to={item.url}",
      '<Link to={item.url} reloadDocument={["/kasir/", "/pesanan/"].includes(item.url)}',
    ],
  ];
  // File sumber di Windows bisa berakhiran baris CRLF; samakan dulu supaya pola cocok.
  let hasil = code.replace(/\r\n/g, "\n");
  for (const [dari, ke] of ganti) {
    if (!hasil.includes(dari)) {
      // Semua atau tidak sama sekali: menu setengah jadi bisa merusak build.
      console.warn(`[egc-desktop] menu Kasir/Pesanan masuk: pola tidak ditemukan: ${dari}`);
      return code;
    }
    hasil = hasil.replace(dari, ke);
  }
  return hasil;
}

export function desktopConfig() {
  return {
    plugins: [penyesuaianDesktop()],
    // Versi desktop dibangun sebagai SPA statis; disajikan oleh egc-server.
    nitro: false as const,
    tanstackStart: {
      server: { entry: "server" },
      spa: { enabled: true, prerender: { outputPath: "/index.html" } },
    },
    vite: {
      build: { outDir: "dist-desktop" },
      define: { "import.meta.env.VITE_APP_VERSION": JSON.stringify(versiApp) },
    },
  };
}
