-- =====================================================================
-- Pindah meja (khusus server cabang lokal).
-- - pindah_meja: memindahkan tagihan terbuka ke meja lain. Bila meja tujuan
--   masih punya tagihan terbuka, fungsi hanya memberi tahu (terisi = true);
--   dengan p_gabung = true semua item dipindah ke tagihan meja tujuan dan
--   tagihan asal dihapus (bukan void, supaya tidak tercatat sebagai batal).
-- - gabung_tagihan: menggabung tagihan beberapa meja sekaligus (rombongan).
-- - waiter_kirim_pesanan: nomor urut pesanan memakai nomor terbesar hari ini.
-- =====================================================================
SET search_path = public;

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
    -- Nomor urut = nomor terbesar hari ini + 1 (bukan jumlah pesanan), supaya
    -- tidak dobel setelah ada pesanan yang digabung ke meja lain (dihapus).
    SELECT coalesce(max(substring(order_no FROM '-(\d+)$')::int), 0) + 1 INTO v_seq FROM orders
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


CREATE OR REPLACE FUNCTION public.pindah_meja(p_order uuid, p_meja uuid, p_gabung boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_role text := app_role();
  v_user uuid := app_user_id();
  v_order orders%ROWTYPE;
  v_tujuan orders%ROWTYPE;
  v_meja_asal text;
  v_meja_baru text;
  v_sub bigint;
  t record;
  v_jml int;
BEGIN
  IF v_role IS NULL OR NOT (v_role = ANY (ARRAY['owner','manager','kasir','waiter'])) THEN
    RAISE EXCEPTION 'Akun ini tidak boleh memindah meja' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_order FROM orders WHERE id = p_order;
  IF NOT FOUND OR NOT akses_cabang(v_order.branch_id) THEN
    RAISE EXCEPTION 'Pesanan tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('egc_order_' || v_order.branch_id::text));
  SELECT * INTO v_order FROM orders WHERE id = p_order FOR UPDATE;
  IF v_order.status <> 'open' OR v_order.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'Hanya tagihan yang belum dibayar yang bisa dipindah' USING ERRCODE = '55000';
  END IF;

  SELECT name INTO v_meja_baru FROM tables WHERE id = p_meja AND branch_id = v_order.branch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meja tujuan tidak ditemukan di cabang ini' USING ERRCODE = '22023';
  END IF;
  IF v_order.table_id IS NOT DISTINCT FROM p_meja THEN
    RAISE EXCEPTION 'Tagihan ini sudah di %', v_meja_baru USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(name, 'Bungkus') INTO v_meja_asal FROM tables WHERE id = v_order.table_id;
  v_meja_asal := coalesce(v_meja_asal, 'Bungkus');

  SELECT * INTO v_tujuan FROM orders
   WHERE branch_id = v_order.branch_id AND table_id = p_meja
     AND status = 'open' AND voided_at IS NULL AND id <> p_order
   ORDER BY created_at DESC LIMIT 1
   FOR UPDATE;

  IF NOT FOUND THEN
    UPDATE orders SET table_id = p_meja, order_type = 'dine_in' WHERE id = p_order;
    INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, after_json)
    VALUES (v_order.branch_id, v_user, 'pindah_meja', 'orders', p_order,
            jsonb_build_object('order_no', v_order.order_no, 'dari', v_meja_asal, 'ke', v_meja_baru));
    RETURN jsonb_build_object('status', 'pindah', 'order_id', p_order, 'order_no', v_order.order_no,
                              'dari', v_meja_asal, 'ke', v_meja_baru);
  END IF;

  IF NOT coalesce(p_gabung, false) THEN
    RETURN jsonb_build_object('status', 'terisi', 'ke', v_meja_baru,
                              'order_no', v_tujuan.order_no, 'atas_nama', v_tujuan.customer_name);
  END IF;

  -- Gabung: item pindah ke tagihan meja tujuan, tagihan asal dihapus.
  UPDATE order_items SET order_id = v_tujuan.id WHERE order_id = p_order;
  GET DIAGNOSTICS v_jml = ROW_COUNT;
  SELECT coalesce(sum(line_total), 0) INTO v_sub FROM order_items WHERE order_id = v_tujuan.id;
  SELECT * INTO t FROM egc_hitung_total(v_sub, least(v_tujuan.discount_total, v_sub), v_tujuan.branch_id);
  UPDATE orders SET guest_count = v_tujuan.guest_count + v_order.guest_count,
                    subtotal = t.subtotal, discount_total = t.diskon,
                    service_charge_total = t.service, tax_total = t.pajak,
                    grand_total = t.grand_total
   WHERE id = v_tujuan.id;
  DELETE FROM orders WHERE id = p_order;
  INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, before_json, after_json)
  VALUES (v_order.branch_id, v_user, 'gabung_meja', 'orders', v_tujuan.id,
          to_jsonb(v_order),
          jsonb_build_object('dari_order', v_order.order_no, 'dari', v_meja_asal,
                             'ke_order', v_tujuan.order_no, 'ke', v_meja_baru, 'jumlah_item', v_jml));
  RETURN jsonb_build_object('status', 'gabung', 'order_id', v_tujuan.id, 'order_no', v_tujuan.order_no,
                            'dari', v_meja_asal, 'ke', v_meja_baru, 'jumlah_item', v_jml);
