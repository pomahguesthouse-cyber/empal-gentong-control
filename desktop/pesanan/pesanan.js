// Halaman "Pesanan Masuk" (server cabang lokal): daftar pesanan berstatus open
// per meja, diperbarui otomatis. Hanya baca. Disajikan egc-server di /pesanan/.
// Memakai sesi login aplikasi cabang (localStorage "egc-lokal-auth") bila ada.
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
  const SESI_APP = "egc-lokal-auth"; // sesi aplikasi cabang (supabase-js)
  const PERAN_BOLEH = ["owner", "manager", "kasir", "dapur", "waiter"];
  const INTERVAL = 5000;

  const $app = document.getElementById("app");
  const $toast = document.getElementById("toast");

  const S = {
    sesi: bacaSesi(),
    siap: false,
    cabang: null,
    meja: new Map(),
    pesanan: [],
    dikenal: null, // Map id pesanan -> jumlah item (untuk deteksi pesanan baru/tambahan)
    baru: new Set(),
    filter: "semua",
    galat: "",
    galatLogin: "",
    sibuk: false,
    bunyi: localStorage.getItem("egc-pesanan-bunyi") !== "0",
    terakhir: null,
  };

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
  function toast(p) {
    $toast.textContent = p;
    $toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($toast.hidden = true), 3000);
  }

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
    // Aplikasi cabang di tab lain bisa memperbarui sesi; selalu baca yang terbaru.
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

  // ---------- Bunyi notifikasi ----------
  let audio;
  function bunyi() {
    if (!S.bunyi) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = audio.currentTime;
      [0, 0.18].forEach((d, i) => {
        const o = audio.createOscillator();
        const g = audio.createGain();
        o.frequency.value = i ? 1175 : 880;
        g.gain.setValueAtTime(0.0001, t0 + d);
        g.gain.exponentialRampToValueAtTime(0.3, t0 + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.16);
        o.connect(g).connect(audio.destination);
        o.start(t0 + d);
        o.stop(t0 + d + 0.18);
      });
    } catch {
      /* browser tanpa audio */
    }
  }

  // ---------- Data ----------
  async function muatAwal() {
    const [peran, info, sehat] = await Promise.all([
      api("/rest/v1/rpc/app_role", { method: "POST", body: "{}" }),
      api("/egc/info"),
      fetch("/egc/health")
        .then((r) => r.json())
        .catch(() => ({})),
    ]);
    if (!PERAN_BOLEH.includes(peran)) {
      throw new GalatApi(
        "Akun ini (" + (peran || "tanpa peran") + ") tidak boleh membuka halaman ini.",
        403,
      );
    }
    S.cabang = { id: info.branch_id, nama: sehat.nama || info.branch_code || "Cabang" };
    const meja = await api(
      "/rest/v1/tables?select=id,name&branch_id=eq." + encodeURIComponent(S.cabang.id),
    );
    S.meja = new Map(meja.map((m) => [m.id, m.name]));
    S.siap = true;
  }

  async function muatPesanan() {
    const b = encodeURIComponent(S.cabang.id);
    const data = await api(
      "/rest/v1/orders?select=id,order_no,table_id,order_type,customer_name,guest_count,grand_total,created_at," +
        "order_items(id,name_snapshot,qty,notes,order_item_modifiers(name_snapshot))" +
        "&branch_id=eq." +
        b +
        "&status=eq.open&voided_at=is.null&order=created_at.asc",
    );
    // Urutan sesuai waktu masuk (urutan simpan); item TAMBAHAN dikumpulkan di bawah.
    const tambahan = (it) => /^TAMBAHAN/.test(it.notes || "");
    for (const o of data) {
      const items = o.order_items || [];
      o.order_items = [...items.filter((it) => !tambahan(it)), ...items.filter(tambahan)];
    }
    const peta = new Map(data.map((o) => [o.id, (o.order_items || []).length]));
    if (S.dikenal) {
      let ada = false;
      for (const [id, n] of peta) {
        const lama = S.dikenal.get(id);
        if (lama === undefined || n > lama) {
          S.baru.add(id);
          ada = true;
          setTimeout(() => {
            S.baru.delete(id);
          }, 6000);
        }
      }
      if (ada) {
        bunyi();
        toast("Ada pesanan baru / tambahan");
      }
    }
    S.dikenal = peta;
    S.pesanan = data;
    S.terakhir = new Date();
    S.galat = "";
  }

  async function segarkan() {
    try {
      await muatPesanan();
    } catch (e) {
      if (e.status === 401 || e.status === 400) {
        simpanSesi(null);
        S.siap = false;
        S.galatLogin = "Sesi berakhir. Silakan masuk lagi.";
      } else {
        S.galat = "Gagal memuat pesanan: " + (e.message || "server tidak menjawab");
      }
    }
    render();
  }

  // ---------- Tampilan ----------
  function lamaMenit(t) {
    return Math.max(0, Math.floor((Date.now() - new Date(t).getTime()) / 60000));
  }

  function vLogin() {
    return `<div class="login">
      ${vLogo()}
      <h1>Pesanan Masuk</h1>
      <p>Masuk dengan akun cabang</p>
      <form data-form="login">
        <input class="input" name="u" placeholder="Username" autocomplete="username" autocapitalize="none" required />
        <input class="input" name="p" type="password" placeholder="Password" autocomplete="current-password" required />
        ${S.galatLogin ? `<div class="galat">${esc(S.galatLogin)}</div>` : ""}
        <button class="btn" ${S.sibuk ? "disabled" : ""}>${S.sibuk ? "Masuk…" : "Masuk"}</button>
      </form>
    </div>`;
  }

  function vTiket(o) {
    const bungkus = !o.table_id;
    const judul = bungkus ? "Bungkus" : S.meja.get(o.table_id) || "Meja ?";
    const m = lamaMenit(o.created_at);
    const items = o.order_items || [];
    const jumlah = items.reduce((a, b) => a + b.qty, 0);
    return `<article class="tiket ${S.baru.has(o.id) ? "baru" : ""}">
      <header class="${bungkus ? "bungkus" : ""}"><b>${esc(judul)}</b><small>${esc(o.order_no)}<br />${jam(o.created_at)}</small></header>
      <div class="meta"><span>a.n. <b>${esc(o.customer_name || "-")}</b> · ${o.guest_count} tamu</span>
        <span class="lama ${m >= 20 ? "telat" : ""}">${m < 1 ? "baru saja" : m + " mnt"}</span></div>
      <ul>${items
        .map((it) => {
          const tambahan = /^TAMBAHAN/.test(it.notes || "");
          const mods = (it.order_item_modifiers || []).map((x) => x.name_snapshot).join(", ");
          return `<li class="${tambahan ? "tambahan" : ""}"><span class="q">${it.qty}×</span>
            <span class="n">${esc(it.name_snapshot)}${mods ? `<small>${esc(mods)}</small>` : ""}${
              it.notes ? `<small class="catat">${esc(it.notes)}</small>` : ""
            }</span></li>`;
        })
        .join("")}</ul>
      <footer><span>${jumlah} item</span><span>${rp(o.grand_total)}</span></footer>
    </article>`;
  }

  function vPapan() {
    const daftar = S.pesanan.filter(
      (o) =>
        S.filter === "semua" ||
        (S.filter === "meja" && o.table_id) ||
        (S.filter === "bungkus" && !o.table_id),
    );
    const nMeja = S.pesanan.filter((o) => o.table_id).length;
    const nBungkus = S.pesanan.length - nMeja;
    return `<div class="hal lebar">
      <header class="atas">
        <h1>Pesanan Masuk<small>${esc(S.cabang.nama)}</small></h1>
        <button data-aksi="bunyi">${S.bunyi ? "🔔 Bunyi" : "🔕 Senyap"}</button>
        <a href="/">← Aplikasi cabang</a>
      </header>
      <main class="isi" style="padding-bottom:20px">
        ${S.galat ? `<div class="galat-bar">${esc(S.galat)}</div>` : ""}
        <div class="saring">
          <button class="chip ${S.filter === "semua" ? "aktif" : ""}" data-aksi="filter" data-v="semua">Semua (${S.pesanan.length})</button>
          <button class="chip ${S.filter === "meja" ? "aktif" : ""}" data-aksi="filter" data-v="meja">Makan di tempat (${nMeja})</button>
          <button class="chip ${S.filter === "bungkus" ? "aktif" : ""}" data-aksi="filter" data-v="bungkus">Bungkus (${nBungkus})</button>
          <span class="info-kecil">Diperbarui otomatis${S.terakhir ? " · " + jam(S.terakhir) : ""}</span>
        </div>
        ${
          daftar.length
            ? `<div class="papan">${daftar.map(vTiket).join("")}</div>`
            : `<div class="kosong">Belum ada pesanan terbuka.</div>`
        }
      </main>
    </div>`;
  }

  function render() {
    if (!S.siap) {
      const fokus = document.activeElement && document.activeElement.name;
      const nilai = $app.querySelector("input[name=u]")?.value;
      $app.innerHTML = vLogin();
      if (nilai) $app.querySelector("input[name=u]").value = nilai;
      if (fokus) $app.querySelector(`input[name=${fokus}]`)?.focus();
      return;
    }
    const y = window.scrollY;
    $app.innerHTML = vPapan();
    window.scrollTo(0, y);
  }

  // ---------- Event ----------
  $app.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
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
            email: u.includes("@") ? u : u + "@empalgentong.local",
            password: String(f.get("p") || ""),
          },
        ),
      );
      await muatAwal();
      await muatPesanan();
    } catch (e) {
      simpanSesi(null);
      S.galatLogin = e.status === 400 ? "Username atau password salah." : e.message;
    } finally {
      S.sibuk = false;
      render();
    }
  });

  $app.addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-aksi]");
    if (!el) return;
    if (el.dataset.aksi === "filter") S.filter = el.dataset.v;
    if (el.dataset.aksi === "bunyi") {
      S.bunyi = !S.bunyi;
      localStorage.setItem("egc-pesanan-bunyi", S.bunyi ? "1" : "0");
      if (S.bunyi) bunyi(); // klik pertama juga membuka izin audio browser
    }
    render();
  });

  setInterval(() => {
    if (S.siap && document.visibilityState === "visible") segarkan();
  }, INTERVAL);
  // Perbarui label "x mnt" walau data tidak berubah.
  setInterval(() => S.siap && render(), 30000);

  (async () => {
    if (S.sesi) {
      try {
        await muatAwal();
        await muatPesanan();
      } catch (e) {
        S.siap = false;
        if (e.status === 403) S.galatLogin = e.message;
      }
    }
    render();
  })();
})();
