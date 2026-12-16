-- 015: idempotência do webhook do WhatsApp (S7 da auditoria 16/12/2026)
-- Migration MANUAL: aplicar no Supabase (SQL editor) quando for subir o
-- bloco de API. Sem ela, api/whatsapp-webhook.js degrada para o id
-- determinístico do lançamento (não duplica a despesa, mas pode gastar
-- uma chamada de IA num retry). Com ela, o insert-first por wamid barra
-- o retry antes de qualquer processamento.
--
-- Sem PII: guarda só os 4 últimos dígitos do remetente, nunca o número
-- inteiro nem o conteúdo da mensagem.

CREATE TABLE IF NOT EXISTS public.whatsapp_messages (
    wamid text PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    sender_last4 text,
    status text NOT NULL DEFAULT 'processing',
    transaction_id bigint,
    created_at timestamptz NOT NULL DEFAULT now(),
    processed_at timestamptz,
    CONSTRAINT whatsapp_messages_status_check
        CHECK (status IN ('processing', 'processed', 'ignored_empty',
                          'failed_config', 'failed_persist',
                          'failed_retryable', 'failed_parse'))
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_user_created
    ON public.whatsapp_messages (user_id, created_at DESC);

-- Tabela só do servidor: RLS ligada e nenhuma policy para anon/authenticated
-- (service_role ignora RLS). Nenhum cliente lê ou grava direto.
ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_messages FROM PUBLIC, anon, authenticated;
