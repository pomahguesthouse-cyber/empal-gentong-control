import { useState, type FormEvent } from "react";
import { Loader2, LockKeyhole } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { masuk } from "@/lib/auth";
import { VERSI_APP } from "@/lib/versi";

export function HalamanMasuk() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [galat, setGalat] = useState<string | null>(null);
  const [proses, setProses] = useState(false);

  const kirim = async (e: FormEvent) => {
    e.preventDefault();
    setGalat(null);
    if (!username.trim() || !password) {
      setGalat("Username dan password wajib diisi");
      return;
    }
    setProses(true);
    try {
      await masuk(username, password);
    } catch (err) {
      setGalat(err instanceof Error ? err.message : "Gagal masuk");
    } finally {
      setProses(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-10">
      {/* Latar foto. scale-110 menutupi tepi yang menjadi transparan akibat blur. */}
      <div
        aria-hidden
        className="absolute inset-0 scale-110 bg-cover bg-center blur-md"
        style={{ backgroundImage: "url('/login-bg.jpg')" }}
      />
      {/* Overlay hitam agar teks tetap terbaca di atas foto yang ramai */}
      <div aria-hidden className="absolute inset-0 bg-black/65" />
      <div
        aria-hidden
        className="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/60"
      />

      <div className="relative w-full max-w-sm">
        <div className="rounded-xl border border-white/15 bg-black/45 p-6 shadow-2xl backdrop-blur-xl">
          <div className="space-y-3">
            <div className="flex flex-col items-center">
              <img src="/logo-marem.png" alt="MAREM FLOW" className="w-40 rounded-xl shadow-lg" />
              {VERSI_APP ? (
                <p className="mt-2 text-xs font-medium text-white/80">Versi {VERSI_APP}</p>
              ) : null}
            </div>
            <div>
              <h1 className="sr-only">MAREM FLOW</h1>
              <p className="text-center text-sm text-white/70">
                Panel admin &amp; laporan. Masuk untuk melanjutkan.
              </p>
            </div>
          </div>

          <form onSubmit={kirim} className="mt-6 grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="username" className="text-white/90">
                Username
              </Label>
              <Input
                id="username"
                autoComplete="username"
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={proses}
                className="border-white/20 bg-white/10 text-white placeholder:text-white/40 focus-visible:border-white/40"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="password" className="text-white/90">
                Password
              </Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={proses}
                className="border-white/20 bg-white/10 text-white placeholder:text-white/40 focus-visible:border-white/40"
              />
            </div>

            {galat ? (
              <p className="rounded-md border border-red-400/40 bg-red-500/15 px-3 py-2 text-sm text-red-100">
                {galat}
              </p>
            ) : null}

            <Button type="submit" disabled={proses} className="w-full">
              {proses ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <LockKeyhole className="size-4" />
              )}
              {proses ? "Memeriksa..." : "Masuk"}
            </Button>
          </form>

          <p className="mt-4 text-center text-xs text-white/60">
            Lupa password? Hubungi pemilik untuk mengatur ulang.
          </p>
        </div>

        <p className="mt-4 text-center text-xs text-white/50">
          MAREM FLOW &middot; Sistem kasir &amp; laporan restoran
        </p>
      </div>
    </div>
  );
}
