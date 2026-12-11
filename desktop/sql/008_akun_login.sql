-- Username & password dari halaman "User & hak akses" (khusus versi Windows).
-- Sebelumnya akun login hanya bisa dibuat lewat "egc-server akun"; pengguna
-- yang ditambah di halaman User tidak punya password sehingga selalu gagal login.

-- Mengatur login sebuah baris public.users: username (disimpan sebagai email
-- username@maremflow.local) dan, bila diisi, password baru. Khusus owner,
-- sama dengan hak menambah/mengubah pengguna (policy users_tambah/users_ubah).
CREATE OR REPLACE FUNCTION public.egc_atur_login(p_user_id uuid, p_username text, p_password text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, egc_auth, auth AS $$
DECLARE
  v_username text := lower(btrim(coalesce(p_username, '')));
  v_email text;
  v_auth uuid;
  v_lain uuid;
BEGIN
  IF NOT punya_peran('owner') THEN
    RAISE EXCEPTION 'Hanya owner yang boleh mengatur username dan password' USING ERRCODE = '42501';
  END IF;
  IF v_username !~ '^[a-z0-9._-]{2,30}$' THEN
    RAISE EXCEPTION 'Username 2-30 karakter: huruf kecil, angka, titik, minus atau garis bawah (tanpa spasi)'
      USING ERRCODE = '22023';
  END IF;
  IF p_password IS NOT NULL AND p_password <> '' AND length(p_password) < 6 THEN
    RAISE EXCEPTION 'Password minimal 6 karakter' USING ERRCODE = '22023';
  END IF;
  v_email := v_username || '@maremflow.local';

  SELECT auth_user_id INTO v_auth FROM public.users WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pengguna tidak ditemukan' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM public.users WHERE lower(email) = v_email AND id <> p_user_id) THEN
    RAISE EXCEPTION 'Username "%" sudah dipakai pengguna lain', v_username USING ERRCODE = '23505';
  END IF;
  -- Akun login dengan email itu yang masih tertaut ke pengguna lain.
  SELECT a.id INTO v_lain FROM auth.users a
   WHERE a.email = v_email AND a.id IS DISTINCT FROM v_auth
     AND EXISTS (SELECT 1 FROM public.users u WHERE u.auth_user_id = a.id AND u.id <> p_user_id);
  IF FOUND THEN
    RAISE EXCEPTION 'Username "%" sudah dipakai pengguna lain', v_username USING ERRCODE = '23505';
  END IF;

  IF v_auth IS NULL THEN
    IF coalesce(p_password, '') = '' THEN
      RAISE EXCEPTION 'Isi password supaya pengguna ini bisa login' USING ERRCODE = '22023';
    END IF;
    PERFORM egc_auth.set_account(v_email, p_password, p_user_id);
  ELSE
    -- Akun lama tanpa pemilik yang memakai email ini (mis. sisa) dihapus dulu.
    DELETE FROM auth.users a WHERE a.email = v_email AND a.id <> v_auth
       AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.auth_user_id = a.id);
    UPDATE auth.users
       SET email = v_email,
           encrypted_password = CASE WHEN coalesce(p_password, '') = '' THEN encrypted_password
                                     ELSE crypt(p_password, gen_salt('bf', 10)) END,
           is_disabled = false,
           updated_at = now()
     WHERE id = v_auth;
  END IF;

  UPDATE public.users SET email = v_email WHERE id = p_user_id;
  RETURN jsonb_build_object('user_id', p_user_id, 'username', v_username,
                            'password_diganti', coalesce(p_password, '') <> '');
END $$;

REVOKE ALL ON FUNCTION public.egc_atur_login(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.egc_atur_login(uuid, text, text) TO authenticated;
