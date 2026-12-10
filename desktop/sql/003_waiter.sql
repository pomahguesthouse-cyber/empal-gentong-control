-- =====================================================================
-- Aplikasi waiter (khusus server cabang lokal).
-- - Meja contoh "Meja 1".."Meja 10" untuk cabang yang belum punya meja.
-- - Fungsi waiter_kirim_pesanan: satu-satunya jalan waiter membuat pesanan.
--   Harga dihitung di database (bukan dari HP), dan pesanan tambahan untuk
--   meja yang masih terbuka digabung ke pesanan itu dengan catatan "TAMBAHAN".
-- =====================================================================
SET search_path = public;

CREATE OR REPLACE FUNCTION public.egc_isi_meja_contoh(p_branch uuid)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  n int := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM tables WHERE branch_id = p_branch) THEN
    RETURN 0;
  END IF;
  INSERT INTO tables (branch_id, name, capacity, area)
  SELECT p_branch, 'Meja ' || i, CASE WHEN i <= 6 THEN 4 ELSE 6 END,
         CASE WHEN i <= 6 THEN 'Dalam' ELSE 'Luar' END
  FROM generate_series(1, 10) AS i;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$function$;
REVOKE ALL ON FUNCTION public.egc_isi_meja_contoh(uuid) FROM PUBLIC, anon, authenticated;

SELECT public.egc_isi_meja_contoh(id) FROM public.branches;

-- Pesanan meja yang masih terbuka dicari per cabang + meja.
CREATE INDEX IF NOT EXISTS idx_orders_meja_open
  ON public.orders (branch_id, table_id) WHERE status = 'open' AND voided_at IS NULL;

