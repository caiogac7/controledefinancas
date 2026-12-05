-- =====================================================================
-- ESQUEMA COMPLETO DE PRODUÇÃO (SCHEMA PUBLIC - SOMENTE ESTRUTURA)
-- Exportado em: 2026-12-05 (America/Sao_Paulo) via Supabase MCP
-- Inclui: Tabelas, RLS, Policies e todas as Funções/Triggers (admin_*, reconcile_*, etc.)
-- =====================================================================


-- 1. TABELAS E ROW LEVEL SECURITY
CREATE TABLE IF NOT EXISTS public.account_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    owner_name text,
    owner_email text NOT NULL,
    member_id uuid,
    member_name text,
    member_email text NOT NULL,
    relationship text DEFAULT 'Esposa / Cônjuge'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    responded_at timestamp with time zone
);
ALTER TABLE public.account_links ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.balance_audits (
    id bigint DEFAULT nextval('balance_audits_id_seq'::regclass) NOT NULL,
    user_id uuid NOT NULL,
    bank_id text NOT NULL,
    bank_name text NOT NULL,
    month_ref text NOT NULL,
    calculated_balance numeric DEFAULT 0 NOT NULL,
    informed_real_balance numeric DEFAULT 0 NOT NULL,
    difference_amount numeric DEFAULT 0 NOT NULL,
    adjustment_tx_id bigint,
    action_type text DEFAULT 'manual_alignment'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    audit_month character varying DEFAULT '2026-11'::character varying,
    adjustment_diff numeric DEFAULT 0,
    batch_id text,
    notes text
);
ALTER TABLE public.balance_audits ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.bank_statements (
    id bigint DEFAULT nextval('bank_statements_id_seq'::regclass) NOT NULL,
    user_id uuid NOT NULL,
    fitid text,
    bank_id text NOT NULL,
    month character varying NOT NULL,
    day smallint NOT NULL,
    type character varying NOT NULL,
    description text NOT NULL,
    amount numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    tx_group text,
    show_on_home boolean DEFAULT false,
    account_type text,
    is_credit_card_tx boolean DEFAULT false,
    pluggy_category text,
    raw_data jsonb,
    raw_description text,
    purchase_date timestamp with time zone,
    installment_number integer,
    total_installments integer,
    bill_id text,
    merchant_data jsonb,
    payment_data jsonb,
    pluggy_status text,
    transferred_at timestamp with time zone,
    bill_forecast_date character varying,
    is_advance_payment boolean DEFAULT false
);
ALTER TABLE public.bank_statements ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.banks (
    id text NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    emoji text DEFAULT '🏦'::text,
    type text DEFAULT 'Conta Corrente'::text,
    initial_balance numeric DEFAULT 0.00,
    include_in_total boolean DEFAULT true,
    updated_at timestamp with time zone DEFAULT now(),
    initial_balance_date date DEFAULT CURRENT_DATE,
    pluggy_item_id text,
    pluggy_account_id text,
    created_at timestamp with time zone DEFAULT now(),
    vault_balance numeric DEFAULT 0,
    pluggy_direct_balance numeric
);
ALTER TABLE public.banks ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.categories (
    user_id uuid NOT NULL,
    name text NOT NULL,
    emoji text DEFAULT '🏷️'::text,
    is_default boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    monthly_budget numeric DEFAULT 0 NOT NULL
);
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.category_budgets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    category_name text NOT NULL,
    monthly_limit numeric NOT NULL,
    alert_threshold_pct integer DEFAULT 80 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE public.category_budgets ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.credit_bills (
    id text NOT NULL,
    user_id uuid NOT NULL,
    account_id text NOT NULL,
    bank_id text,
    card_id text,
    card_name text,
    month text NOT NULL,
    due_date text,
    closing_date text,
    total_amount numeric DEFAULT 0 NOT NULL,
    paid_amount numeric DEFAULT 0 NOT NULL,
    pending_amount numeric DEFAULT 0 NOT NULL,
    minimum_payment_amount numeric,
    status text DEFAULT 'OPEN'::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now(),
    created_at timestamp with time zone DEFAULT now(),
    raw_data jsonb,
    finance_charges jsonb,
    locked boolean DEFAULT false NOT NULL,
    locked_reason text,
    locked_at timestamp with time zone,
    locked_by uuid
);
ALTER TABLE public.credit_bills ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.credit_cards (
    id text NOT NULL,
    user_id uuid NOT NULL,
    bank_id text,
    name text NOT NULL,
    closing_day integer NOT NULL,
    due_day integer NOT NULL,
    color text DEFAULT '#4f46e5'::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);
