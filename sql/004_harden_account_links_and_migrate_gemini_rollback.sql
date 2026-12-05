BEGIN;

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

COMMIT;
