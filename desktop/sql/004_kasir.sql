-- =====================================================================
-- Halaman kasir (khusus server cabang lokal).
-- - kasir_bayar: satu-satunya jalan menandai pesanan lunas. Total dihitung
--   ulang di database (item terbaru + diskon + service + PB1 dari tarif
--   cabang), pembayaran dicatat, dan pesanan ditutup dalam satu transaksi.
-- - kasir_batal: membatalkan (void) pesanan terbuka, khusus owner/manager.
-- - Shift kas: kasir_buka_shift (modal awal), kasir_shift_aktif (ringkasan
--   berjalan), kasir_tutup_shift (kas terhitung vs kas seharusnya). Pembayaran
--   hanya bisa diterima saat akun kasir punya shift terbuka.
-- =====================================================================
SET search_path = public;

-- Total pesanan dihitung dengan rumus yang sama dengan waiter_kirim_pesanan:
-- service dari (subtotal - diskon); pajak dari (subtotal - diskon + service).
CREATE OR REPLACE FUNCTION public.egc_hitung_total(p_sub bigint, p_disc bigint, p_branch uuid)
 RETURNS TABLE(subtotal bigint, diskon bigint, service bigint, pajak bigint, grand_total bigint)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  b branches%ROWTYPE;
  v_svc bigint;
  v_tax bigint;
BEGIN
  SELECT * INTO b FROM branches WHERE id = p_branch;
  v_svc := round((p_sub - p_disc) * coalesce(b.service_charge_rate, 0) / 100.0);
  v_tax := round((p_sub - p_disc + v_svc) * coalesce(b.tax_rate, 0) / 100.0);
  RETURN QUERY SELECT p_sub, p_disc, v_svc, v_tax, p_sub - p_disc + v_svc + v_tax;
END
$function$;
REVOKE ALL ON FUNCTION public.egc_hitung_total(bigint, bigint, uuid) FROM PUBLIC, anon, authenticated;

