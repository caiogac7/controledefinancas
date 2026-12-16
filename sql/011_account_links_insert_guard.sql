-- =====================================================================
-- 011 — S3: convite forjado já "aceito" + leitura compartilhada mínima
-- APLICAR MANUALMENTE no Supabase (SQL Editor), depois da 010.
-- Idempotente. Sem DELETE/UPDATE em dados existentes.
--
-- Antes: a policy de INSERT em account_links só exigia
-- owner_id = auth.uid(); dava para inserir vínculo status='accepted'
-- com member_id da vítima e ler a linha inteira de profiles dela
-- (settings_json, transactions_json, telefone, role...) pela policy
-- shared_accounts_read_profiles.
--
-- Depois:
--  1. Trigger BEFORE INSERT força status='pending', member_id=NULL,
--     responded_at=NULL e owner_id=auth.uid() para clientes
--     authenticated (service_role/SQL Editor não são afetados).
--     Quem preenche member_id é o convidado ao aceitar (UPDATE já
--     protegido pela migration 004).
--  2. Policy de INSERT reforçada com status/member_id (defesa em
--     profundidade; o trigger roda antes da checagem da policy).
--  3. Policy ampla shared_accounts_read_profiles removida. A leitura
--     do perfil compartilhado passa pela RPC get_shared_profile, que
--     exige vínculo 'accepted' nos dois sentidos e devolve só colunas
--     mínimas (id, name, email, transactions_json e settings_json
--     reduzido aos bancos sem IDs Pluggy). O frontend já chama a RPC;
--     aplique esta migration junto com o deploy do código, senão a
--     tela de Contas Integradas fica sem os dados do familiar.
--
-- Re-convidar (upsert) quem já aceitou passa a falhar no guard de
-- UPDATE da 004 (member_id não pode ser limpo): comportamento aceito,
-- o vínculo aceito continua valendo.
--
-- Vínculos 'accepted' já existentes NÃO são alterados (não dá para
-- distinguir forjado de legítimo automaticamente). Revise manualmente
-- vínculos aceitos que você não reconhece e apague-os se for o caso.
-- =====================================================================

BEGIN;

-- 1. Trigger de INSERT
CREATE OR REPLACE FUNCTION public.force_account_link_pending()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    jwt_role text := COALESCE(
        NULLIF(current_setting('request.jwt.claim.role', true), ''),
        NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        ''
    );
BEGIN
    IF jwt_role = 'service_role' OR session_user IN ('postgres', 'supabase_admin') THEN
        RETURN NEW;
    END IF;

    IF auth.uid() IS NOT NULL THEN
        NEW.owner_id := auth.uid();
    END IF;
    NEW.status := 'pending';
    NEW.member_id := NULL;
    NEW.responded_at := NULL;
    RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.force_account_link_pending() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.force_account_link_pending() TO service_role;

DROP TRIGGER IF EXISTS trg_force_account_link_pending ON public.account_links;
CREATE TRIGGER trg_force_account_link_pending
    BEFORE INSERT ON public.account_links
    FOR EACH ROW
    EXECUTE FUNCTION public.force_account_link_pending();

-- 2. Policy de INSERT reforçada
DROP POLICY IF EXISTS account_links_insert ON public.account_links;
CREATE POLICY account_links_insert ON public.account_links
    FOR INSERT TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) = owner_id
        AND status = 'pending'
        AND member_id IS NULL
    );

-- 3. Leitura compartilhada mínima via RPC
CREATE OR REPLACE FUNCTION public.get_shared_profile(target_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    caller_id uuid := auth.uid();
    jwt_role text := COALESCE(
        NULLIF(current_setting('request.jwt.claim.role', true), ''),
        NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        ''
    );
    result jsonb;
BEGIN
    IF caller_id IS NULL
       AND jwt_role <> 'service_role'
       AND session_user NOT IN ('postgres', 'supabase_admin') THEN
        RAISE EXCEPTION 'Autenticação obrigatória.' USING ERRCODE = '42501';
    END IF;

    IF caller_id IS NOT NULL AND caller_id <> target_user THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.account_links al
            WHERE al.status = 'accepted'
              AND (
                    (al.owner_id = caller_id AND al.member_id = target_user)
                 OR (al.member_id = caller_id AND al.owner_id = target_user)
                  )
        ) THEN
            RETURN NULL;
        END IF;
    END IF;

    SELECT jsonb_build_object(
        'id', p.id,
        'name', p.name,
        'email', p.email,
        'transactions_json', COALESCE(p.transactions_json, '[]'::jsonb),
        'settings_json', jsonb_build_object(
            'banks', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'id', b ->> 'id',
                    'name', b ->> 'name',
                    'emoji', b ->> 'emoji',
                    'type', b ->> 'type',
                    'initialBalance', COALESCE((b ->> 'initialBalance')::numeric, 0),
                    'includeInTotal', COALESCE((b ->> 'includeInTotal')::boolean, true)
                ))
                FROM jsonb_array_elements(
                    CASE
                        WHEN jsonb_typeof(p.settings_json -> 'banks') = 'array'
                            THEN p.settings_json -> 'banks'
                        ELSE '[]'::jsonb
                    END
                ) AS b
            ), '[]'::jsonb)
        ),
        'sharing_enabled', COALESCE(p.sharing_enabled, false),
        'updated_at', p.updated_at
    )
    INTO result
    FROM public.profiles p
    WHERE p.id = target_user;

    RETURN result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_shared_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shared_profile(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS shared_accounts_read_profiles ON public.profiles;

COMMIT;
