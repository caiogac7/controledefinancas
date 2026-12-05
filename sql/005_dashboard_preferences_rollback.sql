BEGIN;

ALTER TABLE public.profiles
DROP COLUMN IF EXISTS dashboard_preferences;

COMMIT;
