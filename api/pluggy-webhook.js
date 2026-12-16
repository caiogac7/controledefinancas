const { createServiceSupabaseClient, createPluggyRestClient } = require('./pluggy-sync');
const { verifyWebhookAuth, resolvePluggyItemOwner, getRequestId, logServerError, logServerWarn, sendGenericError } = require('./_security');

const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';
const MAX_RAW_BODY_BYTES = 256 * 1024;

// S6: bodyParser desligado para o HMAC ser calculado sobre os bytes crus.
// verifyWebhookAuth (api/_security.js, outro bloco) já prefere req.rawBody;
// aqui garantimos que ele receba a string crua. O fallback legado
// (HMAC sobre JSON re-serializado, comportamento anterior) só é tentado se
// a validação crua falhar E houver header de assinatura — ambos exigem o
// segredo, então o fallback não enfraquece a autenticação, só evita quebrar
// um emissor que porventura assine a forma re-serializada. Header-secret e
// Bearer continuam aceitos como antes.
const config = { api: { bodyParser: false } };

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

function maskId(id) {
    const s = String(id || '');
    return s.length > 8 ? `${s.slice(0, 8)}…` : '…';
}

async function readRawBody(req, maxBytes = MAX_RAW_BODY_BYTES) {
    if (Buffer.isBuffer(req?.rawBody)) return { raw: req.rawBody, source: 'raw' };
    if (typeof req?.rawBody === 'string') return { raw: Buffer.from(req.rawBody, 'utf8'), source: 'raw' };
    if (typeof req?.body === 'string') return { raw: Buffer.from(req.body, 'utf8'), source: 'raw' };
    if (req?.body && typeof req.body === 'object') {
        return { raw: Buffer.from(JSON.stringify(req.body), 'utf8'), source: 'parsed' };
    }
    if (req && typeof req.on === 'function') {
        const chunks = [];
        let total = 0;
        for await (const chunk of req) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += buf.length;
            if (total > maxBytes) {
                const err = new Error('Corpo da requisição excede o limite.');
                err.statusCode = 413;
                throw err;
            }
            chunks.push(buf);
        }
        return { raw: Buffer.concat(chunks), source: 'raw' };
    }
    return { raw: Buffer.from('{}', 'utf8'), source: 'parsed' };
}

function getSaoPauloTimestamp() {
    const parts = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    }).formatToParts(new Date());

    const map = {};
    parts.forEach(p => { map[p.type] = p.value; });
    return `${map.year}-${map.month}-${map.day}T${map.hour}:${map.minute}:${map.second}-03:00`;
}

// Rate limit simples por item (em memória, por instância — S8).
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 120;
const _rateStore = new Map();
function checkRateLimit(key, nowMs = Date.now()) {
    const prev = (_rateStore.get(key) || []).filter(ts => (nowMs - ts) < RATE_LIMIT_WINDOW_MS);
    if (prev.length >= RATE_LIMIT_MAX) return false;
    prev.push(nowMs);
    if (_rateStore.size > 5000) _rateStore.clear();
    _rateStore.set(key, prev);
    return true;
}

