-- =====================================================================
-- Manajemen database (khusus server cabang lokal), untuk owner/manager.
-- - Hanya tabel yang ada di egc_kelola_tabel (bukan akun, cabang, audit).
-- - kelola_info     : daftar tabel + kolom (tipe, wajib, relasi, pilihan).
-- - kelola_daftar   : baca baris dengan cari, urut, halaman.
-- - kelola_pilihan  : id + label untuk isian relasi (dropdown).
-- - kelola_simpan   : tambah (p_id null) atau ubah baris.
-- - kelola_hapus    : hapus baris; baris + semua data turunannya (cascade)
--                     disimpan di audit_log supaya bisa dipulihkan.
-- - kelola_riwayat  : riwayat perubahan lewat halaman ini.
-- - kelola_pulihkan : kembalikan data yang dihapus / nilai sebelum diubah.
-- Pembatasan cabang: tabel ber-branch_id (dan anaknya lewat orders) hanya
-- bisa diakses bila akses_cabang() mengizinkan.
-- =====================================================================
SET search_path = public;

DROP FUNCTION IF EXISTS public.kelola_daftar(text, text, text, boolean, int, int);

CREATE TABLE IF NOT EXISTS public.egc_kelola_tabel (
  nama text PRIMARY KEY,
  label text NOT NULL,
  grup text NOT NULL,
  urut int NOT NULL,
  label_kolom text NOT NULL,
  -- cara menemukan cabang baris: 'branch_id', 'order' (lewat order_id) atau null (data pusat)
  cabang text
);
REVOKE ALL ON public.egc_kelola_tabel FROM PUBLIC, anon, authenticated;

INSERT INTO public.egc_kelola_tabel (nama, label, grup, urut, label_kolom, cabang) VALUES
  ('menu_items',          'Menu',            'Menu',      10, 'name',          NULL),
  ('categories',          'Kategori menu',   'Menu',      20, 'name',          NULL),
  ('menu_variants',       'Varian menu',     'Menu',      30, 'name',          NULL),
  ('modifier_groups',     'Grup tambahan',   'Menu',      40, 'name',          NULL),
  ('modifiers',           'Tambahan',        'Menu',      50, 'name',          NULL),
  ('menu_channel_prices', 'Harga ojol',      'Menu',      60, 'channel',       NULL),
  ('promos',              'Promo',           'Menu',      70, 'name',          NULL),
  ('tables',              'Meja',            'Operasional', 110, 'name',       'branch_id'),
  ('devices',             'Perangkat',       'Operasional', 120, 'name',       'branch_id'),
  ('orders',              'Pesanan',         'Transaksi', 210, 'order_no',      'branch_id'),
  ('order_items',         'Item pesanan',    'Transaksi', 220, 'name_snapshot', 'order'),
  ('payments',            'Pembayaran',      'Transaksi', 230, 'method',        'order'),
  ('shifts',              'Shift kas',       'Transaksi', 240, 'opened_at',     'branch_id'),
  ('expenses',            'Biaya',           'Keuangan',  310, 'description',   'branch_id'),
  ('expense_categories',  'Kategori biaya',  'Keuangan',  320, 'name',          NULL)
ON CONFLICT (nama) DO UPDATE SET label = EXCLUDED.label, grup = EXCLUDED.grup, urut = EXCLUDED.urut,
  label_kolom = EXCLUDED.label_kolom, cabang = EXCLUDED.cabang;

-- ---------- pembantu ----------
CREATE OR REPLACE FUNCTION public.egc_kelola_cek(p_tabel text)
 RETURNS public.egc_kelola_tabel LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE t egc_kelola_tabel;
BEGIN
  IF coalesce(app_role(), '') NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Manajemen database hanya untuk owner dan manager' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM egc_kelola_tabel WHERE nama = p_tabel;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tabel % tidak bisa dikelola dari sini', p_tabel USING ERRCODE = '22023';
  END IF;
  RETURN t;
END $function$;

-- Ekspresi SQL (alias "r") yang bernilai true bila baris boleh diakses.
CREATE OR REPLACE FUNCTION public.egc_kelola_saring(t public.egc_kelola_tabel)
 RETURNS text LANGUAGE sql IMMUTABLE
AS $function$
  SELECT CASE t.cabang
    WHEN 'branch_id' THEN 'akses_cabang(r.branch_id)'
    WHEN 'order' THEN 'EXISTS (SELECT 1 FROM orders o WHERE o.id = r.order_id AND akses_cabang(o.branch_id))'
    ELSE 'true' END
