const crypto = require('crypto');

const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';
const DEFAULT_SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5jcGRnY3hvemlla3d1cmFsd3p4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMwNzIzODAsImV4cCI6MjEwODY0ODM4MH0.sQ2fzs3rRbwVKjHrwa6wAP5mAugKtPIbOeSzbSpxD1Y';

// S9: allowlist fixa de origens de produção. Origens adicionais só via
// ALLOWED_ORIGINS (env do servidor) ou hosts que a própria Vercel injeta
// (VERCEL_URL etc.). NUNCA derivar origem dos headers Host/X-Forwarded-Host
// da requisição: quem chama controla esses headers.
const FIXED_PRODUCTION_ORIGINS = [
    'https://controledefinancas.vercel.app',
    'https://controledefinancas-alpha.vercel.app'
];

function normalizeOrigin(raw) {
    if (!raw || typeof raw !== 'string') return '';
    try {
        const u = new URL(raw.trim());
        return `${u.protocol}//${u.host}`.toLowerCase();
    } catch {
        return '';
    }
}

function isProductionRuntime() {
    const vercelEnv = String(process.env.VERCEL_ENV || '').trim().toLowerCase();
    if (vercelEnv) return vercelEnv === 'production';
    return String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function getAllowedOrigins() {
    const allowed = new Set(FIXED_PRODUCTION_ORIGINS);

    // localhost só fora de produção (dev local / preview nunca em prod).
    if (!isProductionRuntime()) {
        allowed.add('http://localhost:3000');
        allowed.add('http://127.0.0.1:3000');
    }

    const envList = String(process.env.ALLOWED_ORIGINS || '').split(',');
    for (const entry of envList) {
        const norm = normalizeOrigin(entry);
        if (norm) allowed.add(norm);
    }

    // Hosts injetados pela plataforma (não pelo cliente): deployment atual,
    // produção e branch preview da Vercel.
    const vercelHosts = [
        process.env.VERCEL_URL,
        process.env.VERCEL_PROJECT_PRODUCTION_URL,
        process.env.VERCEL_BRANCH_URL
    ].filter(Boolean);

    for (const h of vercelHosts) {
        const clean = String(h).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
        if (clean) allowed.add(`https://${clean}`.toLowerCase());
    }

    return allowed;
}

/**
 * Aplica CORS restrito por allowlist fixa (OWASP A05 - Security Misconfiguration).
 * Nunca utiliza Access-Control-Allow-Origin: * combinado com credenciais.
 */
function applySecureCors(req, res, options = {}) {
    const methods = options.methods || 'POST,OPTIONS';
    const headers = options.headers || 'Content-Type, Authorization, X-Requested-With';
    const allowCredentials = options.allowCredentials !== false;

    res.setHeader('Vary', 'Origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (options.noStore !== false) {
        res.setHeader('Cache-Control', 'no-store');
    }

    const reqOrigin = normalizeOrigin(req?.headers?.origin || '');
    if (!reqOrigin) {
        return { allowed: true, origin: '' };
    }

    const allowedOrigins = getAllowedOrigins();
    const isAllowed = allowedOrigins.has(reqOrigin);

    if (isAllowed) {
        res.setHeader('Access-Control-Allow-Origin', reqOrigin);
        if (allowCredentials) {
            res.setHeader('Access-Control-Allow-Credentials', 'true');
        }
        res.setHeader('Access-Control-Allow-Methods', methods);
        res.setHeader('Access-Control-Allow-Headers', headers);
        return { allowed: true, origin: reqOrigin };
    }

    return { allowed: false, origin: reqOrigin };
}

function sanitizeEnvUrl(rawUrl, fallback = DEFAULT_SUPABASE_URL) {
    if (!rawUrl) return fallback;
    let str = String(rawUrl).trim();
    const mdMatch = str.match(/\((https?:\/\/[^)]+)\)/) || str.match(/(https?:\/\/[^\s\]"')]+)/);
    if (mdMatch && mdMatch[1]) {
        str = mdMatch[1];
    }
    return str.replace(/\/+$/, '') || fallback;
}

function getSupabaseUrl() {
    return sanitizeEnvUrl(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL, DEFAULT_SUPABASE_URL);
}

function getSupabaseAnonKey() {
    return String(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON).trim();
}

function getSupabaseServiceKey() {
    return String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim().replace(/^['"`]+|['"`]+$/g, '');
}

/**
 * S12: identificador de correlação por requisição. Reaproveita um
 * X-Request-Id bem-formado do cliente ou gera um novo; sempre ecoa no
 * header de resposta para o usuário poder citar o código em suporte.
 */
function getRequestId(req, res) {
    const incoming = String(req?.headers?.['x-request-id'] || '').trim();
    const requestId = /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
    if (res && typeof res.setHeader === 'function') {
        try { res.setHeader('X-Request-Id', requestId); } catch { /* mock sem header */ }
    }
    return requestId;
}

/**
 * S12: log de erro sem PII. Nunca registra message/stack/objeto do erro
 * (podem conter e-mail, itemId, valores, descrição de lançamento): só o
 * evento, o requestId e nome/código/status do erro.
 */
function logServerError(event, error, requestId) {
    const entry = {
        level: 'error',
        event: String(event || 'server_error'),
        requestId: requestId || null,
        errorName: error?.name ? String(error.name).slice(0, 64) : null,
        errorCode: error?.code ? String(error.code).slice(0, 64) : null,
        errorStatus: Number.isFinite(Number(error?.status)) && error?.status ? Number(error.status) : null
    };
    console.error(JSON.stringify(entry));
}

function logServerWarn(event, requestId) {
    console.warn(JSON.stringify({
        level: 'warn',
        event: String(event || 'server_warn'),
        requestId: requestId || null
    }));
}

/**
 * S12: resposta de erro genérica + requestId. O detalhe interno fica só
 * no log sanitizado; o cliente recebe mensagem pública estável.
 */
function sendGenericError(res, { status = 500, message = 'Erro interno do servidor.', requestId, event, error, extra = {} } = {}) {
    if (error || event) logServerError(event || 'generic_error', error, requestId);
    return res.status(status).json({
        ok: false,
        error: message,
        erro: message,
        requestId: requestId || null,
        ...extra
    });
}

/**
 * Valida o JWT do usuário logado diretamente na API de Auth do Supabase (OWASP A01 / A07).
 * A apikey é a anon (pública); a service_role nunca é usada só para validar JWT.
 */
async function verifySupabaseUserJwt(req) {
    const authHeader = String(req?.headers?.authorization || '');
    const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!jwt) {
        return { ok: false, status: 401, error: 'Token de autenticação ausente.' };
    }

    try {
        const resp = await fetch(`${getSupabaseUrl()}/auth/v1/user`, {
            headers: {
                'apikey': getSupabaseAnonKey(),
                'Authorization': `Bearer ${jwt}`
            }
        });
        if (!resp.ok) {
            return { ok: false, status: 401, error: 'Sessão inválida ou expirada.' };
        }
        const user = await resp.json();
        if (!user?.id) {
            return { ok: false, status: 401, error: 'Usuário não identificado na sessão.' };
        }
        return { ok: true, user, jwt };
    } catch {
        return { ok: false, status: 503, error: 'Não foi possível validar a sessão no momento.' };
    }
}

function timingSafeCompare(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifica autenticidade de webhooks via segredo compartilhado ou assinatura HMAC-SHA256.
 */
function verifyWebhookAuth(req, expectedSecret) {
    const secret = String(expectedSecret || '').trim();
    if (!secret) {
        return { ok: false, reason: 'secret_not_configured' };
    }

    const hdrSecret = String(
        req?.headers?.['x-webhook-secret'] ||
        req?.headers?.['x-pluggy-secret'] ||
        ''
    ).trim();
    if (hdrSecret && timingSafeCompare(hdrSecret, secret)) {
        return { ok: true, method: 'header_secret' };
    }

    const authHdr = String(req?.headers?.authorization || '').trim();
    if (authHdr.startsWith('Bearer ')) {
        const bearerVal = authHdr.slice(7).trim();
        if (timingSafeCompare(bearerVal, secret)) {
            return { ok: true, method: 'bearer_secret' };
        }
    }

    const sigHdr = String(
        req?.headers?.['x-pluggy-signature'] ||
        req?.headers?.['x-webhook-signature'] ||
        ''
    ).trim();
    if (sigHdr) {
        const rawBody = typeof req.rawBody === 'string'
            ? req.rawBody
            : (typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));
        const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
        const providedHex = sigHdr.replace(/^sha256=/i, '').trim().toLowerCase();
        if (timingSafeCompare(providedHex, expectedHex)) {
            return { ok: true, method: 'hmac_sha256' };
        }
    }

    return { ok: false, reason: 'invalid_credentials' };
}

// ---------------------------------------------------------------------
// S2: posse de item Pluggy server-side (tabela public.pluggy_items,
// gravável só por service_role — ver sql/010_pluggy_items_ownership.sql).
//
// Ordem de decisão (fail-closed):
//  1. clientUserId presente na Pluggy: é a fonte autoritativa. Só aceita
//     se for exatamente o usuário autenticado; registra/atualiza a posse.
//  2. Sem clientUserId (MeuPluggy/legado): consulta pluggy_items com a
//     service_role. Dono registrado diferente => nega; igual => aceita.
//  3. Item legado ainda não registrado: compatibilidade degradada — só
//     aceita reivindicação em banks.pluggy_item_id que (a) seja do
//     próprio chamador, (b) seja ÚNICA entre todos os usuários (checagem
//     server-side com service_role, não auto-declarada) e (c) tenha sido
//     criada ANTES do corte PLUGGY_LEGACY_CLAIM_CUTOFF_ISO. Aceita uma
//     vez e registra em pluggy_items (claim-on-first-use). Declarar item
//     alheio depois do corte, ou item reivindicado por 2+ usuários,
//     resulta em negação (403 nos endpoints).
//  4. Sem SUPABASE_SERVICE_ROLE_KEY não há como consultar a posse:
//     itens sem clientUserId são negados (fail-closed). A env é
//     obrigatória em produção a partir deste bloco.
// ---------------------------------------------------------------------

const DEFAULT_LEGACY_CLAIM_CUTOFF_ISO = '2026-12-16T00:00:00.000Z';

function getLegacyClaimCutoffMs() {
    const raw = String(process.env.PLUGGY_LEGACY_CLAIM_CUTOFF_ISO || DEFAULT_LEGACY_CLAIM_CUTOFF_ISO).trim();
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : Date.parse(DEFAULT_LEGACY_CLAIM_CUTOFF_ISO);
}

/**
 * Decide se uma reivindicação legada (linhas de banks com o item) pode
 * ser aceita para `userId`. Pura e testável: exige reclamante único =
 * chamador e criação anterior ao corte.
 */
function isLegacyPluggyClaimAllowed(rows, userId, cutoffMs = getLegacyClaimCutoffMs()) {
    if (!Array.isArray(rows) || rows.length === 0 || !userId) return false;
    const owners = new Set(rows.map(r => String(r?.user_id || '')).filter(Boolean));
    if (owners.size !== 1 || !owners.has(String(userId))) return false;
    const createdMs = rows
        .map(r => Date.parse(r?.created_at || ''))
        .filter(Number.isFinite);
    if (createdMs.length === 0) return false;
    return Math.min(...createdMs) < cutoffMs;
}

async function serviceRestFetch(pathWithQuery, { method = 'GET', body, prefer } = {}) {
    const serviceKey = getSupabaseServiceKey();
    if (!serviceKey) return { ok: false, status: 0, reason: 'service_key_missing', json: null };
    try {
        const resp = await fetch(`${getSupabaseUrl()}/rest/v1/${pathWithQuery}`, {
            method,
            headers: {
                'apikey': serviceKey,
                'Authorization': `Bearer ${serviceKey}`,
                'Content-Type': 'application/json',
                ...(prefer ? { 'Prefer': prefer } : {})
            },
            body: body !== undefined ? JSON.stringify(body) : undefined
        });
        const json = resp.ok ? await resp.json().catch(() => null) : null;
        return { ok: resp.ok, status: resp.status, json };
    } catch {
        return { ok: false, status: 0, reason: 'network_error', json: null };
    }
}

/**
 * Consulta o dono registrado do item.
 * Retorna { state: 'found', userId } | { state: 'not_found' } |
 *         { state: 'unavailable' } (sem service key, tabela ainda não
 *         migrada ou falha transitória — o chamador decide fail-closed).
 */
async function lookupPluggyItemOwner(itemId) {
    const safeItemId = encodeURIComponent(String(itemId));
    const resp = await serviceRestFetch(
        `pluggy_items?select=user_id&item_id=eq.${safeItemId}&limit=1`
    );
    if (!resp.ok) return { state: 'unavailable', status: resp.status };
    const rows = Array.isArray(resp.json) ? resp.json : [];
    if (rows.length === 0) return { state: 'not_found' };
    return { state: 'found', userId: String(rows[0].user_id) };
}

/**
 * Registra a posse do item para o usuário (best-effort, só service_role).
 * Nunca sobrescreve dono já registrado diferente: insert com
 * ignore-duplicates e, se já existe para o mesmo dono, só toca last_seen.
 */
async function registerPluggyItem({ itemId, userId, source = 'client_user_id', connectorName = null }) {
    if (!itemId || !userId) return false;
    const existing = await lookupPluggyItemOwner(itemId);
    if (existing.state === 'found') {
        if (existing.userId !== String(userId)) {
            // clientUserId confirmado pela Pluggy é autoritativo: se o
            // item foi reconectado por outra conta, o registro segue a
            // Pluggy. Fontes legadas/manuais nunca sobrescrevem dono.
            if (source === 'client_user_id' || source === 'webhook_client_user_id') {
                const upd = await serviceRestFetch(`pluggy_items?item_id=eq.${encodeURIComponent(String(itemId))}`, {
                    method: 'PATCH',
                    prefer: 'return=minimal',
                    body: {
                        user_id: String(userId),
                        source: String(source).slice(0, 32),
                        last_seen_at: new Date().toISOString(),
                        updated_at: new Date().toISOString()
                    }
                });
                return upd.ok;
            }
            return false;
        }
        await serviceRestFetch(`pluggy_items?item_id=eq.${encodeURIComponent(String(itemId))}`, {
            method: 'PATCH',
            prefer: 'return=minimal',
            body: { last_seen_at: new Date().toISOString(), updated_at: new Date().toISOString() }
        });
        return true;
    }
    if (existing.state === 'unavailable') return false;
    const resp = await serviceRestFetch('pluggy_items?on_conflict=item_id', {
        method: 'POST',
        prefer: 'resolution=ignore-duplicates,return=minimal',
        body: [{
            item_id: String(itemId),
            user_id: String(userId),
            source: String(source || 'client_user_id').slice(0, 32),
            connector_name: connectorName ? String(connectorName).slice(0, 120) : null,
            last_seen_at: new Date().toISOString()
        }]
    });
    return resp.ok;
}

/**
 * Compatibilidade legada: reivindicação única e anterior ao corte em
 * banks.pluggy_item_id, verificada server-side (todos os usuários).
 * Retorna o userId dono aceitável ou null.
 */
async function resolveLegacyPluggyClaimOwner(itemId) {
    const safeItemId = encodeURIComponent(String(itemId));
    const resp = await serviceRestFetch(
        `banks?select=user_id,created_at&pluggy_item_id=eq.${safeItemId}`
    );
    if (!resp.ok || !Array.isArray(resp.json) || resp.json.length === 0) return null;
    const owners = new Set(resp.json.map(r => String(r?.user_id || '')).filter(Boolean));
    if (owners.size !== 1) return null;
    const [onlyOwner] = Array.from(owners);
    return isLegacyPluggyClaimAllowed(resp.json, onlyOwner) ? onlyOwner : null;
}

/**
 * Valida a posse de um item Pluggy (fail-closed). Ver ordem de decisão
 * no comentário do bloco S2 acima. `authHeader` é aceito por
 * compatibilidade de assinatura, mas NÃO é mais usado: posse não é
 * auto-declarada em tabelas que o usuário grava (banks/settings_json).
 */
async function verifyPluggyItemOwnership({ itemData, itemId, userId }) {
    if (!itemData || !userId || !itemId) return false;

    if (itemData.clientUserId) {
        const owns = String(itemData.clientUserId) === String(userId);
        if (owns) {
            await registerPluggyItem({
                itemId,
                userId,
                source: 'client_user_id',
                connectorName: itemData.connector?.name || itemData.connectorName || null
            }).catch(() => false);
        }
        return owns;
    }

    const registered = await lookupPluggyItemOwner(itemId);
    if (registered.state === 'found') {
        const owns = registered.userId === String(userId);
        if (owns) {
            await registerPluggyItem({ itemId, userId, source: 'registered' }).catch(() => false);
        }
        return owns;
    }

    // not_found ou tabela indisponível: tenta a compatibilidade legada
    // degradada (reivindicação única pré-corte). Sem service key, a
    // consulta retorna null e o resultado é negação (fail-closed).
    const legacyOwner = await resolveLegacyPluggyClaimOwner(itemId);
    if (legacyOwner && legacyOwner === String(userId)) {
        await registerPluggyItem({
            itemId,
            userId,
            source: 'legacy_claim',
            connectorName: itemData.connector?.name || itemData.connectorName || null
        }).catch(() => false);
        return true;
    }
    return false;
}

/**
 * Resolve o dono de um item para fluxos server-to-server (webhook),
 * sem usuário autenticado: registro em pluggy_items, depois
 * clientUserId da Pluggy, depois reivindicação legada única pré-corte.
 * Retorna userId ou null (webhook ignora o evento).
 */
async function resolvePluggyItemOwner({ itemData, itemId }) {
    if (!itemId) return null;
    // clientUserId da Pluggy vence registro antigo (item reconectado).
    if (!itemData?.clientUserId) {
        const registered = await lookupPluggyItemOwner(itemId);
        if (registered.state === 'found') return registered.userId;
    }
    if (itemData?.clientUserId) {
        const userId = String(itemData.clientUserId);
        await registerPluggyItem({
            itemId,
            userId,
            source: 'webhook_client_user_id',
            connectorName: itemData.connector?.name || itemData.connectorName || null
        }).catch(() => false);
        return userId;
    }
    const legacyOwner = await resolveLegacyPluggyClaimOwner(itemId);
    if (legacyOwner) {
        await registerPluggyItem({ itemId, userId: legacyOwner, source: 'legacy_claim' }).catch(() => false);
        return legacyOwner;
    }
    return null;
}

module.exports = {
    applySecureCors,
    getAllowedOrigins,
    isProductionRuntime,
    getRequestId,
    logServerError,
    logServerWarn,
    sendGenericError,
    verifySupabaseUserJwt,
    verifyPluggyItemOwnership,
    resolvePluggyItemOwner,
    registerPluggyItem,
    lookupPluggyItemOwner,
    isLegacyPluggyClaimAllowed,
    verifyWebhookAuth,
    timingSafeCompare
};
