// Aplikasi waiter MAREM FLOW (HP/tablet).
// Disajikan egc-server di /waiter/, memakai login dan API data server cabang
// yang sama (/auth/v1, /rest/v1). Tanpa build: JavaScript biasa.
(() => {
  "use strict";

  // Versi aplikasi (dari server cabang) ditampilkan di bawah logo MAREM FLOW.
  let VERSI = "";
  fetch("/egc/health")
    .then((r) => r.json())
    .then((j) => {
      VERSI = j.versi || "";
      document.querySelectorAll("[data-versi]").forEach((e) => {
        e.textContent = VERSI ? "Versi " + VERSI : "";
      });
    })
    .catch(() => {});
  const vLogo = () =>
    `<img class="logo-marem" src="/waiter/logo.png" alt="MAREM FLOW" />
      <div class="versi" data-versi>${VERSI ? "Versi " + VERSI : ""}</div>`;

  const KUNCI = "egc-local";
  const SIMPAN = "egc-waiter-sesi";
  const PERAN_BOLEH = ["waiter", "kasir", "manager", "owner"];

  const $app = document.getElementById("app");
  const $sheet = document.getElementById("sheet");
  const $toast = document.getElementById("toast");

  // ---------- Status aplikasi ----------
  const S = {
    sesi: muatSesi(), // { access_token, refresh_token, expires_at, user }
    peran: null,
    namaUser: "",
    cabang: null, // { id, nama }
    meja: [],
    kategori: [],
    menu: [], // menu_items + varian + grup modifier, sudah difilter cabang
    terbuka: [], // pesanan open hari ini
    layar: "login", // login | pesan | menu | keranjang | sukses | terbuka
    pesan: baruPesanan(),
    filterKat: "semua",
    cari: "",
    hasil: null,
    sibuk: false,
    galat: "",
    loginU: localStorage.getItem("egc-waiter-user") || "",
  };

  function baruPesanan() {
    return { jenis: "dine_in", mejaId: null, nama: "", tamu: 1, keranjang: [] };
  }

  // ---------- Utilitas ----------
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const rp = (n) => "Rp " + Math.round(Number(n) || 0).toLocaleString("id-ID");
  const jam = (t) =>
    new Date(t).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  const urutAlami = (a, b) => a.localeCompare(b, "id", { numeric: true, sensitivity: "base" });

  let toastTimer;
  function toast(pesan) {
    $toast.textContent = pesan;
    $toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($toast.hidden = true), 2600);
  }

  function muatSesi() {
    try {
      return JSON.parse(localStorage.getItem(SIMPAN) || "null");
    } catch {
      return null;
    }
  }
  function simpanSesi(s) {
    S.sesi = s;
    if (s) localStorage.setItem(SIMPAN, JSON.stringify(s));
    else localStorage.removeItem(SIMPAN);
  }

  // ---------- API ----------
  class GalatApi extends Error {
    constructor(pesan, status) {
      super(pesan);
      this.status = status;
    }
  }

  async function token(params, body) {
    const r = await fetch("/auth/v1/token?" + new URLSearchParams(params), {
      method: "POST",
      headers: { "content-type": "application/json", apikey: KUNCI },
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new GalatApi(j.msg || j.error_description || "Gagal masuk", r.status);
    return j;
  }

  async function tokenSah() {
    const s = S.sesi;
    if (!s) throw new GalatApi("Silakan masuk dulu", 401);
    if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
    try {
      simpanSesi(await token({ grant_type: "refresh_token" }, { refresh_token: s.refresh_token }));
      return S.sesi.access_token;
    } catch (e) {
      keluar("Sesi berakhir. Silakan masuk lagi.");
      throw e;
    }
  }

  async function api(path, opsi = {}) {
    const t = await tokenSah();
    const r = await fetch(path, {
      ...opsi,
      headers: {
        apikey: KUNCI,
        authorization: "Bearer " + t,
        "content-type": "application/json",
        ...(opsi.headers || {}),
      },
    });
    const teks = await r.text();
    let j = null;
    try {
      j = teks ? JSON.parse(teks) : null;
    } catch {
      j = teks;
    }
    if (r.status === 401) {
      keluar("Sesi berakhir. Silakan masuk lagi.");
      throw new GalatApi("Sesi berakhir", 401);
    }
    if (!r.ok) {
      const pesan = (j && (j.message || j.msg)) || "Server menolak permintaan (" + r.status + ")";
      throw new GalatApi(pesan, r.status);
    }
    return j;
  }
  const rest = (q) => api("/rest/v1/" + q);

  // ---------- Muat data ----------
  async function muatAwal() {
    const [peran, info, sehat, saya] = await Promise.all([
      api("/rest/v1/rpc/app_role", { method: "POST", body: "{}" }),
      api("/egc/info"),
      fetch("/egc/health")
        .then((r) => r.json())
        .catch(() => ({})),
      rest("users?select=name&limit=1&auth_user_id=eq." + encodeURIComponent(S.sesi.user.id)),
    ]);
    if (!PERAN_BOLEH.includes(peran)) {
      keluar("Akun ini (" + (peran || "tanpa peran") + ") tidak boleh memakai aplikasi waiter.");
      return false;
    }
    S.peran = peran;
    S.namaUser = (saya && saya[0] && saya[0].name) || S.sesi.user.email;
    S.cabang = { id: info.branch_id, nama: sehat.nama || info.branch_code || "Cabang" };
    await Promise.all([muatMenu(), muatMejaDanTerbuka()]);
    return true;
  }

  async function muatMenu() {
    const b = encodeURIComponent(S.cabang.id);
    const [kat, items, bm] = await Promise.all([
      rest("categories?select=id,name,sort_order&is_active=eq.true&order=sort_order,name"),
      rest(
        "menu_items?select=id,name,description,base_price,category_id,sort_order," +
          "menu_variants(id,name,price_delta,is_default)," +
          "item_modifiers(modifier_groups(id,name,min_select,max_select,is_required,modifiers(id,name,price_delta)))" +
          "&is_active=eq.true&order=sort_order,name",
      ),
      rest("branch_menu?select=menu_item_id,price_override,is_available&branch_id=eq." + b),
    ]);
    const atur = new Map(bm.map((x) => [x.menu_item_id, x]));
    S.kategori = kat;
    S.menu = items
      .filter((m) => (atur.get(m.id)?.is_available ?? true) !== false)
      .map((m) => {
        const o = atur.get(m.id);
        const grup = (m.item_modifiers || [])
          .map((im) => im.modifier_groups)
          .filter((g) => g && g.modifiers && g.modifiers.length)
          .sort((a, b) => urutAlami(a.name, b.name));
        return {
          id: m.id,
          nama: m.name,
          desk: m.description,
          kat: m.category_id,
          harga: o && o.price_override != null ? Number(o.price_override) : Number(m.base_price),
          varian: (m.menu_variants || []).slice().sort((a, b) => a.price_delta - b.price_delta),
          grup,
        };
      });
  }

  async function muatMejaDanTerbuka() {
    const b = encodeURIComponent(S.cabang.id);
    const awalHari = new Date();
    awalHari.setHours(0, 0, 0, 0);
    const [meja, terbuka] = await Promise.all([
      rest("tables?select=id,name,capacity,area&branch_id=eq." + b),
      rest(
        "orders?select=id,order_no,table_id,order_type,customer_name,guest_count,grand_total,created_at," +
          "order_items(id,name_snapshot,qty,notes)" +
          "&branch_id=eq." +
          b +
          "&status=eq.open&voided_at=is.null" +
          "&created_at=gte." +
          encodeURIComponent(awalHari.toISOString()) +
          "&order=created_at.desc",
      ),
    ]);
    S.meja = meja.sort((a, b) => urutAlami(a.name, b.name));
    S.terbuka = terbuka;
  }

  // Pesanan meja yang masih terbuka (dari hari mana pun, sesuai aturan database).
  const terbukaDiMeja = (mejaId) => S.terbuka.find((o) => o.table_id === mejaId) || null;
  const namaMeja = (id) => S.meja.find((m) => m.id === id)?.name || "-";

  // ---------- Masuk / keluar ----------
  async function masuk(username, password) {
    S.loginU = username;
    localStorage.setItem("egc-waiter-user", username.trim());
    S.sibuk = true;
    S.galat = "";
    render();
    try {
      const u = username.trim().toLowerCase();
      const email = u.includes("@") ? u : u + "@maremflow.local";
      simpanSesi(await token({ grant_type: "password" }, { email, password }));
      if (await muatAwal()) {
        S.layar = "pesan";
      }
    } catch (e) {
      simpanSesi(null);
      S.galat =
        e.status === 400
          ? "Username atau password salah."
          : e.message || "Tidak bisa terhubung ke server cabang.";
    } finally {
      S.sibuk = false;
      render();
    }
  }

  function keluar(pesan) {
    simpanSesi(null);
    S.peran = null;
    S.pesan = baruPesanan();
    S.layar = "login";
    S.galat = pesan || "";
    tutupSheet();
    render();
  }

  // ---------- Keranjang ----------
  function hargaBaris(b) {
    const m = S.menu.find((x) => x.id === b.menuId);
    if (!m) return 0;
    let h = m.harga;
    const v = m.varian.find((x) => x.id === b.varianId);
    if (v) h += Number(v.price_delta);
    for (const g of m.grup)
      for (const md of g.modifiers) if (b.modIds.includes(md.id)) h += Number(md.price_delta);
    return h;
  }
  function keteranganBaris(b) {
    const m = S.menu.find((x) => x.id === b.menuId);
    if (!m) return "";
    const bag = [];
    const v = m.varian.find((x) => x.id === b.varianId);
    if (v) bag.push(v.name);
    for (const g of m.grup)
      for (const md of g.modifiers) if (b.modIds.includes(md.id)) bag.push(md.name);
    return bag.join(", ");
  }
  const kunciBaris = (b) =>
    [b.menuId, b.varianId || "", b.modIds.slice().sort().join("+"), b.catatan].join("|");

  function tambahKeKeranjang(baris) {
    const k = kunciBaris(baris);
    const ada = S.pesan.keranjang.find((x) => kunciBaris(x) === k);
    if (ada) ada.qty += baris.qty;
    else S.pesan.keranjang.push(baris);
  }
  const jumlahMenu = (menuId) =>
    S.pesan.keranjang.filter((b) => b.menuId === menuId).reduce((a, b) => a + b.qty, 0);
  const totalItem = () => S.pesan.keranjang.reduce((a, b) => a + b.qty, 0);
  const totalHarga = () => S.pesan.keranjang.reduce((a, b) => a + hargaBaris(b) * b.qty, 0);

  // ---------- Kirim ----------
  async function kirim() {
    if (S.sibuk) return;
    const p = S.pesan;
    S.sibuk = true;
    render();
    try {
      const hasil = await api("/rest/v1/rpc/waiter_kirim_pesanan", {
        method: "POST",
        body: JSON.stringify({
          p_pesanan: {
            branch_id: S.cabang.id,
            order_type: p.jenis,
            table_id: p.jenis === "dine_in" ? p.mejaId : null,
            customer_name: p.nama.trim(),
            guest_count: p.tamu,
            items: p.keranjang.map((b) => ({
              menu_item_id: b.menuId,
              variant_id: b.varianId,
              qty: b.qty,
              modifier_ids: b.modIds,
              notes: b.catatan || null,
            })),
          },
        }),
      });
      S.hasil = {
        ...hasil,
        meja: p.jenis === "dine_in" ? namaMeja(p.mejaId) : "Bungkus",
        nama: p.nama.trim(),
      };
      S.pesan = baruPesanan();
      S.layar = "sukses";
      muatMejaDanTerbuka().then(render, () => {});
    } catch (e) {
      if (e.status !== 401) toast(e.message || "Gagal mengirim pesanan. Coba lagi.");
    } finally {
      S.sibuk = false;
      render();
    }
  }

  // ---------- Tampilan ----------
  function atas(judul, sub, tombol) {
    return `<header class="atas">
      <h1>${esc(judul)}${sub ? `<small>${esc(sub)}</small>` : ""}</h1>
      ${tombol || ""}
    </header>`;
  }

  function tab() {
    const n = S.terbuka.length;
    return `<nav class="tab">
      <button data-aksi="ke" data-layar="pesan" class="${S.layar !== "terbuka" ? "aktif" : ""}">Pesanan baru</button>
      <button data-aksi="ke" data-layar="terbuka" class="${S.layar === "terbuka" ? "aktif" : ""}">Meja terbuka${n ? ` (${n})` : ""}</button>
    </nav>`;
  }

  function vLogin() {
    return `<div class="login">
      ${vLogo()}
      <h1>Waiter</h1>
      <p>Masuk dengan akun waiter</p>
      <form data-form="login">
        <input class="input" name="u" value="${esc(S.loginU)}" placeholder="Username" autocomplete="username" autocapitalize="none" required />
        <input class="input" name="p" type="password" placeholder="Password" autocomplete="current-password" required />
        ${S.galat ? `<div class="galat">${esc(S.galat)}</div>` : ""}
        <button class="btn" ${S.sibuk ? "disabled" : ""}>${S.sibuk ? "Masuk…" : "Masuk"}</button>
      </form>
    </div>`;
  }

  function vPesan() {
    const p = S.pesan;
    const buka = p.jenis === "dine_in" && p.mejaId ? terbukaDiMeja(p.mejaId) : null;
    const siap = p.nama.trim() && (p.jenis === "takeaway" || p.mejaId);
    const meja = S.meja.length
      ? `<div class="meja">${S.meja
          .map((m) => {
            const o = terbukaDiMeja(m.id);
            return `<button class="opsi ${p.mejaId === m.id ? "aktif" : ""} ${o ? "terisi" : ""}" data-aksi="meja" data-id="${esc(m.id)}">
              ${esc(m.name)}<small>${o ? esc(o.customer_name || "terisi") : esc(m.area || m.capacity + " kursi")}</small>
            </button>`;
          })
          .join("")}</div>`
      : `<div class="info">Belum ada meja di cabang ini. Minta owner/manager menambahkan meja.</div>`;
    return `<div class="hal">
      ${atas(S.cabang.nama, S.namaUser, `<button data-aksi="segarkan">↻</button><button data-aksi="keluar">Keluar</button>`)}
      ${tab()}
      <main class="isi">
        <div class="label">Jenis pesanan</div>
        <div class="pilih2">
          <button class="opsi ${p.jenis === "dine_in" ? "aktif" : ""}" data-aksi="jenis" data-v="dine_in">Makan di tempat</button>
          <button class="opsi ${p.jenis === "takeaway" ? "aktif" : ""}" data-aksi="jenis" data-v="takeaway">Bungkus</button>
        </div>
        ${p.jenis === "dine_in" ? `<div class="label">Nomor meja</div>${meja}` : ""}
        ${
          buka
            ? `<div class="info">Meja ini masih punya pesanan terbuka <b>${esc(buka.order_no)}</b> a.n. <b>${esc(buka.customer_name || "-")}</b>. Menu yang dikirim akan <b>ditambahkan</b> ke pesanan itu dengan catatan TAMBAHAN.</div>`
            : ""
        }
        <div class="label">Atas nama</div>
        <input class="input" data-input="nama" value="${esc(p.nama)}" placeholder="Nama tamu" autocomplete="off" enterkeyhint="done" />
        <div class="label">Jumlah tamu</div>
        <div class="stepper">
          <button data-aksi="tamu" data-d="-1">−</button><span>${p.tamu}</span><button data-aksi="tamu" data-d="1">+</button>
        </div>
      </main>
      <div class="bawah"><button class="btn" data-aksi="ke" data-layar="menu" ${siap ? "" : "disabled"}>
        Pilih menu${totalItem() ? `<span class="kanan">${totalItem()} item</span>` : ""}
      </button></div>
    </div>`;
  }

  function judulPesanan() {
    const p = S.pesan;
    return (p.jenis === "dine_in" ? namaMeja(p.mejaId) : "Bungkus") + " · " + p.nama.trim();
  }

  function vMenu() {
    const q = S.cari.trim().toLowerCase();
    const daftar = S.menu.filter(
      (m) =>
        (S.filterKat === "semua" || m.kat === S.filterKat) &&
        (!q || m.nama.toLowerCase().includes(q)),
    );
    const katDipakai = S.kategori.filter((k) => S.menu.some((m) => m.kat === k.id));
    const n = totalItem();
    return `<div class="hal">
      ${atas(judulPesanan(), "Pilih menu", `<button data-aksi="ke" data-layar="pesan">Ubah</button>`)}
      <main class="isi">
        <input class="input" data-input="cari" value="${esc(S.cari)}" placeholder="Cari menu…" type="search" autocomplete="off" />
        <div class="chips" style="margin-top:10px">
          <button class="chip ${S.filterKat === "semua" ? "aktif" : ""}" data-aksi="kat" data-id="semua">Semua</button>
          ${katDipakai
            .map(
              (k) =>
                `<button class="chip ${S.filterKat === k.id ? "aktif" : ""}" data-aksi="kat" data-id="${esc(k.id)}">${esc(k.name)}</button>`,
            )
            .join("")}
        </div>
        <div class="menu">
          ${
            daftar.length
              ? daftar
                  .map((m) => {
                    const j = jumlahMenu(m.id);
                    const ops = m.varian.length || m.grup.length;
                    return `<button class="item" data-aksi="item" data-id="${esc(m.id)}">
                      <span class="nama"><b>${esc(m.nama)}</b>${ops ? `<small>ada pilihan</small>` : m.desk ? `<small>${esc(m.desk)}</small>` : ""}</span>
                      <span class="harga">${rp(m.harga)}</span>
                      ${j ? `<span class="jml">${j}</span>` : ""}
                    </button>`;
                  })
                  .join("")
              : `<div class="kosong">${S.menu.length ? "Menu tidak ditemukan." : "Belum ada menu aktif di cabang ini."}</div>`
          }
        </div>
      </main>
      <div class="bawah"><button class="btn" data-aksi="ke" data-layar="keranjang" ${n ? "" : "disabled"}>
        Lihat pesanan<span class="kanan">${n} item · ${rp(totalHarga())}</span>
      </button></div>
    </div>`;
  }

  function vKeranjang() {
    const p = S.pesan;
    const buka = p.jenis === "dine_in" ? terbukaDiMeja(p.mejaId) : null;
    return `<div class="hal">
      ${atas(judulPesanan(), `${p.tamu} tamu`, `<button data-aksi="ke" data-layar="menu">+ Menu</button>`)}
      <main class="isi">
        ${
          buka
            ? `<div class="info" style="margin:0 0 12px">Akan <b>ditambahkan</b> ke pesanan <b>${esc(buka.order_no)}</b> (catatan TAMBAHAN).</div>`
            : ""
        }
        ${
          p.keranjang.length
            ? p.keranjang
                .map((b, i) => {
                  const m = S.menu.find((x) => x.id === b.menuId);
                  const ket = keteranganBaris(b);
                  return `<div class="baris">
                    <div class="atasbaris">
                      <div class="nama"><b>${esc(m ? m.nama : "Menu")}</b>${ket ? `<small>${esc(ket)}</small>` : ""}<small>${rp(hargaBaris(b))} × ${b.qty} = <b>${rp(hargaBaris(b) * b.qty)}</b></small></div>
                      <div class="stepper kecil"><button data-aksi="qty" data-i="${i}" data-d="-1">−</button><span>${b.qty}</span><button data-aksi="qty" data-i="${i}" data-d="1">+</button></div>
                    </div>
                    <div class="bawahbaris">
                      <input class="input" data-input="catatan" data-i="${i}" value="${esc(b.catatan)}" placeholder="Catatan (mis. tidak pedas)" autocomplete="off" />
                      <button class="hapus" data-aksi="hapus" data-i="${i}">Hapus</button>
                    </div>
                  </div>`;
                })
                .join("")
            : `<div class="kosong">Belum ada menu dipilih.</div>`
        }
        ${
          p.keranjang.length
            ? `<div class="ringkas">
                <div><span>${totalItem()} item</span><span>${rp(totalHarga())}</span></div>
                <div class="total"><span>Perkiraan subtotal</span><span>${rp(totalHarga())}</span></div>
                <div style="color:var(--redup);font-size:13px;display:block;margin-top:4px">Pajak & service dihitung kasir saat pembayaran.</div>
              </div>`
            : ""
        }
      </main>
      <div class="bawah"><button class="btn" data-aksi="kirim" ${p.keranjang.length && !S.sibuk ? "" : "disabled"}>
        ${S.sibuk ? "Mengirim…" : buka ? "Kirim tambahan ke kasir" : "Kirim pesanan ke kasir"}
      </button></div>
    </div>`;
  }

  function vSukses() {
    const h = S.hasil || {};
    return `<div class="hal">
      ${atas(S.cabang.nama, S.namaUser)}
      <main class="isi">
        <div class="sukses">
          <div class="centang">✓</div>
          <h2>${h.tambahan ? "Tambahan terkirim" : "Pesanan terkirim"}</h2>
          <p><b>${esc(h.order_no)}</b></p>
          <p>${esc(h.meja)} · a.n. ${esc(h.nama)}</p>
          <p>${esc(h.jumlah_item)} item${h.tambahan ? " ditambahkan" : ""}</p>
        </div>
      </main>
      <div class="bawah"><button class="btn" data-aksi="ke" data-layar="pesan">Pesanan baru</button></div>
    </div>`;
  }

  function vTerbuka() {
    return `<div class="hal">
      ${atas(S.cabang.nama, S.namaUser, `<button data-aksi="segarkan">↻</button><button data-aksi="keluar">Keluar</button>`)}
      ${tab()}
      <main class="isi">
        ${
          S.terbuka.length
            ? S.terbuka
                .map(
                  (o) => `<div class="kartu-order">
                  <header><span>${o.table_id ? esc(namaMeja(o.table_id)) : "Bungkus"} · ${esc(o.customer_name || "-")}</span>
                  <small>${esc(o.order_no)} · ${jam(o.created_at)}</small></header>
                  <ul>${(o.order_items || [])
                    .map(
                      (it) =>
                        `<li>${it.qty}× ${esc(it.name_snapshot)}${
                          it.notes
                            ? ` — <span class="${/^TAMBAHAN/.test(it.notes) ? "tambahan" : ""}">${esc(it.notes)}</span>`
                            : ""
                        }</li>`,
                    )
                    .join("")}</ul>
                  <div class="aksi-order">
                  ${
                    o.table_id
                      ? `<button class="btn garis" data-aksi="tambah-ke" data-id="${esc(o.id)}">+ Tambah pesanan</button>`
                      : ""
                  }
                  <button class="btn garis" data-aksi="pindah" data-id="${esc(o.id)}">⇄ Pindah meja</button>
                  ${
                    S.terbuka.length > 1
                      ? `<button class="btn garis" data-aksi="gabung" data-id="${esc(o.id)}">⊕ Gabung tagihan</button>`
                      : ""
                  }
                  </div>
                </div>`,
                )
                .join("")
            : `<div class="kosong">Tidak ada pesanan terbuka hari ini.</div>`
        }
      </main>
    </div>`;
  }

  function render() {
    // Simpan fokus & kursor input supaya mengetik tidak terputus saat render ulang.
    const aktif = document.activeElement;
    const kunciFokus =
      aktif && aktif.dataset && aktif.dataset.input
        ? {
            k: aktif.dataset.input,
            i: aktif.dataset.i,
            s: aktif.selectionStart,
            e: aktif.selectionEnd,
          }
        : null;
    const v = {
      login: vLogin,
      pesan: vPesan,
      menu: vMenu,
      keranjang: vKeranjang,
      sukses: vSukses,
      terbuka: vTerbuka,
    }[S.layar];
    $app.innerHTML = v();
    if (kunciFokus) {
      const sel =
        `[data-input="${kunciFokus.k}"]` +
        (kunciFokus.i != null ? `[data-i="${kunciFokus.i}"]` : "");
      const el = $app.querySelector(sel);
      if (el) {
        el.focus();
        try {
          el.setSelectionRange(kunciFokus.s, kunciFokus.e);
        } catch {
          /* input type search tidak selalu mendukung */
        }
      }
    }
  }

  // ---------- Lembar pindah meja ----------
  let pindah = null; // { order, terisi: null | { mejaId, ke, order_no, atas_nama }, sibuk }

  function bukaPindah(o) {
    pindah = { order: o, terisi: null, sibuk: false };
    renderPindah();
    $sheet.hidden = false;
  }
  function renderPindah() {
    const o = pindah.order;
    const asal = o.table_id ? namaMeja(o.table_id) : "Bungkus";
    const t = pindah.terisi;
    $sheet.innerHTML = `<div class="panel" data-panel>
      <h3>Pindah meja</h3>
      <p class="sub">${esc(asal)} · a.n. ${esc(o.customer_name || "-")} · ${esc(o.order_no)}</p>
      ${
        t
          ? `<div class="info">${esc(t.ke)} masih ada tagihan terbuka (a.n. ${esc(t.atas_nama || "-")}, ${esc(t.order_no)}).
             Gabungkan semua pesanan ${esc(asal)} ke tagihan ${esc(t.ke)}?</div>
             <div class="kaki"><button class="btn garis" data-aksi="p-batal">Pilih meja lain</button>
             <button class="btn" data-aksi="p-gabung" ${pindah.sibuk ? "disabled" : ""}>Gabungkan</button></div>`
          : `<div class="label">Pilih meja tujuan</div>
             <div class="meja">${S.meja
               .map((m) => {
                 const isi = terbukaDiMeja(m.id);
                 const sini = m.id === o.table_id;
                 return `<button class="opsi ${isi && !sini ? "terisi" : ""}" data-aksi="p-meja" data-id="${esc(m.id)}" ${sini || pindah.sibuk ? "disabled" : ""}>
                   ${esc(m.name)}<small>${sini ? "meja ini" : isi ? "terisi" : "kosong"}</small></button>`;
               })
               .join("")}</div>`
      }
    </div>`;
  }
  async function jalankanPindah(mejaId, gabung) {
    pindah.sibuk = true;
    renderPindah();
    try {
      const h = await api("/rest/v1/rpc/pindah_meja", {
        method: "POST",
        body: JSON.stringify({ p_order: pindah.order.id, p_meja: mejaId, p_gabung: gabung }),
      });
      if (h.status === "terisi") {
        pindah.terisi = { mejaId, ke: h.ke, order_no: h.order_no, atas_nama: h.atas_nama };
        pindah.sibuk = false;
        return renderPindah();
      }
      tutupSheet();
      toast(
        h.status === "gabung"
          ? `Pesanan ${h.dari} digabung ke ${h.ke}`
          : `Pindah dari ${h.dari} ke ${h.ke}`,
      );
      await muatMejaDanTerbuka().catch(() => {});
      render();
    } catch (e) {
      pindah.sibuk = false;
      toast(e.message || "Gagal pindah meja");
      renderPindah();
    }
  }

  // ---------- Lembar gabung tagihan (rombongan) ----------
  let gabung = null; // { order, pilih: Set<id>, sibuk }

  function bukaGabung(o) {
    gabung = { order: o, pilih: new Set(), sibuk: false };
    renderGabung();
    $sheet.hidden = false;
  }
  function renderGabung() {
    const o = gabung.order;
    const judul = (x) => (x.table_id ? namaMeja(x.table_id) : "Bungkus");
    const lain = S.terbuka.filter((x) => x.id !== o.id);
    const n = gabung.pilih.size;
    $sheet.innerHTML = `<div class="panel" data-panel>
      <h3>Gabung tagihan</h3>
      <p class="sub">Pesanan meja yang dipilih digabung ke tagihan ${esc(judul(o))} (${esc(o.order_no)}) untuk dibayar bersama.</p>
      <div class="label">Pilih tagihan yang digabung</div>
      <div class="meja">${lain
        .map(
          (
            x,
          ) => `<button class="opsi ${gabung.pilih.has(x.id) ? "aktif" : ""}" data-aksi="g-pilih" data-id="${esc(x.id)}" ${gabung.sibuk ? "disabled" : ""}>
            ${esc(judul(x))}<small>${esc(x.customer_name || x.order_no)}</small></button>`,
        )
        .join("")}</div>
      <div class="kaki"><button class="btn garis" data-aksi="g-batal">Batal</button>
      <button class="btn" data-aksi="g-ok" ${!n || gabung.sibuk ? "disabled" : ""}>Gabungkan${n ? ` ${n + 1} tagihan` : ""}</button></div>
    </div>`;
  }
  async function jalankanGabung() {
    gabung.sibuk = true;
    renderGabung();
    try {
      const h = await api("/rest/v1/rpc/gabung_tagihan", {
        method: "POST",
        body: JSON.stringify({ p_tujuan: gabung.order.id, p_asal: [...gabung.pilih] }),
      });
      tutupSheet();
      toast(`${h.digabung.length} tagihan digabung ke ${h.order_no}`);
      await muatMejaDanTerbuka().catch(() => {});
      render();
    } catch (e) {
      gabung.sibuk = false;
      toast(e.message || "Gagal menggabung tagihan");
      renderGabung();
    }
  }

  // ---------- Lembar pilihan menu (varian, tambahan, catatan) ----------
  let lembar = null; // { menu, varianId, modIds, qty, catatan }

  function bukaSheet(m) {
    const def = m.varian.find((v) => v.is_default) || m.varian[0];
    lembar = { menu: m, varianId: def ? def.id : null, modIds: [], qty: 1, catatan: "" };
    renderSheet();
    $sheet.hidden = false;
  }
  function tutupSheet() {
    lembar = null;
    pindah = null;
    gabung = null;
    $sheet.hidden = true;
    $sheet.innerHTML = "";
  }
  function grupKurang() {
    if (!lembar) return null;
    for (const g of lembar.menu.grup) {
      const n = g.modifiers.filter((md) => lembar.modIds.includes(md.id)).length;
      const min = Math.max(g.min_select || 0, g.is_required ? 1 : 0);
      if (n < min) return g;
    }
    return null;
  }
  function renderSheet() {
    const l = lembar;
    const m = l.menu;
    const b = { menuId: m.id, varianId: l.varianId, modIds: l.modIds };
    const harga = hargaBaris(b);
    const kurang = grupKurang();
    $sheet.innerHTML = `<div class="panel" data-panel>
      <h3>${esc(m.nama)}</h3>
      <p class="sub">${rp(m.harga)}</p>
      ${
        m.varian.length
          ? `<div class="label">Varian</div><div class="daftar-opsi">${m.varian
              .map(
                (v) =>
                  `<button class="opsi ${l.varianId === v.id ? "aktif" : ""}" data-aksi="s-varian" data-id="${esc(v.id)}"><span>${esc(v.name)}</span><span>${Number(v.price_delta) ? "+" + rp(v.price_delta) : ""}</span></button>`,
              )
              .join("")}</div>`
          : ""
      }
      ${m.grup
        .map((g) => {
          const min = Math.max(g.min_select || 0, g.is_required ? 1 : 0);
          const ket = min
            ? `wajib, pilih ${min === g.max_select ? min : min + "–" + g.max_select}`
            : `opsional, maks ${g.max_select}`;
          return `<div class="label">${esc(g.name)} <span style="text-transform:none;font-weight:400">(${ket})</span></div>
          <div class="daftar-opsi">${g.modifiers
            .map(
              (md) =>
                `<button class="opsi ${l.modIds.includes(md.id) ? "aktif" : ""}" data-aksi="s-mod" data-g="${esc(g.id)}" data-id="${esc(md.id)}"><span>${esc(md.name)}</span><span>${Number(md.price_delta) ? "+" + rp(md.price_delta) : ""}</span></button>`,
            )
            .join("")}</div>`;
        })
        .join("")}
      <div class="label">Catatan</div>
      <input class="input" data-s-catatan value="${esc(l.catatan)}" placeholder="mis. tidak pedas, kuah dipisah" autocomplete="off" />
      <div class="kaki">
        <div class="stepper"><button data-aksi="s-qty" data-d="-1">−</button><span>${l.qty}</span><button data-aksi="s-qty" data-d="1">+</button></div>
        <button class="btn" data-aksi="s-tambah" ${kurang ? "disabled" : ""}>${kurang ? "Pilih " + esc(kurang.name) : "Tambah · " + rp(harga * l.qty)}</button>
      </div>
    </div>`;
  }

  $sheet.addEventListener("click", (ev) => {
    if (ev.target === $sheet) return tutupSheet();
    const el = ev.target.closest("[data-aksi]");
    if (el && pindah) {
      const a = el.dataset.aksi;
      if (a === "p-meja") jalankanPindah(el.dataset.id, false);
      if (a === "p-gabung") jalankanPindah(pindah.terisi.mejaId, true);
      if (a === "p-batal") {
        pindah.terisi = null;
        renderPindah();
      }
      return;
    }
    if (el && gabung) {
      const a = el.dataset.aksi;
      if (a === "g-pilih") {
        const id = el.dataset.id;
        if (gabung.pilih.has(id)) gabung.pilih.delete(id);
        else gabung.pilih.add(id);
        renderGabung();
      }
      if (a === "g-ok" && gabung.pilih.size) jalankanGabung();
      if (a === "g-batal") tutupSheet();
      return;
    }
    if (!el || !lembar) return;
    const a = el.dataset.aksi;
    if (a === "s-varian") lembar.varianId = el.dataset.id;
    if (a === "s-mod") {
      const g = lembar.menu.grup.find((x) => x.id === el.dataset.g);
      const id = el.dataset.id;
      const dipilih = g.modifiers.filter((md) => lembar.modIds.includes(md.id)).map((md) => md.id);
      if (lembar.modIds.includes(id)) lembar.modIds = lembar.modIds.filter((x) => x !== id);
      else if ((g.max_select || 1) === 1)
        lembar.modIds = lembar.modIds.filter((x) => !dipilih.includes(x)).concat(id);
      else if (dipilih.length < g.max_select) lembar.modIds.push(id);
      else toast("Maksimal " + g.max_select + " pilihan untuk " + g.name);
    }
    if (a === "s-qty") lembar.qty = Math.max(1, lembar.qty + Number(el.dataset.d));
    if (a === "s-tambah") {
      if (grupKurang()) return;
      tambahKeKeranjang({
        menuId: lembar.menu.id,
        varianId: lembar.varianId,
        modIds: lembar.modIds.slice(),
        qty: lembar.qty,
        catatan: lembar.catatan.trim(),
      });
      toast(lembar.qty + "× " + lembar.menu.nama + " ditambahkan");
      tutupSheet();
      return render();
    }
    renderSheet();
  });
  $sheet.addEventListener("input", (ev) => {
    if (lembar && ev.target.matches("[data-s-catatan]")) lembar.catatan = ev.target.value;
  });

  // ---------- Event utama ----------
  $app.addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (ev.target.dataset.form === "login") {
      const f = new FormData(ev.target);
      masuk(String(f.get("u") || ""), String(f.get("p") || ""));
    }
  });

  $app.addEventListener("input", (ev) => {
    const el = ev.target;
    const k = el.dataset.input;
    if (k === "nama") {
      S.pesan.nama = el.value;
      // Tombol "Pilih menu" bergantung pada nama; perbarui tanpa render ulang penuh.
      const btn = $app.querySelector('.bawah [data-layar="menu"]');
      if (btn)
        btn.disabled = !(S.pesan.nama.trim() && (S.pesan.jenis === "takeaway" || S.pesan.mejaId));
    } else if (k === "cari") {
      S.cari = el.value;
      render();
    } else if (k === "catatan") {
      const b = S.pesan.keranjang[Number(el.dataset.i)];
      if (b) b.catatan = el.value;
    }
  });

  $app.addEventListener("click", async (ev) => {
    const el = ev.target.closest("[data-aksi]");
    if (!el) return;
    const a = el.dataset.aksi;
    const p = S.pesan;
    switch (a) {
      case "ke":
        S.layar = el.dataset.layar;
        if (S.layar === "menu") S.cari = "";
        window.scrollTo(0, 0);
        break;
      case "jenis":
        p.jenis = el.dataset.v;
        break;
      case "meja": {
        p.mejaId = el.dataset.id;
        const o = terbukaDiMeja(p.mejaId);
        if (o && !p.nama.trim()) p.nama = o.customer_name || "";
        break;
      }
      case "tamu":
        p.tamu = Math.min(99, Math.max(1, p.tamu + Number(el.dataset.d)));
        break;
      case "kat":
        S.filterKat = el.dataset.id;
        break;
      case "item": {
        const m = S.menu.find((x) => x.id === el.dataset.id);
        if (!m) return;
        if (m.varian.length || m.grup.length) return bukaSheet(m);
        tambahKeKeranjang({ menuId: m.id, varianId: null, modIds: [], qty: 1, catatan: "" });
        break;
      }
      case "qty": {
        const b = p.keranjang[Number(el.dataset.i)];
        if (!b) return;
        b.qty += Number(el.dataset.d);
        if (b.qty < 1) p.keranjang.splice(Number(el.dataset.i), 1);
        break;
      }
      case "hapus":
        p.keranjang.splice(Number(el.dataset.i), 1);
        break;
      case "kirim":
        return kirim();
      case "tambah-ke": {
        const o = S.terbuka.find((x) => x.id === el.dataset.id);
        if (!o) return;
        S.pesan = {
          ...baruPesanan(),
          jenis: "dine_in",
          mejaId: o.table_id,
          nama: o.customer_name || "",
          tamu: o.guest_count || 1,
        };
        S.layar = "menu";
        S.cari = "";
        window.scrollTo(0, 0);
        break;
      }
      case "pindah": {
        const o = S.terbuka.find((x) => x.id === el.dataset.id);
        if (o) bukaPindah(o);
        return;
      }
      case "gabung": {
        const o = S.terbuka.find((x) => x.id === el.dataset.id);
        if (o) bukaGabung(o);
        return;
      }
      case "segarkan":
        try {
          await Promise.all([muatMenu(), muatMejaDanTerbuka()]);
          toast("Data diperbarui");
        } catch (e) {
          if (e.status !== 401) toast(e.message);
        }
        break;
      case "keluar":
        if (p.keranjang.length && !confirm("Pesanan yang belum dikirim akan hilang. Keluar?"))
          return;
        return keluar();
    }
    render();
  });

  // Perbarui daftar meja terbuka secara berkala (pesanan dari waiter lain / kasir).
  setInterval(() => {
    if (
      S.peran &&
      document.visibilityState === "visible" &&
      (S.layar === "pesan" || S.layar === "terbuka")
    ) {
      muatMejaDanTerbuka().then(
        () => {
          // Jangan render ulang saat sedang mengetik nama.
          if (!(document.activeElement && document.activeElement.dataset.input)) render();
        },
        () => {},
      );
    }
  }, 20000);

  // ---------- Mulai ----------
  (async () => {
    if (S.sesi) {
      try {
        if (await muatAwal()) S.layar = "pesan";
      } catch (e) {
        if (S.sesi) {
          S.galat = e.message || "Tidak bisa terhubung ke server cabang.";
          simpanSesi(null);
        }
        S.layar = "login";
      }
    }
    render();
  })();
})();
