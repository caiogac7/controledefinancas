const crypto = require('crypto');
const { timingSafeCompare, getRequestId, logServerError, logServerWarn } = require('./_security');
const { parseExpenseWithGemini, validateParsedExpenseJson } = require('./parse-expense');

const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';
const MAX_RAW_BODY_BYTES = 1024 * 1024;
const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
const MAX_MESSAGES_PER_PAYLOAD = 20;
const ALLOWED_MEDIA_MIME = new Set([
    'image/jpeg', 'image/png', 'image/webp',
    'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/amr', 'audio/aac'
]);

// S6: sem bodyParser, o HMAC é calculado sobre os bytes crus que a Meta
// assina. O fallback JSON.stringify(req.body) só existe para ambiente onde
// o corpo já chegou parseado (teste/local) — em produção o stream cru é a
// fonte, e assinatura válida só sobre o re-serializado NÃO é aceita quando
// há bytes crus disponíveis.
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

function normalizePhoneDigits(phone) {
    return String(phone || '').replace(/\D/g, '');
}

function maskPhone(phone) {
    const digits = normalizePhoneDigits(phone);
    return digits.length > 4 ? `***${digits.slice(-4)}` : '***';
}

function isSenderAllowed(fromPhone, allowedEnv = process.env.WHATSAPP_ALLOWED_NUMBER) {
    const allowedSet = String(allowedEnv || '')
        .split(',')
        .map(normalizePhoneDigits)
        .filter(Boolean);
    if (allowedSet.length === 0) return false;
    const sender = normalizePhoneDigits(fromPhone);
    if (!sender) return false;
    return allowedSet.some(allowed => timingSafeCompare(sender, allowed));
}

function verifyMetaWebhookSignature(rawBody, signatureHeader, appSecret = process.env.WHATSAPP_APP_SECRET) {
    const secret = String(appSecret || '').trim();
    if (!secret) {
        return { ok: false, status: 500, reason: 'app_secret_not_configured' };
    }
    const sig = String(signatureHeader || '').trim();
    if (!sig.startsWith('sha256=')) {
        return { ok: false, status: 401, reason: 'missing_sha256_prefix' };
    }
    const providedHex = sig.slice(7).trim().toLowerCase();
    const bodyBytes = Buffer.isBuffer(rawBody)
        ? rawBody
        : Buffer.from(typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody || {}), 'utf8');
    const expectedHex = crypto.createHmac('sha256', secret).update(bodyBytes).digest('hex');

    if (!timingSafeCompare(providedHex, expectedHex)) {
        return { ok: false, status: 401, reason: 'invalid_signature' };
    }
    return { ok: true };
}

/**
 * Lê o corpo cru do stream (bodyParser desligado) com teto de tamanho.
 * Se o corpo já veio parseado (teste/local), devolve source='parsed' para
 * o chamador saber que não há bytes crus — único caso do fallback legado.
 */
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

function extractIncomingMessages(payload) {
    const entries = Array.isArray(payload?.entry) ? payload.entry : [];
    const results = [];
    for (const entry of entries) {
        const changes = Array.isArray(entry?.changes) ? entry.changes : [];
        for (const ch of changes) {
            const msgs = Array.isArray(ch?.value?.messages) ? ch.value.messages : [];
            for (const m of msgs) {
                if (!m || !m.from) continue;
                results.push({
                    // S7: wamid é a chave de idempotência do retry da Meta.
                    id: typeof m.id === 'string' ? m.id.slice(0, 128) : null,
                    from: m.from,
                    type: m.type || 'text',
                    textBody: typeof m.text?.body === 'string' ? m.text.body.slice(0, 1000) : '',
                    mediaId: m.image?.id || m.audio?.id || null,
                    mimeType: m.image?.mime_type || m.audio?.mime_type || null,
                    caption: typeof m.image?.caption === 'string' ? m.image.caption.slice(0, 1000) : ''
                });
                if (results.length >= MAX_MESSAGES_PER_PAYLOAD) return results;
            }
        }
    }
    return results;
}