/*
  p_bayar:
  {
    "order_id": uuid,
    "diskon": int,                 -- nominal rupiah, 0 bila tidak ada
    "alasan_diskon": text,         -- wajib bila diskon > 0
    "total_diharapkan": int,       -- grand total yang dilihat kasir di layar
    "pembayaran": [
      { "method": "tunai"|"qris"|"debit"|"kartu_kredit"|"gofood"|"grabfood"|"shopeefood",
        "amount": int,             -- bagian tagihan yang dibayar dengan metode ini
        "cash_received": int,      -- khusus tunai: uang yang diterima
        "reference_no": text }
    ]
  }
  Jumlah "amount" harus sama persis dengan grand total. Kembalian = cash_received - amount.
  Pesanan dicatat ke shift kasir yang sedang terbuka (orders.shift_id).
  Hasil: { order_id, order_no, subtotal, diskon, service, pajak, grand_total, kembalian, dibayar_pada }
*/
CREATE OR REPLACE FUNCTION public.kasir_bayar(p_bayar jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_role text := app_role();
  v_user uuid := app_user_id();
  v_order orders%ROWTYPE;
  v_id uuid := nullif(p_bayar->>'order_id', '')::uuid;
  v_disc bigint := coalesce(nullif(p_bayar->>'diskon', '')::bigint, 0);
  v_alasan text := nullif(btrim(coalesce(p_bayar->>'alasan_diskon', '')), '');
  v_harap bigint := nullif(p_bayar->>'total_diharapkan', '')::bigint;
  v_sub bigint;
  t record;
  v_p jsonb;
  v_metode text;
  v_jml bigint;
  v_terima bigint;
  v_kembali bigint := 0;
  v_total_bayar bigint := 0;
  v_tunai int := 0;
  v_now timestamptz := now();
  v_shift uuid;
BEGIN
  IF v_role IS NULL OR NOT (v_role = ANY (ARRAY['owner','manager','kasir'])) THEN
    RAISE EXCEPTION 'Akun ini tidak boleh menerima pembayaran' USING ERRCODE = '42501';
  END IF;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Pesanan belum dipilih' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order FROM orders WHERE id = v_id;
  IF NOT FOUND OR NOT akses_cabang(v_order.branch_id) THEN
    RAISE EXCEPTION 'Pesanan tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  -- Kunci yang sama dengan waiter_kirim_pesanan: tambahan dari waiter dan
  -- pembayaran tidak bisa terjadi bersamaan untuk cabang yang sama.
  PERFORM pg_advisory_xact_lock(hashtext('egc_order_' || v_order.branch_id::text));
  SELECT * INTO v_order FROM orders WHERE id = v_id FOR UPDATE;

  SELECT id INTO v_shift FROM shifts
   WHERE user_id = v_user AND branch_id = v_order.branch_id AND closed_at IS NULL
   ORDER BY opened_at DESC LIMIT 1;
  IF v_shift IS NULL THEN
    RAISE EXCEPTION 'Buka shift dulu sebelum menerima pembayaran' USING ERRCODE = '55000';
  END IF;

  IF v_order.status <> 'open' OR v_order.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'Pesanan % sudah % sebelumnya', v_order.order_no,
      CASE WHEN v_order.status = 'paid' THEN 'dibayar' ELSE 'dibatalkan' END
      USING ERRCODE = '55000';
  END IF;

  SELECT coalesce(sum(line_total), 0) INTO v_sub FROM order_items WHERE order_id = v_id;
  IF v_disc < 0 OR v_disc > v_sub THEN
    RAISE EXCEPTION 'Diskon tidak boleh minus atau melebihi subtotal' USING ERRCODE = '22023';
  END IF;
  IF v_disc > 0 AND v_alasan IS NULL THEN
    RAISE EXCEPTION 'Alasan diskon wajib diisi' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO t FROM egc_hitung_total(v_sub, v_disc, v_order.branch_id);
  IF v_harap IS NOT NULL AND v_harap <> t.grand_total THEN
    RAISE EXCEPTION 'Total pesanan berubah (mungkin ada tambahan dari waiter). Periksa lagi tagihannya.'
      USING ERRCODE = '55000';
  END IF;

  IF jsonb_typeof(p_bayar->'pembayaran') IS DISTINCT FROM 'array'
     OR (jsonb_array_length(p_bayar->'pembayaran') = 0 AND t.grand_total > 0) THEN
    RAISE EXCEPTION 'Pilih metode pembayaran' USING ERRCODE = '22023';
  END IF;

  FOR v_p IN SELECT * FROM jsonb_array_elements(p_bayar->'pembayaran') LOOP
    v_metode := v_p->>'method';
    v_jml := coalesce(nullif(v_p->>'amount', '')::bigint, 0);
    IF v_metode IS NULL OR NOT (v_metode = ANY (ARRAY['tunai','qris','debit','kartu_kredit','gofood','grabfood','shopeefood'])) THEN
      RAISE EXCEPTION 'Metode pembayaran tidak dikenal: %', coalesce(v_metode, '-') USING ERRCODE = '22023';
    END IF;
    IF v_jml <= 0 THEN
      RAISE EXCEPTION 'Nominal pembayaran harus lebih dari 0' USING ERRCODE = '22023';
    END IF;
    v_terima := NULL;
    IF v_metode = 'tunai' THEN
      v_tunai := v_tunai + 1;
      v_terima := coalesce(nullif(v_p->>'cash_received', '')::bigint, v_jml);
      IF v_terima < v_jml THEN
        RAISE EXCEPTION 'Uang tunai yang diterima kurang dari tagihan' USING ERRCODE = '22023';
      END IF;
      v_kembali := v_kembali + (v_terima - v_jml);
    END IF;
    v_total_bayar := v_total_bayar + v_jml;
    INSERT INTO payments (order_id, method, amount, reference_no, cash_received, change_given, paid_at)
    VALUES (v_id, v_metode, v_jml,
            nullif(btrim(coalesce(v_p->>'reference_no', '')), ''),
            v_terima,
            CASE WHEN v_metode = 'tunai' THEN v_terima - v_jml END,
            v_now);
  END LOOP;

  IF v_tunai > 1 THEN
    RAISE EXCEPTION 'Pembayaran tunai cukup satu baris' USING ERRCODE = '22023';
  END IF;
  IF v_total_bayar <> t.grand_total THEN
    RAISE EXCEPTION 'Jumlah pembayaran (%) belum sama dengan total tagihan (%)',
      v_total_bayar, t.grand_total USING ERRCODE = '22023';
  END IF;

  UPDATE orders SET subtotal = t.subtotal,
                    discount_total = t.diskon,
                    service_charge_total = t.service,
                    tax_total = t.pajak,
                    grand_total = t.grand_total,
                    status = 'paid',
                    closed_at = v_now,
                    shift_id = v_shift
   WHERE id = v_id;

  INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, after_json)
  VALUES (v_order.branch_id, v_user, 'kasir_bayar', 'orders', v_id,
          p_bayar || jsonb_build_object('grand_total', t.grand_total, 'kembalian', v_kembali));
  IF v_disc > 0 THEN
    INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, after_json)
    VALUES (v_order.branch_id, v_user, 'kasir_diskon', 'orders', v_id,
            jsonb_build_object('diskon', v_disc, 'alasan', v_alasan, 'subtotal', v_sub));
  END IF;

  RETURN jsonb_build_object(
    'order_id', v_id,
    'order_no', v_order.order_no,
    'subtotal', t.subtotal,
    'diskon', t.diskon,
    'service', t.service,
    'pajak', t.pajak,
    'grand_total', t.grand_total,
    'kembalian', v_kembali,
    'dibayar_pada', v_now
  );
