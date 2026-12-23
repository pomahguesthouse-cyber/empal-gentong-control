// Versi Windows dari halaman "User & hak akses" (menggantikan src/routes/pengguna.tsx
// lewat desktop/web/vite-desktop.ts). Bedanya: username & password login diatur di
// sini (fungsi database egc_atur_login, sql/008_akun_login.sql), jadi tidak perlu
// lagi "egc-server akun" di Command Prompt.
import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/common/page-header";
import { EmptyState, TableSkeleton } from "@/components/dashboard/dashboard-shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { LABEL_PERAN } from "@/lib/format";
import {
  ambilAksesCabang,
  ambilCabang,
  ambilPengguna,
  type AppUser,
} from "@/services/master-service";

export const Route = createFileRoute("/pengguna")({
  head: () => ({
    meta: [
      { title: "User & Hak Akses — Marem Flow" },
      { name: "description", content: "Kelola pengguna, peran, dan cabang yang boleh diakses." },
    ],
  }),
  component: HalamanPengguna,
});

const PERAN = ["owner", "manager", "kasir", "waiter", "dapur", "akunting"];

const kosong: Partial<AppUser> = { name: "", phone: "", email: "", role: "kasir", is_active: true };

type Pengguna = AppUser & { auth_user_id?: string | null };

/** Username dari email login internal (username@maremflow.local). */
const usernameDari = (email: string | null | undefined): string => {
  const m = /^([^@]+)@(maremflow|empalgentong)\.local$/i.exec((email ?? "").trim());
  return m ? (m[1] ?? "").toLowerCase() : "";
};

const POLA_USERNAME = /^[a-z0-9._-]{2,30}$/;

async function simpanDenganLogin(
  form: Partial<AppUser>,
  cabangIds: string[],
  username: string,
  password: string,
  perluLogin: boolean,
): Promise<void> {
  const data = {
    name: form.name?.trim() ?? "",
    phone: form.phone?.trim() || null,
    role: form.role ?? "kasir",
    is_active: form.is_active ?? true,
  };
  let userId = form.id;
  if (userId) {
    const { error } = await supabase.from("users").update(data).eq("id", userId);
    if (error) throw new Error(error.message);
  } else {
    const { data: baru, error } = await supabase
      .from("users")
      .insert(data as never)
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    userId = (baru as { id: string }).id;
  }
  if (perluLogin) {
    const { error } = await supabase.rpc(
      "egc_atur_login" as never,
      {
        p_user_id: userId,
        p_username: username,
        p_password: password || null,
      } as never,
    );
    if (error) throw new Error(error.message);
  }
  await supabase
    .from("user_branches")
    .delete()
    .eq("user_id", userId as string);
  if (cabangIds.length > 0) {
    const { error } = await supabase
      .from("user_branches")
      .insert(cabangIds.map((b) => ({ user_id: userId!, branch_id: b })));
    if (error) throw new Error(error.message);
  }
}

