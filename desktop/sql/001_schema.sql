-- =====================================================================
-- Skema aplikasi Empal Gentong untuk server cabang lokal.
-- Disalin dari database Lovable Cloud (snapshot 2026-12-09), karena
-- sebagian perubahan skema di sana tidak tercatat di supabase/migrations.
-- Perubahan skema berikutnya: tambahkan file baru 0xx_*.sql di folder ini.
-- =====================================================================
SET check_function_bodies = false;
SET search_path = public;

-- ===== Tabel =====
CREATE TABLE public.branches (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  address text,
  phone text,
  tax_rate integer DEFAULT 10 NOT NULL,
  service_charge_rate integer DEFAULT 0 NOT NULL,
  receipt_header text,
  receipt_footer text,
  is_active boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.users (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  name text NOT NULL,
  phone text,
  email text,
  role text DEFAULT 'kasir'::text NOT NULL,
  is_active boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  auth_user_id uuid
);

CREATE TABLE public.user_branches (
  user_id uuid NOT NULL,
  branch_id uuid NOT NULL
);

CREATE TABLE public.devices (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  branch_id uuid NOT NULL,
  name text NOT NULL,
  code text NOT NULL,
  last_sync_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.categories (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  name text NOT NULL,
  sort_order integer DEFAULT 0 NOT NULL,
  is_active boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.menu_items (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  category_id uuid,
  sku text,
  name text NOT NULL,
  description text,
  base_price bigint DEFAULT 0 NOT NULL,
  image_url text,
  is_active boolean DEFAULT true NOT NULL,
  sort_order integer DEFAULT 0 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.menu_variants (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  menu_item_id uuid NOT NULL,
  name text NOT NULL,
  price_delta bigint DEFAULT 0 NOT NULL,
  is_default boolean DEFAULT false NOT NULL
);

CREATE TABLE public.modifier_groups (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  name text NOT NULL,
  min_select integer DEFAULT 0 NOT NULL,
  max_select integer DEFAULT 1 NOT NULL,
  is_required boolean DEFAULT false NOT NULL
);

CREATE TABLE public.modifiers (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  group_id uuid NOT NULL,
  name text NOT NULL,
  price_delta bigint DEFAULT 0 NOT NULL
);

CREATE TABLE public.item_modifiers (
  menu_item_id uuid NOT NULL,
  modifier_group_id uuid NOT NULL
);

CREATE TABLE public.branch_menu (
  branch_id uuid NOT NULL,
  menu_item_id uuid NOT NULL,
  price_override bigint,
  is_available boolean DEFAULT true NOT NULL
);

CREATE TABLE public.menu_channel_prices (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  menu_item_id uuid NOT NULL,
  channel text NOT NULL,
  price bigint NOT NULL,
  is_active boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.promos (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  name text NOT NULL,
  type text DEFAULT 'percent'::text NOT NULL,
  value bigint DEFAULT 0 NOT NULL,
  min_purchase bigint DEFAULT 0 NOT NULL,
  valid_from date,
  valid_to date,
  active_days integer[] DEFAULT '{0,1,2,3,4,5,6}'::integer[] NOT NULL,
  active_hours_start time without time zone,
  active_hours_end time without time zone,
  is_active boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.promo_branches (
  promo_id uuid NOT NULL,
  branch_id uuid NOT NULL
);

CREATE TABLE public.tables (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  branch_id uuid NOT NULL,
  name text NOT NULL,
  capacity integer DEFAULT 4 NOT NULL,
  area text,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.shifts (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  branch_id uuid NOT NULL,
  device_id uuid,
  user_id uuid,
  opened_at timestamp with time zone DEFAULT now() NOT NULL,
  closed_at timestamp with time zone,
  opening_cash bigint DEFAULT 0 NOT NULL,
  closing_cash_counted bigint,
  closing_cash_expected bigint,
  variance bigint,
  notes text
);

CREATE TABLE public.orders (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  branch_id uuid NOT NULL,
  device_id uuid,
  shift_id uuid,
  order_no text NOT NULL,
  table_id uuid,
  order_type text DEFAULT 'dine_in'::text NOT NULL,
  guest_count integer DEFAULT 1 NOT NULL,
  customer_name text,
  status text DEFAULT 'open'::text NOT NULL,
  subtotal bigint DEFAULT 0 NOT NULL,
  discount_total bigint DEFAULT 0 NOT NULL,
  tax_total bigint DEFAULT 0 NOT NULL,
  service_charge_total bigint DEFAULT 0 NOT NULL,
  grand_total bigint DEFAULT 0 NOT NULL,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  closed_at timestamp with time zone,
  voided_at timestamp with time zone,
  void_reason text
);

CREATE TABLE public.order_items (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  order_id uuid NOT NULL,
  menu_item_id uuid,
  variant_id uuid,
  name_snapshot text NOT NULL,
  unit_price_snapshot bigint NOT NULL,
  qty integer DEFAULT 1 NOT NULL,
  discount bigint DEFAULT 0 NOT NULL,
  line_total bigint DEFAULT 0 NOT NULL,
  notes text
);

CREATE TABLE public.order_item_modifiers (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  order_item_id uuid NOT NULL,
  modifier_id uuid,
  name_snapshot text NOT NULL,
  price_snapshot bigint DEFAULT 0 NOT NULL
);

CREATE TABLE public.payments (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  order_id uuid NOT NULL,
  method text NOT NULL,
  amount bigint DEFAULT 0 NOT NULL,
  reference_no text,
  cash_received bigint,
  change_given bigint,
  paid_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.expense_categories (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  name text NOT NULL
);

CREATE TABLE public.expenses (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  branch_id uuid NOT NULL,
  category_id uuid,
  date date DEFAULT CURRENT_DATE NOT NULL,
  amount bigint DEFAULT 0 NOT NULL,
  description text,
  payment_method text,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.audit_log (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  branch_id uuid,
  user_id uuid,
  action text NOT NULL,
  entity text,
  entity_id uuid,
  before_json jsonb,
  after_json jsonb,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- ===== Primary key, unique, check =====
ALTER TABLE ONLY public.audit_log ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.branch_menu ADD CONSTRAINT branch_menu_pkey PRIMARY KEY (branch_id, menu_item_id);
ALTER TABLE ONLY public.branches ADD CONSTRAINT branches_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.categories ADD CONSTRAINT categories_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.devices ADD CONSTRAINT devices_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.expense_categories ADD CONSTRAINT expense_categories_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.expenses ADD CONSTRAINT expenses_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.item_modifiers ADD CONSTRAINT item_modifiers_pkey PRIMARY KEY (menu_item_id, modifier_group_id);
ALTER TABLE ONLY public.menu_channel_prices ADD CONSTRAINT menu_channel_prices_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.menu_items ADD CONSTRAINT menu_items_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.menu_variants ADD CONSTRAINT menu_variants_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.modifier_groups ADD CONSTRAINT modifier_groups_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.modifiers ADD CONSTRAINT modifiers_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.order_item_modifiers ADD CONSTRAINT order_item_modifiers_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.order_items ADD CONSTRAINT order_items_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.orders ADD CONSTRAINT orders_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.payments ADD CONSTRAINT payments_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.promo_branches ADD CONSTRAINT promo_branches_pkey PRIMARY KEY (promo_id, branch_id);
ALTER TABLE ONLY public.promos ADD CONSTRAINT promos_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.shifts ADD CONSTRAINT shifts_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.tables ADD CONSTRAINT tables_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.user_branches ADD CONSTRAINT user_branches_pkey PRIMARY KEY (user_id, branch_id);
ALTER TABLE ONLY public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.branches ADD CONSTRAINT branches_code_key UNIQUE (code);
ALTER TABLE ONLY public.menu_channel_prices ADD CONSTRAINT menu_channel_prices_menu_item_id_channel_key UNIQUE (menu_item_id, channel);
ALTER TABLE ONLY public.users ADD CONSTRAINT users_auth_user_id_key UNIQUE (auth_user_id);
ALTER TABLE ONLY public.menu_channel_prices ADD CONSTRAINT menu_channel_prices_channel_check CHECK ((channel = ANY (ARRAY['gofood'::text, 'grabfood'::text, 'shopeefood'::text])));
ALTER TABLE ONLY public.orders ADD CONSTRAINT orders_order_type_check CHECK ((order_type = ANY (ARRAY['dine_in'::text, 'takeaway'::text, 'delivery'::text])));
ALTER TABLE ONLY public.orders ADD CONSTRAINT orders_status_check CHECK ((status = ANY (ARRAY['open'::text, 'paid'::text, 'void'::text])));
ALTER TABLE ONLY public.payments ADD CONSTRAINT payments_method_check CHECK ((method = ANY (ARRAY['tunai'::text, 'qris'::text, 'debit'::text, 'kartu_kredit'::text, 'gofood'::text, 'grabfood'::text, 'shopeefood'::text])));
ALTER TABLE ONLY public.promos ADD CONSTRAINT promos_type_check CHECK ((type = ANY (ARRAY['percent'::text, 'fixed'::text])));
ALTER TABLE ONLY public.users ADD CONSTRAINT users_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'manager'::text, 'kasir'::text, 'waiter'::text, 'dapur'::text, 'akunting'::text])));

-- ===== Foreign key =====
ALTER TABLE ONLY public.audit_log ADD CONSTRAINT audit_log_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.audit_log ADD CONSTRAINT audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.branch_menu ADD CONSTRAINT branch_menu_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.branch_menu ADD CONSTRAINT branch_menu_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.devices ADD CONSTRAINT devices_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.expenses ADD CONSTRAINT expenses_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.expenses ADD CONSTRAINT expenses_category_id_fkey FOREIGN KEY (category_id) REFERENCES expense_categories(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.expenses ADD CONSTRAINT expenses_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.item_modifiers ADD CONSTRAINT item_modifiers_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.item_modifiers ADD CONSTRAINT item_modifiers_modifier_group_id_fkey FOREIGN KEY (modifier_group_id) REFERENCES modifier_groups(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.menu_channel_prices ADD CONSTRAINT menu_channel_prices_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.menu_items ADD CONSTRAINT menu_items_category_id_fkey FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.menu_variants ADD CONSTRAINT menu_variants_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.modifiers ADD CONSTRAINT modifiers_group_id_fkey FOREIGN KEY (group_id) REFERENCES modifier_groups(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.order_item_modifiers ADD CONSTRAINT order_item_modifiers_modifier_id_fkey FOREIGN KEY (modifier_id) REFERENCES modifiers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.order_item_modifiers ADD CONSTRAINT order_item_modifiers_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.order_items ADD CONSTRAINT order_items_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.order_items ADD CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.order_items ADD CONSTRAINT order_items_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES menu_variants(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.orders ADD CONSTRAINT orders_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.orders ADD CONSTRAINT orders_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.orders ADD CONSTRAINT orders_device_id_fkey FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.orders ADD CONSTRAINT orders_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES shifts(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.orders ADD CONSTRAINT orders_table_id_fkey FOREIGN KEY (table_id) REFERENCES tables(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.payments ADD CONSTRAINT payments_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.promo_branches ADD CONSTRAINT promo_branches_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.promo_branches ADD CONSTRAINT promo_branches_promo_id_fkey FOREIGN KEY (promo_id) REFERENCES promos(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.shifts ADD CONSTRAINT shifts_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.shifts ADD CONSTRAINT shifts_device_id_fkey FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.shifts ADD CONSTRAINT shifts_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.tables ADD CONSTRAINT tables_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.user_branches ADD CONSTRAINT user_branches_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.user_branches ADD CONSTRAINT user_branches_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

-- ===== Index =====
CREATE INDEX idx_menu_items_category ON public.menu_items USING btree (category_id);
CREATE INDEX idx_orders_status ON public.orders USING btree (status);
CREATE INDEX idx_order_items_menu ON public.order_items USING btree (menu_item_id);
CREATE INDEX idx_shifts_branch ON public.shifts USING btree (branch_id, opened_at);
CREATE INDEX idx_orders_branch_created ON public.orders USING btree (branch_id, created_at);
CREATE INDEX idx_branch_menu_item ON public.branch_menu USING btree (menu_item_id);
CREATE INDEX idx_expenses_branch_date ON public.expenses USING btree (branch_id, date);
CREATE INDEX idx_mcp_item ON public.menu_channel_prices USING btree (menu_item_id);
CREATE INDEX idx_payments_order ON public.payments USING btree (order_id);
CREATE INDEX idx_orders_voided ON public.orders USING btree (voided_at);
CREATE INDEX idx_order_items_order ON public.order_items USING btree (order_id);

-- ===== Fungsi hak akses =====
CREATE OR REPLACE FUNCTION public.app_role()
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT role FROM users WHERE auth_user_id = auth.uid() AND is_active LIMIT 1 $function$;

CREATE OR REPLACE FUNCTION public.app_user_id()
 RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT id FROM users WHERE auth_user_id = auth.uid() AND is_active LIMIT 1 $function$;

CREATE OR REPLACE FUNCTION public.akses_cabang(p_branch uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT app_role() = 'owner'
      OR EXISTS (SELECT 1 FROM user_branches ub
                 WHERE ub.user_id = app_user_id() AND ub.branch_id = p_branch)
$function$;

CREATE OR REPLACE FUNCTION public.punya_peran(VARIADIC p_roles text[])
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT app_role() = ANY(p_roles) $function$;

CREATE OR REPLACE FUNCTION public.batasi_jumlah_cabang()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  jumlah int;
BEGIN
  SELECT count(*) INTO jumlah FROM branches;
  IF jumlah >= 3 THEN
    RAISE EXCEPTION 'Jumlah cabang dibatasi maksimal 3. Saat ini sudah ada % cabang.', jumlah
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_batasi_jumlah_cabang BEFORE INSERT ON public.branches FOR EACH ROW EXECUTE FUNCTION batasi_jumlah_cabang();

-- ===== Fungsi laporan =====
CREATE OR REPLACE FUNCTION public.report_by_branch(p_from date, p_to date)
 RETURNS TABLE(branch_id uuid, branch_code text, branch_name text, gross bigint, tax bigint, order_count bigint, avg_ticket bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT b.id, b.code, b.name,
         coalesce(sum(o.grand_total),0)::BIGINT,
         coalesce(sum(o.tax_total),0)::BIGINT,
         count(o.id)::BIGINT,
         coalesce(round(avg(o.grand_total)),0)::BIGINT
  FROM branches b
  LEFT JOIN orders o ON o.branch_id = b.id AND o.status = 'paid'
    AND (o.created_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN p_from AND p_to
  GROUP BY b.id, b.code, b.name ORDER BY 4 DESC;
$function$;

CREATE OR REPLACE FUNCTION public.report_by_cashier(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(cashier text, gross bigint, order_count bigint, avg_ticket bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT coalesce(u.name,'Tidak diketahui'), sum(o.grand_total)::BIGINT, count(*)::BIGINT, round(avg(o.grand_total))::BIGINT
  FROM orders o LEFT JOIN users u ON u.id = o.created_by
  WHERE o.status = 'paid'
    AND (o.created_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN p_from AND p_to
    AND (p_branch IS NULL OR o.branch_id = p_branch)
  GROUP BY 1 ORDER BY 2 DESC;
$function$;

CREATE OR REPLACE FUNCTION public.report_by_menu(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(name text, qty bigint, gross bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT oi.name_snapshot, sum(oi.qty)::BIGINT, sum(oi.line_total)::BIGINT
  FROM order_items oi JOIN orders o ON o.id = oi.order_id
  WHERE o.status = 'paid'
    AND (o.created_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN p_from AND p_to
    AND (p_branch IS NULL OR o.branch_id = p_branch)
  GROUP BY 1 ORDER BY 3 DESC;
$function$;

CREATE OR REPLACE FUNCTION public.report_by_order_type(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(order_type text, gross bigint, order_count bigint, avg_ticket bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT o.order_type::text, sum(o.grand_total)::BIGINT, count(*)::BIGINT,
         (sum(o.grand_total)/GREATEST(count(*),1))::BIGINT
  FROM orders o
  WHERE o.status = 'paid'
    AND (o.created_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN p_from AND p_to
    AND (p_branch IS NULL OR o.branch_id = p_branch)
  GROUP BY 1 ORDER BY 2 DESC;
$function$;

CREATE OR REPLACE FUNCTION public.report_by_payment(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(method text, total bigint, trx bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT p.method, sum(p.amount)::BIGINT, count(*)::BIGINT
  FROM payments p JOIN orders o ON o.id = p.order_id
  WHERE o.status = 'paid'
    AND (o.created_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN p_from AND p_to
    AND (p_branch IS NULL OR o.branch_id = p_branch)
  GROUP BY 1 ORDER BY 2 DESC;
$function$;

CREATE OR REPLACE FUNCTION public.report_channel_margin(p_channel text)
 RETURNS TABLE(name text, category text, base_price bigint, channel_price bigint, markup_pct numeric)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT m.name, COALESCE(c.name,'-'), m.base_price, p.price,
         ROUND(((p.price - m.base_price)::numeric / NULLIF(m.base_price,0)) * 100, 1)
  FROM menu_channel_prices p
  JOIN menu_items m ON m.id = p.menu_item_id
  LEFT JOIN categories c ON c.id = m.category_id
  WHERE p.channel = p_channel AND p.is_active AND m.is_active
  ORDER BY 1;
$function$;

CREATE OR REPLACE FUNCTION public.report_daily(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(day date, gross bigint, order_count bigint, avg_ticket bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT (created_at AT TIME ZONE 'Asia/Jakarta')::date AS day,
         sum(grand_total)::BIGINT, count(*)::BIGINT, round(avg(grand_total))::BIGINT
  FROM orders
  WHERE status = 'paid'
    AND (created_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN p_from AND p_to
    AND (p_branch IS NULL OR branch_id = p_branch)
  GROUP BY 1 ORDER BY 1;
$function$;

CREATE OR REPLACE FUNCTION public.report_expense_by_category(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(category text, total bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT coalesce(c.name,'Lain-lain'), sum(e.amount)::BIGINT
  FROM expenses e LEFT JOIN expense_categories c ON c.id = e.category_id
  WHERE e.date BETWEEN p_from AND p_to AND (p_branch IS NULL OR e.branch_id = p_branch)
  GROUP BY 1 ORDER BY 2 DESC;
$function$;

CREATE OR REPLACE FUNCTION public.report_hourly(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(hour integer, gross bigint, order_count bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT extract(hour FROM (o.created_at AT TIME ZONE 'Asia/Jakarta'))::INT,
         sum(o.grand_total)::BIGINT, count(*)::BIGINT
  FROM orders o
  WHERE o.status = 'paid'
    AND (o.created_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN p_from AND p_to
    AND (p_branch IS NULL OR o.branch_id = p_branch)
  GROUP BY 1 ORDER BY 1;
$function$;

CREATE OR REPLACE FUNCTION public.report_menu_slow(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 10)
 RETURNS TABLE(name text, category text, base_price bigint, qty bigint, gross bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH terjual AS (
    SELECT oi.menu_item_id, sum(oi.qty)::BIGINT q, sum(oi.line_total)::BIGINT g
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE o.status = 'paid'
      AND (o.created_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN p_from AND p_to
      AND (p_branch IS NULL OR o.branch_id = p_branch)
    GROUP BY 1
  )
  SELECT m.name, COALESCE(c.name,'-'), m.base_price,
         COALESCE(t.q,0)::BIGINT, COALESCE(t.g,0)::BIGINT
  FROM menu_items m
  LEFT JOIN categories c ON c.id = m.category_id
  LEFT JOIN terjual t ON t.menu_item_id = m.id
  WHERE m.is_active = true
  ORDER BY COALESCE(t.q,0) ASC, m.name ASC
  LIMIT p_limit;
$function$;

CREATE OR REPLACE FUNCTION public.report_pb1(p_month date)
 RETURNS TABLE(branch_code text, branch_name text, tax_rate integer, net_sales bigint, pb1 bigint, order_count bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT b.code, b.name, b.tax_rate,
         coalesce(sum(o.subtotal - o.discount_total + o.service_charge_total),0)::BIGINT,
         coalesce(sum(o.tax_total),0)::BIGINT,
         count(o.id)::BIGINT
  FROM branches b
  LEFT JOIN orders o ON o.branch_id = b.id AND o.status = 'paid'
    AND date_trunc('month', (o.created_at AT TIME ZONE 'Asia/Jakarta')) = date_trunc('month', p_month::timestamp)
  GROUP BY b.code, b.name, b.tax_rate ORDER BY b.code;
$function$;

CREATE OR REPLACE FUNCTION public.report_profit_loss(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(gross bigint, net_sales bigint, tax bigint, service bigint, discount bigint, expense_total bigint, profit bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH s AS (
    SELECT coalesce(sum(grand_total),0)::BIGINT g,
           coalesce(sum(subtotal - discount_total),0)::BIGINT ns,
           coalesce(sum(tax_total),0)::BIGINT t,
           coalesce(sum(service_charge_total),0)::BIGINT sv,
           coalesce(sum(discount_total),0)::BIGINT dc
    FROM orders WHERE status = 'paid'
      AND (created_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN p_from AND p_to
      AND (p_branch IS NULL OR branch_id = p_branch)
  ), e AS (
    SELECT coalesce(sum(amount),0)::BIGINT ex FROM expenses
    WHERE date BETWEEN p_from AND p_to AND (p_branch IS NULL OR branch_id = p_branch)
  )
  SELECT s.g, s.ns, s.t, s.sv, s.dc, e.ex, (s.ns - e.ex)::BIGINT FROM s, e;
$function$;

CREATE OR REPLACE FUNCTION public.report_summary(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(gross bigint, net_sales bigint, tax bigint, service bigint, discount bigint, order_count bigint, avg_ticket bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT coalesce(sum(grand_total),0)::BIGINT,
         coalesce(sum(subtotal - discount_total),0)::BIGINT,
         coalesce(sum(tax_total),0)::BIGINT,
         coalesce(sum(service_charge_total),0)::BIGINT,
         coalesce(sum(discount_total),0)::BIGINT,
         count(*)::BIGINT,
         coalesce(round(avg(grand_total)),0)::BIGINT
  FROM orders
  WHERE status = 'paid'
    AND (created_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN p_from AND p_to
    AND (p_branch IS NULL OR branch_id = p_branch);
$function$;

-- ===== RLS =====
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'audit_log','branch_menu','branches','categories','devices','expense_categories','expenses',
    'item_modifiers','menu_channel_prices','menu_items','menu_variants','modifier_groups','modifiers',
    'order_item_modifiers','order_items','orders','payments','promo_branches','promos','shifts',
    'tables','user_branches','users'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- Data master: semua peran yang terdaftar boleh membaca; owner/manager mengubah; owner menghapus.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'branch_menu','branches','categories','devices','expense_categories','item_modifiers',
    'menu_items','menu_variants','modifier_groups','modifiers','promo_branches','promos','tables'
  ] LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING ((app_role() IS NOT NULL))', t || '_baca', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (punya_peran(VARIADIC ARRAY[''owner''::text]))', t || '_hapus', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (punya_peran(VARIADIC ARRAY[''owner''::text, ''manager''::text]))', t || '_tambah', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (punya_peran(VARIADIC ARRAY[''owner''::text, ''manager''::text])) WITH CHECK (punya_peran(VARIADIC ARRAY[''owner''::text, ''manager''::text]))', t || '_ubah', t);
  END LOOP;
END $$;

CREATE POLICY menu_channel_prices_baca ON public.menu_channel_prices FOR SELECT TO authenticated USING ((app_role() IS NOT NULL));
CREATE POLICY menu_channel_prices_hapus ON public.menu_channel_prices FOR DELETE TO authenticated USING (punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text]));
CREATE POLICY menu_channel_prices_tambah ON public.menu_channel_prices FOR INSERT TO authenticated WITH CHECK (punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text]));
CREATE POLICY menu_channel_prices_ubah ON public.menu_channel_prices FOR UPDATE TO authenticated USING (punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text])) WITH CHECK (punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text]));

CREATE POLICY audit_baca ON public.audit_log FOR SELECT TO authenticated USING (punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text]));
CREATE POLICY audit_tambah ON public.audit_log FOR INSERT TO authenticated WITH CHECK ((app_role() IS NOT NULL));

CREATE POLICY exp_baca ON public.expenses FOR SELECT TO authenticated USING ((akses_cabang(branch_id) AND punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text, 'akunting'::text])));
CREATE POLICY exp_hapus ON public.expenses FOR DELETE TO authenticated USING ((akses_cabang(branch_id) AND punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text])));
CREATE POLICY exp_tambah ON public.expenses FOR INSERT TO authenticated WITH CHECK ((akses_cabang(branch_id) AND punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text, 'akunting'::text])));
CREATE POLICY exp_ubah ON public.expenses FOR UPDATE TO authenticated USING ((akses_cabang(branch_id) AND punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text, 'akunting'::text]))) WITH CHECK (akses_cabang(branch_id));

CREATE POLICY oim_baca ON public.order_item_modifiers FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (order_items oi
     JOIN orders o ON ((o.id = oi.order_id)))
  WHERE ((oi.id = order_item_modifiers.order_item_id) AND akses_cabang(o.branch_id)))));
CREATE POLICY oim_tambah ON public.order_item_modifiers FOR INSERT TO authenticated WITH CHECK (punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text, 'kasir'::text]));

CREATE POLICY oi_baca ON public.order_items FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = order_items.order_id) AND akses_cabang(o.branch_id)))));
CREATE POLICY oi_tambah ON public.order_items FOR INSERT TO authenticated WITH CHECK (((EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = order_items.order_id) AND akses_cabang(o.branch_id)))) AND punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text, 'kasir'::text])));

CREATE POLICY orders_baca ON public.orders FOR SELECT TO authenticated USING (akses_cabang(branch_id));
CREATE POLICY orders_tambah ON public.orders FOR INSERT TO authenticated WITH CHECK ((akses_cabang(branch_id) AND punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text, 'kasir'::text])));
CREATE POLICY orders_ubah ON public.orders FOR UPDATE TO authenticated USING ((akses_cabang(branch_id) AND punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text, 'kasir'::text]))) WITH CHECK (akses_cabang(branch_id));

CREATE POLICY pay_baca ON public.payments FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = payments.order_id) AND akses_cabang(o.branch_id)))));
CREATE POLICY pay_tambah ON public.payments FOR INSERT TO authenticated WITH CHECK (((EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = payments.order_id) AND akses_cabang(o.branch_id)))) AND punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text, 'kasir'::text])));

