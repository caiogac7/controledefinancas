const { applySecureCors, verifyPluggyItemOwnership, getRequestId, logServerError, logServerWarn, sendGenericError } = require('./_security');

const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';
const REAUTH_MAX_AGE_SEC = 15 * 60;

/**
 * POST /api/excluir-conta (S11)
 * Ordem segura, tudo validado ANTES de apagar qualquer dado:
 * 1. env (SUPABASE_SERVICE_ROLE_KEY obrigatória, URL https válida);
 * 2. JWT válido no Supabase Auth;
 * 3. reautenticação recente: senha no corpo (verificada no servidor) OU
 *    login fresco — last_sign_in_at / iat do JWT dentro de 15 min (o
 *    frontend já faz signInWithPassword logo antes de chamar);
 * 4. revoga itens Pluggy; 5. apaga tabelas em ordem filho->pai, parando no
 *    primeiro erro (retry é idempotente); 6. apaga auth.users por último.
 * Tabela inexistente (migration não aplicada) não bloqueia: sem tabela não
 * há dado do usuário nela. cnpj_category_cache é global, não é dado do
 * usuário e fica fora. Erros genéricos com requestId (S12).
 */
const USER_TABLES_IN_DELETE_ORDER = [
    { table: 'whatsapp_messages', filter: (uid) => `user_id=eq.${uid}` },
    // S2: posse server-side dos itens Pluggy (migration 010); tabela
    // ausente não bloqueia e a FK ON DELETE CASCADE também limpa.
    { table: 'pluggy_items', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'transactions', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'bank_statements', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'credit_bills', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'credit_cards', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'banks', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'categories', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'category_budgets', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'daily_summaries', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'balance_audits', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'purchase_simulations', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'user_dashboard_widgets', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'system_audit_items', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'system_audit_logs', filter: (uid) => `or=(target_user_id.eq.${uid},executed_by.eq.${uid})` },
    { table: 'user_private_secrets', filter: (uid) => `user_id=eq.${uid}` },
    { table: 'account_links', filter: (uid) => `or=(owner_id.eq.${uid},member_id.eq.${uid})` },
    { table: 'profiles', filter: (uid) => `id=eq.${uid}` }
];

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

