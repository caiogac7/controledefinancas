-- =====================================================================
-- 010 — S2: posse de item Pluggy server-side (public.pluggy_items)
-- APLICAR MANUALMENTE no Supabase (SQL Editor), depois da 009.
-- Idempotente. Sem DELETE/UPDATE em dados existentes (só INSERT de
-- backfill com ON CONFLICT DO NOTHING).
--
-- Antes: a posse de itens sem clientUserId (MeuPluggy/legado) era
-- aceita se o item estivesse em banks.pluggy_item_id ou
-- profiles.settings_json.pluggyItems do chamador — tabelas que o
-- próprio usuário grava. Bastava declarar o itemId da vítima.
--
-- Depois: pluggy_items só é gravável/legível por service_role (RLS
-- ligado, sem policies, grants revogados de anon/authenticated).
-- O servidor popula a tabela quando a Pluggy confirma clientUserId,
-- no webhook e no claim legado degradado (ver api/_security.js).
--
-- BACKFILL LEGADO (compatibilidade, risco residual documentado):
-- itens reivindicados por UM ÚNICO usuário em banks/settings_json são
-- registrados para esse usuário, para não quebrar o sync do dono
-- legítimo de conexões MeuPluggy antigas. Item reivindicado por 2+
-- usuários NÃO é registrado para ninguém (ambíguo: pode ser tentativa
-- de apropriação) e fica bloqueado até resolução manual/reconexão.
-- Risco residual: se um atacante já declarou sozinho o item de uma
-- vítima que nunca o registrou, o backfill legitima o atacante.
-- Revise antes/depois com a consulta de conferência no fim do arquivo.
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.pluggy_items (
    item_id text PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    source text NOT NULL DEFAULT 'client_user_id',
    connector_name text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz
);

CREATE INDEX IF NOT EXISTS pluggy_items_user_id_idx
    ON public.pluggy_items (user_id);

ALTER TABLE public.pluggy_items ENABLE ROW LEVEL SECURITY;

-- Sem policies de propósito: anon/authenticated não leem nem gravam.
-- service_role bypassa RLS e é o único papel com grant.
REVOKE ALL ON public.pluggy_items FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.pluggy_items TO service_role;

-- Backfill legado: só reivindicações não ambíguas de usuário existente.
WITH claims AS (
    SELECT b.pluggy_item_id AS item_id, b.user_id
    FROM public.banks b
    WHERE b.pluggy_item_id IS NOT NULL
      AND b.pluggy_item_id <> ''
    UNION
    SELECT COALESCE(elem ->> 'id', elem ->> 'itemId') AS item_id, p.id AS user_id
    FROM public.profiles p
    CROSS JOIN LATERAL jsonb_array_elements(
        CASE
            WHEN jsonb_typeof(p.settings_json -> 'pluggyItems') = 'array'
                THEN p.settings_json -> 'pluggyItems'
            ELSE '[]'::jsonb
        END
    ) AS elem
    WHERE COALESCE(elem ->> 'id', elem ->> 'itemId') IS NOT NULL
      AND COALESCE(elem ->> 'id', elem ->> 'itemId') <> ''
),
unambiguous AS (
    SELECT c.item_id, (MIN(c.user_id::text))::uuid AS user_id
    FROM claims c
    JOIN auth.users u ON u.id = c.user_id
    GROUP BY c.item_id
    HAVING COUNT(DISTINCT c.user_id) = 1
)
INSERT INTO public.pluggy_items (item_id, user_id, source)
SELECT item_id, user_id, 'legacy_backfill'
FROM unambiguous
ON CONFLICT (item_id) DO NOTHING;

COMMIT;

-- Conferência manual (somente leitura, rodar separado se quiser):
-- itens reivindicados por mais de um usuário (não registrados acima):
--   SELECT pluggy_item_id, COUNT(DISTINCT user_id) AS reclamantes
--   FROM public.banks
--   WHERE pluggy_item_id IS NOT NULL AND pluggy_item_id <> ''
--   GROUP BY pluggy_item_id
--   HAVING COUNT(DISTINCT user_id) > 1;
-- Para registrar manualmente o dono legítimo de um item bloqueado:
--   INSERT INTO public.pluggy_items (item_id, user_id, source)
--   VALUES ('<item_id>', '<user_id>', 'manual')
--   ON CONFLICT (item_id) DO UPDATE SET user_id = EXCLUDED.user_id,
--                                       source = 'manual',
--                                       updated_at = now();
