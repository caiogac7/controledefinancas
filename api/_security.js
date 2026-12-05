const crypto = require('crypto');

const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';
const DEFAULT_SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5jcGRnY3hvemlla3d1cmFsd3p4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMwNzIzODAsImV4cCI6MjEwODY0ODM4MH0.sQ2fzs3rRbwVKjHrwa6wAP5mAugKtPIbOeSzbSpxD1Y';

function normalizeOrigin(raw) {
    if (!raw || typeof raw !== 'string') return '';
    try {
        const u = new URL(raw.trim());
        return `${u.protocol}//${u.host}`.toLowerCase();
    } catch {
        return '';
    }
}

function getAllowedOrigins(req) {
    const allowed = new Set([
        'http://localhost:3000',
        'http://127.0.0.1:3000',
        'https://controledefinancas.vercel.app'
    ]);

    const envList = String(process.env.ALLOWED_ORIGINS || '').split(',');
    for (const entry of envList) {
        const norm = normalizeOrigin(entry);
        if (norm) allowed.add(norm);
    }

    const vercelHosts = [
        process.env.VERCEL_URL,
        process.env.VERCEL_PROJECT_PRODUCTION_URL,
        process.env.VERCEL_BRANCH_URL
    ].filter(Boolean);

    for (const h of vercelHosts) {
        const clean = String(h).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
        if (clean) allowed.add(`https://${clean}`.toLowerCase());
    }

    const reqHost = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim();
    if (reqHost) {
        const proto = String(req?.headers?.['x-forwarded-proto'] || (reqHost.startsWith('localhost') || reqHost.startsWith('127.0.0.1') ? 'http' : 'https')).split(',')[0].trim();
        const selfOrigin = normalizeOrigin(`${proto}://${reqHost}`);
        if (selfOrigin) allowed.add(selfOrigin);
    }

    return allowed;
}

/**
 * Aplica CORS restrito por origem confiável (OWASP A05 - Security Misconfiguration).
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

    const allowedOrigins = getAllowedOrigins(req);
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

/**
 * Valida o JWT do usuário logado diretamente na API de Auth do Supabase (OWASP A01 / A07).
 */
async function verifySupabaseUserJwt(req) {
    const authHeader = String(req?.headers?.authorization || '');
    const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!jwt) {
        return { ok: false, status: 401, error: 'Token de autenticação ausente.' };
    }

    const supabaseUrl = sanitizeEnvUrl(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL, DEFAULT_SUPABASE_URL);
    const supabaseKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON).trim();

    try {
        const resp = await fetch(`${supabaseUrl}/auth/v1/user`, {
            headers: {
                'apikey': supabaseKey,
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

/**
 * Valida a posse de um item Pluggy (fail-closed):
 * - Quando clientUserId está presente na Pluggy, exige correspondência exata com userId.
 * - Quando ausente (conexões MeuPluggy / legadas), confirma o vínculo no Supabase do próprio usuário
 *   via banks.pluggy_item_id ou profiles.settings_json.pluggyItems usando o JWT do chamador.
 */
async function verifyPluggyItemOwnership({ itemData, itemId, userId, authHeader }) {
    if (!itemData || !userId || !itemId) return false;

    if (itemData.clientUserId) {
        return String(itemData.clientUserId) === String(userId);
    }

    const auth = String(authHeader || '').trim();
    if (!auth) return false;

    const supabaseUrl = sanitizeEnvUrl(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL, DEFAULT_SUPABASE_URL);
    const supabaseAnonKey = String(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON).trim();
    const headers = {
        'apikey': supabaseAnonKey,
        'Authorization': auth
    };
    const safeUserId = encodeURIComponent(String(userId));
    const safeItemId = encodeURIComponent(String(itemId));

    try {
        const banksResp = await fetch(
            `${supabaseUrl}/rest/v1/banks?select=id&user_id=eq.${safeUserId}&pluggy_item_id=eq.${safeItemId}&limit=1`,
            { headers }
        );
        if (banksResp.ok) {
            const rows = await banksResp.json().catch(() => null);
            if (Array.isArray(rows) && rows.length > 0) return true;
        }
    } catch {
        // Continua para verificação secundária no perfil; em caso de falha retorna false (fail-closed)
    }

    try {
        const profResp = await fetch(
            `${supabaseUrl}/rest/v1/profiles?select=settings_json&id=eq.${safeUserId}&limit=1`,
            { headers }
        );
        if (profResp.ok) {
            const profs = await profResp.json().catch(() => null);
            const pluggyItems = profs?.[0]?.settings_json?.pluggyItems;
            if (Array.isArray(pluggyItems) && pluggyItems.some(x => x && String(x.itemId || x.id) === String(itemId))) {
                return true;
            }
        }
    } catch {
        return false;
    }

    return false;
}

module.exports = {
    applySecureCors,
    getAllowedOrigins,
    verifySupabaseUserJwt,
    verifyPluggyItemOwnership,
    verifyWebhookAuth,
    timingSafeCompare
};
