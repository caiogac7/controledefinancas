BEGIN;

CREATE TABLE IF NOT EXISTS public.daily_summaries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    summary_date date NOT NULL,
    due_today_count integer NOT NULL DEFAULT 0,
    due_today_total numeric(15,2) NOT NULL DEFAULT 0,
    due_tomorrow_count integer NOT NULL DEFAULT 0,
    due_tomorrow_total numeric(15,2) NOT NULL DEFAULT 0,
    budgets_summary_json jsonb NOT NULL DEFAULT '[]'::jsonb,
    projected_balance numeric(15,2) NOT NULL DEFAULT 0,
    summary_text text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT daily_summaries_user_date_unique UNIQUE (user_id, summary_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_summaries_user_date
    ON public.daily_summaries (user_id, summary_date DESC);

ALTER TABLE public.daily_summaries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.daily_summaries FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.daily_summaries TO authenticated;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'daily_summaries' AND policyname = 'daily_summaries_select_own') THEN
        CREATE POLICY daily_summaries_select_own ON public.daily_summaries FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'daily_summaries' AND policyname = 'daily_summaries_insert_own') THEN
        CREATE POLICY daily_summaries_insert_own ON public.daily_summaries FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = user_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'daily_summaries' AND policyname = 'daily_summaries_update_own') THEN
        CREATE POLICY daily_summaries_update_own ON public.daily_summaries FOR UPDATE TO authenticated USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'daily_summaries' AND policyname = 'daily_summaries_delete_own') THEN
        CREATE POLICY daily_summaries_delete_own ON public.daily_summaries FOR DELETE TO authenticated USING ((select auth.uid()) = user_id);
    END IF;
END $$;

COMMIT;