$function$;

CREATE OR REPLACE FUNCTION public.egc_kelola_boleh(t public.egc_kelola_tabel, p_id uuid)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE ok boolean;
BEGIN
  EXECUTE format('SELECT %s FROM %I r WHERE r.id = $1', egc_kelola_saring(t), t.nama) INTO ok USING p_id;
  RETURN coalesce(ok, false);
END $function$;

-- Kolom yang tidak boleh diisi dari halaman ini.
CREATE OR REPLACE FUNCTION public.egc_kelola_kolom_kunci(p_kolom text)
 RETURNS boolean LANGUAGE sql IMMUTABLE
AS $function$ SELECT p_kolom IN ('id', 'created_at', 'updated_at') $function$;

-- Baris + semua turunannya yang ikut terhapus (ON DELETE CASCADE), per tabel.
CREATE OR REPLACE FUNCTION public.egc_kelola_cuplik(p_tabel text, p_ids uuid[], p_dalam int DEFAULT 0)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  hasil jsonb := '[]'::jsonb;
  baris jsonb;
  fk record;
  anak_ids uuid[];
  punya_id boolean;
BEGIN
  IF p_dalam > 6 OR coalesce(array_length(p_ids, 1), 0) = 0 THEN RETURN hasil; END IF;
  FOR fk IN
    SELECT c.conrelid::regclass::text AS anak, a.attname AS kolom
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confdeltype = 'c' AND array_length(c.conkey, 1) = 1
      AND c.confrelid = format('public.%I', p_tabel)::regclass
  LOOP
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(x)), ''[]'') FROM %I x WHERE x.%I = ANY ($1)', fk.anak, fk.kolom)
      INTO baris USING p_ids;
    CONTINUE WHEN jsonb_array_length(baris) = 0;
    hasil := hasil || jsonb_build_array(jsonb_build_object('tabel', fk.anak, 'dalam', p_dalam + 1, 'baris', baris));
    SELECT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = fk.anak AND column_name = 'id') INTO punya_id;
    IF punya_id THEN
      SELECT array_agg((e->>'id')::uuid) INTO anak_ids FROM jsonb_array_elements(baris) e;
      hasil := hasil || egc_kelola_cuplik(fk.anak, anak_ids, p_dalam + 1);
    END IF;
  END LOOP;
  RETURN hasil;
END $function$;

