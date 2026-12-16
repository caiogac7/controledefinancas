-- =====================================================================
-- 009 — S1: RPCs SECURITY DEFINER sem checagem de dono
-- APLICAR MANUALMENTE no Supabase (SQL Editor), uma vez, nesta ordem
-- (009 -> 013). Idempotente: pode rodar de novo sem efeito colateral.
--
-- O que faz:
--  1. Recria clean_synthetic_statements,
--     recalculate_credit_bills_from_statements,
--     recalculate_user_credit_bills (2 assinaturas) e
--     refresh_user_settings_bills com checagem de dono no início:
--     só auth.uid() = target_user, admin ou service_role executam.
--     (Admin é necessário para audit_and_recalculate_system e
--     rollback_audit_item, que chamam estas funções para outro
--     usuário já tendo validado o papel de admin.)
--  2. REVOKE EXECUTE de PUBLIC/anon/authenticated nessas funções
--     (não são chamadas direto pelo frontend; só internamente por
--     outras funções SECURITY DEFINER e pelo service_role).
--  3. Nas demais RPCs SECURITY DEFINER que o frontend chama e que já
--     validam dono/admin internamente, revoga PUBLIC/anon e mantém
--     authenticated/service_role.
--  4. Revoga EXECUTE das funções de trigger.
--  5. DROP de sync_profile_settings_json (tinha dados pessoais e IDs
--     hardcoded; não é chamada por nenhum código do repo).
--
-- Sem DELETE/UPDATE em dados de usuário nesta migration.
-- =====================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.clean_synthetic_statements(target_user uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  deleted_count int;
BEGIN
  -- S1: dono, admin ou service_role. Sem isso, qualquer chamador com a
  -- anon key executava a função para um target_user arbitrário.
  IF NOT (
    COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''),
             NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
             '') = 'service_role'
    OR session_user IN ('postgres', 'supabase_admin')
    OR auth.uid() = target_user
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
  ) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.bank_statements
  WHERE user_id = target_user
    AND fitid LIKE '%syn%';
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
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
  -- S1: dono, admin ou service_role. Sem isso, qualquer chamador com a
  -- anon key executava a função para um target_user arbitrário.
  IF NOT (
    COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''),
             NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
             '') = 'service_role'
    OR session_user IN ('postgres', 'supabase_admin')
    OR auth.uid() = target_user
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
  ) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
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
  -- S1: dono, admin ou service_role. Sem isso, qualquer chamador com a
  -- anon key executava a função para um target_user arbitrário.
  IF NOT (
    COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''),
             NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
             '') = 'service_role'
    OR session_user IN ('postgres', 'supabase_admin')
    OR auth.uid() = target_user
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
  ) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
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
  -- S1: dono, admin ou service_role. Sem isso, qualquer chamador com a
  -- anon key executava a função para um target_user arbitrário.
  IF NOT (
    COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''),
             NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
             '') = 'service_role'
    OR session_user IN ('postgres', 'supabase_admin')
    OR auth.uid() = target_user
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
  ) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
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
  -- S1: dono, admin ou service_role. Sem isso, qualquer chamador com a
  -- anon key executava a função para um target_user arbitrário.
  IF NOT (
    COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''),
             NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
             '') = 'service_role'
    OR session_user IN ('postgres', 'supabase_admin')
    OR auth.uid() = target_user
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin')
  ) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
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

-- ---------------------------------------------------------------------
-- 2/3/4. Grants: EXECUTE nunca é público.
-- DO blocks toleram função ausente em produção (snapshot pode divergir).
-- ---------------------------------------------------------------------
DO $$
DECLARE
    fn text;
    -- Funções internas: só service_role (e chamadas aninhadas de outras
    -- funções SECURITY DEFINER, que rodam como o dono da função).
    internal_fns text[] := ARRAY[
        'public.clean_synthetic_statements(uuid)',
        'public.recalculate_credit_bills_from_statements(uuid, text)',
        'public.recalculate_user_credit_bills(uuid)',
        'public.recalculate_user_credit_bills(uuid, bigint)',
        'public.refresh_user_settings_bills(uuid)',
        'public.guard_account_links_immutable_fields()',
        'public.prevent_profile_role_escalation()'
    ];
    -- RPCs do frontend (já validam dono/admin no corpo): authenticated.
    frontend_fns text[] := ARRAY[
        'public.admin_adjust_credit_bill(text, numeric, numeric, text, boolean, text)',
        'public.admin_get_client_bills(uuid)',
        'public.admin_list_clients_overview(text)',
        'public.audit_and_recalculate_system(uuid)',
        'public.preview_system_audit(uuid)',
        'public.reconcile_transactions_batch(uuid, bigint[], text, numeric, text, text)',
        'public.rollback_audit_item(bigint)',
        'public.undo_reconciliation_batch(uuid, bigint[])',
        'public.undo_reconciliation_by_fitid(uuid, text)'
    ];
BEGIN
    FOREACH fn IN ARRAY internal_fns LOOP
        IF to_regprocedure(fn) IS NOT NULL THEN
            EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
        END IF;
    END LOOP;
    FOREACH fn IN ARRAY frontend_fns LOOP
        IF to_regprocedure(fn) IS NOT NULL THEN
            EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', fn);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn);
        END IF;
    END LOOP;
END $$;

-- 5. Função legada com dados hardcoded: removida do banco.
DROP FUNCTION IF EXISTS public.sync_profile_settings_json(uuid);

COMMIT;