ALTER TABLE public.credit_cards ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.daily_summaries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    summary_date date NOT NULL,
    due_today_count integer DEFAULT 0 NOT NULL,
    due_today_total numeric DEFAULT 0 NOT NULL,
    due_tomorrow_count integer DEFAULT 0 NOT NULL,
    due_tomorrow_total numeric DEFAULT 0 NOT NULL,
    budgets_summary_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    projected_balance numeric DEFAULT 0 NOT NULL,
    summary_text text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE public.daily_summaries ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.profiles (
    id uuid NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    phone text,
    photo text,
    transactions_json jsonb DEFAULT '[]'::jsonb,
    updated_at timestamp with time zone DEFAULT now(),
    mp_customer_id text,
    settings_json jsonb DEFAULT '{}'::jsonb,
    tour_completed boolean DEFAULT false,
    terms_accepted boolean DEFAULT false,
    terms_accepted_at timestamp with time zone,
    terms_version text DEFAULT '1.0'::text,
    sharing_enabled boolean DEFAULT false,
    role text DEFAULT 'user'::text
);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.purchase_simulations (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    item_name text NOT NULL,
    cash_price numeric DEFAULT 0 NOT NULL,
    installment_total numeric DEFAULT 0 NOT NULL,
    installments_count integer DEFAULT 1 NOT NULL,
    installment_value numeric DEFAULT 0 NOT NULL,
    purchase_date date NOT NULL,
    payment_method text DEFAULT 'credit'::text NOT NULL,
    card_id text,
    card_name text,
    closing_day integer,
    due_day integer,
    invoice_turned boolean DEFAULT false NOT NULL,
    first_bill_month text,
    useful_life_months integer DEFAULT 36 NOT NULL,
    coupled_cost_estimate numeric DEFAULT 0 NOT NULL,
    cdi_monthly_rate numeric DEFAULT 0.00850 NOT NULL,
    max_fair_installment_total numeric DEFAULT 0 NOT NULL,
    current_month_free_surplus numeric DEFAULT 0 NOT NULL,
    future_six_months_avg_surplus numeric DEFAULT 0 NOT NULL,
    efficiency_score integer DEFAULT 80 NOT NULL,
    engine_used text,
    pre_math_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    cashflow_projection_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    result_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE public.purchase_simulations ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.system_audit_items (
    id bigint DEFAULT nextval('system_audit_items_id_seq'::regclass) NOT NULL,
    log_id bigint,
    user_id uuid,
    user_name text,
    user_email text,
    entity_type text NOT NULL,
    entity_id text,
    card_name text,
    month text,
    action text NOT NULL,
    before_amount numeric,
    after_amount numeric,
    diff_amount numeric,
    details text,
    snapshot jsonb,
    reverted boolean DEFAULT false,
    reverted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now()
);
ALTER TABLE public.system_audit_items ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.system_audit_logs (
    id bigint DEFAULT nextval('system_audit_logs_id_seq'::regclass) NOT NULL,
    executed_at timestamp with time zone DEFAULT now(),
    executed_by uuid,
    target_type text NOT NULL,
    target_user_id uuid,
    users_count integer DEFAULT 0,
    bills_updated_count integer DEFAULT 0,
    synthetics_cleaned_count integer DEFAULT 0,
    status text DEFAULT 'SUCCESS'::text,
    summary text
);
ALTER TABLE public.system_audit_logs ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.transactions (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    month character varying NOT NULL,
    day smallint NOT NULL,
    type character varying NOT NULL,
    description text NOT NULL,
    amount numeric NOT NULL,
    category character varying NOT NULL,
    installment character varying DEFAULT 'Fixa'::character varying,
    paid boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    bank_id text DEFAULT 'bank_geral'::text,
    card_id text DEFAULT ''::text,
    fitid text DEFAULT ''::text,
    reconciled_with_statement boolean DEFAULT false,
    paid_at text,
    transaction_date date,
    series_id text,
    entry_kind text DEFAULT 'regular'::text,
    updated_at timestamp with time zone DEFAULT now(),
    alignment_batch_id text,
    total_amount numeric,
    paid_amount numeric DEFAULT 0,
    pending_amount numeric,
    bill_status text,
    tx_group text,
    show_on_home boolean DEFAULT true,
    is_consolidated_bill boolean DEFAULT false,
    raw_data jsonb,
    raw_description text,
    purchase_date timestamp with time zone,
    installment_number integer,
    total_installments integer,
    bill_id text,
    merchant_data jsonb,
    payment_data jsonb,
    pluggy_status text,
    reconciled_fitid text,
    transferred_at timestamp with time zone,
    original_amount numeric,
    reconciled_at timestamp with time zone
);
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.user_private_secrets (
    user_id uuid NOT NULL,
    gemini_api_key text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE public.user_private_secrets ENABLE ROW LEVEL SECURITY;


-- 2. POLICIES RLS
CREATE POLICY account_links_delete ON public.account_links FOR DELETE TO authenticated USING (((( SELECT auth.uid() AS uid) = owner_id) OR (( SELECT auth.uid() AS uid) = member_id) OR (lower(member_email) = lower(COALESCE((( SELECT auth.jwt() AS jwt) ->> 'email'::text), ''::text)))));
CREATE POLICY account_links_insert ON public.account_links FOR INSERT TO authenticated WITH CHECK ((( SELECT auth.uid() AS uid) = owner_id));
CREATE POLICY account_links_select ON public.account_links FOR SELECT TO authenticated USING (((( SELECT auth.uid() AS uid) = owner_id) OR (( SELECT auth.uid() AS uid) = member_id) OR (lower(member_email) = lower(COALESCE((( SELECT auth.jwt() AS jwt) ->> 'email'::text), ''::text)))));
CREATE POLICY account_links_update ON public.account_links FOR UPDATE TO authenticated USING (((( SELECT auth.uid() AS uid) = owner_id) OR (( SELECT auth.uid() AS uid) = member_id) OR (lower(member_email) = lower(COALESCE((( SELECT auth.jwt() AS jwt) ->> 'email'::text), ''::text))))) WITH CHECK (((( SELECT auth.uid() AS uid) = owner_id) OR (( SELECT auth.uid() AS uid) = member_id) OR (lower(member_email) = lower(COALESCE((( SELECT auth.jwt() AS jwt) ->> 'email'::text), ''::text)))));
CREATE POLICY users_manage_own_balance_audits ON public.balance_audits FOR ALL TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY users_manage_own_statements ON public.bank_statements FOR ALL TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY users_manage_own_banks ON public.banks FOR ALL TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY users_manage_own_categories ON public.categories FOR ALL TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY category_budgets_delete_own ON public.category_budgets FOR DELETE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY category_budgets_insert_own ON public.category_budgets FOR INSERT TO authenticated WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY category_budgets_select_own ON public.category_budgets FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY category_budgets_update_own ON public.category_budgets FOR UPDATE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Usuarios gerenciam proprias faturas credit_bills" ON public.credit_bills FOR ALL TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY users_manage_own_credit_cards ON public.credit_cards FOR ALL TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY daily_summaries_delete_own ON public.daily_summaries FOR DELETE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY daily_summaries_insert_own ON public.daily_summaries FOR INSERT TO authenticated WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY daily_summaries_select_own ON public.daily_summaries FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY daily_summaries_update_own ON public.daily_summaries FOR UPDATE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY shared_accounts_read_profiles ON public.profiles FOR SELECT TO authenticated USING (((id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM account_links al
  WHERE ((al.status = 'accepted'::text) AND (((al.owner_id = ( SELECT auth.uid() AS uid)) AND (al.member_id = profiles.id)) OR ((al.member_id = ( SELECT auth.uid() AS uid)) AND (al.owner_id = profiles.id))))))));
CREATE POLICY users_manage_own_profile ON public.profiles FOR ALL TO authenticated USING ((id = ( SELECT auth.uid() AS uid))) WITH CHECK ((id = ( SELECT auth.uid() AS uid)));
CREATE POLICY "Users can delete own purchase simulations" ON public.purchase_simulations FOR DELETE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can insert own purchase simulations" ON public.purchase_simulations FOR INSERT TO authenticated WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can view own purchase simulations" ON public.purchase_simulations FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Leitura de audit items por admin e usuario dono" ON public.system_audit_items FOR SELECT TO authenticated USING (((auth.uid() = user_id) OR (EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.role = 'admin'::text))))));
CREATE POLICY "Leitura de logs por admin e executor" ON public.system_audit_logs FOR SELECT TO authenticated USING (((auth.uid() = executed_by) OR (EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.role = 'admin'::text))))));
CREATE POLICY users_manage_own_transactions ON public.transactions FOR ALL TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY user_private_secrets_delete_own ON public.user_private_secrets FOR DELETE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY user_private_secrets_insert_own ON public.user_private_secrets FOR INSERT TO authenticated WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY user_private_secrets_select_own ON public.user_private_secrets FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY user_private_secrets_update_own ON public.user_private_secrets FOR UPDATE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));