function formatShortWhatsappReply(expense) {
    const val = Number(expense?.valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    return `Registrado: ${expense?.descricao || 'Despesa'} ${val} (${expense?.categoria || 'Outros'}) em ${expense?.data || ''}.`;
}

// Id determinístico do lançamento a partir do wamid (52 bits, cabe em
// bigint/Number seguro): mesmo sem a tabela whatsapp_messages, um retry
// tenta inserir o mesmo id e o upsert ignore-duplicates não duplica (S7).
function deterministicTransactionId(wamid) {
    const hex = crypto.createHash('sha256').update(String(wamid), 'utf8').digest('hex');
    return parseInt(hex.slice(0, 13), 16);
}

function supabaseConfig() {
    return {
        userId: String(process.env.WHATSAPP_DEFAULT_USER_ID || '').trim(),
        serviceKey: String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
        supabaseUrl: String(process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, '')
    };
}

function isMissingTableResponse(status, bodyText) {
    if (status === 404) return true;
    return /PGRST205|42P01|Could not find the table/i.test(String(bodyText || ''));
}

/**
 * Insert-first na tabela whatsapp_messages (sql/010, migration manual):
 * - 201: mensagem reivindicada por esta entrega;
 * - 409: retry/duplicada, não processar de novo;
 * - tabela ausente: degrada para o id determinístico do lançamento e
 *   segue (documentado; aplicar a migration para a garantia completa,
 *   incluindo não gastar Gemini em retry).
 */
async function claimWhatsappMessage(wamid, fromPhone) {
    const { userId, serviceKey, supabaseUrl } = supabaseConfig();
    if (!userId || !serviceKey) return { claimed: false, reason: 'missing_supabase_config' };
    const resp = await fetchWithTimeout(`${supabaseUrl}/rest/v1/whatsapp_messages`, {
        method: 'POST',
        headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal'
        },
        body: JSON.stringify({
            wamid,
            user_id: userId,
            sender_last4: normalizePhoneDigits(fromPhone).slice(-4),
            status: 'processing'
        })
    });
    if (resp.status === 201 || resp.ok) return { claimed: true, degraded: false };
    if (resp.status === 409) {
        // Retry após falha nossa (status failed_*) ou claim travado há mais
        // de 10 min pode ser reivindicado de novo; processed/processing
        // recente é duplicada de verdade.
        const existingResp = await fetchWithTimeout(
            `${supabaseUrl}/rest/v1/whatsapp_messages?wamid=eq.${encodeURIComponent(wamid)}&select=status,created_at`,
            { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } }
        );
        const rows = existingResp.ok ? await existingResp.json().catch(() => []) : [];
        const existing = Array.isArray(rows) ? rows[0] : null;
        const stale = existing?.created_at && (Date.now() - Date.parse(existing.created_at)) > 10 * 60 * 1000;
        if (existing && (String(existing.status || '').startsWith('failed') || stale)) {
            const reclaimResp = await fetchWithTimeout(
                `${supabaseUrl}/rest/v1/whatsapp_messages?wamid=eq.${encodeURIComponent(wamid)}&status=eq.${encodeURIComponent(existing.status)}`,
                {
                    method: 'PATCH',
                    headers: {
                        apikey: serviceKey,
                        Authorization: `Bearer ${serviceKey}`,
                        'Content-Type': 'application/json',
                        Prefer: 'return=representation'
                    },
                    body: JSON.stringify({ status: 'processing', created_at: new Date().toISOString() })
                }
            );
            const reclaimed = reclaimResp.ok ? await reclaimResp.json().catch(() => []) : [];
            if (Array.isArray(reclaimed) && reclaimed.length > 0) return { claimed: true, degraded: false };
        }
        return { claimed: false, duplicate: true };
    }
    const text = await resp.text().catch(() => '');
    if (isMissingTableResponse(resp.status, text)) {
        console.warn('[whatsapp-webhook] tabela whatsapp_messages ausente; idempotência degradada para id determinístico. Aplique sql/015_whatsapp_idempotency.sql.');
        return { claimed: true, degraded: true };
    }
    const err = new Error(`Falha ao reivindicar mensagem (HTTP ${resp.status}).`);
    err.statusCode = 502;
    throw err;
}