/*
  p_pesanan:
  {
    "branch_id": uuid,
    "order_type": "dine_in" | "takeaway",
    "table_id": uuid | null,          -- wajib untuk dine_in
    "customer_name": text,            -- wajib
    "guest_count": int,
    "items": [
      { "menu_item_id": uuid, "variant_id": uuid|null, "qty": int,
        "modifier_ids": [uuid], "notes": text|null }
    ]
  }
  Hasil: { order_id, order_no, tambahan (bool), jumlah_item, grand_total }
*/
CREATE OR REPLACE FUNCTION public.waiter_kirim_pesanan(p_pesanan jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_role text := app_role();
  v_user uuid := app_user_id();
  v_branch uuid := nullif(p_pesanan->>'branch_id', '')::uuid;
  v_type text := coalesce(nullif(p_pesanan->>'order_type', ''), 'dine_in');
  v_table uuid := nullif(p_pesanan->>'table_id', '')::uuid;
  v_nama text := btrim(coalesce(p_pesanan->>'customer_name', ''));
  v_tamu int := greatest(coalesce(nullif(p_pesanan->>'guest_count', '')::int, 1), 1);
  v_cabang branches%ROWTYPE;
  v_order orders%ROWTYPE;
  v_tambahan boolean := false;
  v_item jsonb;
  v_menu record;
  v_var_id uuid;
  v_var_nama text;
  v_var_delta bigint;
  v_mod record;
  v_qty int;
  v_harga bigint;
  v_mod_total bigint;
  v_catatan text;
  v_oi uuid;
  v_jumlah int := 0;
  v_seq int;
  v_sub bigint;
  v_disc bigint;
  v_service bigint;
  v_tax bigint;
BEGIN
  IF v_role IS NULL OR NOT (v_role = ANY (ARRAY['owner','manager','kasir','waiter'])) THEN
    RAISE EXCEPTION 'Akun ini tidak boleh membuat pesanan' USING ERRCODE = '42501';
  END IF;
  IF v_branch IS NULL OR NOT akses_cabang(v_branch) THEN
    RAISE EXCEPTION 'Akun ini tidak punya akses ke cabang ini' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_cabang FROM branches WHERE id = v_branch AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cabang tidak ditemukan atau tidak aktif' USING ERRCODE = 'P0002';
  END IF;
  IF v_type NOT IN ('dine_in', 'takeaway') THEN
    RAISE EXCEPTION 'Jenis pesanan tidak dikenal: %', v_type USING ERRCODE = '22023';
  END IF;
  IF v_nama = '' THEN
    RAISE EXCEPTION 'Nama pemesan wajib diisi' USING ERRCODE = '22023';
  END IF;
  IF v_type = 'dine_in' THEN
    IF v_table IS NULL THEN
      RAISE EXCEPTION 'Nomor meja wajib dipilih' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM tables WHERE id = v_table AND branch_id = v_branch;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Meja tidak ditemukan di cabang ini' USING ERRCODE = '22023';
    END IF;
  ELSE
    v_table := NULL;
  END IF;
  IF jsonb_typeof(p_pesanan->'items') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_pesanan->'items') = 0 THEN
    RAISE EXCEPTION 'Pilih minimal satu menu' USING ERRCODE = '22023';
  END IF;

  -- Satu pesanan per cabang dalam satu waktu: nomor urut dan penggabungan meja aman.
  PERFORM pg_advisory_xact_lock(hashtext('egc_order_' || v_branch::text));

  IF v_table IS NOT NULL THEN
    SELECT * INTO v_order FROM orders
     WHERE branch_id = v_branch AND table_id = v_table
       AND status = 'open' AND voided_at IS NULL
     ORDER BY created_at DESC LIMIT 1
     FOR UPDATE;
    v_tambahan := FOUND;
  END IF;

  IF NOT v_tambahan THEN
    SELECT count(*) + 1 INTO v_seq FROM orders
     WHERE branch_id = v_branch
       AND created_at >= date_trunc('day', now())
       AND created_at < date_trunc('day', now()) + interval '1 day';
    INSERT INTO orders (branch_id, order_no, table_id, order_type, guest_count,
                        customer_name, status, created_by)
    VALUES (v_branch,
            v_cabang.code || '-' || to_char(now(), 'YYMMDD') || '-' || lpad(v_seq::text, 3, '0'),
            v_table, v_type, v_tamu, v_nama, 'open', v_user)
    RETURNING * INTO v_order;
  ELSE
    UPDATE orders SET guest_count = greatest(guest_count, v_tamu),
                      customer_name = coalesce(nullif(customer_name, ''), v_nama)
     WHERE id = v_order.id;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_pesanan->'items') LOOP
    v_qty := coalesce(nullif(v_item->>'qty', '')::int, 0);
    IF v_qty < 1 OR v_qty > 999 THEN
      RAISE EXCEPTION 'Jumlah menu tidak valid' USING ERRCODE = '22023';
    END IF;

    SELECT m.id, m.name, coalesce(bm.price_override, m.base_price) AS harga
      INTO v_menu
      FROM menu_items m
      LEFT JOIN branch_menu bm ON bm.menu_item_id = m.id AND bm.branch_id = v_branch
     WHERE m.id = nullif(v_item->>'menu_item_id', '')::uuid
       AND m.is_active AND coalesce(bm.is_available, true);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Menu tidak tersedia lagi. Muat ulang daftar menu.' USING ERRCODE = '22023';
    END IF;
    v_harga := v_menu.harga;

    v_var_id := NULL;
    v_var_nama := NULL;
    IF nullif(v_item->>'variant_id', '') IS NOT NULL THEN
      SELECT id, name, price_delta INTO v_var_id, v_var_nama, v_var_delta FROM menu_variants
       WHERE id = (v_item->>'variant_id')::uuid AND menu_item_id = v_menu.id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Varian "%" tidak cocok', v_menu.name USING ERRCODE = '22023';
      END IF;
      v_harga := v_harga + v_var_delta;
    END IF;

    v_catatan := nullif(btrim(coalesce(v_item->>'notes', '')), '');
    IF v_tambahan THEN
      v_catatan := 'TAMBAHAN' || coalesce(' - ' || v_catatan, '');
    END IF;

    INSERT INTO order_items (order_id, menu_item_id, variant_id, name_snapshot,
                             unit_price_snapshot, qty, notes)
    VALUES (v_order.id, v_menu.id, v_var_id,
            v_menu.name || coalesce(' (' || v_var_nama || ')', ''),
            v_harga, v_qty, v_catatan)
    RETURNING id INTO v_oi;

    v_mod_total := 0;
    FOR v_mod IN
      SELECT md.id, md.name, md.price_delta
        FROM modifiers md
        JOIN item_modifiers im ON im.modifier_group_id = md.group_id AND im.menu_item_id = v_menu.id
       WHERE md.id IN (SELECT (jsonb_array_elements_text(coalesce(v_item->'modifier_ids', '[]'::jsonb)))::uuid)
    LOOP
      INSERT INTO order_item_modifiers (order_item_id, modifier_id, name_snapshot, price_snapshot)
      VALUES (v_oi, v_mod.id, v_mod.name, v_mod.price_delta);
      v_mod_total := v_mod_total + v_mod.price_delta;
    END LOOP;

    UPDATE order_items SET line_total = (unit_price_snapshot + v_mod_total) * qty - discount
     WHERE id = v_oi;
    v_jumlah := v_jumlah + v_qty;
  END LOOP;

  -- Hitung ulang total pesanan. Service dari (subtotal - diskon); pajak dari
  -- (subtotal - diskon + service). Kasir tetap bisa menghitung ulang saat bayar.
  SELECT coalesce(sum(line_total), 0) INTO v_sub FROM order_items WHERE order_id = v_order.id;
  SELECT discount_total INTO v_disc FROM orders WHERE id = v_order.id;
  v_service := round((v_sub - v_disc) * v_cabang.service_charge_rate / 100.0);
  v_tax := round((v_sub - v_disc + v_service) * v_cabang.tax_rate / 100.0);
  UPDATE orders SET subtotal = v_sub,
                    service_charge_total = v_service,
                    tax_total = v_tax,
                    grand_total = v_sub - v_disc + v_service + v_tax
   WHERE id = v_order.id
   RETURNING * INTO v_order;

  INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, after_json)
  VALUES (v_branch, v_user,
          CASE WHEN v_tambahan THEN 'waiter_tambah_pesanan' ELSE 'waiter_pesanan_baru' END,
          'orders', v_order.id, p_pesanan);

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'order_no', v_order.order_no,
    'tambahan', v_tambahan,
    'jumlah_item', v_jumlah,
    'grand_total', v_order.grand_total
  );
END
$function$;
REVOKE ALL ON FUNCTION public.waiter_kirim_pesanan(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.waiter_kirim_pesanan(jsonb) TO authenticated;