-- 3. FUNÇÕES E TRIGGERS (RPCs E AUTOMAÇÕES)
CREATE OR REPLACE FUNCTION public.admin_adjust_credit_bill(target_bill_id text, new_total numeric, new_paid numeric, new_status text, should_lock boolean DEFAULT true, adjust_reason text DEFAULT 'Ajuste administrativo'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid;
  caller_role text;
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  bill_rec RECORD;
  u_name text;
  u_email text;
  final_total numeric(15,2);
  final_paid numeric(15,2);
  final_pending numeric(15,2);
  final_status text;
  reason_clean text;
  new_log_id bigint;
  new_item_id bigint;
BEGIN
  caller_id := auth.uid();
  IF caller_id IS NULL THEN
    IF jwt_role != 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Autenticação obrigatória.';
    END IF;
  ELSE
    SELECT role INTO caller_role FROM public.profiles WHERE id = caller_id;
    IF COALESCE(caller_role, 'user') != 'admin' THEN
      RAISE EXCEPTION 'Acesso negado: apenas administradores podem ajustar faturas de clientes.';
    END IF;
  END IF;

  SELECT * INTO bill_rec FROM public.credit_bills WHERE id = target_bill_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fatura % não encontrada.', target_bill_id;
  END IF;

  IF new_total IS NULL OR new_total < 0 OR new_paid IS NULL OR new_paid < 0 THEN
    RAISE EXCEPTION 'Valores inválidos: total e valor pago devem ser maiores ou iguais a zero.';
  END IF;

  final_total := ROUND(new_total::numeric, 2);
  final_paid := LEAST(final_total, ROUND(new_paid::numeric, 2));
  final_pending := GREATEST(0, ROUND((final_total - final_paid)::numeric, 2));

  IF UPPER(COALESCE(new_status, '')) = 'PAID' OR (final_paid > 0 AND final_pending <= 0.05) OR final_total <= 0.009 THEN
    final_status := 'PAID';
    final_pending := 0;
  ELSE
    final_status := 'OPEN';
  END IF;

  reason_clean := COALESCE(NULLIF(TRIM(adjust_reason), ''), 'Ajuste administrativo manual');

  SELECT name, email INTO u_name, u_email FROM public.profiles WHERE id = bill_rec.user_id;

  INSERT INTO public.system_audit_logs (
    executed_by, target_type, target_user_id,
    users_count, bills_updated_count, synthetics_cleaned_count,
    status, summary
  )
  VALUES (
    caller_id,
    'ADMIN_ADJUSTMENT',
    bill_rec.user_id,
    1, 1, 0,
    'SUCCESS',
    format('Ajuste admin em %s (%s): R$ %s -> R$ %s (%s)', COALESCE(bill_rec.card_name, 'Cartão'), bill_rec.month, bill_rec.total_amount, final_total, reason_clean)
  )
  RETURNING id INTO new_log_id;

  INSERT INTO public.system_audit_items (
    log_id, user_id, user_name, user_email, entity_type, entity_id,
    card_name, month, action, before_amount, after_amount, diff_amount,
    details, snapshot
  )
  VALUES (
    new_log_id,
    bill_rec.user_id,
    u_name,
    u_email,
    'CREDIT_BILL',
    bill_rec.id,
    bill_rec.card_name,
    bill_rec.month,
    'ADMIN_ADJUSTED',
    bill_rec.total_amount,
    final_total,
    ROUND((final_total - COALESCE(bill_rec.total_amount, 0))::numeric, 2),
    format('Ajuste administrativo (%s): Total R$ %s -> R$ %s | Pago: R$ %s | Status: %s | Trava: %s', reason_clean, bill_rec.total_amount, final_total, final_paid, final_status, should_lock),
    jsonb_build_object(
      'total_amount', bill_rec.total_amount,
      'paid_amount', bill_rec.paid_amount,
      'pending_amount', bill_rec.pending_amount,
      'card_id', bill_rec.card_id,
      'bank_id', bill_rec.bank_id,
      'status', bill_rec.status,
      'locked', COALESCE(bill_rec.locked, false)
    )
  )
  RETURNING id INTO new_item_id;

  UPDATE public.credit_bills
  SET total_amount = final_total,
      paid_amount = final_paid,
      pending_amount = final_pending,
      status = final_status,
      locked = COALESCE(should_lock, true),
      locked_reason = CASE WHEN COALESCE(should_lock, true) THEN reason_clean ELSE NULL END,
      locked_at = CASE WHEN COALESCE(should_lock, true) THEN NOW() ELSE NULL END,
      locked_by = CASE WHEN COALESCE(should_lock, true) THEN caller_id ELSE NULL END,
      updated_at = NOW()
  WHERE id = bill_rec.id;

  UPDATE public.transactions
  SET amount = final_total,
      total_amount = final_total,
      paid_amount = final_paid,
      pending_amount = final_pending,
      bill_status = final_status,
      paid = (final_status = 'PAID'),
      updated_at = NOW()
  WHERE user_id = bill_rec.user_id
    AND month = bill_rec.month
    AND (card_id = bill_rec.card_id OR bank_id = bill_rec.bank_id)
    AND is_consolidated_bill = true;

  PERFORM public.refresh_user_settings_bills(bill_rec.user_id);

  RETURN jsonb_build_object(
    'sucesso', true,
    'log_id', new_log_id,
    'item_id', new_item_id,
    'bill_id', bill_rec.id,
    'total_amount', final_total,
    'paid_amount', final_paid,
    'pending_amount', final_pending,
    'status', final_status,
    'locked', COALESCE(should_lock, true)
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_get_client_bills(target_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid;
  caller_role text;
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  user_json jsonb;
  banks_json jsonb;
  bills_json jsonb;
BEGIN
  caller_id := auth.uid();
  IF caller_id IS NULL THEN
    IF jwt_role != 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Autenticação obrigatória.';
    END IF;
  ELSE
    SELECT role INTO caller_role FROM public.profiles WHERE id = caller_id;
    IF COALESCE(caller_role, 'user') != 'admin' THEN
      RAISE EXCEPTION 'Acesso negado: apenas administradores podem inspecionar clientes.';
    END IF;
  END IF;

  SELECT jsonb_build_object(
    'id', p.id,
    'name', COALESCE(NULLIF(TRIM(p.name), ''), p.email, 'Sem nome'),
    'email', p.email,
    'role', COALESCE(p.role, 'user'),
    'updated_at', p.updated_at
  ) INTO user_json
  FROM public.profiles p
  WHERE p.id = target_user;

  IF user_json IS NULL THEN
    RAISE EXCEPTION 'Cliente % não encontrado.', target_user;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', b.id,
      'name', b.name,
      'emoji', b.emoji,
      'type', b.type,
      'initial_balance', b.initial_balance,
      'vault_balance', b.vault_balance,
      'pluggy_direct_balance', b.pluggy_direct_balance,
      'include_in_total', COALESCE(b.include_in_total, true)
    ) ORDER BY b.type, b.name
  ), '[]'::jsonb) INTO banks_json
  FROM public.banks b
  WHERE b.user_id = target_user;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', cb.id,
      'bank_id', cb.bank_id,
      'card_id', cb.card_id,
      'card_name', cb.card_name,
      'month', cb.month,
      'due_date', cb.due_date,
      'closing_date', cb.closing_date,
      'total_amount', cb.total_amount,
      'paid_amount', cb.paid_amount,
      'pending_amount', cb.pending_amount,
      'status', cb.status,
      'locked', COALESCE(cb.locked, false),
      'locked_reason', cb.locked_reason,
      'updated_at', cb.updated_at
    ) ORDER BY cb.month DESC, cb.card_name
  ), '[]'::jsonb) INTO bills_json
  FROM public.credit_bills cb
  WHERE cb.user_id = target_user;

  RETURN jsonb_build_object(
    'sucesso', true,
    'user', user_json,
    'banks', banks_json,
    'bills', bills_json
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_list_clients_overview(search_term text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid;
  caller_role text;
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  q text := NULLIF(TRIM(COALESCE(search_term, '')), '');
  result_json jsonb;
BEGIN
  caller_id := auth.uid();
  IF caller_id IS NULL THEN
    IF jwt_role != 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Autenticação obrigatória.';
    END IF;
  ELSE
    SELECT role INTO caller_role FROM public.profiles WHERE id = caller_id;
    IF COALESCE(caller_role, 'user') != 'admin' THEN
      RAISE EXCEPTION 'Acesso negado: apenas administradores podem listar clientes.';
    END IF;
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.updated_at DESC NULLS LAST), '[]'::jsonb)
  INTO result_json
  FROM (
    SELECT
      p.id,
      COALESCE(NULLIF(TRIM(p.name), ''), p.email, 'Sem nome') AS name,
      p.email,
      COALESCE(p.role, 'user') AS role,
      p.updated_at,
      (SELECT COUNT(*)::int FROM public.banks b WHERE b.user_id = p.id) AS banks_count,
      (SELECT COUNT(*)::int FROM public.credit_bills cb WHERE cb.user_id = p.id) AS bills_count,
      (SELECT COUNT(*)::int FROM public.credit_bills cb WHERE cb.user_id = p.id AND cb.status != 'PAID' AND COALESCE(cb.pending_amount, 0) > 0.05) AS open_bills_count,
      (SELECT COUNT(*)::int FROM public.credit_bills cb WHERE cb.user_id = p.id AND COALESCE(cb.locked, false) = true) AS locked_bills_count
    FROM public.profiles p
    WHERE q IS NULL
       OR p.email ILIKE '%' || q || '%'
       OR COALESCE(p.name, '') ILIKE '%' || q || '%'
  ) c;

  RETURN result_json;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.audit_and_recalculate_system(target_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid;
  caller_role text;
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  u RECORD;
  total_users int := 0;
  total_bills_updated int := 0;
  total_cleaned int := 0;
  log_summary text;
  new_log_id bigint;
  audit_items_json jsonb := '[]'::jsonb;
BEGIN
  -- 1. Verificacao de Seguranca e Permissoes (OWASP RBAC fail-closed)
  caller_id := auth.uid();
  IF caller_id IS NULL THEN
    IF jwt_role != 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Autenticação obrigatória.';
    END IF;
  ELSE
    SELECT role INTO caller_role FROM public.profiles WHERE id = caller_id;
    IF target_user_id IS NULL AND COALESCE(caller_role, 'user') != 'admin' THEN
      RAISE EXCEPTION 'Acesso negado: apenas administradores podem executar a auditoria global do sistema.';
    END IF;
    IF target_user_id IS NOT NULL AND target_user_id != caller_id AND COALESCE(caller_role, 'user') != 'admin' THEN
      RAISE EXCEPTION 'Acesso negado: você não tem permissão para auditar outros clientes.';
    END IF;
  END IF;

  -- 2. Criacao antecipada do registro de log
  INSERT INTO public.system_audit_logs (
    executed_by, target_type, target_user_id,
    users_count, bills_updated_count, synthetics_cleaned_count,
    status, summary
  )
  VALUES (
    caller_id,
    CASE WHEN target_user_id IS NULL THEN 'GLOBAL' ELSE 'INDIVIDUAL' END,
    target_user_id,
    0, 0, 0,
    'IN_PROGRESS',
    'Auditoria em execução...'
  )
  RETURNING id INTO new_log_id;

  -- 3. Itera sobre cada usuario alvo
  FOR u IN
    SELECT p.id, p.name
    FROM public.profiles p
    WHERE (target_user_id IS NULL OR p.id = target_user_id)
  LOOP
    total_users := total_users + 1;
    total_cleaned := total_cleaned + COALESCE(public.clean_synthetic_statements(u.id), 0);
    total_bills_updated := total_bills_updated + COALESCE(public.recalculate_user_credit_bills(u.id, new_log_id), 0);
    PERFORM public.refresh_user_settings_bills(u.id);
  END LOOP;

  -- 4. Coleta os itens alterados para devolver ao cliente
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', sai.id,
      'usuario', sai.user_name,
      'email', sai.user_email,
      'cartao', sai.card_name,
      'mes', sai.month,
      'acao', sai.action,
      'antes', sai.before_amount,
      'depois', sai.after_amount,
      'diferenca', sai.diff_amount,
      'detalhes', sai.details,
      'revertido', sai.reverted
    )
  ), '[]'::jsonb) INTO audit_items_json
  FROM public.system_audit_items sai
  WHERE sai.log_id = new_log_id;

  -- 5. Finaliza e atualiza o cabecalho do log
  log_summary := format(
    'Auditoria %s concluída: %s usuário(s) auditado(s), %s fatura(s) recalculada(s), %s parcela(s) sintética(s) limpa(s).',
    CASE WHEN target_user_id IS NULL THEN 'GLOBAL' ELSE 'INDIVIDUAL' END,
    total_users, total_bills_updated, total_cleaned
  );

  UPDATE public.system_audit_logs
  SET users_count = total_users,
      bills_updated_count = total_bills_updated,
      synthetics_cleaned_count = total_cleaned,
      status = 'SUCCESS',
      summary = log_summary
  WHERE id = new_log_id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'log_id', new_log_id,
    'tipo_auditoria', CASE WHEN target_user_id IS NULL THEN 'GLOBAL' ELSE 'INDIVIDUAL' END,
    'usuarios_auditados', total_users,
    'faturas_recalculadas', total_bills_updated,
    'sinteticas_limpas', total_cleaned,
    'resumo', log_summary,
    'itens_alterados', audit_items_json,
    'data_execucao', NOW()
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.clean_synthetic_statements(target_user uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  deleted_count int;
BEGIN
  DELETE FROM public.bank_statements
  WHERE user_id = target_user
    AND fitid LIKE '%syn%';
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_account_links_immutable_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
    IF jwt_role = 'service_role' OR session_user IN ('postgres', 'supabase_admin') THEN
        RETURN NEW;
    END IF;

    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.owner_email IS DISTINCT FROM OLD.owner_email
       OR NEW.member_email IS DISTINCT FROM OLD.member_email THEN
        RAISE EXCEPTION 'Permissão negada: owner_id, owner_email e member_email são imutáveis após a criação do convite.';
    END IF;

    RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.prevent_profile_role_escalation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
    IF jwt_role = 'service_role' OR session_user IN ('postgres', 'supabase_admin') THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        NEW.role := COALESCE(NULLIF(NEW.role, 'admin'), 'user');
        IF NEW.role = 'admin' THEN
            NEW.role := 'user';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' AND (NEW.role IS DISTINCT FROM OLD.role) THEN
        RAISE EXCEPTION 'Permissão negada: alteração direta de role não permitida.';
    END IF;

    RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.preview_system_audit(target_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid;
  caller_role text;
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  u RECORD;
  b_rec RECORD;
  total_users int := 0;
  total_bill_divs int := 0;
  total_syn int := 0;
  u_syn int := 0;
  diff numeric(15,2);
  items_json jsonb := '[]'::jsonb;
BEGIN
  caller_id := auth.uid();
  IF caller_id IS NULL THEN
    IF jwt_role != 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Autenticação obrigatória.';
    END IF;
  ELSE
    SELECT role INTO caller_role FROM public.profiles WHERE id = caller_id;
    IF target_user_id IS NULL AND COALESCE(caller_role, 'user') != 'admin' THEN
      RAISE EXCEPTION 'Acesso negado: apenas administradores podem simular a auditoria global.';
    END IF;
    IF target_user_id IS NOT NULL AND target_user_id != caller_id AND COALESCE(caller_role, 'user') != 'admin' THEN
      RAISE EXCEPTION 'Acesso negado: permissão insuficiente.';
    END IF;
  END IF;

  FOR u IN
    SELECT p.id, p.name, p.email
    FROM public.profiles p
    WHERE (target_user_id IS NULL OR p.id = target_user_id)
    ORDER BY p.name NULLS LAST, p.email
  LOOP
    total_users := total_users + 1;

    SELECT COUNT(*) INTO u_syn
    FROM public.bank_statements bs
    WHERE bs.user_id = u.id
      AND bs.fitid LIKE '%syn%';
    total_syn := total_syn + COALESCE(u_syn, 0);

    IF COALESCE(u_syn, 0) > 0 THEN
      items_json := items_json || jsonb_build_array(
        jsonb_build_object(
          'tipo', 'SYNTHETIC_PURGE',
          'user_id', u.id,
          'usuario', u.name,
          'email', u.email,
          'cartao', 'Extrato Sintético',
          'mes', '-',
          'antes', u_syn,
          'depois', 0,
          'diferenca', -u_syn,
          'motivo', format('%s parcela(s) sintética(s) detectada(s) no extrato para limpeza.', u_syn)
        )
      );
    END IF;

    FOR b_rec IN
      SELECT 
        cb.id as bill_id,
        cb.month,
        cb.bank_id,
        cb.card_id,
        cb.card_name,
        cb.status,
        cb.locked,
        cb.pending_amount,
        cb.paid_amount,
        cb.total_amount as current_total,
        COALESCE(SUM(bs.amount), 0) as real_total
      FROM public.credit_bills cb
      LEFT JOIN public.bank_statements bs 
        ON bs.user_id = u.id 
       AND bs.bank_id = cb.bank_id 
       AND bs.month = cb.month 
       AND bs.type = 'expense'
      WHERE cb.user_id = u.id
        AND cb.month >= '2026-11'
      GROUP BY cb.id, cb.month, cb.bank_id, cb.card_id, cb.card_name, cb.status, cb.locked, cb.pending_amount, cb.paid_amount, cb.total_amount
    LOOP
      IF COALESCE(b_rec.locked, false) = true THEN
        CONTINUE;
      END IF;
      IF (b_rec.status = 'PAID' AND COALESCE(b_rec.paid_amount, 0) > 0 AND b_rec.current_total >= b_rec.paid_amount)
         OR (COALESCE(b_rec.paid_amount, 0) > 0 AND GREATEST(0, b_rec.current_total - COALESCE(b_rec.paid_amount, 0)) <= 0.05) THEN
        CONTINUE;
      END IF;

      diff := ROUND((b_rec.real_total - b_rec.current_total)::numeric, 2);
      IF b_rec.real_total > 0 AND ABS(diff) > 0.01 THEN
        total_bill_divs := total_bill_divs + 1;
        items_json := items_json || jsonb_build_array(
          jsonb_build_object(
            'tipo', 'CREDIT_BILL',
            'bill_id', b_rec.bill_id,
            'user_id', u.id,
            'usuario', u.name,
            'email', u.email,
            'cartao', COALESCE(b_rec.card_name, 'Cartão'),
            'mes', b_rec.month,
            'antes', b_rec.current_total,
            'depois', b_rec.real_total,
            'diferenca', diff,
            'motivo', format('Soma do extrato (%s) difere do total registrado (%s).', b_rec.real_total, b_rec.current_total)
          )
        );
      END IF;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'sucesso', true,
    'dry_run', true,
    'usuarios_verificados', total_users,
    'divergencias_faturas', total_bill_divs,
    'sinteticas_encontradas', total_syn,
    'itens', items_json
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.recalculate_credit_bills_from_statements(target_user uuid, target_account text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  rec RECORD;
  updated_bills int := 0;
  updated_txs int := 0;
BEGIN
  -- 1. Itera sobre a soma real por mês em bank_statements para o cartão/banco
  FOR rec IN
    SELECT 
      bs.month,
      COALESCE(SUM(bs.amount), 0) as real_total
    FROM public.bank_statements bs
    WHERE bs.user_id = target_user
      AND bs.bank_id = ('bank_pluggy_' || substr(target_account, 1, 8))
      AND bs.type = 'expense'
      AND bs.month >= '2026-12'
    GROUP BY bs.month
  LOOP
    -- Atualiza credit_bills
    UPDATE public.credit_bills
    SET 
      total_amount = rec.real_total,
      pending_amount = CASE WHEN status = 'PAID' THEN 0 ELSE rec.real_total END,
      updated_at = NOW()
    WHERE user_id = target_user
      AND account_id = target_account
      AND month = rec.month;
    IF FOUND THEN
      updated_bills := updated_bills + 1;
    END IF;

    -- Atualiza transactions (fatura consolidada)
    UPDATE public.transactions
    SET 
      amount = rec.real_total
    WHERE user_id = target_user
      AND card_id = ('card_' || substr(target_account, 1, 8))
      AND month = rec.month
      AND is_consolidated_bill = true;
    IF FOUND THEN
      updated_txs := updated_txs + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('updated_bills', updated_bills, 'updated_txs', updated_txs);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.recalculate_user_credit_bills(target_user uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  RETURN public.recalculate_user_credit_bills(target_user, NULL::bigint);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.recalculate_user_credit_bills(target_user uuid, current_log_id bigint DEFAULT NULL::bigint)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  b_rec RECORD;
  u_name text;
  u_email text;
  bills_updated int := 0;
  diff numeric(15,2);
BEGIN
  SELECT name, email INTO u_name, u_email 
  FROM public.profiles 
  WHERE id = target_user;

  FOR b_rec IN
    SELECT 
      cb.id as bill_id,
      cb.month,
      cb.bank_id,
      cb.card_id,
      cb.card_name,
      cb.status,
      cb.locked,
      cb.pending_amount,
      cb.paid_amount,
      cb.total_amount as current_total,
      COALESCE(SUM(bs.amount), 0) as real_total
    FROM public.credit_bills cb
    LEFT JOIN public.bank_statements bs 
      ON bs.user_id = target_user 
     AND bs.bank_id = cb.bank_id 
     AND bs.month = cb.month 
     AND bs.type = 'expense'
    WHERE cb.user_id = target_user
      AND cb.month >= '2026-11'
    GROUP BY cb.id, cb.month, cb.bank_id, cb.card_id, cb.card_name, cb.status, cb.locked, cb.pending_amount, cb.paid_amount, cb.total_amount
  LOOP
    -- Faturas travadas manualmente/quitadas nunca são recalculadas automaticamente
    IF COALESCE(b_rec.locked, false) = true THEN
      CONTINUE;
    END IF;

    -- Faturas já quitadas (PAID ou pagas dentro da tolerância de até R$ 0,05) preservam o valor histórico oficial
    IF (b_rec.status = 'PAID' AND COALESCE(b_rec.paid_amount, 0) > 0 AND b_rec.current_total >= b_rec.paid_amount)
       OR (COALESCE(b_rec.paid_amount, 0) > 0 AND GREATEST(0, b_rec.current_total - COALESCE(b_rec.paid_amount, 0)) <= 0.05) THEN
      CONTINUE;
    END IF;

    diff := (b_rec.real_total - b_rec.current_total);
    IF b_rec.real_total > 0 AND ABS(diff) > 0.01 THEN
      -- Grava na trilha de auditoria detalhada por item
      IF current_log_id IS NOT NULL THEN
        INSERT INTO public.system_audit_items (
          log_id, user_id, user_name, user_email, entity_type, entity_id,
          card_name, month, action, before_amount, after_amount, diff_amount,
          details, snapshot
        )
        VALUES (
          current_log_id,
          target_user,
          u_name,
          u_email,
          'CREDIT_BILL',
          b_rec.bill_id,
          b_rec.card_name,
          b_rec.month,
          'RECALCULATED',
          b_rec.current_total,
          b_rec.real_total,
          diff,
          format('Fatura do cartão %s (%s) recalculada: de R$ %s para R$ %s.', COALESCE(b_rec.card_name, 'Cartão'), b_rec.month, b_rec.current_total, b_rec.real_total),
          jsonb_build_object(
            'total_amount', b_rec.current_total,
            'paid_amount', b_rec.paid_amount,
            'pending_amount', b_rec.pending_amount,
            'card_id', b_rec.card_id,
            'bank_id', b_rec.bank_id,
            'status', b_rec.status,
            'locked', COALESCE(b_rec.locked, false)
          )
        );
      END IF;

      UPDATE public.credit_bills
      SET 
        total_amount = b_rec.real_total,
        pending_amount = CASE
          WHEN b_rec.status = 'PAID' OR (COALESCE(b_rec.paid_amount, 0) > 0 AND GREATEST(0, b_rec.real_total - COALESCE(b_rec.paid_amount, 0)) <= 0.05) THEN 0
          ELSE GREATEST(0, b_rec.real_total - COALESCE(b_rec.paid_amount, 0))
        END,
        updated_at = NOW()
      WHERE id = b_rec.bill_id;
      
      UPDATE public.transactions
      SET 
        amount = b_rec.real_total,
        total_amount = b_rec.real_total,
        pending_amount = CASE
          WHEN bill_status = 'PAID' OR paid = true OR (COALESCE(paid_amount, 0) > 0 AND GREATEST(0, b_rec.real_total - COALESCE(paid_amount, 0)) <= 0.05) THEN 0
          ELSE GREATEST(0, b_rec.real_total - COALESCE(paid_amount, 0))
        END,
        updated_at = NOW()
      WHERE user_id = target_user
        AND month = b_rec.month
        AND (card_id = b_rec.card_id OR bank_id = b_rec.bank_id)
        AND is_consolidated_bill = true;

      bills_updated := bills_updated + 1;
    END IF;
  END LOOP;

  RETURN bills_updated;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.reconcile_transactions_batch(target_user_id uuid, tx_ids bigint[], statement_fitid text, statement_real_amount numeric, chosen_bank_id text, payment_date text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  rec RECORD;
  t_count int := 0;
  total_orig numeric(15,2) := 0;
  diff numeric(15,2) := 0;
  should_prorate boolean := false;
  allocated_so_far numeric(15,2) := 0;
  calculated_amt numeric(15,2) := 0;
  last_tx_id bigint;
  paid_dt timestamp with time zone;
  now_ts timestamp with time zone;
  res_list jsonb := '[]'::jsonb;
  caller_id uuid := auth.uid();
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF caller_id IS NULL THEN
    IF jwt_role != 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Autenticação obrigatória.';
    END IF;
  ELSIF caller_id != target_user_id THEN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = caller_id AND role = 'admin') THEN
      RAISE EXCEPTION 'Acesso negado: permissão insuficiente para conciliar lançamentos.';
    END IF;
  END IF;

  IF tx_ids IS NULL OR array_length(tx_ids, 1) IS NULL OR array_length(tx_ids, 1) = 0 THEN
    RETURN jsonb_build_object('success', false, 'message', 'Nenhum lançamento selecionado.');
  END IF;

  now_ts := NOW();
  IF payment_date IS NOT NULL AND payment_date != '' THEN
    paid_dt := (payment_date || ' 12:00:00-03')::timestamptz;
  ELSE
    paid_dt := now_ts;
  END IF;

  FOR rec IN
    SELECT id, amount, COALESCE(original_amount, amount) as orig
    FROM public.transactions
    WHERE user_id = target_user_id AND id = ANY(tx_ids)
    ORDER BY id ASC
  LOOP
    t_count := t_count + 1;
    total_orig := total_orig + rec.orig;
    last_tx_id := rec.id;
  END LOOP;

  IF t_count = 0 THEN
    RETURN jsonb_build_object('success', false, 'message', 'Lançamentos não encontrados.');
  END IF;

  diff := ABS(statement_real_amount - total_orig);
  should_prorate := (statement_real_amount > 0 AND total_orig > 0 AND diff > 0.05);

  FOR rec IN
    SELECT id, amount, COALESCE(original_amount, amount) as orig
    FROM public.transactions
    WHERE user_id = target_user_id AND id = ANY(tx_ids)
    ORDER BY id ASC
  LOOP
    IF should_prorate THEN
      IF rec.id = last_tx_id THEN
        calculated_amt := statement_real_amount - allocated_so_far;
      ELSE
        calculated_amt := ROUND((statement_real_amount * (rec.orig / total_orig)), 2);
        allocated_so_far := allocated_so_far + calculated_amt;
      END IF;
    ELSE
      calculated_amt := rec.orig;
    END IF;

    UPDATE public.transactions
    SET
      amount = calculated_amt,
      original_amount = rec.orig,
      paid = true,
      paid_at = paid_dt,
      reconciled_with_statement = true,
      reconciled_fitid = statement_fitid,
      reconciled_at = now_ts,
      bank_id = COALESCE(chosen_bank_id, bank_id),
      updated_at = now_ts
    WHERE id = rec.id;
  END LOOP;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', t.id,
      'amount', t.amount,
      'original_amount', t.original_amount,
      'paid', t.paid,
      'paid_at', t.paid_at,
      'reconciled_with_statement', t.reconciled_with_statement,
      'reconciled_fitid', t.reconciled_fitid,
      'bank_id', t.bank_id
    )
  ), '[]'::jsonb) INTO res_list
  FROM public.transactions t
  WHERE t.user_id = target_user_id AND t.id = ANY(tx_ids);

  RETURN jsonb_build_object(
    'success', true,
    'count', t_count,
    'total_real', statement_real_amount,
    'total_orig', total_orig,
    'should_prorate', should_prorate,
    'updated_transactions', res_list
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.refresh_user_settings_bills(target_user uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  fresh_bills jsonb;
  cur_settings jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', cb.id,
      'accountId', cb.account_id,
      'bankId', cb.bank_id,
      'cardId', cb.card_id,
      'cardName', cb.card_name,
      'month', cb.month,
      'dueDate', cb.due_date,
      'closeDate', cb.closing_date,
      'total_amount', cb.total_amount,
      'paid_amount', cb.paid_amount,
      'pending_amount', cb.pending_amount,
      'status', cb.status,
      'billStatus', cb.status,
      'locked', COALESCE(cb.locked, false)
    ) ORDER BY cb.month DESC
  ), '[]'::jsonb) INTO fresh_bills
  FROM public.credit_bills cb
  WHERE cb.user_id = target_user;

  SELECT settings_json INTO cur_settings
  FROM public.profiles
  WHERE id = target_user;

  UPDATE public.profiles
  SET settings_json = COALESCE(cur_settings, '{}'::jsonb) || jsonb_build_object(
    'creditBills', fresh_bills,
    'bankStatements', '[]'::jsonb
  ),
  updated_at = NOW()
  WHERE id = target_user;

  RETURN true;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.rollback_audit_item(target_item_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  caller_id uuid;
  caller_role text;
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  item_rec RECORD;
  snap jsonb;
  restored_total numeric;
  restored_paid numeric;
  restored_pending numeric;
  restored_status text;
  restored_locked boolean;
BEGIN
  caller_id := auth.uid();
  IF caller_id IS NULL THEN
    IF jwt_role != 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Autenticação obrigatória.';
    END IF;
  ELSE
    SELECT role INTO caller_role FROM public.profiles WHERE id = caller_id;
  END IF;

  SELECT * INTO item_rec FROM public.system_audit_items WHERE id = target_item_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item de auditoria % não encontrado.', target_item_id;
  END IF;

  IF caller_id IS NOT NULL AND item_rec.user_id != caller_id AND COALESCE(caller_role, 'user') != 'admin' THEN
    RAISE EXCEPTION 'Acesso negado: permissão insuficiente para reverter este item de auditoria.';
  END IF;

  IF item_rec.reverted THEN
    RETURN jsonb_build_object('sucesso', false, 'mensagem', 'Este item já foi revertido anteriormente.');
  END IF;

  snap := item_rec.snapshot;

  IF item_rec.entity_type = 'CREDIT_BILL' THEN
    restored_total := (snap->>'total_amount')::numeric;
    restored_paid := CASE WHEN snap ? 'paid_amount' AND snap->>'paid_amount' IS NOT NULL THEN (snap->>'paid_amount')::numeric ELSE NULL END;
    restored_pending := (snap->>'pending_amount')::numeric;
    restored_status := NULLIF(snap->>'status', '');
    restored_locked := CASE WHEN snap ? 'locked' AND snap->>'locked' IS NOT NULL THEN (snap->>'locked')::boolean ELSE NULL END;

    UPDATE public.credit_bills
    SET total_amount = COALESCE(restored_total, total_amount),
        paid_amount = COALESCE(restored_paid, paid_amount),
        pending_amount = COALESCE(restored_pending, pending_amount),
        status = COALESCE(restored_status, status),
        locked = COALESCE(restored_locked, locked),
        updated_at = NOW()
    WHERE id = item_rec.entity_id;

    UPDATE public.transactions
    SET amount = COALESCE(restored_total, amount),
        total_amount = COALESCE(restored_total, total_amount),
        paid_amount = COALESCE(restored_paid, paid_amount),
        pending_amount = COALESCE(restored_pending, pending_amount),
        bill_status = COALESCE(restored_status, bill_status),
        paid = CASE
          WHEN restored_status IS NOT NULL THEN (restored_status = 'PAID')
          ELSE paid
        END,
        updated_at = NOW()
    WHERE user_id = item_rec.user_id
      AND month = item_rec.month
      AND (card_id = (snap->>'card_id') OR bank_id = (snap->>'bank_id'))
      AND is_consolidated_bill = true;

    PERFORM public.refresh_user_settings_bills(item_rec.user_id);

  ELSIF item_rec.entity_type = 'SYNTHETIC_PURGE' AND snap->'purged_rows' IS NOT NULL THEN
    INSERT INTO public.bank_statements (
      user_id, fitid, bank_id, month, day, type, description, amount,
      tx_group, show_on_home, account_type, is_credit_card_tx, pluggy_category,
      raw_data, raw_description, purchase_date, transferred_at, installment_number,
      total_installments, bill_id, pluggy_status
    )
    SELECT
      item_rec.user_id,
      elem->>'fitid',
      elem->>'bank_id',
      elem->>'month',
      (elem->>'day')::int,
      elem->>'type',
      elem->>'description',
      (elem->>'amount')::numeric,
      COALESCE(elem->>'tx_group', 'CARD_EXPENSE'),
      false,
      'CREDIT',
      true,
      elem->>'pluggy_category',
      elem->'raw_data',
      elem->>'raw_description',
      (elem->>'purchase_date')::timestamptz,
      (elem->>'transferred_at')::timestamptz,
      (elem->>'installment_number')::int,
      (elem->>'total_installments')::int,
      elem->>'bill_id',
      elem->>'pluggy_status'
    FROM jsonb_array_elements(snap->'purged_rows') elem
    ON CONFLICT (user_id, bank_id, fitid) DO NOTHING;
  END IF;

  UPDATE public.system_audit_items
  SET reverted = TRUE, reverted_at = NOW()
  WHERE id = target_item_id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'mensagem', format('Item %s (%s) revertido com sucesso.', target_item_id, item_rec.entity_type),
    'item_id', target_item_id
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.sync_profile_settings_json(target_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  current_settings jsonb;
  new_banks jsonb;
  new_cards jsonb;
  new_bills jsonb;
  updated_settings jsonb;
BEGIN
  SELECT settings_json INTO current_settings
  FROM public.profiles
  WHERE id = target_user;

  IF current_settings IS NULL THEN
    RETURN jsonb_build_object('success', false, 'reason', 'User not found');
  END IF;

  -- 1. Monta o cartão Itaú se não existir em 'cards'
  new_cards := current_settings->'cards';
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(new_cards, '[]'::jsonb)) elem 
    WHERE elem->>'id' = 'card_462f7cf5'
  ) THEN
    new_cards := COALESCE(new_cards, '[]'::jsonb) || jsonb_build_object(
      'id', 'card_462f7cf5',
      'name', 'MeuPluggy • Extra Mastercard Gold',
      'alias', 'Extra Mastercard Gold (•••• 7161)',
      'color', '#ea580c',
      'bankId', 'bank_pluggy_462f7cf5',
      'dueDay', 9,
      'closingDay', 2,
      'creditLimit', 10000,
      'creditLimitUsed', 3417.21,
      'pluggyAccountId', '462f7cf5-22bf-416f-b8f0-f33f7984ac91',
      'availableCreditLimit', 6582.79
    );
  END IF;

  -- 2. Monta o banco Itaú em 'banks'
  new_banks := current_settings->'banks';
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(new_banks, '[]'::jsonb)) elem 
    WHERE elem->>'id' = 'bank_pluggy_462f7cf5'
  ) THEN
    new_banks := COALESCE(new_banks, '[]'::jsonb) || jsonb_build_object(
      'id', 'bank_pluggy_462f7cf5',
      'name', 'MeuPluggy • Extra Mastercard Gold',
      'type', 'Cartão de Crédito',
      'emoji', '💳',
      'hasCard', true,
      'cardName', 'Extra Mastercard Gold',
      'cardDueDay', 9,
      'cardClosingDay', 2,
      'creditLimit', 10000,
      'vaultBalance', 0,
      'includeInTotal', false,
      'initialBalance', 0,
      'creditLimitUsed', 3417.21,
      'pluggyAccountId', '462f7cf5-22bf-416f-b8f0-f33f7984ac91',
      'availableCreditLimit', 6582.79
    );
  END IF;

  -- 3. Atualiza o array creditBills a partir da tabela relacional public.credit_bills
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', cb.id,
      'accountId', cb.account_id,
      'bankId', cb.bank_id,
      'cardId', cb.card_id,
      'cardName', cb.card_name,
      'month', cb.month,
      'dueDate', cb.due_date,
      'closeDate', cb.closing_date,
      'total_amount', cb.total_amount,
      'paid_amount', cb.paid_amount,
      'pending_amount', cb.pending_amount,
      'status', cb.status,
      'billStatus', cb.status
    ) ORDER BY cb.month DESC
  ), '[]'::jsonb) INTO new_bills
  FROM public.credit_bills cb
  WHERE cb.user_id = target_user;

  -- 4. Substitui settings_json com os dados limpos (esvazia bankStatements redundante)
  updated_settings := current_settings || jsonb_build_object(
    'cards', new_cards,
    'banks', new_banks,
    'creditBills', new_bills,
    'bankStatements', '[]'::jsonb
  );

  UPDATE public.profiles
  SET settings_json = updated_settings,
      updated_at = NOW()
  WHERE id = target_user;

  -- 5. Garante também que o registro exista em public.banks
  INSERT INTO public.banks (
    id, user_id, name, emoji, type, initial_balance, include_in_total, 
    pluggy_account_id, pluggy_item_id, pluggy_direct_balance, updated_at
  )
  VALUES (
    'bank_pluggy_462f7cf5', target_user, 'MeuPluggy • Extra Mastercard Gold', '💳',
    'Cartão de Crédito', 0, false, '462f7cf5-22bf-416f-b8f0-f33f7984ac91',
    '24725316-e85b-4052-aee6-c7b263d29eb8', 0, NOW()
  )
  ON CONFLICT (user_id, id) DO UPDATE SET
    updated_at = NOW();

  RETURN jsonb_build_object('success', true, 'cards_count', jsonb_array_length(new_cards), 'banks_count', jsonb_array_length(new_banks));