async function handler(req, res) {
    const requestId = getRequestId(req, res);
    if (req.method === 'OPTIONS') {
        return res.status(405).end();
    }
    if (req.method !== 'POST') {
        return res.status(405).json({ erro: 'Método não permitido', requestId });
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    let raw;
    let source;
    try {
        ({ raw, source } = await readRawBody(req));
    } catch (err) {
        return res.status(err.statusCode || 400).json({ erro: 'Corpo da requisição inválido.', requestId });
    }
    if (raw.length > MAX_RAW_BODY_BYTES) {
        return res.status(413).json({ erro: 'Corpo da requisição excede o limite.', requestId });
    }

    let payload;
    try {
        payload = JSON.parse(raw.toString('utf8') || '{}');
    } catch (_) {
        return res.status(400).json({ erro: 'JSON inválido.', requestId });
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return res.status(400).json({ erro: 'JSON inválido.', requestId });
    }

    // Autenticação fail-closed: HMAC sobre bytes crus primeiro.
    const webhookSecret = process.env.PLUGGY_WEBHOOK_SECRET || '';
    const authReq = { headers: req.headers || {}, rawBody: raw.toString('utf8'), body: payload };
    let webhookAuth = verifyWebhookAuth(authReq, webhookSecret);
    if (!webhookAuth.ok && webhookAuth.reason === 'invalid_credentials' && source === 'raw') {
        const hasSignature = Boolean(req.headers?.['x-pluggy-signature'] || req.headers?.['x-webhook-signature']);
        if (hasSignature) {
            const legacyAuth = verifyWebhookAuth({ headers: req.headers || {}, body: payload }, webhookSecret);
            if (legacyAuth.ok) {
                logServerWarn('pluggy_webhook_legacy_reserialized_signature', requestId);
                webhookAuth = { ...legacyAuth, method: 'hmac_sha256_legacy_reserialized' };
            }
        }
    }
    if (!webhookAuth.ok) {
        if (webhookAuth.reason === 'secret_not_configured') {
            return sendGenericError(res, { status: 503, message: 'Webhook não configurado.', requestId, event: 'pluggy_webhook_secret_missing' });
        }
        logServerWarn('pluggy_webhook_unauthorized', requestId);
        return res.status(401).json({ erro: 'Assinatura ou segredo do webhook inválido.', requestId });
    }

    const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL;
    const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    const PLUGGY_CLIENT_ID = process.env.PLUGGY_CLIENT_ID;
    const PLUGGY_CLIENT_SECRET = process.env.PLUGGY_CLIENT_SECRET;

    if (!SUPABASE_KEY) {
        return sendGenericError(res, { status: 500, message: 'Configurações do servidor incompletas.', requestId, event: 'pluggy_webhook_service_key_missing' });
    }

    const { event, itemId, error: hookError } = payload;

    if (!itemId || typeof itemId !== 'string' || !/^[a-zA-Z0-9-]{10,64}$/.test(itemId)) {
        return res.status(400).json({ erro: 'itemId ausente ou formato inválido.', requestId });
    }
    if (event !== undefined && (typeof event !== 'string' || event.length > 64)) {
        return res.status(400).json({ erro: 'event inválido.', requestId });
    }
    if (!checkRateLimit(itemId)) {
        return res.status(429).json({ erro: 'Muitas notificações seguidas para este item.', requestId });
    }

    if (event === 'item/error' || hookError) {
        // Sem despejar o objeto de erro (pode conter dado do banco) (S12).
        logServerWarn('pluggy_webhook_item_error_event', requestId);
        return res.status(200).json({ recebido: true, status: 'erro_registrado', requestId });
    }

    const relevantEvents = ['item/updated', 'item/created', 'transactions/created'];
    if (event && !relevantEvents.includes(event)) {
        return res.status(200).json({ recebido: true, ignorado: true, requestId });
    }

    if (!PLUGGY_CLIENT_ID || !PLUGGY_CLIENT_SECRET) {
        return sendGenericError(res, { status: 500, message: 'Configurações do servidor incompletas.', requestId, event: 'pluggy_webhook_pluggy_credentials_missing' });
    }

    // S5: fluxo server-to-server sem usuário autenticado — único lugar
    // em que o cliente service (RLS desligado) é o correto. Toda
    // escrita abaixo é escopada pelo userId resolvido via posse (S2).
    const supabase = createServiceSupabaseClient(SUPABASE_URL, SUPABASE_KEY);

    try {
        const authRes = await fetchWithTimeout('https://api.pluggy.ai/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clientId: PLUGGY_CLIENT_ID, clientSecret: PLUGGY_CLIENT_SECRET })
        }, 10000);
        if (!authRes.ok) {
            const pAuthErr = new Error('pluggy_auth_failed');
            pAuthErr.status = authRes.status;
            logServerError('pluggy_webhook_pluggy_auth_failed', pAuthErr, requestId);
            return res.status(502).json({ erro: 'Falha ao processar webhook.', requestId });
        }
        const { apiKey } = await authRes.json();
        const pluggyClient = createPluggyRestClient(apiKey);

        // Chamadas internas do pluggyClient vivem em api/pluggy-sync.js
        // (outro bloco): timeout nelas é pendência daquele arquivo.
        const itemData = await pluggyClient.fetchItem(itemId);
        if (!itemData) {
            return res.status(404).json({ erro: 'Item não encontrado.', requestId });
        }

        // S2: dono pela posse server-side (pluggy_items, clientUserId
        // da Pluggy ou reivindicação legada única pré-corte). Nunca
        // apenas banks.pluggy_item_id declarado pelo usuário.
        const userId = await resolvePluggyItemOwner({ itemData, itemId });

        if (!userId) {
            logServerWarn('pluggy_webhook_owner_not_identified', requestId);
            return res.status(200).json({ recebido: true, aviso: 'Usuário não identificado para este item.', requestId });
        }

        const accountsResponse = await pluggyClient.fetchAccounts(itemId);
        const accounts = Array.isArray(accountsResponse?.results) ? accountsResponse.results : [];

        const spTimestamp = getSaoPauloTimestamp();
        const todayIso = spTimestamp.slice(0, 10);
        for (const acc of accounts) {
            if (acc.type === 'BANK') {
                const balanceVal = Number(acc.balance || 0);
                if (!Number.isFinite(balanceVal)) continue;
                await supabase
                    .from('banks')
                    .update({
                        pluggy_direct_balance: balanceVal,
                        updated_at: spTimestamp
                    })
                    .eq('user_id', userId)
                    .eq('pluggy_account_id', String(acc.id));
            }
        }

        for (const acc of accounts) {
            if (acc.type === 'CREDIT') {
                try {
                    const billsResp = await pluggyClient.fetchCreditCardBills(acc.id);
                    const bills = Array.isArray(billsResp?.results) ? billsResp.results : [];

                    if (bills.length > 0) {
                        const billRows = bills.map(b => {
                            const tot = Number(b.totalAmount || b.total || 0);
                            const paid = Number(b.paidAmount || 0);
                            const pend = Math.max(0, tot - paid);
                            const bMonth = (b.dueDate || '').slice(0, 7) || spTimestamp.slice(0, 7);
                            const dueDate = typeof b.dueDate === 'string' ? b.dueDate.slice(0, 10) : null;
                            // F6: vencida com pendente é OVERDUE, não OPEN/PAID.
                            const status = pend <= 0.009 ? 'PAID' : (dueDate && dueDate < todayIso ? 'OVERDUE' : 'OPEN');

                            return {
                                id: `bill_${String(b.id || acc.id)}`,
                                user_id: userId,
                                account_id: String(acc.id),
                                bank_id: `bank_pluggy_${String(acc.id).slice(0, 8)}`,
                                card_id: `card_${String(acc.id).slice(0, 8)}`,
                                card_name: String(acc.name || 'Cartão de Crédito'),
                                month: bMonth,
                                due_date: b.dueDate || null,
                                closing_date: b.closingDate || null,
                                total_amount: tot,
                                paid_amount: paid,
                                pending_amount: pend,
                                minimum_payment_amount: Number(b.minimumPaymentAmount || 0) || null,
                                status,
                                updated_at: spTimestamp
                            };
                        });

                        const { error: billUpsertErr } = await supabase.from('credit_bills').upsert(billRows, { onConflict: 'user_id,id' });
                        if (billUpsertErr) logServerError('pluggy_webhook_save_credit_bills_failed', billUpsertErr, requestId);
                    }
                } catch (bErr) {
                    logServerError('pluggy_webhook_sync_bills_failed', bErr, requestId);
                }
            }
        }

        console.log(JSON.stringify({ level: 'info', event: 'pluggy_webhook_processed', requestId, webhookEvent: String(event || ''), authMethod: webhookAuth.method }));
        return res.status(200).json({ recebido: true, processado: true, requestId });
    } catch (err) {
        return sendGenericError(res, {
            status: 500,
            message: 'Falha interna ao processar webhook.',
            requestId,
            event: 'pluggy_webhook_failed',
            error: err
        });
    }
}

module.exports = handler;
module.exports.config = config;
module.exports.readRawBody = readRawBody;
module.exports.maskId = maskId;
module.exports._resetRateLimitForTests = () => _rateStore.clear();
