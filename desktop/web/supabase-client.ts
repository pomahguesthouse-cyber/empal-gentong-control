// Klien Supabase untuk versi Windows (server cabang lokal).
// Dipasang lewat desktop/web/vite-desktop.ts menggantikan
// src/integrations/supabase/client.ts saat EGC_DESKTOP=1.
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

// Kunci ini tidak rahasia dan tidak diperiksa server lokal; supabase-js hanya
// mewajibkan ada nilainya.
const KUNCI_LOKAL = "egc-local";

function buatKlien() {
  const asal = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:8080";
  return createClient<Database>(asal, KUNCI_LOKAL, {
    auth: {
      storage: typeof window !== "undefined" ? window.localStorage : undefined,
      storageKey: "egc-lokal-auth",
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
}

let _klien: ReturnType<typeof buatKlien> | undefined;

export const supabase = new Proxy({} as ReturnType<typeof buatKlien>, {
  get(_, prop, receiver) {
    if (!_klien) _klien = buatKlien();
    return Reflect.get(_klien, prop, receiver);
  },
});
