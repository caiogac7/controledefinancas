-- Rollback MANUAL da 014. Remove só o que a 014 adicionou.
-- category_source/pluggy_vault_balance/mapping_version gravados se perdem.
BEGIN;
DROP INDEX IF EXISTS public.bank_statements_user_bank_fitid_unique;
ALTER TABLE public.banks DROP COLUMN IF EXISTS pluggy_vault_balance;
ALTER TABLE public.cnpj_category_cache DROP COLUMN IF EXISTS mapping_version;
ALTER TABLE public.bank_statements DROP COLUMN IF EXISTS cycle_month;
ALTER TABLE public.bank_statements DROP COLUMN IF EXISTS is_synthetic_gap_fill;
ALTER TABLE public.bank_statements DROP COLUMN IF EXISTS category_source;
COMMIT;