CREATE POLICY shifts_baca ON public.shifts FOR SELECT TO authenticated USING (akses_cabang(branch_id));
CREATE POLICY shifts_tambah ON public.shifts FOR INSERT TO authenticated WITH CHECK ((akses_cabang(branch_id) AND punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text, 'kasir'::text])));
CREATE POLICY shifts_ubah ON public.shifts FOR UPDATE TO authenticated USING ((akses_cabang(branch_id) AND punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text, 'kasir'::text]))) WITH CHECK (akses_cabang(branch_id));

CREATE POLICY ub_baca ON public.user_branches FOR SELECT TO authenticated USING (((user_id = app_user_id()) OR punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text])));
CREATE POLICY ub_hapus ON public.user_branches FOR DELETE TO authenticated USING (punya_peran(VARIADIC ARRAY['owner'::text]));
CREATE POLICY ub_tambah ON public.user_branches FOR INSERT TO authenticated WITH CHECK (punya_peran(VARIADIC ARRAY['owner'::text]));

CREATE POLICY users_baca ON public.users FOR SELECT TO authenticated USING (((auth_user_id = auth.uid()) OR punya_peran(VARIADIC ARRAY['owner'::text, 'manager'::text])));
CREATE POLICY users_tambah ON public.users FOR INSERT TO authenticated WITH CHECK (punya_peran(VARIADIC ARRAY['owner'::text]));
CREATE POLICY users_ubah ON public.users FOR UPDATE TO authenticated USING (punya_peran(VARIADIC ARRAY['owner'::text])) WITH CHECK (punya_peran(VARIADIC ARRAY['owner'::text]));

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated, service_role;
