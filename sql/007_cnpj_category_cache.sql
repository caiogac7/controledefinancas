BEGIN;

CREATE TABLE IF NOT EXISTS public.cnpj_category_cache (
    cnpj text PRIMARY KEY,
    razao_social text,
    nome_fantasia text,
    cnae_fiscal text,
    cnae_descricao text,
    category text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.cnpj_category_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cnpj_category_cache_select_auth ON public.cnpj_category_cache;
CREATE POLICY cnpj_category_cache_select_auth
    ON public.cnpj_category_cache FOR SELECT
    TO authenticated
    USING (true);

COMMIT;
