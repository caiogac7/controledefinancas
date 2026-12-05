BEGIN;

ALTER TABLE public.profiles
ADD COLUMN IF NOT EXISTS dashboard_preferences JSONB DEFAULT '{"layout":[]}'::jsonb;

COMMIT;