END;
$function$
;

CREATE OR REPLACE FUNCTION public.undo_reconciliation_batch(target_user_id uuid, tx_ids bigint[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  t_count int := 0;
  caller_id uuid := auth.uid();
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF caller_id IS NULL THEN
    IF jwt_role != 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Autenticação obrigatória.';
    END IF;
  ELSIF caller_id != target_user_id THEN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = caller_id AND role = 'admin') THEN
      RAISE EXCEPTION 'Acesso negado.';
    END IF;
  END IF;

  UPDATE public.transactions
  SET
    amount = COALESCE(original_amount, amount),
    paid = false,
    paid_at = NULL,
    reconciled_with_statement = false,
    reconciled_fitid = NULL,
    reconciled_at = NULL,
    updated_at = NOW()
  WHERE user_id = target_user_id AND id = ANY(tx_ids);

  GET DIAGNOSTICS t_count = ROW_COUNT;

  RETURN jsonb_build_object('success', true, 'count', t_count);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.undo_reconciliation_by_fitid(target_user_id uuid, target_fitid text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  t_count int := 0;
  caller_id uuid := auth.uid();
  jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF caller_id IS NULL THEN
    IF jwt_role != 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Autenticação obrigatória.';
    END IF;
  ELSIF caller_id != target_user_id THEN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = caller_id AND role = 'admin') THEN
      RAISE EXCEPTION 'Acesso negado.';
    END IF;
  END IF;

  UPDATE public.transactions
  SET
    amount = COALESCE(original_amount, amount),
    paid = false,
    paid_at = NULL,
    reconciled_with_statement = false,
    reconciled_fitid = NULL,
    reconciled_at = NULL,
    updated_at = NOW()
  WHERE user_id = target_user_id AND reconciled_fitid = target_fitid;

  GET DIAGNOSTICS t_count = ROW_COUNT;

  RETURN jsonb_build_object('success', true, 'count', t_count);
END;
$function$
;