function HalamanPengguna() {
  const queryClient = useQueryClient();
  const [terbuka, setTerbuka] = useState(false);
  const [form, setForm] = useState<Partial<Pengguna>>(kosong);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [cabangDipilih, setCabangDipilih] = useState<string[]>([]);
  const [filterPeran, setFilterPeran] = useState("semua");

  const { data: pengguna = [], isLoading } = useQuery({
    queryKey: ["pengguna"],
    queryFn: ambilPengguna as () => Promise<Pengguna[]>,
  });
  const { data: cabang = [] } = useQuery({ queryKey: ["cabang"], queryFn: ambilCabang });
  const { data: akses = [] } = useQuery({ queryKey: ["akses-cabang"], queryFn: ambilAksesCabang });

  const namaCabang = useMemo(() => new Map(cabang.map((c) => [c.id, c.name])), [cabang]);

  const aksesPerUser = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const a of akses) m.set(a.user_id, [...(m.get(a.user_id) ?? []), a.branch_id]);
    return m;
  }, [akses]);

  const terfilter = useMemo(
    () => (filterPeran === "semua" ? pengguna : pengguna.filter((u) => u.role === filterPeran)),
    [pengguna, filterPeran],
  );

  const simpan = useMutation({
    mutationFn: () => {
      const u = username.trim().toLowerCase();
      const perluLogin =
        !form.id || !form.auth_user_id || u !== usernameDari(form.email) || password !== "";
      return simpanDenganLogin(form, cabangDipilih, u, password, perluLogin);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pengguna"] });
      queryClient.invalidateQueries({ queryKey: ["akses-cabang"] });
      toast.success("Pengguna tersimpan");
      setTerbuka(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const bukaBaru = () => {
    setForm(kosong);
    setUsername("");
    setPassword("");
    setPassword2("");
    setCabangDipilih(cabang.length === 1 && cabang[0] ? [cabang[0].id] : []);
    setTerbuka(true);
  };

  const bukaEdit = (u: Pengguna) => {
    setForm(u);
    setUsername(usernameDari(u.email));
    setPassword("");
    setPassword2("");
    setCabangDipilih(aksesPerUser.get(u.id) ?? []);
    setTerbuka(true);
  };

  const kirim = () => {
    if (!form.name?.trim()) {
      toast.error("Nama wajib diisi");
      return;
    }
    const u = username.trim().toLowerCase();
    if (!POLA_USERNAME.test(u)) {
      toast.error(
        "Username 2-30 karakter: huruf kecil, angka, titik, minus atau garis bawah, tanpa spasi",
      );
      return;
    }
    if (pengguna.some((p) => p.id !== form.id && usernameDari(p.email) === u)) {
      toast.error(`Username "${u}" sudah dipakai pengguna lain`);
      return;
    }
    const wajibPassword = !form.id || !form.auth_user_id;
    if (wajibPassword && !password) {
      toast.error("Isi password supaya pengguna ini bisa login");
      return;
    }
    if (password && password.length < 6) {
      toast.error("Password minimal 6 karakter");
      return;
    }
    if (password !== password2) {
      toast.error("Ulangi password tidak sama");
      return;
    }
    if (cabangDipilih.length === 0) {
      toast.error("Pilih minimal satu cabang");
      return;
    }
    simpan.mutate();
  };

  const toggleCabang = (id: string, on: boolean) =>
    setCabangDipilih((prev) => (on ? [...prev, id] : prev.filter((x) => x !== id)));

  return (
    <div className="space-y-6">
      <PageHeader
        title="User & hak akses"
        description="Siapa yang boleh masuk, dengan peran apa, dan ke cabang mana saja."
        actions={
          <Button onClick={bukaBaru}>
            <Plus className="size-4" />
            Tambah pengguna
          </Button>
        }
      />

      <div className="grid gap-3 sm:flex sm:flex-wrap sm:items-end">
        <div className="grid gap-1">
          <Label className="text-xs text-muted-foreground">Saring peran</Label>
          <Select value={filterPeran} onValueChange={setFilterPeran}>
            <SelectTrigger className="w-full bg-card sm:w-[200px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="semua">Semua peran</SelectItem>
              {PERAN.map((p) => (
                <SelectItem key={p} value={p}>
                  {LABEL_PERAN[p] ?? p}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-4">
              <TableSkeleton />
            </div>
          ) : terfilter.length === 0 ? (
            <div className="p-4">
              <EmptyState>Tidak ada pengguna dengan peran ini.</EmptyState>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nama</TableHead>
                  <TableHead>Peran</TableHead>
                  <TableHead>Telepon</TableHead>
                  <TableHead>Username</TableHead>
                  <TableHead>Akses cabang</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {terfilter.map((u) => {
                  const ids = aksesPerUser.get(u.id) ?? [];
                  return (
                    <TableRow key={u.id}>
                      <TableCell className="font-medium">{u.name}</TableCell>
                      <TableCell>
                        <Badge variant="secondary">{LABEL_PERAN[u.role] ?? u.role}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{u.phone ?? "-"}</TableCell>
                      <TableCell>
                        {u.auth_user_id && usernameDari(u.email) ? (
                          <span className="font-mono text-sm">{usernameDari(u.email)}</span>
                        ) : (
                          <Badge variant="destructive" className="text-xs">
                            Belum bisa login
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        {ids.length === 0 ? (
                          <span className="text-xs text-muted-foreground">Belum ada</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {ids.map((id) => (
                              <Badge key={id} variant="outline" className="text-xs">
                                {namaCabang.get(id) ?? id}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={u.is_active ? "default" : "secondary"}>
                          {u.is_active ? "Aktif" : "Nonaktif"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button variant="outline" size="sm" onClick={() => bukaEdit(u)}>
                          Edit
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={terbuka} onOpenChange={setTerbuka}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{form.id ? "Edit pengguna" : "Tambah pengguna"}</DialogTitle>
            <DialogDescription>
              Peran menentukan menu apa saja yang bisa dibuka. Login cukup dengan username dan
              password ini (di aplikasi, kasir, maupun aplikasi waiter di HP).
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="nama">Nama</Label>
              <Input
                id="nama"
                value={form.name ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="telepon">Telepon</Label>
                <Input
                  id="telepon"
                  value={form.phone ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="username">Username login</Label>
                <Input
                  id="username"
                  autoComplete="off"
                  autoCapitalize="none"
                  placeholder="mis. kasir1"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/\s/g, "").toLowerCase())}
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="password">
                  {form.id && form.auth_user_id ? "Password baru" : "Password"}
                </Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    form.id && form.auth_user_id
                      ? "Kosongkan bila tidak diganti"
                      : "Minimal 6 karakter"
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="password2">Ulangi password</Label>
                <Input
                  id="password2"
                  type="password"
                  autoComplete="new-password"
                  value={password2}
                  onChange={(e) => setPassword2(e.target.value)}
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label>Peran</Label>
              <Select
                value={form.role ?? "kasir"}
                onValueChange={(v) => setForm((f) => ({ ...f, role: v }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PERAN.map((p) => (
                    <SelectItem key={p} value={p}>
                      {LABEL_PERAN[p] ?? p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Cabang yang bisa diakses</Label>
              <div className="grid gap-2 rounded-md border border-border p-3">
                {cabang.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={cabangDipilih.includes(c.id)}
                      onCheckedChange={(v) => toggleCabang(c.id, v === true)}
                    />
                    <span>
                      {c.name} <span className="text-xs text-muted-foreground">({c.code})</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Switch
                id="aktif"
                checked={form.is_active ?? true}
                onCheckedChange={(v) => setForm((f) => ({ ...f, is_active: v }))}
              />
              <Label htmlFor="aktif">Pengguna aktif</Label>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setTerbuka(false)}>
              Batal
            </Button>
            <Button onClick={kirim} disabled={simpan.isPending}>
              {simpan.isPending ? "Menyimpan..." : "Simpan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
