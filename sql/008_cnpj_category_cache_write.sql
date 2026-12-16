BEGIN;

-- Permite gravar o cache de CNPJ com o JWT do usuário logado (antes só a
-- service role gravava; sem ela, cada clique recomeçava do mesmo lote).
-- O cache guarda só dado público de CNPJ/CNAE, sem dado do usuário.
DROP POLICY IF EXISTS cnpj_category_cache_insert_auth ON public.cnpj_category_cache;
CREATE POLICY cnpj_category_cache_insert_auth
    ON public.cnpj_category_cache FOR INSERT
    TO authenticated
    WITH CHECK (true);

DROP POLICY IF EXISTS cnpj_category_cache_update_auth ON public.cnpj_category_cache;
CREATE POLICY cnpj_category_cache_update_auth
    ON public.cnpj_category_cache FOR UPDATE
    TO authenticated
    USING (true)
    WITH CHECK (true);

COMMIT;