async function updateWhatsappMessageClaim(wamid, patch) {
    const { serviceKey, supabaseUrl } = supabaseConfig();
    if (!serviceKey || !wamid) return;
    try {
        await fetchWithTimeout(`${supabaseUrl}/rest/v1/whatsapp_messages?wamid=eq.${encodeURIComponent(wamid)}`, {
            method: 'PATCH',
            headers: {
                apikey: serviceKey,
                Authorization: `Bearer ${serviceKey}`,
                'Content-Type': 'application/json',
                Prefer: 'return=minimal'
            },
            body: JSON.stringify(patch)
        });
    } catch (err) {
        console.warn('[whatsapp-webhook] falha ao atualizar claim:', err?.name || 'erro');
    }
}

async function fetchWhatsappMediaAsBase64(mediaId, accessToken) {
    const metaResp = await fetchWithTimeout(`https://graph.facebook.com/v20.0/${encodeURIComponent(mediaId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` }
    }, 10000);
    if (!metaResp.ok) throw new Error('Falha ao consultar metadados da mídia WhatsApp.');
    const metaJson = await metaResp.json().catch(() => null);
    const mediaUrl = metaJson?.url;
    if (!mediaUrl) throw new Error('URL da mídia ausente.');

    // Caps de mídia (S7): mime allowlist + tamanho antes e depois do download.
    const mimeType = String(metaJson?.mime_type || '').toLowerCase().split(';')[0].trim();
    if (!ALLOWED_MEDIA_MIME.has(mimeType)) {
        const err = new Error('Tipo de mídia não suportado.');
        err.statusCode = 415;
        throw err;
    }
    const declaredSize = Number(metaJson?.file_size || 0);
    if (declaredSize > MAX_MEDIA_BYTES) {
        const err = new Error('Mídia excede o limite de 4 MB.');
        err.statusCode = 413;
        throw err;
    }

    const binResp = await fetchWithTimeout(mediaUrl, {
        headers: { Authorization: `Bearer ${accessToken}` }
    }, 15000);
    if (!binResp.ok) throw new Error('Falha ao baixar mídia do WhatsApp.');
    const contentLength = Number(binResp.headers?.get?.('content-length') || 0);
    if (contentLength > MAX_MEDIA_BYTES) {
        const err = new Error('Mídia excede o limite de 4 MB.');
        err.statusCode = 413;
        throw err;
    }
    const buf = Buffer.from(await binResp.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_MEDIA_BYTES) {
        const err = new Error('Mídia vazia ou excede o limite de 4 MB.');
        err.statusCode = 413;
        throw err;
    }
    return { mediaBase64: buf.toString('base64'), mimeType };
}

async function sendShortWhatsappReply(toPhone, textMessage) {
    const token = String(process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
    const phoneId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
    if (!token || !phoneId) return { sent: false, reason: 'missing_whatsapp_credentials' };

    try {
        const resp = await fetchWithTimeout(`https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}/messages`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                messaging_product: 'whatsapp',
                to: normalizePhoneDigits(toPhone),
                type: 'text',
                text: { body: String(textMessage || '').slice(0, 300) }
            })
        }, 10000);
        return { sent: resp.ok, status: resp.status };
    } catch (err) {
        console.warn('[whatsapp-webhook] falha ao responder:', err?.name || 'erro');
        return { sent: false, reason: 'send_failed' };
    }
}

/**
 * Persiste o lançamento. Com wamid, o id é determinístico e o insert usa
 * ignore-duplicates: `saved:false, duplicate:true` significa que o retry
 * já tinha gravado. Sucesso para a Meta só depois daqui (S7).
 */
