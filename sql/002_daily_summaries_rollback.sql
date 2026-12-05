BEGIN;

DROP POLICY IF EXISTS daily_summaries_select_own ON public.daily_summaries;
DROP POLICY IF EXISTS daily_summaries_insert_own ON public.daily_summaries;
DROP POLICY IF EXISTS daily_summaries_update_own ON public.daily_summaries;
DROP POLICY IF EXISTS daily_summaries_delete_own ON public.daily_summaries;
DROP INDEX IF EXISTS public.idx_daily_summaries_user_date;
DROP TABLE IF EXISTS public.daily_summaries;

COMMIT;
