-- =====================================================================
-- Lapisan pengganti Supabase untuk server cabang lokal (Windows).
-- Dijalankan sekali oleh `egc-server setup` sebagai superuser.
-- Menyediakan: role anon/authenticated/service_role/authenticator,
-- skema auth (auth.uid(), auth.users) dan fungsi login di skema egc_auth.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN
    -- Password diisi oleh `egc-server setup` (ALTER ROLE ... PASSWORD).
    CREATE ROLE authenticator LOGIN NOINHERIT;
  END IF;
END $$;

GRANT anon, authenticated, service_role TO authenticator;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- Skema auth: meniru fungsi Supabase yang dipakai di kebijakan RLS.
-- ---------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  encrypted_password text NOT NULL,
  is_disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_sign_in_at timestamptz
);
REVOKE ALL ON auth.users FROM anon, authenticated;

CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    auth.jwt() ->> 'sub'
  ), '')::uuid
$$;

CREATE OR REPLACE FUNCTION auth.role() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    auth.jwt() ->> 'role'
  )
$$;

CREATE OR REPLACE FUNCTION auth.email() RETURNS text
LANGUAGE sql STABLE AS $$ SELECT auth.jwt() ->> 'email' $$;

GRANT EXECUTE ON FUNCTION auth.jwt(), auth.uid(), auth.role(), auth.email()
  TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- Skema egc_auth: dipanggil oleh egc-server (role service_role) lewat
-- PostgREST. Tidak bisa dipanggil oleh browser (anon/authenticated).
-- ---------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS egc_auth;
REVOKE ALL ON SCHEMA egc_auth FROM PUBLIC;
GRANT USAGE ON SCHEMA egc_auth TO service_role;

CREATE OR REPLACE FUNCTION egc_auth.user_json(u auth.users) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'id', u.id,
    'aud', 'authenticated',
    'role', 'authenticated',
    'email', u.email,
    'email_confirmed_at', u.created_at,
    'last_sign_in_at', u.last_sign_in_at,
    'app_metadata', jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
    'user_metadata', '{}'::jsonb,
    'identities', '[]'::jsonb,
    'created_at', u.created_at,
    'updated_at', u.updated_at
  )
$$;

-- Mengembalikan data user bila email & password cocok, NULL bila tidak.
CREATE OR REPLACE FUNCTION egc_auth.login(p_email text, p_password text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = auth, egc_auth, public AS $$
DECLARE
  u auth.users;
BEGIN
  SELECT * INTO u FROM auth.users
   WHERE email = lower(trim(p_email)) AND NOT is_disabled;
  IF NOT FOUND OR u.encrypted_password <> crypt(p_password, u.encrypted_password) THEN
    RETURN NULL;
  END IF;
  UPDATE auth.users SET last_sign_in_at = now() WHERE id = u.id RETURNING * INTO u;
  RETURN egc_auth.user_json(u);
END $$;

CREATE OR REPLACE FUNCTION egc_auth.get_user(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = auth, egc_auth, public AS $$
  SELECT egc_auth.user_json(u) FROM auth.users u WHERE u.id = p_id AND NOT u.is_disabled
$$;

-- Membuat akun login atau mengganti password-nya bila email sudah ada.
-- Bila p_user_id diisi, akun ditautkan ke baris public.users tersebut.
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
  VALUES (lower(trim(p_email)), crypt(p_password, gen_salt('bf', 10)))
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
