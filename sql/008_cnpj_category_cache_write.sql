-- =====================================================================
-- 008 (REESCRITA — S4) — cache de CNPJ: escrita só service_role
--
-- A versão original desta migration permitia INSERT/UPDATE para
-- qualquer usuário authenticated com WITH CHECK (true), o que deixava
-- envenenar o cache global de categorias. NÃO aplique a versão antiga.
-- Esta versão é segura e idempotente; se a antiga já foi aplicada em
-- produção, rode também sql/012_cnpj_category_cache_hardening.sql
-- (mesmo conteúdo) para desfazer as policies abertas.
--
-- Pré-requisito: sql/007_cnpj_category_cache.sql aplicada.
-- A gravação do cache é feita pelo servidor com service_role
-- (api/_cnpj-categorizer.js); configure SUPABASE_SERVICE_ROLE_KEY.
-- =====================================================================

BEGIN;

-- 1. Remove escrita de usuário logado (policies abertas da 008 antiga).
DROP POLICY IF EXISTS cnpj_category_cache_insert_auth ON public.cnpj_category_cache;
DROP POLICY IF EXISTS cnpj_category_cache_update_auth ON public.cnpj_category_cache;

REVOKE INSERT, UPDATE, DELETE ON public.cnpj_category_cache FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cnpj_category_cache TO authenticated;
GRANT ALL ON public.cnpj_category_cache TO service_role;

-- Leitura continua para authenticated (dado público de CNPJ/CNAE).
DROP POLICY IF EXISTS cnpj_category_cache_select_auth ON public.cnpj_category_cache;
CREATE POLICY cnpj_category_cache_select_auth
    ON public.cnpj_category_cache FOR SELECT
    TO authenticated
    USING (true);

-- 2. Backup (SELECT ... INTO) das linhas fora do formato antes de
-- qualquer DELETE, para os CHECKs poderem ser validados.
CREATE TABLE IF NOT EXISTS public.cnpj_category_cache_backup_20261216 AS
SELECT * FROM public.cnpj_category_cache WHERE false;

INSERT INTO public.cnpj_category_cache_backup_20261216
SELECT c.*
FROM public.cnpj_category_cache c
WHERE (
        c.cnpj !~ '^[0-9]{14}$'
        OR c.category NOT IN (
            'Alimentação', 'Casa', 'Compras', 'Educação', 'Lazer',
            'Moradia', 'Outros', 'Pets', 'Saúde', 'Transporte', 'Vestuário'
        )
        OR (c.cnae_fiscal IS NOT NULL AND c.cnae_fiscal <> '' AND c.cnae_fiscal !~ '^[0-9]{2,7}$')
        OR COALESCE(length(c.razao_social), 0) > 500
        OR COALESCE(length(c.nome_fantasia), 0) > 500
        OR COALESCE(length(c.cnae_descricao), 0) > 500
      )
  AND NOT EXISTS (
        SELECT 1 FROM public.cnpj_category_cache_backup_20261216 b
        WHERE b.cnpj = c.cnpj
      );

DELETE FROM public.cnpj_category_cache c
WHERE c.cnpj !~ '^[0-9]{14}$'
   OR c.category NOT IN (
        'Alimentação', 'Casa', 'Compras', 'Educação', 'Lazer',
        'Moradia', 'Outros', 'Pets', 'Saúde', 'Transporte', 'Vestuário'
      )
   OR (c.cnae_fiscal IS NOT NULL AND c.cnae_fiscal <> '' AND c.cnae_fiscal !~ '^[0-9]{2,7}$')
   OR COALESCE(length(c.razao_social), 0) > 500
   OR COALESCE(length(c.nome_fantasia), 0) > 500
   OR COALESCE(length(c.cnae_descricao), 0) > 500;

-- 3. CHECKs de formato/categoria (idempotentes).
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'cnpj_category_cache_cnpj_format_chk'
          AND conrelid = 'public.cnpj_category_cache'::regclass
    ) THEN
        ALTER TABLE public.cnpj_category_cache
            ADD CONSTRAINT cnpj_category_cache_cnpj_format_chk
            CHECK (cnpj ~ '^[0-9]{14}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'cnpj_category_cache_category_chk'
          AND conrelid = 'public.cnpj_category_cache'::regclass
    ) THEN
        ALTER TABLE public.cnpj_category_cache
            ADD CONSTRAINT cnpj_category_cache_category_chk
            CHECK (category IN (
                'Alimentação', 'Casa', 'Compras', 'Educação', 'Lazer',
                'Moradia', 'Outros', 'Pets', 'Saúde', 'Transporte', 'Vestuário'
            ));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'cnpj_category_cache_cnae_format_chk'
          AND conrelid = 'public.cnpj_category_cache'::regclass
    ) THEN
        ALTER TABLE public.cnpj_category_cache
            ADD CONSTRAINT cnpj_category_cache_cnae_format_chk
            CHECK (cnae_fiscal IS NULL OR cnae_fiscal = '' OR cnae_fiscal ~ '^[0-9]{2,7}$');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'cnpj_category_cache_text_len_chk'
          AND conrelid = 'public.cnpj_category_cache'::regclass
    ) THEN
        ALTER TABLE public.cnpj_category_cache
            ADD CONSTRAINT cnpj_category_cache_text_len_chk
            CHECK (
                COALESCE(length(razao_social), 0) <= 500
                AND COALESCE(length(nome_fantasia), 0) <= 500
                AND COALESCE(length(cnae_descricao), 0) <= 500
            );
    END IF;
END $$;

COMMIT;
