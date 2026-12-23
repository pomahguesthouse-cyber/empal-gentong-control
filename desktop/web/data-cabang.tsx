// Halaman "Data Cabang" untuk versi Windows (server cabang lokal).
// Saat EGC_DESKTOP=1, isi file ini dipakai menggantikan src/routes/cabang.tsx
// (lihat desktop/web/vite-desktop.ts). Versi web Lovable tetap memakai
// halaman "Manajemen cabang" yang asli.
import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Database, HardDriveDownload, Lock, Receipt, Server, Store } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/common/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useSesi } from "@/hooks/use-sesi";
import { supabase } from "@/integrations/supabase/client";
import { formatRupiah } from "@/lib/format";
import { ambilCabang, simpanCabang, type Branch as BranchCloud } from "@/services/master-service";
// Diarahkan ke desktop/web/logo-struk.tsx oleh vite-desktop.ts.
import { lebarLogoMm, LogoStruk } from "./logo-struk";

// Kolom logo hanya ada di server cabang (sql/010_logo_struk.sql).
type Branch = BranchCloud & { receipt_logo?: string | null };

export const Route = createFileRoute("/cabang")({
  head: () => ({
    meta: [
      { title: "Data Cabang — Marem Flow" },
      {
        name: "description",
        content: "Profil cabang, tarif PB1, service charge, struk, server, dan backup.",
      },
    ],
  }),
  component: HalamanDataCabang,
});

interface InfoBackup {
  file: string;
  size: number;
  created_at: string;
}

interface InfoServer {
  versi: string;
  branch_id: string;
  branch_code: string;
  hostname: string;
  port: number;
  alamat_lokal: string;
  alamat_lan: string[];
  database_ok: boolean;
  backup_folder: string | null;
  backup_terakhir: InfoBackup | null;
}

async function egcFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const r = await fetch(path, {
    ...init,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init?.headers ?? {}) },
  });
  const body = (await r.json().catch(() => ({}))) as { message?: string };
  if (!r.ok) throw new Error(body.message ?? `Permintaan gagal (${r.status})`);
  return body as T;
}

const formatWaktu = (iso: string) =>
  new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(new Date(iso)) + " WIB";

const formatUkuran = (b: number) =>
  b >= 1024 * 1024
    ? `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} MB`
    : `${Math.max(1, Math.round(b / 1024))} KB`;

