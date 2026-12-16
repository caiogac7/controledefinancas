const { applySecureCors, verifySupabaseUserJwt, getRequestId, logServerError, sendGenericError } = require('./_security');

/**
 * POST /api/gemini
 * Proxy BYOK para o Gemini: exige sessão Supabase e usa só a chave do
 * usuário (header x-gemini-key). Caps de entrada e generationConfig
 * saneado (S8); erros genéricos com requestId, sem vazar texto do
 * Google (S12); timeout por modelo (P2).
 */
const MAX_SYSTEM_INSTRUCTION_CHARS = 20000;
const MAX_USER_PROMPT_CHARS = 50000;
const MAX_CONTENTS_ITEMS = 50;
const MAX_PARTS_PER_CONTENT = 20;
const MAX_TEXT_PART_CHARS = 50000;
const MAX_CONTENTS_JSON_CHARS = 512 * 1024;
const MAX_INLINE_DATA_BYTES = 4 * 1024 * 1024;
const MAX_RESPONSE_SCHEMA_CHARS = 20000;
const FETCH_TIMEOUT_MS = 20000;
const OVERALL_DEADLINE_MS = 55000;

const ALLOWED_INLINE_MIME = new Set([
    'image/jpeg', 'image/png', 'image/webp', 'image/heic',
    'audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/wav'
]);

// Rate limit em memória por usuário (por instância; mitigação, não
// garantia distribuída — S8).
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 30;
const _rateStore = new Map();
function checkRateLimit(userId, nowMs = Date.now()) {
    const key = String(userId || 'anon');
    const prev = (_rateStore.get(key) || []).filter(ts => (nowMs - ts) < RATE_LIMIT_WINDOW_MS);
    if (prev.length >= RATE_LIMIT_MAX) {
        _rateStore.set(key, prev);
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (nowMs - prev[0])) / 1000)) };
    }
    prev.push(nowMs);
    if (_rateStore.size > 5000) _rateStore.clear();
    _rateStore.set(key, prev);
    return { allowed: true, retryAfterSec: 0 };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

function estimateBase64Bytes(base64Str) {
    const clean = String(base64Str || '').replace(/\s+/g, '');
    if (!clean) return 0;
    const padding = clean.endsWith('==') ? 2 : (clean.endsWith('=') ? 1 : 0);
    return Math.floor((clean.length * 3) / 4) - padding;
}

/**
 * Valida e reconstrói `contents` só com partes conhecidas e limitadas.
 * Partes desconhecidas (fileData com URI externa, functionCall etc.) são
 * rejeitadas em vez de repassadas crus ao Google.
 */
function sanitizeContents(contents) {
    if (!Array.isArray(contents)) return { ok: false, error: 'contents deve ser uma lista.' };
    if (contents.length === 0 || contents.length > MAX_CONTENTS_ITEMS) {
        return { ok: false, error: `contents deve ter entre 1 e ${MAX_CONTENTS_ITEMS} itens.` };
    }
    let totalChars = 0;
    const clean = [];
    for (const item of contents) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            return { ok: false, error: 'Item de contents inválido.' };
        }
        const role = item.role === undefined ? 'user' : String(item.role);
        if (role !== 'user' && role !== 'model') {
            return { ok: false, error: 'role de contents inválido.' };
        }
        if (!Array.isArray(item.parts) || item.parts.length === 0 || item.parts.length > MAX_PARTS_PER_CONTENT) {
            return { ok: false, error: 'parts de contents inválido.' };
        }
        const parts = [];
        for (const part of item.parts) {
            if (!part || typeof part !== 'object' || Array.isArray(part)) {
                return { ok: false, error: 'Parte de contents inválida.' };
            }
            if (typeof part.text === 'string') {
                if (part.text.length > MAX_TEXT_PART_CHARS) {
                    return { ok: false, error: 'Texto de contents excede o limite.' };
                }
                totalChars += part.text.length;
                parts.push({ text: part.text });
            } else if (part.inlineData && typeof part.inlineData === 'object') {
                const mime = String(part.inlineData.mimeType || '').toLowerCase().split(';')[0].trim();
                const data = String(part.inlineData.data || '');
                if (!ALLOWED_INLINE_MIME.has(mime)) {
                    return { ok: false, error: 'Tipo de mídia em contents não suportado.' };
                }
                if (estimateBase64Bytes(data) > MAX_INLINE_DATA_BYTES) {
                    return { ok: false, error: 'Mídia em contents excede o limite de 4 MB.' };
                }
                totalChars += data.length;
                parts.push({ inlineData: { mimeType: mime, data } });
            } else {
                return { ok: false, error: 'Parte de contents não suportada.' };
            }
            if (totalChars > MAX_CONTENTS_JSON_CHARS) {
                return { ok: false, error: 'contents excede o tamanho máximo.' };
            }
        }
        clean.push({ role, parts });
    }
    return { ok: true, contents: clean };
}

