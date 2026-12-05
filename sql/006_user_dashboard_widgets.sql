BEGIN;

CREATE TABLE IF NOT EXISTS public.user_dashboard_widgets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    widget_id text NOT NULL,
    position integer NOT NULL CHECK (position >= 1),
    visible boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_dashboard_widgets_user_widget_unique UNIQUE (user_id, widget_id)
);

CREATE INDEX IF NOT EXISTS idx_user_dashboard_widgets_user_pos
    ON public.user_dashboard_widgets (user_id, position);

ALTER TABLE public.user_dashboard_widgets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_dashboard_widgets_select_own ON public.user_dashboard_widgets;
CREATE POLICY user_dashboard_widgets_select_own
    ON public.user_dashboard_widgets FOR SELECT
    USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS user_dashboard_widgets_insert_own ON public.user_dashboard_widgets;
CREATE POLICY user_dashboard_widgets_insert_own
    ON public.user_dashboard_widgets FOR INSERT
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS user_dashboard_widgets_update_own ON public.user_dashboard_widgets;
CREATE POLICY user_dashboard_widgets_update_own
    ON public.user_dashboard_widgets FOR UPDATE
    USING ((SELECT auth.uid()) = user_id)
    WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS user_dashboard_widgets_delete_own ON public.user_dashboard_widgets;
CREATE POLICY user_dashboard_widgets_delete_own
    ON public.user_dashboard_widgets FOR DELETE
    USING ((SELECT auth.uid()) = user_id);

COMMIT;
