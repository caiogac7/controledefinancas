BEGIN;

CREATE TABLE IF NOT EXISTS public.category_budgets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    category_name text NOT NULL,
    monthly_limit numeric(15,2) NOT NULL CHECK (monthly_limit >= 0),
    alert_threshold_pct integer NOT NULL DEFAULT 80 CHECK (alert_threshold_pct BETWEEN 1 AND 100),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT category_budgets_user_category_unique UNIQUE (user_id, category_name)
);

CREATE INDEX IF NOT EXISTS idx_category_budgets_user_id
    ON public.category_budgets (user_id);

ALTER TABLE public.category_budgets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.category_budgets FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.category_budgets TO authenticated;

CREATE POLICY category_budgets_select_own
    ON public.category_budgets
    FOR SELECT
    TO authenticated
    USING ((select auth.uid()) = user_id);

CREATE POLICY category_budgets_insert_own
    ON public.category_budgets
    FOR INSERT
    TO authenticated
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY category_budgets_update_own
    ON public.category_budgets
    FOR UPDATE
    TO authenticated
    USING ((select auth.uid()) = user_id)
    WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY category_budgets_delete_own
    ON public.category_budgets
    FOR DELETE
    TO authenticated
    USING ((select auth.uid()) = user_id);

COMMIT;