/**
 * generationConfig por allowlist com faixas (S8): qualquer outro campo
 * (candidateCount, seed, presencePenalty fora de faixa etc.) é descartado.
 */
function sanitizeGenerationConfig(raw, defaults = {}) {
    const out = { ...defaults };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    const numInRange = (v, min, max) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) ? v : undefined;

    const temperature = numInRange(raw.temperature, 0, 2);
    if (temperature !== undefined) out.temperature = temperature;
    const topP = numInRange(raw.topP, 0, 1);
    if (topP !== undefined) out.topP = topP;
    if (Number.isInteger(raw.topK) && raw.topK >= 1 && raw.topK <= 100) out.topK = raw.topK;
    if (Number.isInteger(raw.maxOutputTokens) && raw.maxOutputTokens >= 1) {
        out.maxOutputTokens = Math.min(raw.maxOutputTokens, 8192);
    }
    if (raw.responseMimeType === 'application/json' || raw.responseMimeType === 'text/plain') {
        out.responseMimeType = raw.responseMimeType;
    }
    if (raw.responseSchema && typeof raw.responseSchema === 'object' && !Array.isArray(raw.responseSchema)) {
        try {
            if (JSON.stringify(raw.responseSchema).length <= MAX_RESPONSE_SCHEMA_CHARS) {
                out.responseSchema = raw.responseSchema;
                if (out.responseMimeType !== 'application/json') out.responseMimeType = 'application/json';
            }
        } catch (_) { /* schema não serializável é descartado */ }
    }
    if (Array.isArray(raw.stopSequences)) {
        const stops = raw.stopSequences
            .filter(s => typeof s === 'string' && s.length > 0 && s.length <= 100)
            .slice(0, 5);
        if (stops.length > 0) out.stopSequences = stops;
    }
    return out;
}