function HalamanDataCabang() {
  const queryClient = useQueryClient();
  const { profil } = useSesi();
  const bolehUbah = profil?.role === "owner" || profil?.role === "manager";

  const info = useQuery({
    queryKey: ["egc-info"],
    queryFn: () => egcFetch<InfoServer>("/egc/info"),
    refetchInterval: 30_000,
  });
  const cabangQ = useQuery({ queryKey: ["cabang"], queryFn: ambilCabang });

  const cabang: Branch | undefined =
    cabangQ.data?.find((b) => b.id === info.data?.branch_id) ?? cabangQ.data?.[0];

  const [form, setForm] = useState<Partial<Branch>>({});
  useEffect(() => {
    if (cabang) setForm(cabang);
  }, [cabang]);

  const ubah = <K extends keyof Branch>(key: K, value: Branch[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const simpan = useMutation({
    mutationFn: () => {
      if (!cabang) throw new Error("Data cabang belum dimuat");
      if (!form.name?.trim()) throw new Error("Nama cabang wajib diisi");
      // Kode cabang dan status aktif tidak diubah dari sini.
      return simpanCabang({
        id: cabang.id,
        name: form.name.trim(),
        address: form.address ?? null,
        phone: form.phone ?? null,
        tax_rate: Number(form.tax_rate ?? 0),
        service_charge_rate: Number(form.service_charge_rate ?? 0),
        receipt_header: form.receipt_header ?? null,
        receipt_footer: form.receipt_footer ?? null,
        receipt_logo: form.receipt_logo ?? null,
      } as Partial<Branch>);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["cabang"] });
      queryClient.invalidateQueries({ queryKey: ["branches"] });
      toast.success("Data cabang tersimpan");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const backups = useQuery({
    queryKey: ["egc-backups"],
    queryFn: () => egcFetch<InfoBackup[]>("/egc/backups"),
    enabled: bolehUbah,
  });

  const backupSekarang = useMutation({
    mutationFn: () => egcFetch<{ file: string }>("/egc/backup", { method: "POST" }),
    onSuccess: (r) => {
      toast.success(`Backup selesai: ${r.file}`);
      queryClient.invalidateQueries({ queryKey: ["egc-backups"] });
      queryClient.invalidateQueries({ queryKey: ["egc-info"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const berubah =
    !!cabang &&
    (
      [
        "name",
        "address",
        "phone",
        "tax_rate",
        "service_charge_rate",
        "receipt_header",
        "receipt_footer",
        "receipt_logo",
      ] as const
    ).some((k) => (form[k] ?? "") !== (cabang[k] ?? ""));

  const salin = async (teks: string) => {
    try {
      await navigator.clipboard.writeText(teks);
      toast.success("Alamat disalin");
    } catch {
      toast.error("Tidak bisa menyalin otomatis");
    }
  };

  if (cabangQ.isLoading || info.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Data cabang" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!cabang) {
    return (
      <div className="space-y-6">
        <PageHeader title="Data cabang" />
        <Card>
          <CardContent className="p-6 text-sm text-muted-foreground">
            Data cabang tidak ditemukan. Pastikan akun Anda punya akses ke cabang ini.
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Data cabang"
        description="Profil cabang yang memakai server ini, tarif pajak, struk, dan backup data."
        actions={
          bolehUbah ? (
            <Button onClick={() => simpan.mutate()} disabled={!berubah || simpan.isPending}>
              {simpan.isPending ? "Menyimpan..." : "Simpan perubahan"}
            </Button>
          ) : null
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* 1. Profil cabang */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Store className="size-4" /> Profil cabang
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="kode">Kode cabang</Label>
                <div className="relative">
                  <Input id="kode" value={cabang.code} disabled className="pr-9 font-mono" />
                  <Lock className="absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
                </div>
                <p className="text-xs text-muted-foreground">
                  Dipakai di nomor struk dan nama file backup, jadi tidak bisa diubah.
                </p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="nama">Nama cabang</Label>
                <Input
                  id="nama"
                  value={form.name ?? ""}
                  disabled={!bolehUbah}
                  onChange={(e) => ubah("name", e.target.value)}
                />
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <Label htmlFor="alamat">Alamat</Label>
                <Input
                  id="alamat"
                  value={form.address ?? ""}
                  disabled={!bolehUbah}
                  onChange={(e) => ubah("address", e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="telepon">Telepon</Label>
                <Input
                  id="telepon"
                  value={form.phone ?? ""}
                  disabled={!bolehUbah}
                  onChange={(e) => ubah("phone", e.target.value)}
                />
              </div>
            </CardContent>
          </Card>

          {/* 2. Pajak & biaya */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Pajak &amp; biaya layanan</CardTitle>
              <CardDescription>
                PB1 adalah pajak daerah; tarifnya mengikuti Perda kabupaten/kota tempat cabang
                berada.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="pb1">Tarif PB1 (%)</Label>
                <Input
                  id="pb1"
                  type="number"
                  min={0}
                  max={100}
                  value={form.tax_rate ?? 0}
                  disabled={!bolehUbah}
                  onChange={(e) =>
                    ubah("tax_rate", Math.min(100, Math.max(0, Number(e.target.value) || 0)))
                  }
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="service">Service charge (%)</Label>
                <Input
                  id="service"
                  type="number"
                  min={0}
                  max={100}
                  value={form.service_charge_rate ?? 0}
                  disabled={!bolehUbah}
                  onChange={(e) =>
                    ubah(
                      "service_charge_rate",
                      Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                    )
                  }
                />
              </div>
            </CardContent>
          </Card>

          {/* 3. Struk */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Receipt className="size-4" /> Struk
              </CardTitle>
              <CardDescription>
                Baris pertama dicetak tebal sebagai nama restoran. Alamat dan telepon ikut dicetak
                di bawahnya.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-6 md:grid-cols-2">
              <div className="space-y-4">
                <LogoStruk
                  value={form.receipt_logo ?? null}
                  disabled={!bolehUbah}
                  onChange={(v) => ubah("receipt_logo", v)}
                />
                <div className="grid gap-1.5">
                  <Label htmlFor="header">Nama restoran (bagian atas struk)</Label>
                  <Textarea
                    id="header"
                    rows={4}
                    value={form.receipt_header ?? ""}
                    placeholder={"NAMA RESTORAN"}
                    disabled={!bolehUbah}
                    onChange={(e) => ubah("receipt_header", e.target.value)}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="footer">Footer struk</Label>
                  <Textarea
                    id="footer"
                    rows={3}
                    value={form.receipt_footer ?? ""}
                    placeholder="Terima kasih atas kunjungan Anda"
                    disabled={!bolehUbah}
                    onChange={(e) => ubah("receipt_footer", e.target.value)}
                  />
                </div>
              </div>
              <PratinjauStruk form={form} kode={cabang.code} />
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          {/* 4. Info server */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Server className="size-4" /> Server
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              {info.error ? (
                <p className="text-destructive">{(info.error as Error).message}</p>
              ) : info.data ? (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Database</span>
                    <Badge variant={info.data.database_ok ? "default" : "destructive"}>
                      <Database className="size-3" />
                      {info.data.database_ok ? "Berjalan" : "Bermasalah"}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Versi aplikasi</span>
                    <span className="font-mono">{info.data.versi}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Nama PC</span>
                    <span className="font-mono">{info.data.hostname}</span>
                  </div>
                  <div className="space-y-2">
                    <p className="text-muted-foreground">Buka dari HP/tablet di WiFi cabang:</p>
                    {info.data.alamat_lan.length ? (
                      info.data.alamat_lan.map((a) => (
                        <div
                          key={a}
                          className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"
                        >
                          <span className="truncate font-mono text-xs">{a}</span>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            onClick={() => salin(a)}
                          >
                            <Copy className="size-3.5" />
                          </Button>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        PC ini belum tersambung ke jaringan.
                      </p>
                    )}
                    {info.data.alamat_lan.length > 0 && (
                      <>
                        <p className="pt-1 text-muted-foreground">Aplikasi waiter (pemesanan):</p>
                        {info.data.alamat_lan
                          .map((a) => `${a}/waiter`)
                          .map((a) => (
                            <div
                              key={a}
                              className="flex items-center justify-between gap-2 rounded-md border px-3 py-2"
                            >
                              <span className="truncate font-mono text-xs">{a}</span>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="size-7"
                                onClick={() => salin(a)}
                              >
                                <Copy className="size-3.5" />
                              </Button>
                            </div>
                          ))}
                      </>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Bila tidak bisa dibuka dari perangkat lain, pastikan opsi akses jaringan
                      dicentang saat instalasi.
                    </p>
                  </div>
                </>
              ) : null}
            </CardContent>
          </Card>

          {/* 5. Backup */}
          {bolehUbah ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <HardDriveDownload className="size-4" /> Backup data
                </CardTitle>
                <CardDescription>
                  Otomatis setiap hari pukul 23.30. 30 backup terakhir disimpan.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-muted-foreground">Backup terakhir</p>
                    <p className="font-medium">
                      {info.data?.backup_terakhir
                        ? formatWaktu(info.data.backup_terakhir.created_at)
                        : "Belum ada"}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => backupSekarang.mutate()}
                    disabled={backupSekarang.isPending}
                  >
                    {backupSekarang.isPending ? "Memproses..." : "Backup sekarang"}
                  </Button>
                </div>
                {info.data?.backup_folder ? (
                  <p className="text-xs break-all text-muted-foreground">
                    Lokasi file: <span className="font-mono">{info.data.backup_folder}</span>
                  </p>
                ) : null}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>

      {bolehUbah ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Daftar file backup</CardTitle>
            <CardDescription>
              Salin file ke flashdisk atau Google Drive secara berkala supaya data aman bila PC
              rusak.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {backups.isLoading ? (
              <div className="p-4">
                <Skeleton className="h-24 w-full" />
              </div>
            ) : !backups.data?.length ? (
              <p className="p-6 text-sm text-muted-foreground">Belum ada file backup.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nama file</TableHead>
                    <TableHead>Waktu</TableHead>
                    <TableHead className="text-right">Ukuran</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {backups.data.slice(0, 10).map((b) => (
                    <TableRow key={b.file}>
                      <TableCell className="font-mono text-xs">{b.file}</TableCell>
                      <TableCell>{formatWaktu(b.created_at)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatUkuran(b.size)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

const CONTOH_ITEM = [
  { nama: "Ayam Goreng", qty: 2, harga: 35000 },
  { nama: "Nasi Putih", qty: 2, harga: 6000 },
  { nama: "Es Teh Manis", qty: 2, harga: 6000 },
];

function PratinjauStruk({ form, kode }: { form: Partial<Branch>; kode: string }) {
  const subtotal = CONTOH_ITEM.reduce((s, i) => s + i.qty * i.harga, 0);
  const service = Math.round((subtotal * Number(form.service_charge_rate ?? 0)) / 100);
  const pb1 = Math.round(((subtotal + service) * Number(form.tax_rate ?? 0)) / 100);
  const total = subtotal + service + pb1;
  const baris = (kiri: string, kanan: string) => (
    <div className="flex justify-between gap-2">
      <span>{kiri}</span>
      <span>{kanan}</span>
    </div>
  );

  return (
    <div className="space-y-1.5">
      <Label>Pratinjau (contoh)</Label>
      <div className="mx-auto w-full max-w-[280px] rounded-md border bg-white p-4 font-mono text-[11px] leading-relaxed text-neutral-900 shadow-sm">
        {form.receipt_logo ? (
          <img
            src={form.receipt_logo}
            alt="Logo di struk"
            className="mx-auto mb-1"
            style={{ width: `${lebarLogoMm(form.receipt_logo)}mm`, maxWidth: "100%" }}
          />
        ) : null}
        <div className="text-center whitespace-pre-line first-line:font-bold">
          {form.receipt_header?.trim() || form.name}
        </div>
        {form.receipt_header?.trim() && form.name ? (
          <div className="text-center">{form.name}</div>
        ) : null}
        {form.address ? <div className="text-center">{form.address}</div> : null}
        {form.phone ? <div className="text-center">Telp {form.phone}</div> : null}
        <div className="my-2 border-t border-dashed border-neutral-400" />
        {baris(`No: ${kode}-000123`, "Meja 5")}
        <div className="my-2 border-t border-dashed border-neutral-400" />
        {CONTOH_ITEM.map((i) => (
          <div key={i.nama}>
            <div>{i.nama}</div>
            {baris(
              `  ${i.qty} x ${formatRupiah(i.harga).replace("Rp ", "")}`,
              formatRupiah(i.qty * i.harga).replace("Rp ", ""),
            )}
          </div>
        ))}
        <div className="my-2 border-t border-dashed border-neutral-400" />
        {baris("Subtotal", formatRupiah(subtotal).replace("Rp ", ""))}
        {Number(form.service_charge_rate ?? 0) > 0
          ? baris(`Service ${form.service_charge_rate}%`, formatRupiah(service).replace("Rp ", ""))
          : null}
        {baris(`PB1 ${form.tax_rate ?? 0}%`, formatRupiah(pb1).replace("Rp ", ""))}
        <div className="font-bold">{baris("TOTAL", formatRupiah(total))}</div>
        <div className="my-2 border-t border-dashed border-neutral-400" />
        <div className="text-center whitespace-pre-line">
          {form.receipt_footer?.trim() || "Terima kasih atas kunjungan Anda"}
        </div>
      </div>
      <p className="text-center text-xs text-muted-foreground">
        Hitungan hanya contoh; urutan PB1 dan service mengikuti aplikasi kasir.
      </p>
    </div>
  );
}
