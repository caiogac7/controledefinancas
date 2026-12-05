BEGIN;

-- 1. Endurecer guard_account_links_immutable_fields para travar member_id (quando já definido)
-- e impedir que terceiros/dono forjem status = 'accepted' em nome do convidado.
CREATE OR REPLACE FUNCTION public.guard_account_links_immutable_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
    caller_email text := lower(COALESCE(auth.jwt() ->> 'email', ''));
BEGIN
    IF jwt_role = 'service_role' OR session_user IN ('postgres', 'supabase_admin') THEN
        RETURN NEW;
    END IF;

    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.owner_email IS DISTINCT FROM OLD.owner_email
       OR NEW.member_email IS DISTINCT FROM OLD.member_email THEN
        RAISE EXCEPTION 'Permissão negada: owner_id, owner_email e member_email são imutáveis após a criação do convite.';
    END IF;

    IF OLD.member_id IS NOT NULL AND NEW.member_id IS DISTINCT FROM OLD.member_id THEN
        RAISE EXCEPTION 'Permissão negada: member_id é imutável após definido.';
    END IF;

    IF OLD.member_id IS NULL AND NEW.member_id IS NOT NULL AND NEW.member_id IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'Permissão negada: member_id só pode ser preenchido pelo próprio usuário autenticado.';
    END IF;

    IF NEW.status = 'accepted' AND OLD.status IS DISTINCT FROM 'accepted' THEN
        IF NOT (
            auth.uid() = COALESCE(NEW.member_id, OLD.member_id)
            OR (caller_email <> '' AND lower(OLD.member_email) = caller_email)
        ) THEN
            RAISE EXCEPTION 'Permissão negada: apenas o membro convidado pode aceitar o vínculo.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- 2. Migrar chaves Gemini legadas de profiles.settings_json para user_private_secrets
INSERT INTO public.user_private_secrets (user_id, gemini_api_key)
SELECT id, settings_json->>'geminiApiKey'
FROM public.profiles
WHERE nullif(settings_json->>'geminiApiKey', '') IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;

-- 3. Remover geminiApiKey de profiles.settings_json para que convidados não leiam a chave
UPDATE public.profiles
SET settings_json = settings_json - 'geminiApiKey'
WHERE settings_json ? 'geminiApiKey';

COMMIT;
