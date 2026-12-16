const { applySecureCors, verifySupabaseUserJwt, getRequestId, sendGenericError } = require('./_security');

const MAX_MEDIA_BYTES = 4 * 1024 * 1024; // 4 MB
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 15;
const FETCH_TIMEOUT_MS = 20000;

const ALLOWED_MIME_TYPES = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/heic',
    'audio/webm',
    'audio/ogg',
    'audio/mpeg',
    'audio/mp3',
    'audio/mp4',
    'audio/wav',
    'audio/x-wav'
]);

const DEFAULT_CATEGORIES = [
    'Alimentação',
    'Moradia',
    'Transporte',
    'Saúde',
    'Educação',
    'Lazer',
    'Assinaturas',
    'Vestuário',
    'Contas',
    'Cartão de Crédito',
    'Outros'
];

const _rateLimitStore = new Map();

async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

function getSaoPauloTodayISO() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
}

// Rate limit em memória por usuário (por instância; mitigação, não garantia
// distribuída — S8).
function checkUserRateLimit(userId, nowMs = Date.now()) {
    const key = String(userId || 'anon');
    const prev = (_rateLimitStore.get(key) || []).filter(ts => (nowMs - ts) < RATE_LIMIT_WINDOW_MS);
    if (prev.length >= RATE_LIMIT_MAX_REQUESTS) {
        _rateLimitStore.set(key, prev);
        return { allowed: false, remaining: 0, retryAfterSec: Math.ceil((RATE_LIMIT_WINDOW_MS - (nowMs - prev[0])) / 1000) };
    }
    prev.push(nowMs);
    if (_rateLimitStore.size > 5000) _rateLimitStore.clear();
    _rateLimitStore.set(key, prev);
    return { allowed: true, remaining: RATE_LIMIT_MAX_REQUESTS - prev.length, retryAfterSec: 0 };
}

function estimateBase64Bytes(base64Str) {
    const clean = String(base64Str || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
    if (!clean) return 0;
    const padding = clean.endsWith('==') ? 2 : (clean.endsWith('=') ? 1 : 0);
    return Math.floor((clean.length * 3) / 4) - padding;
}

function validateMediaPayload({ mediaBase64, mimeType, textNote } = {}) {
    const note = String(textNote || '').trim();
    if (note.length > 1000) {
        return { ok: false, status: 413, error: 'Texto excede o limite de 1000 caracteres.' };
    }
    if (!mediaBase64 && !note) {
        return { ok: false, status: 400, error: 'Envie uma foto, áudio ou descrição do gasto.' };
    }
    if (!mediaBase64) {
        return { ok: true, mode: 'text', cleanBase64: '', mimeType: 'text/plain', textNote: note };
    }

    const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();
    if (!ALLOWED_MIME_TYPES.has(mime)) {
        return { ok: false, status: 400, error: 'Formato de arquivo não suportado. Use imagem (JPG/PNG/WebP) ou áudio (MP3/OGG/WAV/WebM).' };
    }

    const cleanBase64 = String(mediaBase64).replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64)) {
        return { ok: false, status: 400, error: 'Arquivo inválido.' };
    }
    const estimatedBytes = estimateBase64Bytes(cleanBase64);
    if (estimatedBytes <= 0) {
        return { ok: false, status: 400, error: 'Arquivo vazio ou inválido.' };
    }
    if (estimatedBytes > MAX_MEDIA_BYTES) {
        return { ok: false, status: 413, error: 'Arquivo excede o limite máximo de 4 MB.' };
    }

    return { ok: true, mode: mime.startsWith('audio/') ? 'audio' : 'image', cleanBase64, mimeType: mime, textNote: note, bytes: estimatedBytes };
}

// Data real de calendário dentro de uma faixa plausível (P2).
function isValidExpenseDate(value, todayIso = getSaoPauloTodayISO()) {
    const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return false;
    if (y < 2000) return false;
    const [ty, tm, td] = todayIso.split('-').map(Number);
    const maxFuture = Date.UTC(ty, tm - 1, td + 366);
    return dt.getTime() <= maxFuture;
}

/**
 * Valor sem ambiguidade (P2): "1.234,56" -> 1234.56, "48,90" -> 48.9,
 * "48.90" -> 48.9. "1.234" sozinho é ambíguo (milhar x decimal) e é
 * rejeitado em vez de virar 1234 silenciosamente.
 */