async function handler(req, res) {
    const requestId = getRequestId(req, res);
    const cors = applySecureCors(req, res, {
        methods: 'POST,OPTIONS',
        headers: 'Content-Type, Authorization, X-Requested-With, X-Gemini-Key, x-gemini-key'
    });

    if (req.method === 'OPTIONS') {
        return res.status(cors.allowed ? 200 : 403).end();
    }
    if (!cors.allowed) {
        return res.status(403).json({ ok: false, error: 'Origem não autorizada.', requestId });
    }
    if (req.method !== 'POST') {
        return res.status(405).json({ ok: false, error: 'Método não permitido', requestId });
    }

    try {
        const authCheck = await verifySupabaseUserJwt(req);
        if (!authCheck.ok) {
            return res.status(authCheck.status || 401).json({
                ok: false,
                code: 'UNAUTHORIZED',
                error: 'Sessão inválida ou expirada.',
                requestId
            });
        }

        const rate = checkRateLimit(authCheck.user.id);
        if (!rate.allowed) {
            res.setHeader('Retry-After', String(rate.retryAfterSec));
            return res.status(429).json({
                ok: false,
                code: 'RATE_LIMITED',
                error: `Muitas requisições seguidas. Aguarde ${rate.retryAfterSec}s.`,
                requestId
            });
        }

        const userKeyHeader = req.headers['x-gemini-key'] || req.headers['X-Gemini-Key'];
        const apiKey = (userKeyHeader && typeof userKeyHeader === 'string') ? userKeyHeader.trim() : '';

        if (!apiKey) {
            return res.status(400).json({
                ok: false,
                code: 'API_KEY_MISSING',
                error: 'Chave de API do Gemini ausente no seu perfil. Acesse Configurações da Chave e informe sua chave de API.',
                requestId
            });
        }
        if (!/^AIza[0-9A-Za-z\-_]{20,100}$/.test(apiKey)) {
            return res.status(400).json({
                ok: false,
                code: 'API_KEY_INVALID',
                error: 'Formato de chave Gemini inválido. Verifique sua chave no Google AI Studio.',
                requestId
            });
        }

        const { systemInstruction, userPrompt, contents, generationConfig } = req.body || {};

        if (systemInstruction !== undefined && systemInstruction !== null &&
            (typeof systemInstruction !== 'string' || systemInstruction.length > MAX_SYSTEM_INSTRUCTION_CHARS)) {
            return res.status(413).json({ ok: false, error: 'Instrução do sistema excede o limite.', requestId });
        }
        if (userPrompt !== undefined && userPrompt !== null &&
            (typeof userPrompt !== 'string' || userPrompt.length > MAX_USER_PROMPT_CHARS)) {
            return res.status(413).json({ ok: false, error: 'Prompt excede o limite.', requestId });
        }
        if (!userPrompt && (!contents || contents.length === 0)) {
            return res.status(400).json({ ok: false, error: 'Prompt não fornecido.', requestId });
        }

        let cleanContents;
        if (Array.isArray(contents) && contents.length > 0) {
            const sanitized = sanitizeContents(contents);
            if (!sanitized.ok) {
                return res.status(400).json({ ok: false, error: sanitized.error, requestId });
            }
            cleanContents = sanitized.contents;
        } else {
            cleanContents = [{ role: 'user', parts: [{ text: String(userPrompt || '') }] }];
        }

        const candidateModels = [
            'gemini-3.5-flash-lite',
            'gemini-3.1-flash-lite',
            'gemini-flash-lite-latest',
            'gemini-3.5-flash',
            'gemini-3.6-flash',
            'gemini-flash-latest'
        ];

        const expectJson = Boolean(
            (generationConfig && generationConfig.responseMimeType === 'application/json') ||
            (systemInstruction && (String(systemInstruction).includes('SCHEMA DO JSON') || String(systemInstruction).includes('formato JSON')))
        );
        const defaultGenConfig = {
            temperature: expectJson ? 0.1 : 0.2,
            maxOutputTokens: 8192,
            ...(expectJson ? { responseMimeType: 'application/json' } : {})
        };

        const outgoingPayload = {
            systemInstruction: systemInstruction ? {
                parts: [{ text: String(systemInstruction) }]
            } : undefined,
            contents: cleanContents,
            generationConfig: sanitizeGenerationConfig(generationConfig, defaultGenConfig)
        };

        let lastStatus = 502;
        let lastModelTried = candidateModels[0];
        const deadline = Date.now() + OVERALL_DEADLINE_MS;

        for (const model of candidateModels) {
            if (Date.now() >= deadline) break;
            lastModelTried = model;
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

            let resp;
            try {
                resp = await fetchWithTimeout(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(outgoingPayload)
                }, Math.min(FETCH_TIMEOUT_MS, Math.max(1000, deadline - Date.now())));
            } catch (fetchErr) {
                logServerError('gemini_upstream_timeout', fetchErr, requestId);
                lastStatus = 504;
                continue;
            }

            if (resp.ok) {
                const data = await resp.json().catch(() => null);
                const candidate = data?.candidates?.[0];
                const finishReason = candidate?.finishReason || 'STOP';
                const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
                const textParts = parts.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text);
                const reply = (textParts.length > 0 ? textParts.join('') : (parts[parts.length - 1]?.text || '')).trim();

                if (finishReason === 'MAX_TOKENS' && expectJson && !reply.endsWith('}')) {
                    continue;
                }
                if (reply) {
                    return res.status(200).json({
                        ok: true,
                        model,
                        finishReason,
                        text: reply,
                        candidates: data.candidates || [],
                        requestId
                    });
                }
                lastStatus = 502;
                continue;
            }

            // Corpo do erro do Google fica só no servidor, e mesmo assim sem
            // despejar a mensagem (pode conter detalhe da chave/conta) (S12).
            const errText = await resp.text().catch(() => '');
            let errCode = '';
            try { errCode = String(JSON.parse(errText)?.error?.status || ''); } catch (_) {}
            const googleErr = new Error('gemini_upstream_error');
            googleErr.status = resp.status;
            if (errCode) googleErr.code = errCode.slice(0, 64);
            logServerError('gemini_upstream_error', googleErr, requestId);
            lastStatus = resp.status;

            const isKeyInvalid = resp.status === 400 && /API_KEY_INVALID|API key not valid/i.test(errText);
            if (isKeyInvalid || resp.status === 403) {
                return res.status(resp.status).json({
                    ok: false,
                    model,
                    code: isKeyInvalid ? 'API_KEY_INVALID' : 'PERMISSION_DENIED',
                    error: isKeyInvalid
                        ? 'Chave Gemini inválida. Verifique sua chave no Google AI Studio.'
                        : 'A chave Gemini não tem permissão para esta operação.',
                    requestId
                });
            }
        }

        return res.status(lastStatus >= 500 ? 502 : lastStatus).json({
            ok: false,
            model: lastModelTried,
            error: 'Não foi possível consultar a IA no momento. Tente novamente.',
            requestId
        });
    } catch (error) {
        return sendGenericError(res, {
            status: 500,
            message: 'Erro interno ao consultar a IA.',
            requestId,
            event: 'gemini_handler_failed',
            error
        });
    }
}

module.exports = handler;
module.exports.sanitizeContents = sanitizeContents;
module.exports.sanitizeGenerationConfig = sanitizeGenerationConfig;
module.exports.checkRateLimit = checkRateLimit;
module.exports._resetRateLimitForTests = () => _rateStore.clear();