async function persistWhatsappExpense(expense, wamid = null) {
    const { userId, serviceKey, supabaseUrl } = supabaseConfig();
    if (!userId || !serviceKey) return { saved: false, reason: 'missing_supabase_config' };

    const clean = validateParsedExpenseJson(expense);
    const dateIso = clean.data;
    const row = {
        id: wamid ? deterministicTransactionId(wamid) : Date.now(),
        user_id: userId,
        month: dateIso.slice(0, 7),
        day: parseInt(dateIso.slice(8, 10), 10) || 1,
        type: 'expense',
        description: clean.descricao,
        amount: clean.valor,
        category: clean.categoria,
        installment: '',
        paid: true,
        paid_at: dateIso,
        transaction_date: dateIso,
        entry_kind: 'SINGLE',
        show_on_home: true
    };

    const url = wamid
        ? `${supabaseUrl}/rest/v1/transactions?on_conflict=id`
        : `${supabaseUrl}/rest/v1/transactions`;
    const resp = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: wamid ? 'resolution=ignore-duplicates,return=representation' : 'return=minimal'
        },
        body: JSON.stringify(row)
    }, 10000);

    if (!resp.ok) {
        console.warn(`[whatsapp-webhook] falha ao persistir lançamento (HTTP ${resp.status})`);
        return { saved: false, status: resp.status };
    }
    if (wamid) {
        const inserted = await resp.json().catch(() => null);
        if (Array.isArray(inserted) && inserted.length === 0) {
            return { saved: false, duplicate: true, transactionId: row.id };
        }
    }
    return { saved: true, transactionId: row.id };
}

// Rate limit simples por remetente autorizado (em memória, por instância).
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 20;
const _rateStore = new Map();
function checkSenderRateLimit(fromPhone, nowMs = Date.now()) {
    const key = normalizePhoneDigits(fromPhone);
    const prev = (_rateStore.get(key) || []).filter(ts => (nowMs - ts) < RATE_LIMIT_WINDOW_MS);
    if (prev.length >= RATE_LIMIT_MAX) return false;
    prev.push(nowMs);
    if (_rateStore.size > 5000) _rateStore.clear();
    _rateStore.set(key, prev);
    return true;
}