function parseValorValue(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
    if (typeof raw !== 'string') return NaN;
    const s = raw.trim().replace(/^R\$\s*/i, '');
    if (/^-?\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
    if (/^-?\d+,\d{1,2}$/.test(s)) return Number(s.replace(',', '.'));
    if (/^-?\d+\.\d{1,2}$/.test(s)) return Number(s);
    if (/^-?\d+$/.test(s)) return Number(s);
    return NaN;
}

function sanitizeCategories(categories) {
    if (!Array.isArray(categories)) return DEFAULT_CATEGORIES;
    const clean = categories
        .filter(c => typeof c === 'string')
        .map(c => c.trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 50);
    return clean.length > 0 ? clean : DEFAULT_CATEGORIES;
}

function validateParsedExpenseJson(rawJsonOrObj, categories = DEFAULT_CATEGORIES) {
    let parsed = rawJsonOrObj;
    if (typeof rawJsonOrObj === 'string') {
        const cleaned = rawJsonOrObj.trim().replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        try {
            parsed = JSON.parse(cleaned);
        } catch (_) {
            throw new Error('Resposta da IA não está em JSON válido.');
        }
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Estrutura JSON de despesa inválida.');
    }

    const rawValor = parseValorValue(parsed.valor);
    if (!Number.isFinite(rawValor) || rawValor <= 0 || rawValor > 10000000) {
        throw new Error('Valor extraído inválido.');
    }
    const valor = Math.round((rawValor + Number.EPSILON) * 100) / 100;

    const descricao = String(parsed.descricao || 'Despesa').trim().slice(0, 120) || 'Despesa';

    const allowedCats = sanitizeCategories(categories);
    const rawCat = String(parsed.categoria || 'Outros').trim();
    const matchedCat = allowedCats.find(c => c.toLowerCase() === rawCat.toLowerCase()) || rawCat.slice(0, 40) || 'Outros';

    const rawData = String(parsed.data || '').trim();
    if (rawData && !isValidExpenseDate(rawData)) {
        throw new Error('Data extraída inválida.');
    }
    const data = rawData || getSaoPauloTodayISO();

    return { valor, descricao, categoria: matchedCat, data };
}

async function parseExpenseWithGemini({ apiKey, mediaBase64, mimeType, textNote, categories = DEFAULT_CATEGORIES }) {
    const validatedMedia = validateMediaPayload({ mediaBase64, mimeType, textNote });
    if (!validatedMedia.ok) {
        const err = new Error(validatedMedia.error);
        err.statusCode = validatedMedia.status;
        throw err;
    }
    const safeCategories = sanitizeCategories(categories);
    const catList = safeCategories.join(', ');
    const todayIso = getSaoPauloTodayISO();

    const promptText = [
        'Extraia exatamente UMA despesa financeira do conteúdo enviado (foto de cupom/comprovante, áudio ou texto).',
        `Data de referência hoje (São Paulo): ${todayIso}.`,
        `Escolha a categoria mais adequada preferencialmente entre: ${catList}.`,
        'Responda EXCLUSIVAMENTE com um JSON válido neste formato exato:',
        '{"valor": 0.00, "descricao": "string curta", "categoria": "string", "data": "YYYY-MM-DD"}'
    ].join('\n');

    const parts = [{ text: promptText }];
    if (validatedMedia.textNote) {
        parts.push({ text: `Observação do usuário: ${validatedMedia.textNote}` });
    }
    if (validatedMedia.cleanBase64) {
        parts.push({
            inlineData: {
                mimeType: validatedMedia.mimeType,
                data: validatedMedia.cleanBase64
            }
        });
    }

    const payload = {
        contents: [{ role: 'user', parts }],
        generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 512,
            responseMimeType: 'application/json'
        }
    };

    const models = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.0-flash'];
    let lastStatus = null;

    for (const model of models) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
        let resp;
        try {
            resp = await fetchWithTimeout(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
        } catch (fetchErr) {
            // Timeout/rede: tenta o próximo modelo, sem vazar detalhe (S12).
            console.warn(`[parse-expense] falha de rede/timeout no modelo ${model}:`, fetchErr?.name || 'erro');
            lastStatus = 504;
            continue;
        }
        if (!resp.ok) {
            console.warn(`[parse-expense] Gemini HTTP ${resp.status} no modelo ${model}`);
            lastStatus = resp.status;
            continue;
        }
        const json = await resp.json().catch(() => null);
        const textOut = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        try {
            const expense = validateParsedExpenseJson(textOut, safeCategories);
            return { expense, model };
        } catch (validationErr) {
            console.warn(`[parse-expense] saída inválida do modelo ${model}:`, validationErr?.message || 'erro');
            lastStatus = 422;
            continue;
        }
    }

    const err = new Error('Não foi possível extrair o gasto com a IA.');
    err.statusCode = lastStatus === 504 ? 504 : 502;
    throw err;
}

