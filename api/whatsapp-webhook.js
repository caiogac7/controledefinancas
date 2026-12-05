const crypto = require('crypto');
const { timingSafeCompare } = require('./_security');
const { parseExpenseWithGemini } = require('./parse-expense');

const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';

function normalizePhoneDigits(phone) {
    return String(phone || '').replace(/\D/g, '');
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
    const bodyStr = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody || {});
    const expectedHex = crypto.createHmac('sha256', secret).update(bodyStr).digest('hex');

    if (!timingSafeCompare(providedHex, expectedHex)) {
        return { ok: false, status: 401, reason: 'invalid_signature' };
    }
    return { ok: true };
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
                    from: m.from,
                    type: m.type || 'text',
                    textBody: m.text?.body || '',
                    mediaId: m.image?.id || m.audio?.id || null,
                    mimeType: m.image?.mime_type || m.audio?.mime_type || null,
                    caption: m.image?.caption || ''
                });
            }
        }
    }
    return results;
}

function formatShortWhatsappReply(expense) {
    const val = Number(expense?.valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    return `Registrado: ${expense?.descricao || 'Despesa'} ${val} (${expense?.categoria || 'Outros'}) em ${expense?.data || ''}.`;
}

async function fetchWhatsappMediaAsBase64(mediaId, accessToken) {
    const metaResp = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(mediaId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!metaResp.ok) throw new Error('Falha ao consultar metadados da mídia WhatsApp.');
    const metaJson = await metaResp.json();
    const mediaUrl = metaJson?.url;
    if (!mediaUrl) throw new Error('URL da mídia ausente.');

    const binResp = await fetch(mediaUrl, {
        headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!binResp.ok) throw new Error('Falha ao baixar mídia do WhatsApp.');
    const buf = Buffer.from(await binResp.arrayBuffer());
    return {
        mediaBase64: buf.toString('base64'),
        mimeType: metaJson?.mime_type || 'image/jpeg'
    };
}

async function sendShortWhatsappReply(toPhone, textMessage) {
    const token = String(process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
    const phoneId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
    if (!token || !phoneId) return { sent: false, reason: 'missing_whatsapp_credentials' };

    // Resposta simples dentro da janela de 24h (sem template)
    const resp = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}/messages`, {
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
    });
    return { sent: resp.ok, status: resp.status };
}

async function persistWhatsappExpense(expense) {
    const userId = String(process.env.WHATSAPP_DEFAULT_USER_ID || '').trim();
    const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const supabaseUrl = String(process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
    if (!userId || !serviceKey) return { saved: false, reason: 'missing_supabase_config' };

    const dateIso = String(expense.data || '');
    const monthKey = dateIso.slice(0, 7);
    const dayNum = parseInt(dateIso.slice(8, 10), 10) || 1;

    const row = {
        id: Date.now(),
        user_id: userId,
        month: monthKey,
        day: dayNum,
        type: 'expense',
        description: expense.descricao,
        amount: Number(expense.valor),
        category: expense.categoria,
        installment: '',
        paid: true,
        paid_at: dateIso,
        transaction_date: dateIso,
        entry_kind: 'SINGLE',
        show_on_home: true
    };

    const resp = await fetch(`${supabaseUrl}/rest/v1/transactions`, {
        method: 'POST',
        headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal'
        },
        body: JSON.stringify(row)
    });
    return { saved: resp.ok, status: resp.status };
}

async function handler(req, res) {
    if (req.method === 'GET') {
        const expectedToken = String(process.env.WHATSAPP_VERIFY_TOKEN || '').trim();
        if (!expectedToken) {
            return res.status(500).json({ ok: false, error: 'WHATSAPP_VERIFY_TOKEN não configurado.' });
        }
        const mode = String(req.query?.['hub.mode'] || '');
        const token = String(req.query?.['hub.verify_token'] || '');
        const challenge = String(req.query?.['hub.challenge'] || '');

        if (mode === 'subscribe' && timingSafeCompare(token, expectedToken)) {
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            return res.status(200).send(challenge);
        }
        return res.status(403).json({ ok: false, error: 'Token de verificação inválido.' });
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ ok: false, error: 'Método não permitido.' });
    }

    const rawBody = typeof req.rawBody === 'string'
        ? req.rawBody
        : (typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));

    const sigCheck = verifyMetaWebhookSignature(rawBody, req.headers?.['x-hub-signature-256']);
    if (!sigCheck.ok) {
        return res.status(sigCheck.status).json({ ok: false, error: 'Assinatura X-Hub-Signature-256 inválida ou ausente.' });
    }

    const payload = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const incoming = extractIncomingMessages(payload);
    const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
    const waToken = String(process.env.WHATSAPP_ACCESS_TOKEN || '').trim();

    let processed = 0;
    let ignoredUnauthorized = 0;

    for (const msg of incoming) {
        if (!isSenderAllowed(msg.from)) {
            ignoredUnauthorized++;
            continue;
        }
        try {
            let mediaBase64 = '';
            let mimeType = '';
            if (msg.mediaId && waToken) {
                const downloaded = await fetchWhatsappMediaAsBase64(msg.mediaId, waToken);
                mediaBase64 = downloaded.mediaBase64;
                mimeType = downloaded.mimeType;
            }
            const note = msg.textBody || msg.caption || '';
            if (!mediaBase64 && !note) continue;
            if (!geminiKey) {
                await sendShortWhatsappReply(msg.from, 'GEMINI_API_KEY ausente no servidor.');
                continue;
            }
            const parsed = await parseExpenseWithGemini({ apiKey: geminiKey, mediaBase64, mimeType, textNote: note });
            await persistWhatsappExpense(parsed.expense);
            await sendShortWhatsappReply(msg.from, formatShortWhatsappReply(parsed.expense));
            processed++;
        } catch (err) {
            await sendShortWhatsappReply(msg.from, 'Não consegui ler esse gasto. Tente foto/áudio ou texto claro.');
        }
    }

    return res.status(200).json({ ok: true, processed, ignoredUnauthorized });
}

module.exports = handler;
module.exports.normalizePhoneDigits = normalizePhoneDigits;
module.exports.isSenderAllowed = isSenderAllowed;
module.exports.verifyMetaWebhookSignature = verifyMetaWebhookSignature;
module.exports.extractIncomingMessages = extractIncomingMessages;
module.exports.formatShortWhatsappReply = formatShortWhatsappReply;