async function handler(req, res) {
    const requestId = getRequestId(req, res);

    if (req.method === 'GET') {
        const expectedToken = String(process.env.WHATSAPP_VERIFY_TOKEN || '').trim();
        if (!expectedToken) {
            logServerWarn('whatsapp_webhook_verify_token_missing', requestId);
            return res.status(500).json({ ok: false, error: 'Webhook não configurado.', requestId });
        }
        const mode = String(req.query?.['hub.mode'] || '');
        const token = String(req.query?.['hub.verify_token'] || '');
        const challenge = String(req.query?.['hub.challenge'] || '');

        if (mode === 'subscribe' && timingSafeCompare(token, expectedToken)) {
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            return res.status(200).send(challenge);
        }
        return res.status(403).json({ ok: false, error: 'Token de verificação inválido.', requestId });
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ ok: false, error: 'Método não permitido.', requestId });
    }

    let raw;
    try {
        ({ raw } = await readRawBody(req));
    } catch (err) {
        return res.status(err.statusCode || 400).json({ ok: false, error: 'Corpo da requisição inválido.', requestId });
    }

    const sigCheck = verifyMetaWebhookSignature(raw, req.headers?.['x-hub-signature-256']);
    if (!sigCheck.ok) {
        return res.status(sigCheck.status).json({ ok: false, error: 'Assinatura inválida ou ausente.', requestId });
    }

    let payload;
    try {
        payload = JSON.parse(raw.toString('utf8') || '{}');
    } catch (_) {
        return res.status(400).json({ ok: false, error: 'JSON inválido.', requestId });
    }

    const incoming = extractIncomingMessages(payload);
    const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
    const waToken = String(process.env.WHATSAPP_ACCESS_TOKEN || '').trim();

    let processed = 0;
    let duplicates = 0;
    let ignoredUnauthorized = 0;
    let retryableFailure = false;

    for (const msg of incoming) {
        if (!isSenderAllowed(msg.from)) {
            ignoredUnauthorized++;
            continue;
        }
        if (!checkSenderRateLimit(msg.from)) {
            logServerWarn('whatsapp_webhook_sender_rate_limited', requestId);
            continue;
        }

        let claim = { claimed: true, degraded: true };
        if (msg.id) {
            try {
                claim = await claimWhatsappMessage(msg.id, msg.from);
            } catch (err) {
                logServerError('whatsapp_webhook_claim_failed', err, requestId);
                retryableFailure = true;
                continue;
            }
            if (!claim.claimed && claim.duplicate) {
                duplicates++;
                continue;
            }
            if (!claim.claimed) {
                // Config ausente: 500 para a Meta tentar de novo depois.
                retryableFailure = true;
                continue;
            }
        }

        try {
            if (!geminiKey) {
                // Erro de configuração do servidor: não confirma sucesso,
                // a Meta reenvia e a idempotência protege o lançamento.
                if (msg.id && !claim.degraded) await updateWhatsappMessageClaim(msg.id, { status: 'failed_config' });
                retryableFailure = true;
                continue;
            }
            let mediaBase64 = '';
            let mimeType = '';
            if (msg.mediaId) {
                if (!waToken) {
                    retryableFailure = true;
                    continue;
                }
                const downloaded = await fetchWhatsappMediaAsBase64(msg.mediaId, waToken);
                mediaBase64 = downloaded.mediaBase64;
                mimeType = downloaded.mimeType;
            }
            const note = msg.textBody || msg.caption || '';
            if (!mediaBase64 && !note) {
                if (msg.id && !claim.degraded) await updateWhatsappMessageClaim(msg.id, { status: 'ignored_empty' });
                continue;
            }
            const parsed = await parseExpenseWithGemini({ apiKey: geminiKey, mediaBase64, mimeType, textNote: note });
            const persisted = await persistWhatsappExpense(parsed.expense, msg.id);
            if (persisted.duplicate) {
                duplicates++;
                if (msg.id && !claim.degraded) {
                    await updateWhatsappMessageClaim(msg.id, { status: 'processed', transaction_id: persisted.transactionId });
                }
                continue;
            }
            if (!persisted.saved) {
                if (msg.id && !claim.degraded) await updateWhatsappMessageClaim(msg.id, { status: 'failed_persist' });
                retryableFailure = true;
                continue;
            }
            if (msg.id && !claim.degraded) {
                await updateWhatsappMessageClaim(msg.id, {
                    status: 'processed',
                    transaction_id: persisted.transactionId,
                    processed_at: new Date().toISOString()
                });
            }
            await sendShortWhatsappReply(msg.from, formatShortWhatsappReply(parsed.expense));
            processed++;
        } catch (err) {
            // Conteúdo ilegível não melhora com retry: responde e confirma.
            // Falha de rede/timeout (statusCode 502/504) pede retry da Meta.
            const retryable = err?.statusCode === 502 || err?.statusCode === 504 || err?.name === 'AbortError';
            logServerError('whatsapp_webhook_process_failed', err, requestId);
            if (msg.id && !claim.degraded) {
                await updateWhatsappMessageClaim(msg.id, { status: retryable ? 'failed_retryable' : 'failed_parse' });
            }
            if (retryable) {
                retryableFailure = true;
            } else {
                await sendShortWhatsappReply(msg.from, 'Não consegui ler esse gasto. Tente foto/áudio ou texto claro.');
            }
        }
    }

    if (retryableFailure) {
        return res.status(500).json({ ok: false, error: 'Falha temporária ao processar.', processed, duplicates, ignoredUnauthorized, requestId });
    }
    return res.status(200).json({ ok: true, processed, duplicates, ignoredUnauthorized, requestId });
}

module.exports = handler;
module.exports.config = config;
module.exports.normalizePhoneDigits = normalizePhoneDigits;
module.exports.isSenderAllowed = isSenderAllowed;
module.exports.verifyMetaWebhookSignature = verifyMetaWebhookSignature;
module.exports.extractIncomingMessages = extractIncomingMessages;
module.exports.formatShortWhatsappReply = formatShortWhatsappReply;
module.exports.readRawBody = readRawBody;
module.exports.deterministicTransactionId = deterministicTransactionId;
module.exports.claimWhatsappMessage = claimWhatsappMessage;
module.exports.persistWhatsappExpense = persistWhatsappExpense;
module.exports._resetRateLimitForTests = () => _rateStore.clear();