END
$function$;
REVOKE ALL ON FUNCTION public.kasir_bayar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kasir_bayar(jsonb) TO authenticated;

-- Membatalkan pesanan terbuka (salah input, tamu batal). Khusus owner/manager.
CREATE OR REPLACE FUNCTION public.kasir_batal(p_order uuid, p_alasan text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_role text := app_role();
  v_order orders%ROWTYPE;
  v_alasan text := nullif(btrim(coalesce(p_alasan, '')), '');
BEGIN
  IF v_role IS NULL OR NOT (v_role = ANY (ARRAY['owner','manager'])) THEN
    RAISE EXCEPTION 'Hanya owner atau manager yang boleh membatalkan pesanan' USING ERRCODE = '42501';
  END IF;
  IF v_alasan IS NULL THEN
    RAISE EXCEPTION 'Alasan pembatalan wajib diisi' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_order FROM orders WHERE id = p_order;
  IF NOT FOUND OR NOT akses_cabang(v_order.branch_id) THEN
    RAISE EXCEPTION 'Pesanan tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('egc_order_' || v_order.branch_id::text));
  SELECT * INTO v_order FROM orders WHERE id = p_order FOR UPDATE;
  IF v_order.status <> 'open' OR v_order.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'Hanya pesanan yang belum dibayar yang bisa dibatalkan' USING ERRCODE = '55000';
  END IF;
  UPDATE orders SET status = 'void', voided_at = now(), void_reason = v_alasan, closed_at = now()
   WHERE id = p_order;
  INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, after_json)
  VALUES (v_order.branch_id, app_user_id(), 'kasir_batal', 'orders', p_order,
          jsonb_build_object('alasan', v_alasan, 'order_no', v_order.order_no,
                             'grand_total', v_order.grand_total));
  RETURN jsonb_build_object('order_id', p_order, 'order_no', v_order.order_no);
