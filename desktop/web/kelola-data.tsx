// Halaman "Manajemen database" untuk versi Windows (server cabang lokal).
// Saat EGC_DESKTOP=1, isi file ini menggantikan src/routes/database.tsx
// (lihat desktop/web/vite-desktop.ts). Semua baca/tulis lewat fungsi
// database kelola_* (desktop/sql/007_kelola_data.sql), khusus owner/manager.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Database,
  History,
  Link2,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/common/page-header";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { InputRupiah } from "@/components/ui/input-rupiah";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useSesi } from "@/hooks/use-sesi";
import { supabase } from "@/integrations/supabase/client";
import { formatWaktu } from "@/lib/format";

export const Route = createFileRoute("/database")({
  head: () => ({
    meta: [
      { title: "Manajemen database — MAREM FLOW" },
      { name: "description", content: "Lihat, tambah, ubah, dan hapus data server cabang." },
    ],
  }),
  component: HalamanKelolaData,
});

// ---------- tipe & pembantu ----------
interface Kolom {
  nama: string;
  tipe: string;
  boleh_kosong: boolean;
  ada_bawaan: boolean;
  kunci: boolean;
  relasi: { tabel: string; dikelola: boolean } | null;
  pilihan: string[] | null;
}
interface InfoTabel {
  nama: string;
  label: string;
  grup: string;
  label_kolom: string;
  kolom: Kolom[];
}
type Baris = Record<string, unknown> & { id: string };
interface Riwayat {
  id: string;
  waktu: string;
  aksi: "kelola_tambah" | "kelola_ubah" | "kelola_hapus" | "kelola_pulihkan";
  tabel: string;
  label_tabel: string | null;
  entity_id: string;
  oleh: string | null;
  sebelum: Record<string, unknown> | null;
  sesudah: Record<string, unknown> | null;
  sudah_dipulihkan: boolean;
}
interface Pilihan {
  id: string;
  label: string;
}

type RpcKlien = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};
async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (supabase as unknown as RpcKlien).rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

const KOSONG = "__kosong__";
const PER_HALAMAN = 50;

const NAMA_KOLOM: Record<string, string> = {
  id: "ID",
  name: "Nama",
  description: "Keterangan",
  sku: "SKU",
  base_price: "Harga dasar",
  image_url: "URL gambar",
  is_active: "Aktif",
  sort_order: "Urutan",
  category_id: "Kategori",
  menu_item_id: "Menu",
  price_delta: "Selisih harga",
  is_default: "Bawaan",
  group_id: "Grup",
  min_select: "Minimal pilih",
  max_select: "Maksimal pilih",
  is_required: "Wajib",
  channel: "Kanal",
  price: "Harga",
  type: "Jenis",
  value: "Nilai",
  min_purchase: "Minimal belanja",
  valid_from: "Berlaku dari",
  valid_to: "Berlaku sampai",
  active_days: "Hari aktif",
  active_hours_start: "Jam mulai",
  active_hours_end: "Jam selesai",
  branch_id: "Cabang",
  capacity: "Kapasitas",
  area: "Area",
  code: "Kode",
  last_sync_at: "Sinkron terakhir",
  device_id: "Perangkat",
  shift_id: "Shift",
  order_no: "No. pesanan",
  table_id: "Meja",
  order_type: "Tipe pesanan",
  guest_count: "Jumlah tamu",
  customer_name: "Atas nama",
  status: "Status",
  subtotal: "Subtotal",
  discount_total: "Total diskon",
  tax_total: "PB1",
  service_charge_total: "Service",
  grand_total: "Grand total",
  created_by: "Dibuat oleh",
  created_at: "Dibuat",
  updated_at: "Diubah",
  closed_at: "Ditutup",
  voided_at: "Dibatalkan",
  void_reason: "Alasan batal",
  order_id: "Pesanan",
  variant_id: "Varian",
  name_snapshot: "Nama item",
  unit_price_snapshot: "Harga satuan",
  qty: "Qty",
  discount: "Diskon",
  line_total: "Total baris",
  notes: "Catatan",
  method: "Metode",
  amount: "Jumlah",
  reference_no: "No. referensi",
  cash_received: "Uang diterima",
  change_given: "Kembalian",
  paid_at: "Dibayar",
  user_id: "User",
  opened_at: "Dibuka",
  opening_cash: "Modal awal",
  closing_cash_counted: "Kas dihitung",
  closing_cash_expected: "Kas seharusnya",
  variance: "Selisih",
  date: "Tanggal",
  payment_method: "Metode bayar",
};
const namaKolom = (k: string) => NAMA_KOLOM[k] ?? k;

