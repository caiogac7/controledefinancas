-- =====================================================================
-- 013 — S5: conflito composto (user_id, id) em credit_bills
-- APLICAR MANUALMENTE no Supabase (SQL Editor), depois da 012 e
-- ANTES/JUNTO do deploy do código que usa onConflict 'user_id,id'
-- (api/pluggy-sync.js, api/pluggy-webhook.js, js/app.js). Sem este
-- índice único, o upsert com on_conflict=user_id,id falha.
-- Idempotente. Sem DELETE/UPDATE em dados.
--
-- Antes o upsert era onConflict 'id' com cliente service_role (RLS
-- desligado): colisão de id sobrescrevia fatura de outro usuário.
-- Com o índice composto + cliente do usuário (RLS), o conflito só
-- casa com linha do próprio dono. Se a PK atual for só (id), ela
-- continua existindo: id igual de outro usuário vira ERRO de PK no
-- insert, nunca sobrescrita silenciosa. Trocar a PK para
-- (user_id, id) é opcional e manual (depende de FKs existentes).
--
-- Se existirem duplicatas (user_id, id), a criação do índice falha
-- sem apagar nada; confira antes com:
--   SELECT user_id, id, COUNT(*) FROM public.credit_bills
--   GROUP BY user_id, id HAVING COUNT(*) > 1;
-- =====================================================================

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS credit_bills_user_id_id_uidx
    ON public.credit_bills (user_id, id);

COMMIT;