END
$function$;
REVOKE ALL ON FUNCTION public.kasir_batal(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kasir_batal(uuid, text) TO authenticated;

-- ===================== Shift kas =====================
-- Satu shift terbuka per akun per cabang. Kas seharusnya = modal awal +
-- semua pembayaran tunai (nominal tagihan, bukan uang diterima) di shift itu.
CREATE UNIQUE INDEX IF NOT EXISTS uq_shifts_user_terbuka
  ON public.shifts (user_id, branch_id) WHERE closed_at IS NULL;

CREATE OR REPLACE FUNCTION public.egc_ringkasan_shift(p_shift uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'id', s.id,
    'branch_id', s.branch_id,
    'kasir', coalesce(u.name, '-'),
    'dibuka', s.opened_at,
    'ditutup', s.closed_at,
    'modal_awal', s.opening_cash,
    'jumlah_transaksi', (SELECT count(*) FROM orders o WHERE o.shift_id = s.id AND o.status = 'paid'),
    'total_penjualan', (SELECT coalesce(sum(o.grand_total), 0) FROM orders o WHERE o.shift_id = s.id AND o.status = 'paid'),
    'total_diskon', (SELECT coalesce(sum(o.discount_total), 0) FROM orders o WHERE o.shift_id = s.id AND o.status = 'paid'),
    'per_metode', coalesce((
      SELECT jsonb_agg(jsonb_build_object('method', x.method, 'total', x.total, 'trx', x.trx) ORDER BY x.total DESC)
        FROM (SELECT p.method, sum(p.amount) AS total, count(*) AS trx
                FROM payments p JOIN orders o ON o.id = p.order_id
               WHERE o.shift_id = s.id AND o.status = 'paid'
               GROUP BY p.method) x), '[]'::jsonb),
    'kas_seharusnya', s.opening_cash + (
      SELECT coalesce(sum(p.amount), 0) FROM payments p JOIN orders o ON o.id = p.order_id
       WHERE o.shift_id = s.id AND o.status = 'paid' AND p.method = 'tunai'),
    'kas_terhitung', s.closing_cash_counted,
    'selisih', s.variance,
    'catatan', s.notes)
  FROM shifts s LEFT JOIN users u ON u.id = s.user_id
  WHERE s.id = p_shift
$function$;
REVOKE ALL ON FUNCTION public.egc_ringkasan_shift(uuid) FROM PUBLIC, anon, authenticated;

-- Shift terbuka milik akun ini di cabang p_branch, dengan ringkasan berjalan (null bila tidak ada).
CREATE OR REPLACE FUNCTION public.kasir_shift_aktif(p_branch uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF app_user_id() IS NULL OR NOT akses_cabang(p_branch) THEN
    RAISE EXCEPTION 'Akun ini tidak punya akses ke cabang ini' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO v_id FROM shifts
   WHERE user_id = app_user_id() AND branch_id = p_branch AND closed_at IS NULL
   ORDER BY opened_at DESC LIMIT 1;
  RETURN CASE WHEN v_id IS NULL THEN NULL ELSE egc_ringkasan_shift(v_id) END;
END
$function$;
REVOKE ALL ON FUNCTION public.kasir_shift_aktif(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kasir_shift_aktif(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.kasir_buka_shift(p_branch uuid, p_modal bigint)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_role text := app_role();
  v_user uuid := app_user_id();
  v_id uuid;
BEGIN
  IF v_role IS NULL OR NOT (v_role = ANY (ARRAY['owner','manager','kasir'])) THEN
    RAISE EXCEPTION 'Akun ini tidak boleh membuka shift kasir' USING ERRCODE = '42501';
  END IF;
  IF p_branch IS NULL OR NOT akses_cabang(p_branch) THEN
    RAISE EXCEPTION 'Akun ini tidak punya akses ke cabang ini' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_modal, -1) < 0 THEN
    RAISE EXCEPTION 'Modal awal tidak boleh kosong atau minus' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM shifts WHERE user_id = v_user AND branch_id = p_branch AND closed_at IS NULL) THEN
    RAISE EXCEPTION 'Akun ini masih punya shift terbuka' USING ERRCODE = '55000';
  END IF;
  INSERT INTO shifts (branch_id, user_id, opening_cash)
  VALUES (p_branch, v_user, p_modal)
  RETURNING id INTO v_id;
  INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, after_json)
  VALUES (p_branch, v_user, 'kasir_buka_shift', 'shifts', v_id, jsonb_build_object('modal_awal', p_modal));
  RETURN egc_ringkasan_shift(v_id);
END
$function$;
REVOKE ALL ON FUNCTION public.kasir_buka_shift(uuid, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kasir_buka_shift(uuid, bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.kasir_tutup_shift(p_branch uuid, p_kas_terhitung bigint, p_catatan text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := app_user_id();
  v_id uuid;
  v_harus bigint;
BEGIN
  IF v_user IS NULL OR NOT akses_cabang(p_branch) THEN
    RAISE EXCEPTION 'Akun ini tidak punya akses ke cabang ini' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_kas_terhitung, -1) < 0 THEN
    RAISE EXCEPTION 'Isi jumlah uang di laci kas' USING ERRCODE = '22023';
  END IF;
  -- Kunci cabang: tidak ada pembayaran yang masuk saat shift ditutup.
  PERFORM pg_advisory_xact_lock(hashtext('egc_order_' || p_branch::text));
  SELECT id INTO v_id FROM shifts
   WHERE user_id = v_user AND branch_id = p_branch AND closed_at IS NULL
   ORDER BY opened_at DESC LIMIT 1
   FOR UPDATE;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Tidak ada shift terbuka' USING ERRCODE = '55000';
  END IF;
  v_harus := (egc_ringkasan_shift(v_id)->>'kas_seharusnya')::bigint;
  UPDATE shifts SET closed_at = now(),
                    closing_cash_counted = p_kas_terhitung,
                    closing_cash_expected = v_harus,
                    variance = p_kas_terhitung - v_harus,
                    notes = nullif(btrim(coalesce(p_catatan, '')), '')
   WHERE id = v_id;
  INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, after_json)
  VALUES (p_branch, v_user, 'kasir_tutup_shift', 'shifts', v_id,
          jsonb_build_object('kas_terhitung', p_kas_terhitung, 'kas_seharusnya', v_harus,
                             'selisih', p_kas_terhitung - v_harus));
  RETURN egc_ringkasan_shift(v_id);
END
$function$;
REVOKE ALL ON FUNCTION public.kasir_tutup_shift(uuid, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kasir_tutup_shift(uuid, bigint, text) TO authenticated;
