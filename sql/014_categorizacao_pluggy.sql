-- ============================================================================
-- 014_categorizacao_pluggy.sql (renumerada na integração: 009-013 são do bloco Segurança) — APLICAÇÃO MANUAL (não roda sozinha)
-- Bloco Categorização/Pluggy (N1, N3, N6-N11, N13, N14) da auditoria
-- 16/12/2026. Revisar e aplicar manualmente no Supabase (SQL editor),
-- de preferência ANTES de publicar o código deste bloco. O código degrada
-- com erro parcial sinalizado se as colunas ainda não existirem, mas
-- category_source/mapping_version/pluggy_vault_balance só funcionam depois.
--
-- NÃO altera lançamentos financeiros: só adiciona colunas/índice.
-- Antes de rodar: conferir duplicatas de (user_id, bank_id, fitid) — o
-- CREATE UNIQUE INDEX falha se houver duplicata (proposital: não apaga nada
-- automaticamente; resolver manualmente com backup SELECT ... INTO antes).
-- ============================================================================

BEGIN;

-- N8: origem da categoria ('manual' = trava que sync/retroativo respeitam;
-- demais: description, marketplace, cnpj, pluggy, fallback).
ALTER TABLE public.bank_statements
    ADD COLUMN IF NOT EXISTS category_source text;

-- N3: marca de parcela sintética (previsão) e mês do ciclo. Sintéticas não
-- são mais persistidas pelo sync; colunas servem para identificar/limpar as
-- legadas e para a análise excluí-las.
ALTER TABLE public.bank_statements
    ADD COLUMN IF NOT EXISTS is_synthetic_gap_fill boolean NOT NULL DEFAULT false;
ALTER TABLE public.bank_statements
    ADD COLUMN IF NOT EXISTS cycle_month text;

-- N6: versão do mapeamento CNAE->categoria no cache. Linhas antigas ficam
-- NULL (= versão 0) e são ignoradas na leitura, forçando re-resolução com o
-- mapeamento novo (ex.: divisão 52 não é mais Transporte). Não apaga cache.
ALTER TABLE public.cnpj_category_cache
    ADD COLUMN IF NOT EXISTS mapping_version integer;

-- N11: cofrinho importado da Pluggy, separado do vault_balance manual.
-- A UI usa manual como override e nunca soma os dois.
ALTER TABLE public.banks
    ADD COLUMN IF NOT EXISTS pluggy_vault_balance numeric;

-- N13: alinha o índice único com o onConflict do upsert
-- ('user_id,bank_id,fitid'). Sem WHERE: índice parcial não é inferido pelo
-- ON CONFLICT do PostgREST. fitid NULL não colide (NULLs são distintos em
-- índice único no Postgres). Conferir constraints reais em produção antes
-- (auditoria: verificar) e duplicatas existentes, senão a criação falha.
CREATE UNIQUE INDEX IF NOT EXISTS bank_statements_user_bank_fitid_unique
    ON public.bank_statements (user_id, bank_id, fitid);

COMMIT;
