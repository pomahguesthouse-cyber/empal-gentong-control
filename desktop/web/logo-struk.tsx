// Logo struk: mengubah gambar apa pun menjadi hitam putih murni untuk printer
// thermal. Semua diproses di browser; yang disimpan hanya PNG hasilnya.
import { useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";

// Printer struk 58/80 mm mencetak 203 dpi = 8 titik per mm. Satu piksel logo
// dicetak sebagai satu titik, jadi ukuran cetak = piksel / 8 mm.
const TITIK_PER_MM = 8;
const UKURAN = { kecil: 160, sedang: 240, besar: 336 } as const;
const TINGGI_MAKS = 240;
const FILE_MAKS = 10 * 1024 * 1024;

type Ukuran = keyof typeof UKURAN;
type Mode = "tegas" | "halus";

interface Setelan {
  mode: Mode;
  /** -100 (tipis) sampai 100 (tebal). */
  tebal: number;
  balik: boolean;
  ukuran: Ukuran;
}

/** Lebar PNG (piksel) dari header file, tanpa memuat gambarnya. */
export function lebarLogoMm(dataUrl: string): number {
  const b = atob(dataUrl.slice(dataUrl.indexOf(",") + 1).slice(0, 32));
  const px = [16, 17, 18, 19].reduce((n, i) => n * 256 + b.charCodeAt(i), 0);
  return px / TITIK_PER_MM;
}

function kanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const x = c.getContext("2d", { willReadFrequently: true });
  if (!x) throw new Error("Browser tidak bisa memproses gambar");
  x.imageSmoothingQuality = "high";
  return { c, x };
}

/** Membaca file, memberi latar polos pada bagian transparan, dan memotong tepi kosong. */
async function bacaGambar(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error("File ini bukan gambar yang bisa dibaca. Pakai PNG atau JPG.");
    });
    const skala = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const { c, x } = kanvas(img.naturalWidth * skala, img.naturalHeight * skala);
    x.drawImage(img, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height);
    const p = d.data;

    // Logo putih di latar transparan akan hilang di kertas putih: beri latar
    // hitam lalu balik warnanya, sehingga tercetak hitam.
    let terang = 0;
    let isi = 0;
    let bening = 0;
    for (let i = 0; i < p.length; i += 4) {
      if (p[i + 3]! < 128) bening++;
      else {
        isi++;
        if (abu(p, i) > 215) terang++;
      }
    }
    const putihBening = bening > 0 && isi > 0 && terang / isi > 0.9;
    for (let i = 0; i < p.length; i += 4) {
      const a = p[i + 3]! / 255;
      let v = putihBening ? 255 - abu(p, i) * a : abu(p, i) * a + 255 * (1 - a);
      v = Math.round(v);
      p[i] = p[i + 1] = p[i + 2] = v;
      p[i + 3] = 255;
    }
    x.putImageData(d, 0, 0);

    // Potong tepi yang sewarna dengan pojok kiri atas.
    const latar = p[0]!;
    let [x0, y0, x1, y1] = [c.width, c.height, -1, -1];
    for (let y = 0; y < c.height; y++)
      for (let k = 0; k < c.width; k++)
        if (Math.abs(p[(y * c.width + k) * 4]! - latar) > 24) {
          x0 = Math.min(x0, k);
          x1 = Math.max(x1, k);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
    if (x1 < 0) throw new Error("Gambar ini kosong atau hanya berisi satu warna");
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    // Latar gelap ikut tercetak: sisakan bingkai supaya tulisan tidak menempel di tepi.
    const tepi = latar < 128 ? Math.round(Math.max(w, h) * 0.06) : 0;
    const hasil = kanvas(w + tepi * 2, h + tepi * 2);
    hasil.x.fillStyle = `rgb(${latar},${latar},${latar})`;
    hasil.x.fillRect(0, 0, hasil.c.width, hasil.c.height);
    hasil.x.drawImage(c, x0, y0, w, h, tepi, tepi, w, h);
    return hasil.c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const abu = (p: Uint8ClampedArray, i: number) =>
  0.299 * p[i]! + 0.587 * p[i + 1]! + 0.114 * p[i + 2]!;

function abuAbu(sumber: HTMLCanvasElement, ukuran: Ukuran) {
  const skala = Math.min(UKURAN[ukuran] / sumber.width, TINGGI_MAKS / sumber.height);
  const w = Math.max(1, Math.round(sumber.width * skala));
  const h = Math.max(1, Math.round(sumber.height * skala));
  // Kecilkan bertahap (separuh demi separuh) supaya garis tipis tidak hilang.
  let c = sumber;
  while (c.width / 2 > w && c.height / 2 > h) {
    const t = kanvas(c.width / 2, c.height / 2);
    t.x.drawImage(c, 0, 0, t.c.width, t.c.height);
    c = t.c;
  }
  const akhir = kanvas(w, h);
  akhir.x.drawImage(c, 0, 0, w, h);
  const p = akhir.x.getImageData(0, 0, w, h).data;
  const g = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = p[i * 4]!;
  return { g, w, h };
}

/** Ambang otomatis (metode Otsu): titik yang paling memisahkan gelap dan terang. */
function ambangOtsu(g: Float32Array): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of g) hist[Math.round(v)]!++;
  const jumlah = hist.reduce((s, n, i) => s + n * i, 0);
  let [n0, s0, terbaik, ambang] = [0, 0, -1, 128];
  for (let i = 0; i < 255; i++) {
    n0 += hist[i]!;
    s0 += hist[i]! * i;
    const n1 = g.length - n0;
    if (!n0 || !n1) continue;
    const beda = s0 / n0 - (jumlah - s0) / n1;
    const nilai = n0 * n1 * beda * beda;
    if (nilai > terbaik) [terbaik, ambang] = [nilai, i + 0.5];
  }
  return ambang;
}

