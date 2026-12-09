import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopClient = path.join(here, "supabase-client.ts");

// Mengganti klien Supabase bawaan Lovable dengan klien yang menunjuk ke server
// cabang lokal (alamat yang sama dengan halaman yang sedang dibuka), tanpa
// menyentuh file yang dibuat otomatis oleh Lovable.
function klienLokal(): Plugin {
  const asli = /[\\/]src[\\/]integrations[\\/]supabase[\\/]client\.ts$/;
  return {
    name: "egc-desktop-supabase-client",
    enforce: "pre",
    load(id) {
      const bersih = id.split("?")[0] ?? id;
      if (!asli.test(bersih)) return null;
      return `export { supabase } from ${JSON.stringify(desktopClient.replace(/\\/g, "/"))};\n`;
    },
  };
}

export function desktopConfig() {
  return {
    plugins: [klienLokal()],
    // Versi desktop dibangun sebagai SPA statis; disajikan oleh egc-server.
    nitro: false as const,
    tanstackStart: {
      server: { entry: "server" },
      spa: { enabled: true, prerender: { outputPath: "/index.html" } },
    },
    vite: {
      build: { outDir: "dist-desktop" },
    },
  };
}
