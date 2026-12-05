BEGIN;

-- 1. Bloqueio de escalonamento de privilégio (profiles.role)
CREATE OR REPLACE FUNCTION public.prevent_profile_role_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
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
$$;

DROP TRIGGER IF EXISTS trg_prevent_profile_role_escalation ON public.profiles;
CREATE TRIGGER trg_prevent_profile_role_escalation
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_profile_role_escalation();

-- 2. Proteção contra adulteração de vínculos em account_links
CREATE OR REPLACE FUNCTION public.guard_account_links_immutable_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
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
$$;

DROP TRIGGER IF EXISTS trg_guard_account_links_immutable_fields ON public.account_links;
CREATE TRIGGER trg_guard_account_links_immutable_fields
    BEFORE UPDATE ON public.account_links
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_account_links_immutable_fields();

-- 3. Tabela estritamente privada para segredos do próprio usuário (ex: chave Gemini)
CREATE TABLE IF NOT EXISTS public.user_private_secrets (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    gemini_api_key text,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_private_secrets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.user_private_secrets FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_private_secrets TO authenticated;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_private_secrets' AND policyname = 'user_private_secrets_select_own') THEN
        CREATE POLICY user_private_secrets_select_own ON public.user_private_secrets FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_private_secrets' AND policyname = 'user_private_secrets_insert_own') THEN
        CREATE POLICY user_private_secrets_insert_own ON public.user_private_secrets FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = user_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_private_secrets' AND policyname = 'user_private_secrets_update_own') THEN
        CREATE POLICY user_private_secrets_update_own ON public.user_private_secrets FOR UPDATE TO authenticated USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_private_secrets' AND policyname = 'user_private_secrets_delete_own') THEN
        CREATE POLICY user_private_secrets_delete_own ON public.user_private_secrets FOR DELETE TO authenticated USING ((select auth.uid()) = user_id);
    END IF;
END $$;

COMMIT;