-- ---------- info tabel & kolom ----------
CREATE OR REPLACE FUNCTION public.kelola_info()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF coalesce(app_role(), '') NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Manajemen database hanya untuk owner dan manager' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT jsonb_agg(jsonb_build_object(
      'nama', t.nama, 'label', t.label, 'grup', t.grup, 'label_kolom', t.label_kolom,
      'kolom', (
        SELECT jsonb_agg(jsonb_build_object(
          'nama', c.column_name,
          'tipe', CASE WHEN c.data_type = 'ARRAY' THEN 'array' ELSE c.data_type END,
          'boleh_kosong', c.is_nullable = 'YES',
          'ada_bawaan', c.column_default IS NOT NULL,
          'kunci', egc_kelola_kolom_kunci(c.column_name),
          'relasi', (
            SELECT jsonb_build_object('tabel', cf.confrelid::regclass::text,
                                      'dikelola', EXISTS (SELECT 1 FROM egc_kelola_tabel k WHERE k.nama = cf.confrelid::regclass::text))
            FROM pg_constraint cf
            JOIN pg_attribute a ON a.attrelid = cf.conrelid AND a.attnum = cf.conkey[1]
            WHERE cf.contype = 'f' AND cf.conrelid = format('public.%I', t.nama)::regclass
              AND array_length(cf.conkey, 1) = 1 AND a.attname = c.column_name
            LIMIT 1),
          'pilihan', (
            SELECT to_jsonb(regexp_split_to_array(
                     regexp_replace(substring(pg_get_constraintdef(ck.oid) FROM 'ARRAY\[(.*)\]'), '''|::text|\s', '', 'g'), ','))
            FROM pg_constraint ck
            WHERE ck.contype = 'c' AND ck.conrelid = format('public.%I', t.nama)::regclass
              AND pg_get_constraintdef(ck.oid) ~ ('\(' || c.column_name || ' = ANY \(ARRAY\[')
            LIMIT 1)
        ) ORDER BY c.ordinal_position)
        FROM information_schema.columns c
        WHERE c.table_schema = 'public' AND c.table_name = t.nama)
    ) ORDER BY t.urut)
    FROM egc_kelola_tabel t);
END $function$;

-- ---------- baca ----------
CREATE OR REPLACE FUNCTION public.kelola_daftar(
  p_tabel text, p_cari text DEFAULT NULL, p_urut text DEFAULT NULL, p_turun boolean DEFAULT true,
  p_offset int DEFAULT 0, p_limit int DEFAULT 50, p_saring jsonb DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  t egc_kelola_tabel := egc_kelola_cek(p_tabel);
  v_where text := egc_kelola_saring(t);
  v_urut text;
  v_cari text;
  v_total bigint;
  v_rows jsonb;
  v_saring text;
BEGIN
  -- Saringan persis per kolom, mis. {"order_id": "..."}.
  IF jsonb_typeof(p_saring) = 'object' THEN
    SELECT string_agg(format('r.%I::text = %L', c.column_name, p_saring->>c.column_name), ' AND ') INTO v_saring
    FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = t.nama AND p_saring ? c.column_name;
    IF v_saring IS NOT NULL THEN v_where := v_where || ' AND ' || v_saring; END IF;
  END IF;
  SELECT column_name INTO v_urut FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = t.nama AND column_name = p_urut;
  IF v_urut IS NULL THEN
    SELECT column_name INTO v_urut FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = t.nama
      AND column_name IN ('created_at', 'opened_at', 'paid_at', 'date', 'sort_order', 'name')
    ORDER BY array_position(ARRAY['created_at','opened_at','paid_at','date','sort_order','name'], column_name::text)
    LIMIT 1;
  END IF;
  IF nullif(btrim(p_cari), '') IS NOT NULL THEN
    SELECT string_agg(format('r.%I::text ILIKE $1', column_name), ' OR ') INTO v_cari
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = t.nama
      AND (data_type IN ('text', 'bigint', 'integer', 'date') OR column_name = 'id');
    v_where := v_where || ' AND (' || v_cari || ')';
  END IF;
  EXECUTE format('SELECT count(*) FROM %I r WHERE %s', t.nama, v_where)
    INTO v_total USING '%' || btrim(coalesce(p_cari, '')) || '%';
  EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(x)), ''[]'') FROM (SELECT r.* FROM %I r WHERE %s ORDER BY %s %s NULLS LAST, r.id LIMIT %s OFFSET %s) x',
                 t.nama, v_where, coalesce(quote_ident(v_urut), 'r.id'),
                 CASE WHEN p_turun THEN 'DESC' ELSE 'ASC' END,
                 least(greatest(coalesce(p_limit, 50), 1), 500), greatest(coalesce(p_offset, 0), 0))
    INTO v_rows USING '%' || btrim(coalesce(p_cari, '')) || '%';
  RETURN jsonb_build_object('total', v_total, 'baris', v_rows, 'urut', v_urut);
END $function$;

CREATE OR REPLACE FUNCTION public.kelola_pilihan(p_tabel text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_label text;
  v_where text := 'true';
  v_ada_cabang boolean;
  v_hasil jsonb;
BEGIN
  IF coalesce(app_role(), '') NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Manajemen database hanya untuk owner dan manager' USING ERRCODE = '42501';
  END IF;
  IF p_tabel NOT IN (SELECT nama FROM egc_kelola_tabel UNION ALL SELECT unnest(ARRAY['branches', 'users'])) THEN
    RAISE EXCEPTION 'Tabel % tidak tersedia', p_tabel USING ERRCODE = '22023';
  END IF;
  SELECT coalesce((SELECT label_kolom FROM egc_kelola_tabel WHERE nama = p_tabel), 'name') INTO v_label;
  SELECT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = p_tabel AND column_name = 'branch_id') INTO v_ada_cabang;
  IF v_ada_cabang THEN v_where := 'akses_cabang(r.branch_id)';
  ELSIF p_tabel = 'branches' THEN v_where := 'akses_cabang(r.id)';
  END IF;
  EXECUTE format('SELECT coalesce(jsonb_agg(jsonb_build_object(''id'', id, ''label'', label) ORDER BY label), ''[]'')
                  FROM (SELECT r.id, coalesce(r.%I::text, r.id::text) AS label FROM %I r WHERE %s ORDER BY 2 LIMIT 1000) x',
                 v_label, p_tabel, v_where)
    INTO v_hasil;
  RETURN v_hasil;
END $function$;

-- ---------- tulis ----------
CREATE OR REPLACE FUNCTION public.egc_kelola_hitung_order(p_order uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  o orders%ROWTYPE;
  v_sub bigint;
  t record;
BEGIN
  SELECT * INTO o FROM orders WHERE id = p_order;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT coalesce(sum(line_total), 0) INTO v_sub FROM order_items WHERE order_id = p_order;
  SELECT * INTO t FROM egc_hitung_total(v_sub, least(o.discount_total, v_sub), o.branch_id);
  UPDATE orders SET subtotal = t.subtotal, discount_total = t.diskon, service_charge_total = t.service,
                    tax_total = t.pajak, grand_total = t.grand_total
  WHERE id = p_order;
END $function$;

CREATE OR REPLACE FUNCTION public.kelola_simpan(p_tabel text, p_id uuid, p_data jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  t egc_kelola_tabel := egc_kelola_cek(p_tabel);
  v_kolom text;
  v_sebelum jsonb;
  v_sesudah jsonb;
  v_id uuid;
  v_ada_updated boolean;
  v_order_lama uuid;
BEGIN
  IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Data tidak valid' USING ERRCODE = '22023';
  END IF;
  SELECT string_agg(quote_ident(c.column_name), ', ' ORDER BY c.ordinal_position) INTO v_kolom
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = t.nama
    AND NOT egc_kelola_kolom_kunci(c.column_name) AND p_data ? c.column_name;
  SELECT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = t.nama AND column_name = 'updated_at') INTO v_ada_updated;

  IF p_id IS NULL THEN
    IF v_kolom IS NULL THEN
      RAISE EXCEPTION 'Isi minimal satu kolom' USING ERRCODE = '22023';
    END IF;
    EXECUTE format('INSERT INTO %I (%s) SELECT %s FROM jsonb_populate_record(NULL::%I, $1) RETURNING id',
                   t.nama, v_kolom, v_kolom, t.nama)
      INTO v_id USING p_data;
  ELSE
    IF NOT egc_kelola_boleh(t, p_id) THEN
      RAISE EXCEPTION 'Data tidak ditemukan' USING ERRCODE = 'P0002';
    END IF;
    EXECUTE format('SELECT to_jsonb(r) FROM %I r WHERE id = $1 FOR UPDATE', t.nama) INTO v_sebelum USING p_id;
    IF v_kolom IS NOT NULL THEN
      EXECUTE format('UPDATE %I SET (%s) = (SELECT %s FROM jsonb_populate_record(NULL::%I, $1))%s WHERE id = $2',
                     t.nama, v_kolom, v_kolom, t.nama,
                     CASE WHEN v_ada_updated THEN ', updated_at = now()' ELSE '' END)
        USING p_data, p_id;
    END IF;
    v_id := p_id;
  END IF;

  -- Baris hasil harus tetap di cabang yang boleh diakses.
  IF NOT egc_kelola_boleh(t, v_id) THEN
    RAISE EXCEPTION 'Tidak boleh memindah data ke cabang lain' USING ERRCODE = '42501';
  END IF;

  -- Item pesanan: hitung ulang total baris dan total pesanan.
  IF t.nama = 'order_items' THEN
    UPDATE order_items i SET line_total = greatest(
        (i.unit_price_snapshot + coalesce((SELECT sum(m.price_snapshot) FROM order_item_modifiers m WHERE m.order_item_id = i.id), 0)) * i.qty
        - i.discount, 0)
    WHERE i.id = v_id;
    PERFORM egc_kelola_hitung_order((SELECT order_id FROM order_items WHERE id = v_id));
    v_order_lama := (v_sebelum->>'order_id')::uuid;
    IF v_order_lama IS NOT NULL THEN PERFORM egc_kelola_hitung_order(v_order_lama); END IF;
  END IF;

  EXECUTE format('SELECT to_jsonb(r) FROM %I r WHERE id = $1', t.nama) INTO v_sesudah USING v_id;
  INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, before_json, after_json)
  VALUES (nullif(coalesce(v_sesudah->>'branch_id', ''), '')::uuid, app_user_id(),
          CASE WHEN p_id IS NULL THEN 'kelola_tambah' ELSE 'kelola_ubah' END,
          t.nama, v_id, v_sebelum, v_sesudah);
  RETURN v_sesudah;
EXCEPTION
  WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'Isian relasi tidak valid: data yang dipilih tidak ada' USING ERRCODE = '23503';
  WHEN unique_violation THEN
    RAISE EXCEPTION 'Data dengan nilai yang sama sudah ada' USING ERRCODE = '23505';
  WHEN not_null_violation THEN
    RAISE EXCEPTION 'Kolom % wajib diisi', (regexp_match(SQLERRM, 'column "([^"]+)"'))[1] USING ERRCODE = '23502';
  WHEN check_violation THEN
    RAISE EXCEPTION 'Nilai tidak diizinkan: %', SQLERRM USING ERRCODE = '23514';
  WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'Format isian salah: %', SQLERRM USING ERRCODE = '22023';
END $function$;

CREATE OR REPLACE FUNCTION public.kelola_hapus(p_tabel text, p_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  t egc_kelola_tabel := egc_kelola_cek(p_tabel);
  v_baris jsonb;
  v_turunan jsonb;
  v_audit uuid;
  v_jumlah int;
BEGIN
  IF NOT egc_kelola_boleh(t, p_id) THEN
    RAISE EXCEPTION 'Data tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;
  EXECUTE format('SELECT to_jsonb(r) FROM %I r WHERE id = $1 FOR UPDATE', t.nama) INTO v_baris USING p_id;
  v_turunan := egc_kelola_cuplik(t.nama, ARRAY[p_id]);
  SELECT coalesce(sum(jsonb_array_length(e->'baris')), 0) INTO v_jumlah FROM jsonb_array_elements(v_turunan) e;
  EXECUTE format('DELETE FROM %I WHERE id = $1', t.nama) USING p_id;
  IF t.nama IN ('order_items') THEN
    PERFORM egc_kelola_hitung_order((v_baris->>'order_id')::uuid);
  END IF;
  INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, before_json)
  VALUES (nullif(coalesce(v_baris->>'branch_id', ''), '')::uuid, app_user_id(), 'kelola_hapus', t.nama, p_id,
          jsonb_build_object('baris', v_baris, 'turunan', v_turunan))
  RETURNING id INTO v_audit;
  RETURN jsonb_build_object('audit_id', v_audit, 'turunan', v_jumlah);
EXCEPTION
  WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'Data ini masih dipakai di data lain, jadi tidak bisa dihapus. Nonaktifkan saja bila ada kolom aktif.'
      USING ERRCODE = '23503';
END $function$;

-- Kolom yang dicek pada hitungan turunan: jumlah baris data turunan yang ikut terhapus.
CREATE OR REPLACE FUNCTION public.kelola_hitung_turunan(p_tabel text, p_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  t egc_kelola_tabel := egc_kelola_cek(p_tabel);
BEGIN
  IF NOT egc_kelola_boleh(t, p_id) THEN
    RAISE EXCEPTION 'Data tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('tabel', coalesce(k.label, e->>'tabel'),
                                                       'jumlah', jsonb_array_length(e->'baris'))), '[]')
          FROM jsonb_array_elements(egc_kelola_cuplik(t.nama, ARRAY[p_id])) e
          LEFT JOIN egc_kelola_tabel k ON k.nama = e->>'tabel');
END $function$;

-- ---------- riwayat & pulihkan ----------
CREATE OR REPLACE FUNCTION public.kelola_riwayat(p_offset int DEFAULT 0, p_limit int DEFAULT 50)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF coalesce(app_role(), '') NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'Manajemen database hanya untuk owner dan manager' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(x ORDER BY x.waktu DESC), '[]')
    FROM (
      SELECT a.id, a.created_at AS waktu, a.action AS aksi, a.entity AS tabel, k.label AS label_tabel,
             a.entity_id, u.name AS oleh, a.before_json AS sebelum, a.after_json AS sesudah,
             EXISTS (SELECT 1 FROM audit_log b WHERE b.action = 'kelola_pulihkan' AND b.entity_id = a.id) AS sudah_dipulihkan
      FROM audit_log a
      LEFT JOIN users u ON u.id = a.user_id
      LEFT JOIN egc_kelola_tabel k ON k.nama = a.entity
      WHERE a.action IN ('kelola_tambah', 'kelola_ubah', 'kelola_hapus', 'kelola_pulihkan')
        AND (a.branch_id IS NULL OR akses_cabang(a.branch_id))
      ORDER BY a.created_at DESC
      LIMIT least(greatest(coalesce(p_limit, 50), 1), 200) OFFSET greatest(coalesce(p_offset, 0), 0)
    ) x);
END $function$;

CREATE OR REPLACE FUNCTION public.kelola_pulihkan(p_audit uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  a audit_log%ROWTYPE;
  t egc_kelola_tabel;
  e jsonb;
  v_kolom text;
BEGIN
  SELECT * INTO a FROM audit_log WHERE id = p_audit FOR UPDATE;
  IF NOT FOUND OR a.action NOT IN ('kelola_hapus', 'kelola_ubah') THEN
    RAISE EXCEPTION 'Riwayat ini tidak bisa dipulihkan' USING ERRCODE = '22023';
  END IF;
  t := egc_kelola_cek(a.entity);
  IF a.branch_id IS NOT NULL AND NOT akses_cabang(a.branch_id) THEN
    RAISE EXCEPTION 'Riwayat tidak ditemukan' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM audit_log b WHERE b.action = 'kelola_pulihkan' AND b.entity_id = p_audit) THEN
    RAISE EXCEPTION 'Riwayat ini sudah pernah dipulihkan' USING ERRCODE = '55000';
  END IF;

  IF a.action = 'kelola_hapus' THEN
    EXECUTE format('INSERT INTO %I SELECT * FROM jsonb_populate_record(NULL::%I, $1)', t.nama, t.nama)
      USING a.before_json->'baris';
    FOR e IN SELECT x FROM jsonb_array_elements(a.before_json->'turunan') x ORDER BY (x->>'dalam')::int LOOP
      EXECUTE format('INSERT INTO %I SELECT * FROM jsonb_populate_recordset(NULL::%I, $1) ON CONFLICT DO NOTHING',
                     e->>'tabel', e->>'tabel')
        USING e->'baris';
    END LOOP;
  ELSE
    -- Kembalikan nilai sebelum diubah.
    IF NOT egc_kelola_boleh(t, a.entity_id) THEN
      RAISE EXCEPTION 'Data sudah tidak ada' USING ERRCODE = 'P0002';
    END IF;
    SELECT string_agg(quote_ident(c.column_name), ', ' ORDER BY c.ordinal_position) INTO v_kolom
    FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = t.nama AND c.column_name <> 'id'
      AND a.before_json ? c.column_name;
    EXECUTE format('UPDATE %I SET (%s) = (SELECT %s FROM jsonb_populate_record(NULL::%I, $1)) WHERE id = $2',
                   t.nama, v_kolom, v_kolom, t.nama)
      USING a.before_json, a.entity_id;
  END IF;
  IF t.nama = 'order_items' THEN
    PERFORM egc_kelola_hitung_order(coalesce((a.before_json->'baris'->>'order_id'), a.before_json->>'order_id')::uuid);
  END IF;

  INSERT INTO audit_log (branch_id, user_id, action, entity, entity_id, before_json)
  VALUES (a.branch_id, app_user_id(), 'kelola_pulihkan', a.entity, p_audit, NULL);
  RETURN jsonb_build_object('ok', true, 'tabel', t.nama, 'id', a.entity_id);
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'Tidak bisa dipulihkan: data dengan id yang sama sudah ada lagi' USING ERRCODE = '23505';
  WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'Tidak bisa dipulihkan: data induknya sudah tidak ada' USING ERRCODE = '23503';
END $function$;

REVOKE ALL ON FUNCTION public.egc_kelola_cek(text), public.egc_kelola_boleh(public.egc_kelola_tabel, uuid),
  public.egc_kelola_cuplik(text, uuid[], int), public.egc_kelola_hitung_order(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kelola_info(), public.kelola_daftar(text, text, text, boolean, int, int, jsonb),
  public.kelola_pilihan(text), public.kelola_simpan(text, uuid, jsonb), public.kelola_hapus(text, uuid),
  public.kelola_hitung_turunan(text, uuid), public.kelola_riwayat(int, int), public.kelola_pulihkan(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kelola_info(), public.kelola_daftar(text, text, text, boolean, int, int, jsonb),
  public.kelola_pilihan(text), public.kelola_simpan(text, uuid, jsonb), public.kelola_hapus(text, uuid),
  public.kelola_hitung_turunan(text, uuid), public.kelola_riwayat(int, int), public.kelola_pulihkan(uuid)
  TO authenticated;
