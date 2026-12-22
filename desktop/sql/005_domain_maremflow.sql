-- =====================================================================
-- Ganti nama aplikasi ke MAREM FLOW: domain login internal pindah dari
-- @empalgentong.local ke @maremflow.local.
-- - Email akun lama (auth.users dan public.users) dipindah ke domain baru;
--   password, peran dan akses cabang tidak berubah.
-- - Login dengan alamat lama tetap diterima (dipetakan ke domain baru),
--   supaya browser/HP yang masih menyimpan alamat lama tidak terkunci.
-- =====================================================================
SET search_path = public;

CREATE OR REPLACE FUNCTION egc_auth.email_baru(p_email text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(lower(trim(coalesce(p_email, ''))), '@empalgentong\.local$', '@maremflow.local')
$$;

UPDATE auth.users u
   SET email = egc_auth.email_baru(u.email), updated_at = now()
 WHERE u.email LIKE '%@empalgentong.local'
   AND NOT EXISTS (SELECT 1 FROM auth.users x WHERE x.email = egc_auth.email_baru(u.email));

UPDATE public.users
   SET email = egc_auth.email_baru(email), updated_at = now()
 WHERE lower(email) LIKE '%@empalgentong.local';

CREATE OR REPLACE FUNCTION egc_auth.login(p_email text, p_password text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = auth, egc_auth, public AS $$
DECLARE
  u auth.users;
BEGIN
  SELECT * INTO u FROM auth.users
   WHERE email = egc_auth.email_baru(p_email) AND NOT is_disabled;
  IF NOT FOUND OR u.encrypted_password <> crypt(p_password, u.encrypted_password) THEN
    RETURN NULL;
  END IF;
  UPDATE auth.users SET last_sign_in_at = now() WHERE id = u.id RETURNING * INTO u;
  RETURN egc_auth.user_json(u);
END $$;

CREATE OR REPLACE FUNCTION egc_auth.set_account(p_email text, p_password text, p_user_id uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = auth, egc_auth, public AS $$
DECLARE
  v_id uuid;
BEGIN
  IF length(coalesce(p_password, '')) < 6 THEN
    RAISE EXCEPTION 'Password minimal 6 karakter';
  END IF;
  INSERT INTO auth.users (email, encrypted_password)
  VALUES (egc_auth.email_baru(p_email), crypt(p_password, gen_salt('bf', 10)))
  ON CONFLICT (email) DO UPDATE
    SET encrypted_password = excluded.encrypted_password, is_disabled = false, updated_at = now()
  RETURNING id INTO v_id;
  IF p_user_id IS NOT NULL THEN
    UPDATE public.users SET auth_user_id = NULL WHERE auth_user_id = v_id AND id <> p_user_id;
    UPDATE public.users SET auth_user_id = v_id WHERE id = p_user_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pengguna % tidak ditemukan', p_user_id;
    END IF;
  END IF;
  RETURN v_id;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA egc_auth FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA egc_auth TO service_role;