/**
 * S8: a chave GEMINI_API_KEY do servidor NÃO é mais fallback automático —
 * qualquer conta logada consumia a cota do dono. Só é usada se a env
 * explícita ALLOW_SERVER_GEMINI_KEY=true estiver setada e, se
 * GEMINI_SERVER_KEY_OWNER_ID estiver setada, somente para esse usuário.
 */
function resolveGeminiApiKey({ userKeyHeader, userId, env = process.env }) {
    const userKey = String(userKeyHeader || '').trim();
    if (userKey) return { apiKey: userKey, source: 'user' };
    const allowServerKey = String(env.ALLOW_SERVER_GEMINI_KEY || '').trim().toLowerCase() === 'true';
    if (!allowServerKey) return { apiKey: '', source: 'none' };
    const ownerId = String(env.GEMINI_SERVER_KEY_OWNER_ID || '').trim();
    if (ownerId && String(userId || '') !== ownerId) return { apiKey: '', source: 'none' };
    const serverKey = String(env.GEMINI_API_KEY || '').trim();
    return serverKey ? { apiKey: serverKey, source: 'server' } : { apiKey: '', source: 'none' };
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
        return res.status(405).json({ ok: false, error: 'Método não permitido.', requestId });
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

        const rate = checkUserRateLimit(authCheck.user.id);
        if (!rate.allowed) {
            res.setHeader('Retry-After', String(rate.retryAfterSec));
            return res.status(429).json({
                ok: false,
                code: 'RATE_LIMITED',
                error: `Muitas requisições seguidas. Aguarde ${rate.retryAfterSec}s.`,
                requestId
            });
        }

        const { apiKey } = resolveGeminiApiKey({
            userKeyHeader: req.headers['x-gemini-key'] || req.headers['X-Gemini-Key'],
            userId: authCheck.user.id
        });
        if (!apiKey || !/^AIza[0-9A-Za-z\-_]{20,100}$/.test(apiKey)) {
            return res.status(400).json({
                ok: false,
                code: 'API_KEY_INVALID',
                error: 'Chave Gemini ausente ou inválida. Informe sua chave nas configurações.',
                requestId
            });
        }

        const { mediaBase64, mimeType, textNote, categories } = req.body || {};
        const check = validateMediaPayload({ mediaBase64, mimeType, textNote });
        if (!check.ok) {
            return res.status(check.status).json({ ok: false, error: check.error, requestId });
        }

        const result = await parseExpenseWithGemini({ apiKey, mediaBase64, mimeType, textNote, categories });
        return res.status(200).json({ ok: true, expense: result.expense, model: result.model, requestId });
    } catch (err) {
        // Erros de validação de mídia (4xx) têm mensagem pública própria;
        // qualquer outra falha vira erro genérico com requestId (S12).
        if (err?.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
            return res.status(err.statusCode).json({ ok: false, error: err.message, requestId });
        }
        return sendGenericError(res, {
            status: 500,
            message: 'Erro ao analisar gasto. Tente novamente.',
            requestId,
            event: 'parse_expense_failed',
            error: err
        });
    }
}

module.exports = handler;
module.exports.MAX_MEDIA_BYTES = MAX_MEDIA_BYTES;
module.exports.checkUserRateLimit = checkUserRateLimit;
module.exports.validateMediaPayload = validateMediaPayload;
module.exports.validateParsedExpenseJson = validateParsedExpenseJson;
module.exports.parseExpenseWithGemini = parseExpenseWithGemini;
module.exports.parseValorValue = parseValorValue;
module.exports.isValidExpenseDate = isValidExpenseDate;
module.exports.resolveGeminiApiKey = resolveGeminiApiKey;
module.exports.fetchWithTimeout = fetchWithTimeout;
module.exports._resetRateLimitForTests = () => _rateLimitStore.clear();