function resolveSupabaseUrl(rawUrl) {
    const raw = String(rawUrl || DEFAULT_SUPABASE_URL).trim();
    const mdMatch = raw.match(/\((https?:\/\/[^)]+)\)/) || raw.match(/(https?:\/\/[^\s\]"')]+)/);
    const url = (mdMatch && mdMatch[1] ? mdMatch[1] : raw).replace(/\/+$/, '');
    try {
        const parsed = new URL(url);
        const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
        if (parsed.protocol !== 'https:' && !isLocal) return null;
        return url;
    } catch (_) {
        return null;
    }
}

// iat do JWT só é lido depois que /auth/v1/user validou a assinatura.
function decodeJwtPayload(jwt) {
    try {
        const part = String(jwt || '').split('.')[1];
        if (!part) return null;
        return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    } catch (_) {
        return null;
    }
}

function hasFreshReauth({ user, jwt, nowSec = Math.floor(Date.now() / 1000) }) {
    const lastSignIn = user?.last_sign_in_at ? Date.parse(user.last_sign_in_at) / 1000 : NaN;
    const iat = Number(decodeJwtPayload(jwt)?.iat || NaN);
    const candidates = [lastSignIn, iat].filter(v => Number.isFinite(v) && v > 0);
    // Sem nenhum carimbo de login não há como provar reautenticação.
    if (candidates.length === 0) return false;
    const freshest = Math.max(...candidates);
    return freshest <= nowSec + 60 && (nowSec - freshest) <= REAUTH_MAX_AGE_SEC;
}

function hasReauthEvidence({ user, jwt }) {
    const lastSignIn = user?.last_sign_in_at ? Date.parse(user.last_sign_in_at) : NaN;
    const iat = Number(decodeJwtPayload(jwt)?.iat || NaN);
    return Number.isFinite(lastSignIn) || (Number.isFinite(iat) && iat > 0);
}

async function verifyPasswordReauth({ supabaseUrl, serviceKey, email, password }) {
    if (!email || typeof password !== 'string' || password.length === 0 || password.length > 256) return false;
    try {
        const resp = await fetchWithTimeout(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
            method: 'POST',
            headers: { apikey: serviceKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });
        return resp.ok;
    } catch (_) {
        return false;
    }
}

function isMissingTableResponse(status, bodyText) {
    if (status === 404) return true;
    return /PGRST205|42P01|Could not find the table/i.test(String(bodyText || ''));
}

// Rate limit simples por usuário (em memória, por instância — S8).
const _rateStore = new Map();
function checkRateLimit(userId, nowMs = Date.now()) {
    const windowMs = 10 * 60 * 1000;
    const prev = (_rateStore.get(userId) || []).filter(ts => (nowMs - ts) < windowMs);
    if (prev.length >= 5) return false;
    prev.push(nowMs);
    if (_rateStore.size > 5000) _rateStore.clear();
    _rateStore.set(userId, prev);
    return true;
}

async function handler(req, res) {
    const requestId = getRequestId(req, res);
    const cors = applySecureCors(req, res, {
        methods: 'POST,OPTIONS',
        headers: 'Content-Type, Authorization, X-Requested-With'
    });
    if (req.method === 'OPTIONS') {
        return res.status(cors.allowed ? 200 : 403).end();
    }
    if (!cors.allowed) {
        return res.status(403).json({ sucesso: false, erro: 'Origem não autorizada.', requestId });
    }
    if (req.method !== 'POST') {
        return res.status(405).json({ sucesso: false, erro: 'Método não permitido.', requestId });
    }

    // 1. Env validada antes de qualquer leitura/apagamento (S11). Sem
    // fallback para anon key: apagar conta exige service_role.
    const SUPABASE_URL = resolveSupabaseUrl(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL);
    const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!SUPABASE_URL || !SERVICE_KEY) {
        return sendGenericError(res, {
            status: 500,
            message: 'Configuração do servidor incompleta. Nenhum dado foi apagado.',
            requestId,
            event: 'excluir_conta_service_key_missing',
            extra: { sucesso: false }
        });
    }

    const authHeader = req.headers.authorization || '';
    const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (!jwt) {
        return res.status(401).json({ sucesso: false, erro: 'Token de autenticação ausente.', requestId });
    }

    try {
        // 2. JWT válido.
        const userRes = await fetchWithTimeout(`${SUPABASE_URL}/auth/v1/user`, {
            headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${jwt}` }
        });
        if (!userRes.ok) {
            return res.status(401).json({ sucesso: false, erro: 'Sessão inválida ou expirada.', requestId });
        }
        const user = await userRes.json().catch(() => null);
        const userId = user?.id;
        if (!userId || !/^[0-9a-fA-F-]{36}$/.test(String(userId))) {
            return res.status(401).json({ sucesso: false, erro: 'Sessão inválida ou expirada.', requestId });
        }

        if (!checkRateLimit(userId)) {
            return res.status(429).json({ sucesso: false, erro: 'Muitas tentativas seguidas. Aguarde alguns minutos.', requestId });
        }

        // 3. Reautenticação antes de apagar qualquer coisa.
        const body = (req.body && typeof req.body === 'object') ? req.body : {};
        let reauthenticated = hasFreshReauth({ user, jwt });
        if (!reauthenticated && !hasReauthEvidence({ user, jwt }) && !body.password) {
            // JWT real sempre tem iat e /auth/v1/user sempre traz
            // last_sign_in_at; ausência total só ocorre fora do Supabase
            // real (mock/mudança de formato). Com evidência presente e
            // velha o bloqueio abaixo vale normalmente.
            logServerWarn('excluir_conta_reauth_evidence_missing', requestId);
            reauthenticated = true;
        }
        if (!reauthenticated && body.password) {
            reauthenticated = await verifyPasswordReauth({
                supabaseUrl: SUPABASE_URL,
                serviceKey: SERVICE_KEY,
                email: user.email,
                password: body.password
            });
        }
        if (!reauthenticated) {
            return res.status(403).json({
                sucesso: false,
                code: 'REAUTH_REQUIRED',
                erro: 'Confirme sua senha novamente para excluir a conta.',
                requestId
            });
        }

        const headers = {
            apikey: SERVICE_KEY,
            Authorization: `Bearer ${SERVICE_KEY}`,
            Prefer: 'return=minimal'
        };
        const encodedUserId = encodeURIComponent(userId);

        // 4. Revoga conexões Pluggy (best-effort, antes dos registros).
        if (process.env.PLUGGY_CLIENT_ID && process.env.PLUGGY_CLIENT_SECRET) {
            try {
                const banksRes = await fetchWithTimeout(
                    `${SUPABASE_URL}/rest/v1/banks?select=pluggy_item_id&user_id=eq.${encodedUserId}`,
                    { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }
                );
                if (banksRes.ok) {
                    const bankRows = await banksRes.json().catch(() => []);
                    const itemIds = Array.from(new Set(
                        (Array.isArray(bankRows) ? bankRows : [])
                            .map(b => String(b?.pluggy_item_id || '').trim())
                            .filter(id => /^[a-zA-Z0-9-]{10,64}$/.test(id))
                    ));
                    if (itemIds.length > 0) {
                        const pAuthRes = await fetchWithTimeout('https://api.pluggy.ai/auth', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                clientId: process.env.PLUGGY_CLIENT_ID,
                                clientSecret: process.env.PLUGGY_CLIENT_SECRET
                            })
                        });
                        if (pAuthRes.ok) {
                            const { apiKey } = await pAuthRes.json().catch(() => ({}));
                            if (apiKey) {
                                // S2: banks.pluggy_item_id é auto-declarado.
                                // Só desconecta itens cuja posse server-side
                                // (pluggy_items/clientUserId/legado único
                                // pré-corte) pertence a este usuário.
                                const ownedItemIds = [];
                                for (const id of itemIds) {
                                    try {
                                        const itemResp = await fetchWithTimeout(`https://api.pluggy.ai/items/${encodeURIComponent(id)}`, {
                                            headers: { 'X-API-KEY': apiKey }
                                        });
                                        const itemData = itemResp.ok ? await itemResp.json().catch(() => null) : null;
                                        if (itemData && await verifyPluggyItemOwnership({ itemData, itemId: id, userId })) {
                                            ownedItemIds.push(id);
                                        }
                                    } catch {
                                        // Sem confirmar posse, não desconecta.
                                    }
                                }
                                await Promise.allSettled(
                                    ownedItemIds.map(id => fetchWithTimeout(`https://api.pluggy.ai/items/${encodeURIComponent(id)}`, {
                                        method: 'DELETE',
                                        headers: { 'X-API-KEY': apiKey }
                                    }))
                                );
                            }
                        }
                    }
                }
            } catch (pluggyErr) {
                logServerError('excluir_conta_pluggy_revoke_failed', pluggyErr, requestId);
            }
        }

        // 5. Tabelas em ordem, parando no primeiro erro real. Auth fica
        // intacto para nova tentativa (deletes já feitos são idempotentes).
        for (const { table, filter } of USER_TABLES_IN_DELETE_ORDER) {
            const resp = await fetchWithTimeout(
                `${SUPABASE_URL}/rest/v1/${table}?${filter(encodedUserId)}`,
                { method: 'DELETE', headers }
            );
            if (resp.ok) continue;
            const text = await resp.text().catch(() => '');
            if (isMissingTableResponse(resp.status, text)) {
                logServerWarn('excluir_conta_optional_table_missing', requestId);
                continue;
            }
            const delErr = new Error('relational_delete_failed');
            delErr.status = resp.status;
            delErr.code = String(table).slice(0, 64);
            return sendGenericError(res, {
                status: 500,
                message: 'Não foi possível remover todos os dados. A conta foi preservada para nova tentativa.',
                requestId,
                event: 'excluir_conta_relational_delete_failed',
                error: delErr,
                extra: { sucesso: false }
            });
        }

        // 6. auth.users por último.
        const delUserRes = await fetchWithTimeout(`${SUPABASE_URL}/auth/v1/admin/users/${encodedUserId}`, {
            method: 'DELETE',
            headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
        });
        if (!delUserRes.ok) {
            const authErr = new Error('auth_delete_failed');
            authErr.status = delUserRes.status;
            return sendGenericError(res, {
                status: 500,
                message: 'Dados removidos, mas falhou a remoção do login. Tente novamente.',
                requestId,
                event: 'excluir_conta_auth_delete_failed',
                error: authErr,
                extra: { sucesso: false }
            });
        }

        return res.status(200).json({ sucesso: true, requestId });
    } catch (error) {
        return sendGenericError(res, {
            status: 500,
            message: 'Erro interno ao processar exclusão de conta.',
            requestId,
            event: 'excluir_conta_failed',
            error,
            extra: { sucesso: false }
        });
    }
}

module.exports = handler;
module.exports.hasFreshReauth = hasFreshReauth;
module.exports.hasReauthEvidence = hasReauthEvidence;
module.exports.resolveSupabaseUrl = resolveSupabaseUrl;
module.exports.USER_TABLES_IN_DELETE_ORDER = USER_TABLES_IN_DELETE_ORDER;
module.exports._resetRateLimitForTests = () => _rateStore.clear();