END
$function$;
REVOKE ALL ON FUNCTION public.pindah_meja(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pindah_meja(uuid, uuid, boolean) TO authenticated;

-- Gabung tagihan beberapa meja sekaligus (rombongan): semua item tagihan
-- p_asal pindah ke tagihan p_tujuan; tagihan asal dihapus.
CREATE OR REPLACE FUNCTION public.gabung_tagihan(p_tujuan uuid, p_asal uuid[])
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_role text := app_role();
  v_user uuid := app_user_id();
  v_tujuan orders%ROWTYPE;
  v_asal orders%ROWTYPE;
  v_id uuid;
  v_sub bigint;
  t record;
  v_tamu int := 0;
  v_jml int := 0;
  v_n int;
  v_daftar jsonb := '[]'::jsonb;
BEGIN
  IF v_role IS NULL OR NOT (v_role = ANY (ARRAY['owner','manager','kasir','waiter'])) THEN
    RAISE EXCEPTION 'Akun ini tidak boleh menggabung tagihan' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_tujuan FROM orders WHERE id = p_tujuan;
  IF NOT FOUND OR NOT akses_cabang(v_tujuan.branch_id) THEN
    RAISE EXCEPTION 'Tagihan tujuan tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;
  -- Buang duplikat dan tagihan tujuan sendiri dari daftar asal.
  p_asal := ARRAY(SELECT DISTINCT x FROM unnest(p_asal) AS x WHERE x IS NOT NULL AND x <> p_tujuan);
  IF coalesce(array_length(p_asal, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Pilih minimal satu tagihan yang digabung' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('egc_order_' || v_tujuan.branch_id::text));
  SELECT * INTO v_tujuan FROM orders WHERE id = p_tujuan FOR UPDATE;
  IF v_tujuan.status <> 'open' OR v_tujuan.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'Tagihan tujuan sudah tidak terbuka' USING ERRCODE = '55000';
  END IF;

  FOREACH v_id IN ARRAY p_asal LOOP
    CONTINUE WHEN v_id = p_tujuan;
    SELECT * INTO v_asal FROM orders WHERE id = v_id FOR UPDATE;
    IF NOT FOUND OR v_asal.branch_id <> v_tujuan.branch_id
       OR v_asal.status <> 'open' OR v_asal.voided_at IS NOT NULL THEN
      RAISE EXCEPTION 'Ada tagihan yang sudah tidak terbuka. Muat ulang lalu coba lagi.' USING ERRCODE = '55000';
    END IF;
    UPDATE order_items SET order_id = p_tujuan WHERE order_id = v_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_jml := v_jml + v_n;
    v_tamu := v_tamu + v_asal.guest_count;
    v_daftar := v_daftar || jsonb_build_object(
      'order_no', v_asal.order_no,
      'meja', coalesce((SELECT name FROM tables WHERE id = v_asal.table_id), 'Bungkus'));
    DELETE FROM orders WHERE id = v_id;
    INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, before_json, after_json)
    VALUES (v_tujuan.branch_id, v_user, 'gabung_meja', 'orders', p_tujuan, to_jsonb(v_asal),
            jsonb_build_object('dari_order', v_asal.order_no, 'ke_order', v_tujuan.order_no, 'jumlah_item', v_n));
  END LOOP;

  SELECT coalesce(sum(line_total), 0) INTO v_sub FROM order_items WHERE order_id = p_tujuan;
  SELECT * INTO t FROM egc_hitung_total(v_sub, least(v_tujuan.discount_total, v_sub), v_tujuan.branch_id);
  UPDATE orders SET guest_count = v_tujuan.guest_count + v_tamu,
                    subtotal = t.subtotal, discount_total = t.diskon,
                    service_charge_total = t.service, tax_total = t.pajak,
                    grand_total = t.grand_total
   WHERE id = p_tujuan;
  RETURN jsonb_build_object('order_id', p_tujuan, 'order_no', v_tujuan.order_no,
                            'digabung', v_daftar, 'jumlah_item', v_jml);
END
$function$;
REVOKE ALL ON FUNCTION public.gabung_tagihan(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gabung_tagihan(uuid, uuid[]) TO authenticated;
