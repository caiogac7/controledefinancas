BEGIN;

DROP POLICY IF EXISTS category_budgets_select_own ON public.category_budgets;
DROP POLICY IF EXISTS category_budgets_insert_own ON public.category_budgets;
DROP POLICY IF EXISTS category_budgets_update_own ON public.category_budgets;
DROP POLICY IF EXISTS category_budgets_delete_own ON public.category_budgets;
DROP INDEX IF EXISTS public.idx_category_budgets_user_id;
DROP TABLE IF EXISTS public.category_budgets;

COMMIT;