const LABEL_AKSI: Record<Riwayat["aksi"], string> = {
  kelola_tambah: "Tambah",
  kelola_ubah: "Ubah",
  kelola_hapus: "Hapus",
  kelola_pulihkan: "Pulihkan",
};

const formatAngka = (n: unknown) =>
  n === null || n === undefined || n === "" ? "" : Number(n).toLocaleString("id-ID");

// ISO -> nilai <input type="datetime-local"> (jam lokal komputer).
function keLokal(iso: unknown): string {
  if (!iso) return "";
  const d = new Date(String(iso));
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function tampilNilai(k: Kolom, v: unknown, pilihan: Map<string, string> | undefined): string {
  if (v === null || v === undefined || v === "") return "–";
  if (k.relasi) return pilihan?.get(String(v)) ?? String(v).slice(0, 8);
  if (k.tipe === "boolean") return v ? "Ya" : "Tidak";
  if (k.tipe === "bigint") return formatAngka(v);
  if (k.tipe.startsWith("timestamp")) return formatWaktu(String(v));
  if (k.tipe === "uuid") return String(v).slice(0, 8);
  if (Array.isArray(v)) return v.join(", ");
  const s = String(v);
  return s.length > 60 ? s.slice(0, 60) + "…" : s;
}

// Kolom yang ditampilkan di tabel (sisanya terlihat saat baris dibuka).
function kolomTampil(info: InfoTabel): Kolom[] {
  const k = info.kolom.filter(
    (c) =>
      c.nama !== "id" &&
      c.nama !== "updated_at" &&
      !["description", "image_url", "receipt_header", "receipt_footer", "notes"].includes(c.nama),
  );
  return k.slice(0, 8);
}

// ---------- halaman ----------
function HalamanKelolaData() {
  const { profil } = useSesi();
  const boleh = profil?.role === "owner" || profil?.role === "manager";
  const [info, setInfo] = useState<InfoTabel[] | null>(null);
  const [galatInfo, setGalatInfo] = useState("");
  const [tab, setTab] = useState<"data" | "riwayat">("data");
  const [tabel, setTabel] = useState("menu_items");
  const [saring, setSaring] = useState<{ kolom: string; nilai: string; label: string } | null>(
    null,
  );

  useEffect(() => {
    if (!boleh) return;
    rpc<InfoTabel[]>("kelola_info")
      .then(setInfo)
      .catch((e: Error) => setGalatInfo(e.message));
  }, [boleh]);

  const grup = useMemo(() => {
    const m = new Map<string, InfoTabel[]>();
    for (const t of info ?? []) m.set(t.grup, [...(m.get(t.grup) ?? []), t]);
    return [...m.entries()];
  }, [info]);
  const aktif = info?.find((t) => t.nama === tabel) ?? null;

  if (!boleh) {
    return (
      <div className="space-y-6">
        <PageHeader title="Manajemen database" />
        <Card>
          <CardContent className="flex items-center gap-3 py-8 text-muted-foreground">
            <Lock className="size-5" /> Halaman ini khusus owner dan manager.
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Manajemen database"
        description="Lihat, cari, tambah, ubah, dan hapus data di server cabang ini. Setiap perubahan tercatat di riwayat dan bisa dipulihkan."
        actions={
          <Tabs value={tab} onValueChange={(v) => setTab(v as "data" | "riwayat")}>
            <TabsList>
              <TabsTrigger value="data">
                <Database className="mr-1.5 size-4" />
                Data
              </TabsTrigger>
              <TabsTrigger value="riwayat">
                <History className="mr-1.5 size-4" />
                Riwayat
              </TabsTrigger>
            </TabsList>
          </Tabs>
        }
      />
      {galatInfo && (
        <Card>
          <CardContent className="py-6 text-destructive">{galatInfo}</CardContent>
        </Card>
      )}
      {tab === "riwayat" ? (
        <PanelRiwayat info={info ?? []} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
          <Card className="h-fit">
            <CardContent className="space-y-4 p-3">
              {!info && <Skeleton className="h-64" />}
              {grup.map(([g, daftar]) => (
                <div key={g}>
                  <div className="px-2 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    {g}
                  </div>
                  {daftar.map((t) => (
                    <button
                      key={t.nama}
                      type="button"
                      onClick={() => {
                        setTabel(t.nama);
                        setSaring(null);
                      }}
                      className={`block w-full rounded-md px-2 py-1.5 text-left text-sm transition-colors ${
                        t.nama === tabel ? "bg-primary text-primary-foreground" : "hover:bg-muted"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              ))}
            </CardContent>
          </Card>
          {aktif && (
            <PanelTabel
              key={aktif.nama + (saring?.nilai ?? "")}
              info={aktif}
              semua={info ?? []}
              saring={saring}
              hapusSaring={() => setSaring(null)}
              buka={(t, kolom, nilai, label) => {
                setTabel(t);
                setSaring({ kolom, nilai, label });
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

// Cache pilihan relasi per tabel (id -> label).
function usePilihan(tabelRelasi: string[]) {
  const [peta, setPeta] = useState<Record<string, Pilihan[]>>({});
  const kunci = [...new Set(tabelRelasi)].sort().join(",");
  useEffect(() => {
    for (const t of kunci ? kunci.split(",") : []) {
      if (peta[t]) continue;
      rpc<Pilihan[]>("kelola_pilihan", { p_tabel: t })
        .then((d) => setPeta((p) => ({ ...p, [t]: d })))
        .catch(() => setPeta((p) => ({ ...p, [t]: [] })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kunci]);
  const label = useMemo(() => {
    const m: Record<string, Map<string, string>> = {};
    for (const [t, d] of Object.entries(peta)) m[t] = new Map(d.map((x) => [x.id, x.label]));
    return m;
  }, [peta]);
  return { daftar: peta, label };
}

function PanelTabel({
  info,
  semua,
  saring,
  hapusSaring,
  buka,
}: {
  info: InfoTabel;
  semua: InfoTabel[];
  saring: { kolom: string; nilai: string; label: string } | null;
  hapusSaring: () => void;
  buka: (tabel: string, kolom: string, nilai: string, label: string) => void;
}) {
  const [cari, setCari] = useState("");
  const [cariAktif, setCariAktif] = useState("");
  const [urut, setUrut] = useState<string | null>(null);
  const [turun, setTurun] = useState(true);
  const [hal, setHal] = useState(0);
  const [data, setData] = useState<{ total: number; baris: Baris[]; urut: string | null } | null>(
    null,
  );
  const [galat, setGalat] = useState("");
  const [edit, setEdit] = useState<Baris | "baru" | null>(null);
  const kolom = kolomTampil(info);
  const { daftar: pilihan, label } = usePilihan(
    info.kolom.filter((k) => k.relasi).map((k) => k.relasi!.tabel),
  );

  const muat = useCallback(() => {
    setGalat("");
    rpc<{ total: number; baris: Baris[]; urut: string | null }>("kelola_daftar", {
      p_tabel: info.nama,
      p_cari: cariAktif || null,
      p_urut: urut,
      p_turun: turun,
      p_offset: hal * PER_HALAMAN,
      p_limit: PER_HALAMAN,
      p_saring: saring ? { [saring.kolom]: saring.nilai } : null,
    })
      .then(setData)
      .catch((e: Error) => setGalat(e.message));
  }, [info.nama, cariAktif, urut, turun, hal, saring]);
  useEffect(muat, [muat]);

  const urutAktif = urut ?? data?.urut ?? null;
  const jumlahHal = data ? Math.max(1, Math.ceil(data.total / PER_HALAMAN)) : 1;

  return (
    <Card className="min-w-0">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-lg font-semibold">{info.label}</h2>
          <form
            className="relative"
            onSubmit={(e) => {
              e.preventDefault();
              setHal(0);
              setCariAktif(cari.trim());
            }}
          >
            <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={cari}
              onChange={(e) => setCari(e.target.value)}
              placeholder="Cari lalu Enter"
              className="w-56 pl-8"
            />
          </form>
          <Button size="sm" onClick={() => setEdit("baru")}>
            <Plus className="mr-1 size-4" /> Tambah
          </Button>
        </div>
        {saring && (
          <div className="flex items-center gap-2 text-sm">
            <Badge variant="secondary" className="gap-1">
              {namaKolom(saring.kolom)}: {saring.label}
              <button type="button" onClick={hapusSaring} aria-label="Hapus saringan">
                <X className="size-3" />
              </button>
            </Badge>
          </div>
        )}
        {galat && <div className="text-sm text-destructive">{galat}</div>}
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                {kolom.map((k) => (
                  <TableHead
                    key={k.nama}
                    className="cursor-pointer whitespace-nowrap select-none"
                    onClick={() => {
                      if (urutAktif === k.nama) setTurun(!turun);
                      else {
                        setUrut(k.nama);
                        setTurun(false);
                      }
                      setHal(0);
                    }}
                  >
                    <span className="inline-flex items-center gap-1">
                      {namaKolom(k.nama)}
                      {urutAktif === k.nama &&
                        (turun ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
                    </span>
                  </TableHead>
                ))}
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {!data &&
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={kolom.length + 1}>
                      <Skeleton className="h-5" />
                    </TableCell>
                  </TableRow>
                ))}
              {data?.baris.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={kolom.length + 1}
                    className="py-8 text-center text-muted-foreground"
                  >
                    Tidak ada data.
                  </TableCell>
                </TableRow>
              )}
              {data?.baris.map((b) => (
                <TableRow key={b.id} className="cursor-pointer" onClick={() => setEdit(b)}>
                  {kolom.map((k) => (
                    <TableCell
                      key={k.nama}
                      className={`whitespace-nowrap ${k.tipe === "bigint" || k.tipe === "integer" ? "text-right tabular-nums" : ""}`}
                    >
                      {tampilNilai(k, b[k.nama], k.relasi ? label[k.relasi.tabel] : undefined)}
                    </TableCell>
                  ))}
                  <TableCell>
                    <Pencil className="size-4 text-muted-foreground" />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{data ? `${data.total.toLocaleString("id-ID")} baris` : ""}</span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              disabled={hal === 0}
              onClick={() => setHal(hal - 1)}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <span>
              {hal + 1} / {jumlahHal}
            </span>
            <Button
              variant="outline"
              size="icon"
              disabled={hal + 1 >= jumlahHal}
              onClick={() => setHal(hal + 1)}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      </CardContent>
      {edit && (
        <DialogBaris
          info={info}
          semua={semua}
          baris={edit === "baru" ? null : edit}
          awal={saring && edit === "baru" ? { [saring.kolom]: saring.nilai } : {}}
          pilihan={pilihan}
          tutup={() => setEdit(null)}
          tersimpan={() => {
            setEdit(null);
            muat();
          }}
          buka={(t, k, v, l) => {
            setEdit(null);
            buka(t, k, v, l);
          }}
        />
      )}
    </Card>
  );
}

// ---------- dialog tambah/ubah ----------
function DialogBaris({
  info,
  semua,
  baris,
  awal,
  pilihan,
  tutup,
  tersimpan,
  buka,
}: {
  info: InfoTabel;
  semua: InfoTabel[];
  baris: Baris | null;
  awal: Record<string, unknown>;
  pilihan: Record<string, Pilihan[]>;
  tutup: () => void;
  tersimpan: () => void;
  buka: (tabel: string, kolom: string, nilai: string, label: string) => void;
}) {
  const [nilai, setNilai] = useState<Record<string, unknown>>(() => ({ ...(baris ?? awal) }));
  const [diubah, setDiubah] = useState<Set<string>>(() => new Set(Object.keys(baris ? {} : awal)));
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState("");
  const [konfirmasi, setKonfirmasi] = useState<{ tabel: string; jumlah: number }[] | null>(null);
  const isian = info.kolom.filter((k) => !k.kunci);
  const judul = baris ? String(baris[info.label_kolom] ?? baris.id).slice(0, 40) : "";

  // Tabel lain yang menunjuk ke tabel ini (mis. Pesanan -> Item pesanan, Pembayaran).
  const terkait = baris
    ? semua.flatMap((t) =>
        t.kolom
          .filter((k) => k.relasi?.tabel === info.nama)
          .map((k) => ({ tabel: t.nama, label: t.label, kolom: k.nama })),
      )
    : [];

  const ubah = (k: string, v: unknown) => {
    setNilai((n) => ({ ...n, [k]: v }));
    setDiubah((d) => new Set(d).add(k));
  };

  const simpan = async () => {
    const data: Record<string, unknown> = {};
    for (const k of diubah) data[k] = nilai[k] === "" ? null : nilai[k];
    if (baris && Object.keys(data).length === 0) return tutup();
    setSibuk(true);
    setGalat("");
    try {
      await rpc("kelola_simpan", { p_tabel: info.nama, p_id: baris?.id ?? null, p_data: data });
      toast.success(baris ? "Perubahan disimpan" : "Data ditambahkan");
      tersimpan();
    } catch (e) {
      setGalat((e as Error).message);
    } finally {
      setSibuk(false);
    }
  };

  const mintaHapus = async () => {
    if (!baris) return;
    try {
      setKonfirmasi(await rpc("kelola_hitung_turunan", { p_tabel: info.nama, p_id: baris.id }));
    } catch (e) {
      setGalat((e as Error).message);
    }
  };
  const hapus = async () => {
    if (!baris) return;
    setSibuk(true);
    try {
      await rpc("kelola_hapus", { p_tabel: info.nama, p_id: baris.id });
      toast.success("Data dihapus. Bisa dikembalikan dari tab Riwayat.");
      setKonfirmasi(null);
      tersimpan();
    } catch (e) {
      setKonfirmasi(null);
      setGalat((e as Error).message);
    } finally {
      setSibuk(false);
    }
  };

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && tutup()}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {baris
                ? `Ubah ${info.label.toLowerCase()}: ${judul}`
                : `Tambah ${info.label.toLowerCase()}`}
            </DialogTitle>
            {baris && (
              <DialogDescription className="font-mono text-xs">ID {baris.id}</DialogDescription>
            )}
          </DialogHeader>
          {info.nama === "order_items" && (
            <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">
              Total baris dan total pesanan dihitung ulang otomatis setelah disimpan.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {isian.map((k) => (
              <Isian
                key={k.nama}
                kolom={k}
                nilai={nilai[k.nama]}
                pilihan={k.relasi ? (pilihan[k.relasi.tabel] ?? []) : []}
                ubah={(v) => ubah(k.nama, v)}
              />
            ))}
          </div>
          {terkait.length > 0 && (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {terkait.map((t) => (
                <Button
                  key={t.tabel + t.kolom}
                  variant="outline"
                  size="sm"
                  onClick={() => buka(t.tabel, t.kolom, baris!.id, judul)}
                >
                  <Link2 className="mr-1 size-3.5" /> Lihat {t.label.toLowerCase()}
                </Button>
              ))}
            </div>
          )}
          {galat && <div className="text-sm text-destructive">{galat}</div>}
          <DialogFooter className="gap-2 sm:justify-between">
            {baris ? (
              <Button variant="destructive" onClick={mintaHapus} disabled={sibuk}>
                <Trash2 className="mr-1 size-4" /> Hapus
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button variant="outline" onClick={tutup}>
                Batal
              </Button>
              <Button onClick={simpan} disabled={sibuk}>
                {sibuk ? "Menyimpan…" : "Simpan"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!konfirmasi} onOpenChange={(o) => !o && setKonfirmasi(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus {judul}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                {konfirmasi && konfirmasi.length > 0 ? (
                  <>
                    <p>Data berikut ikut terhapus:</p>
                    <ul className="list-disc pl-5">
                      {konfirmasi.map((k) => (
                        <li key={k.tabel}>
                          {k.jumlah.toLocaleString("id-ID")} {k.tabel.toLowerCase()}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p>Tidak ada data lain yang ikut terhapus.</p>
                )}
                <p>Salinan data disimpan di tab Riwayat, jadi masih bisa dipulihkan.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                void hapus();
              }}
              disabled={sibuk}
            >
              Hapus
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function Isian({
  kolom: k,
  nilai,
  pilihan,
  ubah,
}: {
  kolom: Kolom;
  nilai: unknown;
  pilihan: Pilihan[];
  ubah: (v: unknown) => void;
}) {
  const wajib = !k.boleh_kosong && !k.ada_bawaan;
  const id = `isian-${k.nama}`;
  const lebar = k.tipe === "text" && ["description", "notes", "void_reason"].includes(k.nama);
  let kontrol: ReactNode;

  if (k.relasi || k.pilihan) {
    const opsi: Pilihan[] = k.relasi
      ? pilihan
      : (k.pilihan ?? []).map((p) => ({ id: p, label: p }));
    kontrol = (
      <Select
        value={nilai === null || nilai === undefined || nilai === "" ? KOSONG : String(nilai)}
        onValueChange={(v) => ubah(v === KOSONG ? null : v)}
      >
        <SelectTrigger id={id}>
          <SelectValue placeholder="Pilih" />
        </SelectTrigger>
        <SelectContent>
          {k.boleh_kosong && <SelectItem value={KOSONG}>(kosong)</SelectItem>}
          {opsi.map((o) => (
            <SelectItem key={o.id} value={o.id}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  } else if (k.tipe === "boolean") {
    kontrol = (
      <div className="flex h-9 items-center">
        <Switch id={id} checked={!!nilai} onCheckedChange={(v) => ubah(v)} />
      </div>
    );
  } else if (k.tipe === "bigint") {
    kontrol = (
      <InputRupiah
        id={id}
        bolehNegatif
        value={nilai === null || nilai === undefined || nilai === "" ? null : Number(nilai)}
        onValueChange={(n) => ubah(n)}
      />
    );
  } else if (k.tipe === "integer") {
    kontrol = (
      <Input
        id={id}
        type="number"
        value={nilai === null || nilai === undefined ? "" : String(nilai)}
        onChange={(e) => ubah(e.target.value === "" ? null : Number(e.target.value))}
      />
    );
  } else if (k.tipe.startsWith("timestamp")) {
    kontrol = (
      <Input
        id={id}
        type="datetime-local"
        value={keLokal(nilai)}
        onChange={(e) => ubah(e.target.value ? new Date(e.target.value).toISOString() : null)}
      />
    );
  } else if (k.tipe === "date") {
    kontrol = (
      <Input
        id={id}
        type="date"
        value={String(nilai ?? "")}
        onChange={(e) => ubah(e.target.value || null)}
      />
    );
  } else if (k.tipe.startsWith("time")) {
    kontrol = (
      <Input
        id={id}
        type="time"
        value={String(nilai ?? "").slice(0, 5)}
        onChange={(e) => ubah(e.target.value || null)}
      />
    );
  } else if (k.tipe === "array") {
    kontrol = (
      <Input
        id={id}
        value={Array.isArray(nilai) ? nilai.join(", ") : String(nilai ?? "")}
        placeholder="pisahkan dengan koma"
        onChange={(e) => {
          const bagian = e.target.value
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          ubah(bagian.every((s) => /^-?\d+$/.test(s)) ? bagian.map(Number) : bagian);
        }}
      />
    );
  } else if (lebar) {
    kontrol = (
      <Textarea
        id={id}
        rows={2}
        value={String(nilai ?? "")}
        onChange={(e) => ubah(e.target.value)}
      />
    );
  } else {
    kontrol = <Input id={id} value={String(nilai ?? "")} onChange={(e) => ubah(e.target.value)} />;
  }

  return (
    <div className={`grid gap-1.5 ${lebar ? "sm:col-span-2" : ""}`}>
      <Label htmlFor={id}>
        {namaKolom(k.nama)}
        {wajib && <span className="text-destructive"> *</span>}
      </Label>
      {kontrol}
    </div>
  );
}

// ---------- riwayat ----------
const teksRiwayat = (v: unknown) => {
  if (v === null || v === undefined || v === "") return "–";
  if (typeof v === "number") return v.toLocaleString("id-ID");
  if (typeof v === "boolean") return v ? "Ya" : "Tidak";
  return String(v);
};

function ringkasPerubahan(r: Riwayat): string {
  if (r.aksi === "kelola_ubah" && r.sebelum && r.sesudah) {
    const beda = Object.keys(r.sesudah).filter(
      (k) => k !== "updated_at" && JSON.stringify(r.sebelum![k]) !== JSON.stringify(r.sesudah![k]),
    );
    return beda
      .map((k) => `${namaKolom(k)}: ${teksRiwayat(r.sebelum![k])} → ${teksRiwayat(r.sesudah![k])}`)
      .join("; ");
  }
  const b =
    r.aksi === "kelola_hapus"
      ? ((r.sebelum?.baris as Record<string, unknown> | undefined) ?? {})
      : (r.sesudah ?? {});
  const nama = b.name ?? b.order_no ?? b.name_snapshot ?? b.description ?? b.method ?? "";
  const turunan = (r.sebelum?.turunan as { baris: unknown[] }[] | undefined) ?? [];
  const n = turunan.reduce((a, t) => a + t.baris.length, 0);
  return `${String(nama)}${n ? ` (+${n} data turunan)` : ""}`;
}

function PanelRiwayat({ info }: { info: InfoTabel[] }) {
  const [data, setData] = useState<Riwayat[] | null>(null);
  const [galat, setGalat] = useState("");
  const [hal, setHal] = useState(0);
  const [pulih, setPulih] = useState<Riwayat | null>(null);
  const label = (t: string) => info.find((x) => x.nama === t)?.label ?? t;

  const muat = useCallback(() => {
    rpc<Riwayat[]>("kelola_riwayat", { p_offset: hal * PER_HALAMAN, p_limit: PER_HALAMAN })
      .then(setData)
      .catch((e: Error) => setGalat(e.message));
  }, [hal]);
  useEffect(muat, [muat]);

  const pulihkan = async () => {
    if (!pulih) return;
    try {
      await rpc("kelola_pulihkan", { p_audit: pulih.id });
      toast.success(
        pulih.aksi === "kelola_hapus" ? "Data dikembalikan" : "Nilai lama dikembalikan",
      );
      muat();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPulih(null);
    }
  };

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        {galat && <div className="text-sm text-destructive">{galat}</div>}
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Waktu</TableHead>
                <TableHead>Aksi</TableHead>
                <TableHead>Tabel</TableHead>
                <TableHead>Oleh</TableHead>
                <TableHead>Perubahan</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {!data && (
                <TableRow>
                  <TableCell colSpan={6}>
                    <Skeleton className="h-5" />
                  </TableCell>
                </TableRow>
              )}
              {data?.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                    Belum ada perubahan dari halaman ini.
                  </TableCell>
                </TableRow>
              )}
              {data?.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap">{formatWaktu(r.waktu)}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        r.aksi === "kelola_hapus"
                          ? "destructive"
                          : r.aksi === "kelola_pulihkan"
                            ? "outline"
                            : "secondary"
                      }
                    >
                      {LABEL_AKSI[r.aksi]}
                    </Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {r.label_tabel ?? label(r.tabel)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{r.oleh ?? "–"}</TableCell>
                  <TableCell className="max-w-md text-sm break-words">
                    {r.aksi === "kelola_pulihkan"
                      ? "Memulihkan perubahan sebelumnya"
                      : ringkasPerubahan(r)}
                  </TableCell>
                  <TableCell className="text-right">
                    {(r.aksi === "kelola_hapus" || r.aksi === "kelola_ubah") &&
                      (r.sudah_dipulihkan ? (
                        <span className="text-xs text-muted-foreground">sudah dipulihkan</span>
                      ) : (
                        <Button variant="outline" size="sm" onClick={() => setPulih(r)}>
                          <RotateCcw className="mr-1 size-3.5" /> Pulihkan
                        </Button>
                      ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            size="icon"
            disabled={hal === 0}
            onClick={() => setHal(hal - 1)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            disabled={(data?.length ?? 0) < PER_HALAMAN}
            onClick={() => setHal(hal + 1)}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </CardContent>
      <AlertDialog open={!!pulih} onOpenChange={(o) => !o && setPulih(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pulih?.aksi === "kelola_hapus"
                ? "Kembalikan data yang dihapus?"
                : "Kembalikan nilai lama?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pulih?.aksi === "kelola_hapus"
                ? "Data beserta data turunannya dimasukkan kembali seperti sebelum dihapus."
                : "Semua kolom baris ini dikembalikan ke nilai sebelum perubahan tersebut."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => void pulihkan()}>Pulihkan</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