/** Foto dan gradasi punya banyak warna antara; logo polos hampir tidak. */
function modeOtomatis(sumber: HTMLCanvasElement): Mode {
  const { g } = abuAbu(sumber, "sedang");
  const hist = new Array<number>(32).fill(0);
  for (const v of g) hist[Math.min(31, v >> 3)]!++;
  const utama = [...hist].sort((a, b) => b - a).slice(0, 6);
  return utama.reduce((a, b) => a + b, 0) / g.length < 0.6 ? "halus" : "tegas";
}

function ubahHitamPutih(sumber: HTMLCanvasElement, s: Setelan): { url: string; hitam: number } {
  const { g, w, h } = abuAbu(sumber, s.ukuran);
  if (s.balik) for (let i = 0; i < g.length; i++) g[i] = 255 - g[i]!;
  const { c, x } = kanvas(w, h);
  const d = x.createImageData(w, h);
  const ambang =
    s.mode === "tegas"
      ? Math.min(250, Math.max(5, ambangOtsu(g) + s.tebal))
      : Math.min(250, Math.max(5, 128 + s.tebal));
  let hitam = 0;
  for (let y = 0; y < h; y++)
    for (let k = 0; k < w; k++) {
      const i = y * w + k;
      const lama = g[i]!;
      const baru = lama < ambang ? 0 : 255;
      if (s.mode === "halus") {
        // Floyd-Steinberg: sisa warna dibagi ke titik tetangga.
        const sisa = lama - baru;
        if (k + 1 < w) g[i + 1]! += (sisa * 7) / 16;
        if (y + 1 < h) {
          if (k > 0) g[i + w - 1]! += (sisa * 3) / 16;
          g[i + w]! += (sisa * 5) / 16;
          if (k + 1 < w) g[i + w + 1]! += sisa / 16;
        }
      }
      if (!baru) hitam++;
      d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = baru;
      d.data[i * 4 + 3] = 255;
    }
  x.putImageData(d, 0, 0);
  return { url: c.toDataURL("image/png"), hitam: hitam / g.length };
}

export function LogoStruk({
  value,
  onChange,
  disabled,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [sumber, setSumber] = useState<HTMLCanvasElement | null>(null);
  const [setelan, setSetelan] = useState<Setelan>({
    mode: "tegas",
    tebal: 0,
    balik: false,
    ukuran: "sedang",
  });
  const [hitam, setHitam] = useState(0);

  const terapkan = (src: HTMLCanvasElement, s: Setelan) => {
    const r = ubahHitamPutih(src, s);
    setSetelan(s);
    setHitam(r.hitam);
    onChange(r.url);
  };

  const pilih = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > FILE_MAKS) throw new Error("Ukuran gambar maksimal 10 MB");
      const src = await bacaGambar(file);
      setSumber(src);
      terapkan(src, { ...setelan, mode: modeOtomatis(src), tebal: 0, balik: false });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const atur = (u: Partial<Setelan>) => sumber && terapkan(sumber, { ...setelan, ...u });

  const pilihan = <T extends string>(
    label: string,
    nilai: T,
    opsi: [T, string][],
    ganti: (v: T) => void,
  ) => (
    <div className="grid gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex gap-1" role="group" aria-label={label}>
        {opsi.map(([v, teks]) => (
          <Button
            key={v}
            type="button"
            size="sm"
            variant={v === nilai ? "default" : "outline"}
            aria-pressed={v === nilai}
            onClick={() => ganti(v)}
          >
            {teks}
          </Button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="grid gap-2">
      <Label htmlFor="logo-struk">Logo (opsional)</Label>
      <input
        ref={input}
        id="logo-struk"
        type="file"
        accept="image/*"
        className="hidden"
        disabled={disabled}
        onChange={(e) => {
          void pilih(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          <ImagePlus className="size-4" /> {value ? "Ganti logo" : "Unggah logo"}
        </Button>
        {value ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => {
              setSumber(null);
              onChange(null);
            }}
          >
            <Trash2 className="size-4" /> Hapus logo
          </Button>
        ) : null}
      </div>
      {sumber && value ? (
        <div className="grid gap-3 rounded-md border p-3">
          {pilihan(
            "Ukuran cetak",
            setelan.ukuran,
            [
              ["kecil", "Kecil"],
              ["sedang", "Sedang"],
              ["besar", "Besar"],
            ],
            (ukuran) => atur({ ukuran }),
          )}
          {pilihan(
            "Jenis gambar",
            setelan.mode,
            [
              ["tegas", "Logo / tulisan"],
              ["halus", "Foto / gradasi"],
            ],
            (mode) => atur({ mode }),
          )}
          <div className="grid gap-2">
            <span className="text-xs text-muted-foreground">Ketebalan: tipis ke tebal</span>
            <Slider
              aria-label="Ketebalan"
              min={-100}
              max={100}
              step={5}
              value={[setelan.tebal]}
              onValueChange={(v) => atur({ tebal: v[0] ?? 0 })}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={setelan.balik} onCheckedChange={(balik) => atur({ balik })} />
            Balik hitam dan putih
          </label>
          {hitam > 0.55 ? (
            <p className="text-xs text-amber-700">
              Logo ini banyak bagian hitamnya, sehingga cetaknya lebih lambat dan bisa belang. Coba
              nyalakan "Balik hitam dan putih".
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          PNG atau JPG, otomatis diubah menjadi hitam putih. Paling jelas: logo sederhana tanpa
          tulisan kecil.
        </p>
      )}
    </div>
  );
}
