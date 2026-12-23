// Halaman Kasir (server cabang lokal), disajikan egc-server di /kasir/.
// - Login akun kasir/manager/owner (sesi sama dengan aplikasi cabang).
// - Shift kas: buka dengan modal awal, tutup dengan hitung kas + selisih.
// - Tagihan terbuka per meja/bungkus, diskon, PB1 & service dari Data Cabang,
//   bayar tunai/QRIS/debit/kartu/ojol (bisa dipisah), struk 58/80 mm.
// Semua perubahan data lewat fungsi database (sql/004_kasir.sql).
(() => {
  "use strict";

  // Versi aplikasi (dari server cabang) ditampilkan di bawah logo Marem Flow.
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
    `<img class="logo-marem" src="/waiter/logo.png" alt="Marem Flow" />
      <div class="versi" data-versi>${VERSI ? "Versi " + VERSI : ""}</div>`;

  const KUNCI = "egc-local";
  const SESI_APP = "egc-lokal-auth";
  const PERAN_BOLEH = ["owner", "manager", "kasir"];
  const INTERVAL = 5000;
  const METODE = [
    ["tunai", "Tunai"],
    ["qris", "QRIS"],
    ["debit", "Debit"],
    ["kartu_kredit", "Kartu kredit"],
    ["gofood", "GoFood"],
    ["grabfood", "GrabFood"],
    ["shopeefood", "ShopeeFood"],
  ];
  const NAMA_METODE = Object.fromEntries(METODE);

  const $app = document.getElementById("app");
  const $modal = document.getElementById("modal");
  const $toast = document.getElementById("toast");
  const $cetak = document.getElementById("cetak");

  const S = {
    sesi: bacaSesi(),
    tahap: "login", // login | shift | kasir
    peran: null,
    cabang: null, // baris branches
    meja: new Map(),
    shift: null,
    tab: "buka", // buka | lunas
    pesanan: [],
    lunas: [],
    pilih: null, // id pesanan
    tanda: "", // tanda isi pesanan terpilih (deteksi tambahan)
    diskon: { mode: "rp", nilai: "", alasan: "" },
    bayar: [{ method: "tunai", amount: "", terima: "", ref: "" }],
    galat: "",
    galatLogin: "",
    sibuk: false,
    kertas: localStorage.getItem("egc-kasir-kertas") || "58",
    cetakOtomatis: localStorage.getItem("egc-kasir-cetak-otomatis") === "1",
  };

  // ---------- Util ----------
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const angka = (n) => Math.round(Number(n) || 0).toLocaleString("id-ID");
  const rp = (n) => "Rp " + angka(n);
  const jam = (t) =>
    new Date(t).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  const tanggalJam = (t) =>
    new Date(t).toLocaleString("id-ID", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  // "50.000" / "50000" / "50rb" -> 50000
  const bacaRp = (v) => {
    const s = String(v ?? "")
      .toLowerCase()
      .replace(/\s/g, "");
    if (!s) return 0;
    const rb = /(rb|k)$/.test(s);
    const n = Number(s.replace(/(rb|k)$/, "").replace(/[.,]/g, "")) || 0;
    return Math.max(0, Math.round(rb ? n * 1000 : n));
  };

  // Titik pemisah ribuan saat mengetik di semua input nominal (inputmode=numeric).
  // Akhiran "rb"/"k" (mis. 50rb) dibiarkan apa adanya; bacaRp() mengabaikan titik.
  function rapikanRibuan(el) {
    const v = el.value;
    if (!/^[\d.]*$/.test(v)) return;
    const pos = el.selectionStart ?? v.length;
    const digitSebelum = v.slice(0, pos).replace(/\D/g, "").length;
    const digit = v.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
    const baru = digit ? Number(digit).toLocaleString("id-ID") : "";
    if (baru === v) return;
    el.value = baru;
    let i = 0;
    for (let d = 0; i < baru.length && d < digitSebelum; i++) if (/\d/.test(baru[i])) d++;
    el.setSelectionRange(i, i);
  }
  document.addEventListener(
    "input",
    (ev) => {
      const el = ev.target;
      if (
        el instanceof HTMLInputElement &&
        el.inputMode === "numeric" &&
        !el.hasAttribute("data-persen")
      )
        rapikanRibuan(el);
    },
    true,
  );

  let toastTimer;
  function toast(p) {
    $toast.textContent = p;
    $toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($toast.hidden = true), 3500);
  }

  // ---------- Sesi & API ----------
  function bacaSesi() {
    try {
      const s = JSON.parse(localStorage.getItem(SESI_APP) || "null");
      return s && s.access_token ? s : null;
    } catch {
      return null;
    }
  }
  function simpanSesi(s) {
    S.sesi = s;
    if (s) localStorage.setItem(SESI_APP, JSON.stringify(s));
    else localStorage.removeItem(SESI_APP);
  }

  class GalatApi extends Error {
    constructor(p, status) {
      super(p);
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
    S.sesi = bacaSesi() || S.sesi;
    const s = S.sesi;
    if (!s) throw new GalatApi("Silakan masuk dulu", 401);
    if ((s.expires_at || 0) - 60 > Date.now() / 1000) return s.access_token;
    simpanSesi(await token({ grant_type: "refresh_token" }, { refresh_token: s.refresh_token }));
    return S.sesi.access_token;
  }

  async function api(path, opsi = {}) {
    const t = await tokenSah();
    const r = await fetch(path, {
      ...opsi,
      headers: { apikey: KUNCI, authorization: "Bearer " + t, "content-type": "application/json" },
    });
    const teks = await r.text();
    let j = null;
    try {
      j = teks ? JSON.parse(teks) : null;
    } catch {
      j = teks;
    }
    if (!r.ok)
      throw new GalatApi((j && (j.message || j.msg)) || "Gagal (" + r.status + ")", r.status);
    return j;
  }
  const rpc = (nama, args) =>
    api("/rest/v1/rpc/" + nama, { method: "POST", body: JSON.stringify(args || {}) });

  // ---------- Data ----------
  async function muatAwal() {
    const [peran, info] = await Promise.all([rpc("app_role"), api("/egc/info")]);
    if (!PERAN_BOLEH.includes(peran)) {
      throw new GalatApi(
        "Akun ini (" + (peran || "tanpa peran") + ") tidak boleh membuka halaman kasir.",
        403,
      );
    }
    S.peran = peran;
    const b = encodeURIComponent(info.branch_id);
    const [cabang, meja] = await Promise.all([
      api(
        "/rest/v1/branches?select=id,code,name,address,phone,tax_rate,service_charge_rate,receipt_header,receipt_footer,receipt_logo&id=eq." +
          b,
      ),
      api("/rest/v1/tables?select=id,name&branch_id=eq." + b),
    ]);
    if (!cabang.length) throw new GalatApi("Data cabang tidak ditemukan", 404);
    S.cabang = cabang[0];
    S.meja = new Map(meja.map((m) => [m.id, m.name]));
    await muatShift();
  }

  async function muatShift() {
    S.shift = await rpc("kasir_shift_aktif", { p_branch: S.cabang.id });
    S.tahap = S.shift ? "kasir" : "shift";
  }

  const PILIH_ITEM =
    "order_items(id,name_snapshot,qty,unit_price_snapshot,line_total,notes,order_item_modifiers(name_snapshot,price_snapshot))";

  async function muatPesanan() {
    const b = encodeURIComponent(S.cabang.id);
    const data = await api(
      "/rest/v1/orders?select=id,order_no,table_id,order_type,customer_name,guest_count,created_at," +
        PILIH_ITEM +
        "&branch_id=eq." +
        b +
        "&status=eq.open&voided_at=is.null&order=created_at.asc",
    );
    for (const o of data) urutItem(o);
    S.pesanan = data;
    if (S.pilih && !data.some((o) => o.id === S.pilih)) {
      S.pilih = null;
      toast("Tagihan yang dipilih sudah tidak terbuka lagi");
    }
  }

  async function muatLunas() {
    if (!S.shift) return;
    const data = await api(
      "/rest/v1/orders?select=id,order_no,table_id,order_type,customer_name,guest_count,created_at,closed_at," +
        "subtotal,discount_total,service_charge_total,tax_total,grand_total," +
        PILIH_ITEM +
        ",payments(method,amount,cash_received,change_given,reference_no)" +
        "&shift_id=eq." +
        encodeURIComponent(S.shift.id) +
        "&status=eq.paid&order=closed_at.desc",
    );
    for (const o of data) urutItem(o);
    S.lunas = data;
  }

  function urutItem(o) {
    const tambahan = (it) => /^TAMBAHAN/.test(it.notes || "");
    const items = o.order_items || [];
    o.order_items = [...items.filter((it) => !tambahan(it)), ...items.filter(tambahan)];
  }

  const judulPesanan = (o) => (o.table_id ? S.meja.get(o.table_id) || "Meja ?" : "Bungkus");
  const tandaPesanan = (o) =>
    (o.order_items || []).map((it) => it.id + ":" + it.qty + ":" + it.line_total).join("|");
  const pesananTerpilih = () => S.pesanan.find((o) => o.id === S.pilih) || null;

  // Rumus sama dengan fungsi database egc_hitung_total.
  function hitung(o) {
    const sub = (o.order_items || []).reduce((a, it) => a + Number(it.line_total), 0);
    let disc =
      S.diskon.mode === "pct"
        ? Math.round((sub * Math.min(100, Number(S.diskon.nilai) || 0)) / 100)
        : bacaRp(S.diskon.nilai);
    disc = Math.min(Math.max(disc, 0), sub);
    const svc = Math.round(((sub - disc) * (S.cabang.service_charge_rate || 0)) / 100);
    const tax = Math.round(((sub - disc + svc) * (S.cabang.tax_rate || 0)) / 100);
    return { sub, disc, svc, tax, total: sub - disc + svc + tax };
  }

  // Baris pembayaran: semua baris kecuali terakhir punya nominal sendiri,
  // baris terakhir otomatis menerima sisa tagihan.
  function rincianBayar(total) {
    const rows = S.bayar.map((b, i) => {
      const terakhir = i === S.bayar.length - 1;
      return { ...b, nominal: terakhir ? 0 : bacaRp(b.amount) };
    });
    const tetap = rows.slice(0, -1).reduce((a, r) => a + r.nominal, 0);
    rows[rows.length - 1].nominal = total - tetap;
    let galat = "";
    let kembali = 0;
    for (const r of rows) {
      if (r.nominal <= 0 && total > 0) galat = "Nominal tiap metode harus lebih dari 0";
      if (r.method === "tunai") {
        const terima = r.terima === "" ? r.nominal : bacaRp(r.terima);
        r.terimaAngka = terima;
        if (terima < r.nominal) galat = galat || "Uang tunai yang diterima masih kurang";
        else kembali += terima - r.nominal;
      }
    }
    if (rows.filter((r) => r.method === "tunai").length > 1) galat = "Tunai cukup satu baris";
    return { rows, galat, kembali };
  }

  function resetBayar() {
    S.diskon = { mode: "rp", nilai: "", alasan: "" };
    S.bayar = [{ method: "tunai", amount: "", terima: "", ref: "" }];
  }

  // ---------- Tampilan ----------
  function vLogin() {
    return `<div class="login">
      ${vLogo()}
      <h1>Kasir</h1>
      <p>Masuk dengan akun kasir</p>
      <form data-form="login">
        <input class="input" name="u" placeholder="Username" autocomplete="username" autocapitalize="none" required />
        <input class="input" name="p" type="password" placeholder="Password" autocomplete="current-password" required />
        ${S.galatLogin ? `<div class="galat">${esc(S.galatLogin)}</div>` : ""}
        <button class="btn" ${S.sibuk ? "disabled" : ""}>${S.sibuk ? "Masuk…" : "Masuk"}</button>
      </form>
    </div>`;
  }

  function vAtas() {
    const sh = S.shift;
    return `<header class="atas">
      <h1>Kasir<small>${esc(S.cabang.name)}${sh ? " · " + esc(sh.kasir) : ""}</small></h1>
      ${
        sh
          ? `<span class="info-shift">Shift sejak ${jam(sh.dibuka)} · ${sh.jumlah_transaksi} trx · ${rp(sh.total_penjualan)}</span>
             <button data-aksi="tutup-shift">Tutup shift</button>`
          : ""
      }
      <button data-aksi="pengaturan" title="Pengaturan struk">⚙</button>
      <a href="/">← Aplikasi cabang</a>
      <button data-aksi="keluar">Keluar</button>
    </header>`;
  }

  function vBukaShift() {
    const cepat = [0, 100000, 200000, 300000, 500000];
    return `<div class="hal lebar">${vAtas()}
      <main class="tengah">
        <form class="kartu buka-shift" data-form="buka-shift">
          <h2>Buka shift</h2>
          <p class="redup">Hitung uang di laci kas sebelum mulai melayani. Pembayaran baru bisa diterima setelah shift dibuka.</p>
          <div class="label">Modal awal (uang di laci)</div>
          <input class="input besar" name="modal" inputmode="numeric" placeholder="0" autofocus required />
          <div class="cepat">${cepat
            .map(
              (n) =>
                `<button type="button" class="chip" data-aksi="isi-modal" data-v="${n}">${rp(n)}</button>`,
            )
            .join("")}</div>
          ${S.galat ? `<div class="galat">${esc(S.galat)}</div>` : ""}
          <button class="btn" ${S.sibuk ? "disabled" : ""}>Buka shift</button>
        </form>
      </main></div>`;
  }

  function vKasir() {
    return `<div class="hal lebar">${vAtas()}
      <div class="kasir">
        <section class="kolom-daftar">
          <div class="tab">
            <button class="${S.tab === "buka" ? "aktif" : ""}" data-aksi="tab" data-v="buka">Tagihan terbuka (<span data-n="buka">${S.pesanan.length}</span>)</button>
            <button class="${S.tab === "lunas" ? "aktif" : ""}" data-aksi="tab" data-v="lunas">Lunas shift ini</button>
          </div>
          <div id="daftar">${vDaftar()}</div>
        </section>
        <section class="kolom-detail" id="detail">${vDetail()}</section>
      </div></div>`;
  }

  function vDaftar() {
    const galat = S.galat ? `<div class="galat-bar">${esc(S.galat)}</div>` : "";
    if (S.tab === "lunas") {
      if (!S.lunas.length)
        return galat + `<div class="kosong">Belum ada transaksi di shift ini.</div>`;
      return (
        galat +
        S.lunas
          .map(
            (o) => `<button class="tagihan" data-aksi="lihat-struk" data-id="${o.id}">
            <span class="t-judul"><b>${esc(judulPesanan(o))}</b><small>${esc(o.order_no)} · ${jam(o.closed_at)}</small></span>
            <span class="t-meta">${esc(o.customer_name || "-")} · ${(o.payments || []).map((p) => esc(NAMA_METODE[p.method] || p.method)).join(" + ")}</span>
            <span class="t-total">${rp(o.grand_total)}</span>
          </button>`,
          )
          .join("")
      );
    }
    if (!S.pesanan.length) return galat + `<div class="kosong">Tidak ada tagihan terbuka.</div>`;
    return (
      galat +
      S.pesanan
        .map((o) => {
          const sub = (o.order_items || []).reduce((a, it) => a + Number(it.line_total), 0);
          const jml = (o.order_items || []).reduce((a, it) => a + it.qty, 0);
          return `<button class="tagihan ${o.id === S.pilih ? "aktif" : ""} ${o.table_id ? "" : "bungkus"}" data-aksi="pilih" data-id="${o.id}">
            <span class="t-judul"><b>${esc(judulPesanan(o))}</b><small>${esc(o.order_no)} · ${jam(o.created_at)}</small></span>
            <span class="t-meta">a.n. ${esc(o.customer_name || "-")} · ${jml} item</span>
            <span class="t-total">${rp(sub)}<small>sebelum pajak</small></span>
          </button>`;
        })
        .join("")
    );
  }

  function vItem(it) {
    const mods = (it.order_item_modifiers || []).map((x) => x.name_snapshot).join(", ");
    const tambahan = /^TAMBAHAN/.test(it.notes || "");
    return `<li class="${tambahan ? "tambahan" : ""}">
      <span class="q">${it.qty}×</span>
      <span class="n">${esc(it.name_snapshot)}
        ${mods ? `<small>${esc(mods)}</small>` : ""}
        ${it.notes ? `<small class="catat">${esc(it.notes)}</small>` : ""}</span>
      <span class="h">${angka(it.line_total)}</span>
    </li>`;
  }

  function vDetail() {
    const o = pesananTerpilih();
    if (!o)
      return `<div class="kosong besar">Pilih tagihan di sebelah kiri untuk menerima pembayaran.</div>`;
    const t = hitung(o);
    const bisaBatal = S.peran === "owner" || S.peran === "manager";
    return `<div class="detail">
      <header class="d-atas">
        <div><h2>${esc(judulPesanan(o))}</h2>
          <small>${esc(o.order_no)} · a.n. ${esc(o.customer_name || "-")} · ${o.guest_count} tamu · masuk ${jam(o.created_at)}</small></div>
        <div class="d-tombol">
          <button class="btn garis kecil" data-aksi="pindah">⇄ Pindah meja</button>
          ${S.pesanan.length > 1 ? `<button class="btn garis kecil" data-aksi="gabung">⊕ Gabung tagihan</button>` : ""}
          ${bisaBatal ? `<button class="btn garis kecil" data-aksi="batal">Batalkan pesanan</button>` : ""}
        </div>
      </header>
      <ul class="d-item">${(o.order_items || []).map(vItem).join("")}</ul>

      <div class="d-diskon">
        <span>Diskon</span>
        <div class="seg">
          <button class="${S.diskon.mode === "rp" ? "aktif" : ""}" data-aksi="mode-diskon" data-v="rp">Rp</button>
          <button class="${S.diskon.mode === "pct" ? "aktif" : ""}" data-aksi="mode-diskon" data-v="pct">%</button>
        </div>
        <input class="input kecil" data-f="diskon" inputmode="numeric" ${S.diskon.mode === "pct" ? "data-persen" : ""} placeholder="0" value="${esc(S.diskon.nilai)}" />
        <input class="input kecil lebar" data-f="alasan" placeholder="Alasan diskon (wajib bila ada diskon)" value="${esc(S.diskon.alasan)}" />
      </div>

      <dl class="d-total">
        <div><dt>Subtotal</dt><dd data-angka="sub">${angka(t.sub)}</dd></div>
        <div><dt>Diskon</dt><dd data-angka="disc">${t.disc ? "-" + angka(t.disc) : "0"}</dd></div>
        ${S.cabang.service_charge_rate ? `<div><dt>Service ${S.cabang.service_charge_rate}%</dt><dd data-angka="svc">${angka(t.svc)}</dd></div>` : ""}
        ${S.cabang.tax_rate ? `<div><dt>PB1 ${S.cabang.tax_rate}%</dt><dd data-angka="tax">${angka(t.tax)}</dd></div>` : ""}
        <div class="total"><dt>Total</dt><dd data-angka="total">${rp(t.total)}</dd></div>
      </dl>

      <div class="d-bayar">${vBayar(t.total)}</div>

      <div class="d-kaki">
        <div class="galat" data-angka="galat"></div>
        <div class="kembali">Kembalian <b data-angka="kembali">Rp 0</b></div>
        <button class="btn" data-aksi="bayar" ${S.sibuk ? "disabled" : ""}>Bayar <span data-angka="tombol">${rp(t.total)}</span></button>
      </div>
    </div>`;
  }

  function vBayar(total) {
    const banyak = S.bayar.length > 1;
    return (
      S.bayar
        .map((b, i) => {
          const terakhir = i === S.bayar.length - 1;
          return `<div class="b-baris">
        <div class="b-metode">${METODE.map(
          ([k, n]) =>
            `<button class="chip ${b.method === k ? "aktif" : ""}" data-aksi="metode" data-i="${i}" data-v="${k}">${n}</button>`,
        ).join("")}
          ${banyak ? `<button class="hapus" data-aksi="hapus-bayar" data-i="${i}" title="Hapus">✕</button>` : ""}</div>
        <div class="b-isi">
          ${
            banyak
              ? terakhir
                ? `<label>Sisa tagihan<span class="nilai" data-angka="sisa">${rp(total)}</span></label>`
                : `<label>Nominal<input class="input kecil" data-f="amount" data-i="${i}" inputmode="numeric" value="${esc(b.amount)}" placeholder="0" /></label>`
              : ""
          }
          ${
            b.method === "tunai"
              ? `<label>Uang diterima<input class="input kecil besar-angka" data-f="terima" data-i="${i}" inputmode="numeric" value="${esc(b.terima)}" placeholder="Uang pas" /></label>
                 <div class="cepat" data-cepat="${i}">${vCepat(i, total)}</div>`
              : `<label>No. referensi (opsional)<input class="input kecil" data-f="ref" data-i="${i}" value="${esc(b.ref)}" placeholder="mis. 4 digit akhir / ID transaksi" /></label>`
          }
        </div>
      </div>`;
        })
        .join("") +
      `<button class="tambah-bayar" data-aksi="tambah-bayar">+ Pisah pembayaran (metode lain)</button>`
    );
  }

  function vCepat(i, total) {
    const { rows } = rincianBayar(total);
    const n = rows[i] ? rows[i].nominal : total;
    if (n <= 0) return "";
    const set = new Set();
    for (const k of [5000, 10000, 20000, 50000, 100000]) {
      const v = Math.ceil(n / k) * k;
      if (v > n) set.add(v);
    }
    for (const v of [50000, 100000, 200000]) if (v > n) set.add(v);
    const pilihan = [...set].sort((a, b) => a - b).slice(0, 5);
    return (
      `<button class="chip" data-aksi="terima" data-i="${i}" data-v="">Uang pas</button>` +
      pilihan
        .map(
          (v) =>
            `<button class="chip" data-aksi="terima" data-i="${i}" data-v="${v}">${angka(v)}</button>`,
        )
        .join("")
    );
  }

  // Memperbarui angka tanpa menggambar ulang (supaya kursor input tidak lompat).
  function perbaruiAngka() {
    const o = pesananTerpilih();
    if (!o) return;
    const t = hitung(o);
    const r = rincianBayar(t.total);
    const set = (k, v) => {
      const el = $app.querySelector(`[data-angka="${k}"]`);
      if (el) el.textContent = v;
    };
    set("sub", angka(t.sub));
    set("disc", t.disc ? "-" + angka(t.disc) : "0");
    set("svc", angka(t.svc));
    set("tax", angka(t.tax));
    set("total", rp(t.total));
    set("tombol", rp(t.total));
    set("sisa", rp(r.rows[r.rows.length - 1].nominal));
    set("kembali", rp(r.kembali));
    let galat = r.galat;
    if (t.disc > 0 && !S.diskon.alasan.trim()) galat = galat || "Isi alasan diskon";
    set("galat", galat);
    S.bayar.forEach((_, i) => {
      const el = $app.querySelector(`[data-cepat="${i}"]`);
      if (el) el.innerHTML = vCepat(i, t.total);
    });
    const btn = $app.querySelector('[data-aksi="bayar"]');
    if (btn) btn.disabled = S.sibuk || !!galat;
  }

  function render() {
    const fokus = document.activeElement;
    const kunciFokus =
      fokus && fokus.dataset && fokus.dataset.f
        ? [fokus.dataset.f, fokus.dataset.i, fokus.selectionStart]
        : null;
    if (S.tahap === "login") {
      const nilai = $app.querySelector("input[name=u]")?.value;
      $app.innerHTML = vLogin();
      if (nilai) $app.querySelector("input[name=u]").value = nilai;
      ($app.querySelector(nilai ? "input[name=p]" : "input[name=u]") || {}).focus?.();
      return;
    }
    if (S.tahap === "shift") {
      $app.innerHTML = vBukaShift();
      $app.querySelector("input[name=modal]")?.focus();
      return;
    }
    $app.innerHTML = vKasir();
    perbaruiAngka();
    if (kunciFokus) {
      const sel =
        `[data-f="${kunciFokus[0]}"]` +
        (kunciFokus[1] != null ? `[data-i="${kunciFokus[1]}"]` : "");
      const el = $app.querySelector(sel);
      if (el) {
        el.focus();
        try {
          el.setSelectionRange(kunciFokus[2], kunciFokus[2]);
        } catch {
          /* input tanpa seleksi */
        }
      }
    }
  }

  function renderDaftar() {
    const el = document.getElementById("daftar");
    if (!el) return render();
    el.innerHTML = vDaftar();
    const n = $app.querySelector('[data-n="buka"]');
    if (n) n.textContent = S.pesanan.length;
  }

  function renderDetail() {
    const el = document.getElementById("detail");
    if (!el) return render();
    el.innerHTML = vDetail();
    perbaruiAngka();
  }

  // ---------- Struk ----------
  function aturKertas() {
    const w = S.kertas === "80" ? "80mm" : "58mm";
    document.getElementById("ukuran-kertas").textContent =
      `@media print { @page { size: ${w} auto; margin: 0; } #cetak { width: ${w}; } }`;
  }

  function garisStruk(kiri, kanan, kelas = "") {
    return `<div class="s-baris ${kelas}"><span>${kiri}</span><span>${kanan}</span></div>`;
  }

  // Logo hitam putih dari Data Cabang. Printer struk 8 titik/mm: satu piksel
  // dicetak satu titik, jadi lebar cetak = lebar PNG (byte 16-19) / 8 mm.
  function logoStruk(url) {
    if (!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(url || "")) return "";
    const b = atob(url.split(",")[1].slice(0, 32));
    const px = [16, 17, 18, 19].reduce((n, i) => n * 256 + b.charCodeAt(i), 0);
    return `<img class="s-logo" src="${url}" alt="" style="width:${px / 8}mm" />`;
  }

  // Baris pertama header = nama restoran; tanpa header, nama cabang yang dipakai.
  function kepalaStruk(c) {
    const [nama, ...sisa] = (c.receipt_header || "").trim().split(/\r?\n/);
    if (!nama) return `<b class="s-nama">${esc(c.name)}</b>`;
    const lain = sisa.join("\n").trim();
    return `<b class="s-nama">${esc(nama)}</b>
        ${lain ? `<div class="s-pre">${esc(lain)}</div>` : ""}
        ${nama.toLowerCase() === c.name.trim().toLowerCase() ? "" : `<div>${esc(c.name)}</div>`}`;
  }

  function htmlStruk(o, ringkas) {
    const c = S.cabang;
    const pays = o.payments || [];
    const kembali = pays.reduce((a, p) => a + Number(p.change_given || 0), 0);
    return `<div class="struk">
      <div class="s-tengah">
        ${logoStruk(c.receipt_logo)}
        ${kepalaStruk(c)}
        ${c.address ? `<div>${esc(c.address)}</div>` : ""}
        ${c.phone ? `<div>Telp ${esc(c.phone)}</div>` : ""}
      </div>
      <hr />
      ${garisStruk("No", esc(o.order_no))}
      ${garisStruk("Waktu", tanggalJam(o.closed_at || Date.now()))}
      ${garisStruk(o.table_id ? "Meja" : "Jenis", esc(judulPesanan(o)))}
      ${garisStruk("Atas nama", esc(o.customer_name || "-"))}
      ${garisStruk("Kasir", esc(ringkas.kasir || "-"))}
      <hr />
      ${(o.order_items || [])
        .map((it) => {
          const mods = (it.order_item_modifiers || []).map((x) => x.name_snapshot).join(", ");
          const harga = Number(it.line_total) / Math.max(1, it.qty);
          return `<div class="s-item"><div>${esc(it.name_snapshot)}${mods ? ` <i>(${esc(mods)})</i>` : ""}</div>
            ${garisStruk(`${it.qty} x ${angka(harga)}`, angka(it.line_total))}</div>`;
        })
        .join("")}
      <hr />
      ${garisStruk("Subtotal", angka(o.subtotal))}
      ${Number(o.discount_total) ? garisStruk("Diskon", "-" + angka(o.discount_total)) : ""}
      ${Number(o.service_charge_total) ? garisStruk(`Service ${c.service_charge_rate}%`, angka(o.service_charge_total)) : ""}
      ${Number(o.tax_total) ? garisStruk(`PB1 ${c.tax_rate}%`, angka(o.tax_total)) : ""}
      ${garisStruk("TOTAL", angka(o.grand_total), "s-besar")}
      <hr />
      ${pays
        .map((p) =>
          garisStruk(
            esc(NAMA_METODE[p.method] || p.method) +
              (p.reference_no ? ` <small>${esc(p.reference_no)}</small>` : ""),
            angka(p.method === "tunai" && p.cash_received != null ? p.cash_received : p.amount),
          ),
        )
        .join("")}
      ${kembali ? garisStruk("Kembali", angka(kembali), "s-besar") : ""}
      <hr />
      <div class="s-tengah s-pre">${esc(c.receipt_footer || "Terima kasih atas kunjungan Anda")}</div>
    </div>`;
  }

  function htmlLaporanShift(sh) {
    return `<div class="struk">
      <div class="s-tengah"><b class="s-nama">${esc(S.cabang.name)}</b><div>LAPORAN TUTUP SHIFT</div></div>
      <hr />
      ${garisStruk("Kasir", esc(sh.kasir))}
      ${garisStruk("Buka", tanggalJam(sh.dibuka))}
      ${garisStruk("Tutup", sh.ditutup ? tanggalJam(sh.ditutup) : "-")}
      <hr />
      ${garisStruk("Transaksi", sh.jumlah_transaksi)}
      ${garisStruk("Penjualan", angka(sh.total_penjualan))}
      ${Number(sh.total_diskon) ? garisStruk("Total diskon", angka(sh.total_diskon)) : ""}
      ${(sh.per_metode || [])
        .map((m) =>
          garisStruk(`${esc(NAMA_METODE[m.method] || m.method)} (${m.trx})`, angka(m.total)),
        )
        .join("")}
      <hr />
      ${garisStruk("Modal awal", angka(sh.modal_awal))}
      ${garisStruk("Kas seharusnya", angka(sh.kas_seharusnya))}
      ${sh.kas_terhitung != null ? garisStruk("Kas terhitung", angka(sh.kas_terhitung)) : ""}
      ${sh.selisih != null ? garisStruk("Selisih", (sh.selisih > 0 ? "+" : "") + angka(sh.selisih), "s-besar") : ""}
      ${sh.catatan ? `<hr /><div class="s-pre">${esc(sh.catatan)}</div>` : ""}
    </div>`;
  }

  async function cetak(html) {
    aturKertas();
    $cetak.innerHTML = html;
    // Tunggu logo siap; tanpa ini cetakan pertama bisa keluar tanpa logo.
    await Promise.all([...$cetak.querySelectorAll("img")].map((i) => i.decode().catch(() => {})));
    setTimeout(() => window.print(), 50);
  }

  // ---------- Modal ----------
  let modalAksi = {};
  function bukaModal(html, aksi = {}) {
    modalAksi = aksi;
    $modal.innerHTML = `<div class="m-panel">${html}</div>`;
    $modal.hidden = false;
    $modal.querySelector("input,textarea")?.focus();
  }
  function tutupModal() {
    $modal.hidden = true;
    $modal.innerHTML = "";
    modalAksi = {};
  }

  function modalStruk(o, judul) {
    const kembali = (o.payments || []).reduce((a, p) => a + Number(p.change_given || 0), 0);
    bukaModal(
      `<h3>${esc(judul)}</h3>
       ${kembali ? `<div class="kembali-besar">Kembalian <b>${rp(kembali)}</b></div>` : ""}
       <div class="pratinjau kertas-${S.kertas}">${htmlStruk(o, { kasir: S.shift?.kasir })}</div>
       <div class="kaki"><button class="btn garis" data-m="tutup">Selesai</button>
       <button class="btn" data-m="cetak">🖨 Cetak struk</button></div>`,
      { cetak: () => cetak(htmlStruk(o, { kasir: S.shift?.kasir })) },
    );
  }

  function modalPengaturan() {
    bukaModal(
      `<h3>Pengaturan struk</h3>
       <div class="label">Lebar kertas printer</div>
       <div class="seg besar">
         <button class="${S.kertas === "58" ? "aktif" : ""}" data-m="kertas" data-v="58">58 mm</button>
         <button class="${S.kertas === "80" ? "aktif" : ""}" data-m="kertas" data-v="80">80 mm</button>
       </div>
       <label class="cek"><input type="checkbox" data-m="otomatis" ${S.cetakOtomatis ? "checked" : ""} /> Langsung buka dialog cetak setelah bayar</label>
       <p class="redup">Logo, header, alamat, dan footer struk diambil dari Data Cabang. Pilih printer struk sebagai printer default Windows supaya cetak lebih cepat.</p>
       <div class="kaki"><button class="btn" data-m="tutup">Tutup</button></div>`,
    );
  }

  async function modalTutupShift() {
    try {
      await muatShift();
    } catch (e) {
      return toast(e.message);
    }
    if (!S.shift) return render();
    const sh = S.shift;
    const terbuka = S.pesanan.length;
    bukaModal(
      `<h3>Tutup shift</h3>
       <p class="redup">Shift ${esc(sh.kasir)} sejak ${tanggalJam(sh.dibuka)}</p>
       <dl class="d-total">
         <div><dt>Transaksi</dt><dd>${sh.jumlah_transaksi}</dd></div>
         <div><dt>Penjualan</dt><dd>${rp(sh.total_penjualan)}</dd></div>
         ${(sh.per_metode || []).map((m) => `<div><dt>· ${esc(NAMA_METODE[m.method] || m.method)} (${m.trx})</dt><dd>${rp(m.total)}</dd></div>`).join("")}
         <div><dt>Modal awal</dt><dd>${rp(sh.modal_awal)}</dd></div>
         <div class="total"><dt>Kas seharusnya</dt><dd>${rp(sh.kas_seharusnya)}</dd></div>
       </dl>
       ${terbuka ? `<div class="peringatan">Masih ada ${terbuka} tagihan terbuka. Tagihan itu tetap terbuka dan bisa dibayar di shift berikutnya.</div>` : ""}
       <form data-mform="tutup-shift">
         <div class="label">Uang tunai di laci (hasil hitung)</div>
         <input class="input besar" name="kas" inputmode="numeric" placeholder="0" required />
         <div class="selisih" data-selisih>Selisih: -</div>
         <div class="label">Catatan (opsional)</div>
         <input class="input" name="catatan" placeholder="mis. uang kecil kurang, setoran ke owner" />
         <div class="galat" data-mgalat></div>
         <div class="kaki"><button type="button" class="btn garis" data-m="tutup">Batal</button>
         <button class="btn">Tutup shift</button></div>
       </form>`,
    );
  }

  // Pindah meja: pilih meja tujuan; bila terisi, tawarkan gabung tagihan.
  let pindah = null;
  function modalPindah(o) {
    pindah = { order: o, terisi: null, sibuk: false };
    renderPindah();
  }
  function renderPindah() {
    const o = pindah.order;
    const asal = judulPesanan(o);
    const t = pindah.terisi;
    const meja = [...S.meja.entries()].sort((a, b) =>
      a[1].localeCompare(b[1], "id", { numeric: true, sensitivity: "base" }),
    );
    bukaModal(
      `<h3>Pindah meja</h3>
       <p class="redup">${esc(asal)} · a.n. ${esc(o.customer_name || "-")} · ${esc(o.order_no)}</p>
       ${
         t
           ? `<div class="peringatan">${esc(t.ke)} masih ada tagihan terbuka (a.n. ${esc(t.atas_nama || "-")}, ${esc(t.order_no)}).
              Gabungkan semua pesanan ${esc(asal)} ke tagihan ${esc(t.ke)}?</div>
              <div class="kaki"><button class="btn garis" data-m="p-batal">Pilih meja lain</button>
              <button class="btn" data-m="p-gabung" ${pindah.sibuk ? "disabled" : ""}>Gabungkan</button></div>`
           : `<div class="pilih-meja">${meja
               .map(([id, nama]) => {
                 const isi = S.pesanan.find((x) => x.table_id === id && x.id !== o.id);
                 const sini = id === o.table_id;
                 return `<button class="${isi ? "terisi" : ""}" data-m="p-meja" data-id="${id}" ${sini || pindah.sibuk ? "disabled" : ""}>
                   <b>${esc(nama)}</b><small>${sini ? "meja ini" : isi ? "terisi" : "kosong"}</small></button>`;
               })
               .join("")}</div>
              <div class="kaki"><button class="btn garis" data-m="tutup">Batal</button></div>`
       }`,
    );
  }
  async function jalankanPindah(mejaId, gabung) {
    pindah.sibuk = true;
    renderPindah();
    try {
      const h = await rpc("pindah_meja", {
        p_order: pindah.order.id,
        p_meja: mejaId,
        p_gabung: gabung,
      });
      if (h.status === "terisi") {
        pindah.terisi = { mejaId, ke: h.ke, order_no: h.order_no, atas_nama: h.atas_nama };
        pindah.sibuk = false;
        return renderPindah();
      }
      tutupModal();
      pindah = null;
      toast(
        h.status === "gabung"
          ? `Pesanan ${h.dari} digabung ke ${h.ke}`
          : `Pindah dari ${h.dari} ke ${h.ke}`,
      );
      S.pilih = h.order_id;
      resetBayar();
      await muatPesanan().catch(() => {});
      render();
    } catch (e) {
      pindah.sibuk = false;
      toast(e.message || "Gagal pindah meja");
      renderPindah();
    }
  }

  // Gabung tagihan rombongan: pilih beberapa tagihan lain untuk digabung ke tagihan ini.
  let gabung = null;
  function modalGabung(o) {
    gabung = { order: o, pilih: new Set(), sibuk: false };
    renderGabung();
  }
  function subtotalOrder(o) {
    return (o.order_items || []).reduce((a, it) => a + Number(it.line_total), 0);
  }
  function renderGabung() {
    const o = gabung.order;
    const lain = S.pesanan.filter((x) => x.id !== o.id);
    const dipilih = lain.filter((x) => gabung.pilih.has(x.id));
    const total = subtotalOrder(o) + dipilih.reduce((a, x) => a + subtotalOrder(x), 0);
    bukaModal(
      `<h3>Gabung tagihan rombongan</h3>
       <p class="redup">Pilih tagihan yang dibayar bersama. Semua item dipindah ke tagihan
         <b>${esc(judulPesanan(o))}</b> (${esc(o.order_no)}), tagihan lain ditutup.</p>
       <div class="pilih-gabung">${lain
         .map(
           (x) => `<label class="${gabung.pilih.has(x.id) ? "aktif" : ""}">
             <input type="checkbox" data-m="g-pilih" data-id="${x.id}" ${gabung.pilih.has(x.id) ? "checked" : ""} ${gabung.sibuk ? "disabled" : ""} />
             <span><b>${esc(judulPesanan(x))}</b><small>${esc(x.order_no)} · a.n. ${esc(x.customer_name || "-")}</small></span>
             <span class="nilai">${rp(subtotalOrder(x))}</span>
           </label>`,
         )
         .join("")}</div>
       <div class="ringkas-gabung"><span>${dipilih.length + 1} tagihan · subtotal gabungan</span><b>${rp(total)}</b></div>
       <div class="kaki"><button class="btn garis" data-m="tutup">Batal</button>
       <button class="btn" data-m="g-ok" ${!dipilih.length || gabung.sibuk ? "disabled" : ""}>Gabungkan ${dipilih.length ? dipilih.length + 1 + " tagihan" : ""}</button></div>`,
    );
  }
  async function jalankanGabung() {
    const asal = [...gabung.pilih];
    if (!asal.length) return;
    gabung.sibuk = true;
    renderGabung();
    try {
      const h = await rpc("gabung_tagihan", { p_tujuan: gabung.order.id, p_asal: asal });
      tutupModal();
      gabung = null;
      toast(`${h.digabung.length} tagihan digabung ke ${h.order_no}`);
      S.pilih = h.order_id;
      resetBayar();
      await muatPesanan().catch(() => {});
      render();
    } catch (e) {
      gabung.sibuk = false;
      toast(e.message || "Gagal menggabung tagihan");
      renderGabung();
    }
  }

  function modalBatal(o) {
    bukaModal(
      `<h3>Batalkan pesanan ${esc(o.order_no)}?</h3>
       <p class="redup">${esc(judulPesanan(o))} · a.n. ${esc(o.customer_name || "-")}. Pesanan yang dibatalkan tidak masuk penjualan dan tidak bisa dibuka lagi.</p>
       <form data-mform="batal">
         <div class="label">Alasan pembatalan</div>
         <input class="input" name="alasan" required placeholder="mis. tamu batal, salah input" />
         <div class="galat" data-mgalat></div>
         <div class="kaki"><button type="button" class="btn garis" data-m="tutup">Kembali</button>
         <button class="btn merah">Batalkan pesanan</button></div>
       </form>`,
    );
  }

  // ---------- Aksi ----------
  async function segarkan() {
    try {
      const lama = pesananTerpilih();
      const tandaLama = lama ? tandaPesanan(lama) : "";
      await muatPesanan();
      S.galat = "";
      renderDaftar();
      const baru = pesananTerpilih();
      if (baru && tandaPesanan(baru) !== tandaLama) {
        // Waiter menambah pesanan saat kasir sedang membuka tagihan ini.
        S.bayar.forEach((b) => (b.terima = ""));
        renderDetail();
        toast("Tagihan " + judulPesanan(baru) + " berubah (ada tambahan). Periksa lagi totalnya.");
      } else if (!baru && lama) {
        renderDetail();
      }
    } catch (e) {
      if (e.status === 401) return keluar("Sesi berakhir. Silakan masuk lagi.");
      S.galat = "Gagal memuat tagihan: " + (e.message || "server tidak menjawab");
      renderDaftar();
    }
  }

  async function bayar() {
    const o = pesananTerpilih();
    if (!o || S.sibuk) return;
    const t = hitung(o);
    const r = rincianBayar(t.total);
    if (r.galat) return toast(r.galat);
    if (t.disc > 0 && !S.diskon.alasan.trim()) return toast("Isi alasan diskon");
    S.sibuk = true;
    perbaruiAngka();
    try {
      const hasil = await rpc("kasir_bayar", {
        p_bayar: {
          order_id: o.id,
          diskon: t.disc,
          alasan_diskon: S.diskon.alasan.trim(),
          total_diharapkan: t.total,
          pembayaran: r.rows
            .filter((x) => x.nominal > 0)
            .map((x) => ({
              method: x.method,
              amount: x.nominal,
              cash_received: x.method === "tunai" ? x.terimaAngka : null,
              reference_no: x.method === "tunai" ? null : x.ref.trim() || null,
            })),
        },
      });
      const lunas = {
        ...o,
        closed_at: hasil.dibayar_pada,
        subtotal: hasil.subtotal,
        discount_total: hasil.diskon,
        service_charge_total: hasil.service,
        tax_total: hasil.pajak,
        grand_total: hasil.grand_total,
        payments: r.rows
          .filter((x) => x.nominal > 0)
          .map((x) => ({
            method: x.method,
            amount: x.nominal,
            cash_received: x.method === "tunai" ? x.terimaAngka : null,
            change_given: x.method === "tunai" ? x.terimaAngka - x.nominal : null,
            reference_no: x.method === "tunai" ? null : x.ref.trim() || null,
          })),
      };
      S.pilih = null;
      resetBayar();
      S.sibuk = false;
      await Promise.all([muatPesanan(), muatShift(), muatLunas()]).catch(() => {});
      render();
      modalStruk(lunas, "Lunas · " + judulPesanan(lunas));
      if (S.cetakOtomatis) modalAksi.cetak();
    } catch (e) {
      S.sibuk = false;
      toast(e.message || "Pembayaran gagal");
      if (/berubah/.test(e.message || "")) await segarkan();
      if (/shift/i.test(e.message || "")) {
        await muatShift().catch(() => {});
        render();
      }
      perbaruiAngka();
    }
  }

  function keluar(pesan = "") {
    simpanSesi(null);
    S.tahap = "login";
    S.shift = null;
    S.pilih = null;
    S.galatLogin = pesan;
    tutupModal();
    render();
  }

  // ---------- Event ----------
  $app.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.target.dataset.form;
    const f = new FormData(ev.target);
    if (form === "login") {
      const u = String(f.get("u") || "")
        .trim()
        .toLowerCase();
      S.sibuk = true;
      S.galatLogin = "";
      render();
      try {
        simpanSesi(
          await token(
            { grant_type: "password" },
            {
              email: u.includes("@") ? u : u + "@maremflow.local",
              password: String(f.get("p") || ""),
            },
          ),
        );
        await muatAwal();
        if (S.tahap === "kasir") await muatPesanan();
      } catch (e) {
        simpanSesi(null);
        S.tahap = "login";
        S.galatLogin = e.status === 400 ? "Username atau password salah." : e.message;
      } finally {
        S.sibuk = false;
        render();
      }
    }
    if (form === "buka-shift") {
      const raw = String(f.get("modal") || "").trim();
      S.sibuk = true;
      S.galat = "";
      try {
        S.shift = await rpc("kasir_buka_shift", { p_branch: S.cabang.id, p_modal: bacaRp(raw) });
        S.tahap = "kasir";
        await muatPesanan();
        toast("Shift dibuka dengan modal " + rp(S.shift.modal_awal));
      } catch (e) {
        S.galat = e.message;
        if (/masih punya shift/.test(e.message)) await muatShift().catch(() => {});
      } finally {
        S.sibuk = false;
        render();
      }
    }
  });

  $app.addEventListener("input", (ev) => {
    const el = ev.target;
    const k = el.dataset.f;
    if (!k) return;
    if (k === "diskon") S.diskon.nilai = el.value;
    else if (k === "alasan") S.diskon.alasan = el.value;
    else {
      const i = Number(el.dataset.i);
      if (S.bayar[i]) S.bayar[i][k] = el.value;
    }
    perbaruiAngka();
  });

  $app.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && ev.target.dataset && ev.target.dataset.f) {
      ev.preventDefault();
      bayar();
    }
  });

  $app.addEventListener("click", async (ev) => {
    const el = ev.target.closest("[data-aksi]");
    if (!el) return;
    const a = el.dataset.aksi;
    const i = Number(el.dataset.i);
    switch (a) {
      case "keluar":
        return keluar();
      case "pengaturan":
        return modalPengaturan();
      case "tutup-shift":
        return modalTutupShift();
      case "isi-modal": {
        const inp = $app.querySelector("input[name=modal]");
        if (inp) inp.value = angka(el.dataset.v);
        return;
      }
      case "tab":
        S.tab = el.dataset.v;
        if (S.tab === "lunas") {
          try {
            await muatLunas();
          } catch (e) {
            toast(e.message);
          }
        }
        return render();
      case "pilih":
        if (S.pilih !== el.dataset.id) {
          S.pilih = el.dataset.id;
          resetBayar();
        }
        renderDaftar();
        renderDetail();
        $app.querySelector('[data-f="terima"]')?.focus();
        return;
      case "lihat-struk": {
        const o = S.lunas.find((x) => x.id === el.dataset.id);
        if (o) modalStruk(o, "Struk " + o.order_no);
        return;
      }
      case "mode-diskon":
        if (S.diskon.mode !== el.dataset.v) S.diskon.nilai = "";
        S.diskon.mode = el.dataset.v;
        return renderDetail();
      case "metode":
        S.bayar[i].method = el.dataset.v;
        renderDetail();
        $app
          .querySelector(`[data-f="${el.dataset.v === "tunai" ? "terima" : "ref"}"][data-i="${i}"]`)
          ?.focus();
        return;
      case "terima":
        S.bayar[i].terima = el.dataset.v ? angka(el.dataset.v) : "";
        renderDetail();
        return;
      case "tambah-bayar": {
        const o = pesananTerpilih();
        if (!o) return;
        // Baris yang tadinya "sisa" diberi nominal setengah tagihan sebagai awal.
        const total = hitung(o).total;
        const r = rincianBayar(total);
        const last = S.bayar[S.bayar.length - 1];
        last.amount = angka(Math.round(r.rows[r.rows.length - 1].nominal / 2));
        const pakai = new Set(S.bayar.map((b) => b.method));
        const lain = METODE.map((m) => m[0]).find((m) => !pakai.has(m) && m !== "tunai") || "qris";
        S.bayar.push({ method: lain, amount: "", terima: "", ref: "" });
        renderDetail();
        $app.querySelector(`[data-f="amount"][data-i="${S.bayar.length - 2}"]`)?.focus();
        return;
      }
      case "hapus-bayar":
        S.bayar.splice(i, 1);
        if (S.bayar.length === 1) S.bayar[0].amount = "";
        return renderDetail();
      case "bayar":
        return bayar();
      case "pindah": {
        const o = pesananTerpilih();
        if (o) modalPindah(o);
        return;
      }
      case "gabung": {
        const o = pesananTerpilih();
        if (o) modalGabung(o);
        return;
      }
      case "batal": {
        const o = pesananTerpilih();
        if (o) modalBatal(o);
        return;
      }
    }
  });

  // Modal
  $modal.addEventListener("click", (ev) => {
    if (ev.target === $modal) return tutupModal();
    const el = ev.target.closest("[data-m]");
    if (!el) return;
    const m = el.dataset.m;
    if (m === "tutup") tutupModal();
    if (m === "p-meja" && pindah) jalankanPindah(el.dataset.id, false);
    if (m === "p-gabung" && pindah) jalankanPindah(pindah.terisi.mejaId, true);
    if (m === "p-batal" && pindah) {
      pindah.terisi = null;
      renderPindah();
    }
    if (m === "g-pilih" && gabung) {
      if (el.checked) gabung.pilih.add(el.dataset.id);
      else gabung.pilih.delete(el.dataset.id);
      renderGabung();
    }
    if (m === "g-ok" && gabung) jalankanGabung();
    if (m === "cetak") modalAksi.cetak?.();
    if (m === "kertas") {
      S.kertas = el.dataset.v;
      localStorage.setItem("egc-kasir-kertas", S.kertas);
      modalPengaturan();
    }
    if (m === "otomatis") {
      S.cetakOtomatis = el.checked;
      localStorage.setItem("egc-kasir-cetak-otomatis", el.checked ? "1" : "0");
    }
  });

  $modal.addEventListener("input", (ev) => {
    if (ev.target.name === "kas" && S.shift) {
      const sel = bacaRp(ev.target.value) - Number(S.shift.kas_seharusnya);
      const el = $modal.querySelector("[data-selisih]");
      if (el) {
        el.textContent =
          "Selisih: " + (sel === 0 ? "pas" : (sel > 0 ? "lebih " : "kurang ") + rp(Math.abs(sel)));
        el.className = "selisih " + (sel === 0 ? "pas" : sel > 0 ? "lebih" : "kurang");
      }
    }
  });

  $modal.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.target.dataset.mform;
    const f = new FormData(ev.target);
    const $g = $modal.querySelector("[data-mgalat]");
    const tombol = ev.target.querySelector("button:not([type=button])");
    if (tombol) tombol.disabled = true;
    try {
      if (form === "tutup-shift") {
        const hasil = await rpc("kasir_tutup_shift", {
          p_branch: S.cabang.id,
          p_kas_terhitung: bacaRp(f.get("kas")),
          p_catatan: String(f.get("catatan") || ""),
        });
        S.shift = null;
        S.tahap = "shift";
        S.pilih = null;
        render();
        bukaModal(
          `<h3>Shift ditutup</h3>
           <div class="pratinjau kertas-${S.kertas}">${htmlLaporanShift(hasil)}</div>
           <div class="kaki"><button class="btn garis" data-m="tutup">Selesai</button>
           <button class="btn" data-m="cetak">🖨 Cetak laporan</button></div>`,
          { cetak: () => cetak(htmlLaporanShift(hasil)) },
        );
      }
      if (form === "batal") {
        const o = pesananTerpilih();
        if (!o) return tutupModal();
        await rpc("kasir_batal", { p_order: o.id, p_alasan: String(f.get("alasan") || "") });
        tutupModal();
        S.pilih = null;
        toast("Pesanan " + o.order_no + " dibatalkan");
        await segarkan();
        renderDetail();
      }
    } catch (e) {
      if ($g) $g.textContent = e.message;
      if (tombol) tombol.disabled = false;
    }
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !$modal.hidden) tutupModal();
  });

  setInterval(() => {
    if (S.tahap === "kasir" && document.visibilityState === "visible" && !S.sibuk) segarkan();
  }, INTERVAL);

  aturKertas();
  (async () => {
    if (S.sesi) {
      try {
        await muatAwal();
        if (S.tahap === "kasir") await muatPesanan();
      } catch (e) {
        S.tahap = "login";
        if (e.status === 403) S.galatLogin = e.message;
        else if (e.status !== 401 && e.status !== 400) S.galatLogin = e.message;
      }
    }
    render();
  })();
})();
