BEGIN;

DROP TRIGGER IF EXISTS trg_prevent_profile_role_escalation ON public.profiles;
DROP FUNCTION IF EXISTS public.prevent_profile_role_escalation();

DROP TRIGGER IF EXISTS trg_guard_account_links_immutable_fields ON public.account_links;
DROP FUNCTION IF EXISTS public.guard_account_links_immutable_fields();

DROP POLICY IF EXISTS user_private_secrets_select_own ON public.user_private_secrets;
DROP POLICY IF EXISTS user_private_secrets_insert_own ON public.user_private_secrets;
DROP POLICY IF EXISTS user_private_secrets_update_own ON public.user_private_secrets;
DROP POLICY IF EXISTS user_private_secrets_delete_own ON public.user_private_secrets;
DROP TABLE IF EXISTS public.user_private_secrets;

COMMIT;
