const { applySecureCors, verifySupabaseUserJwt } = require('./_security');

const MAX_MEDIA_BYTES = 4 * 1024 * 1024; // 4 MB
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 15;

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

function getSaoPauloTodayISO() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
}

function checkUserRateLimit(userId, nowMs = Date.now()) {
    const key = String(userId || 'anon');
    const prev = (_rateLimitStore.get(key) || []).filter(ts => (nowMs - ts) < RATE_LIMIT_WINDOW_MS);
    if (prev.length >= RATE_LIMIT_MAX_REQUESTS) {
        _rateLimitStore.set(key, prev);
        return { allowed: false, remaining: 0, retryAfterSec: Math.ceil((RATE_LIMIT_WINDOW_MS - (nowMs - prev[0])) / 1000) };
    }
    prev.push(nowMs);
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
    if (!mediaBase64 && !note) {
        return { ok: false, status: 400, error: 'Envie uma foto, áudio ou descrição do gasto.' };
    }
    if (!mediaBase64) {
        if (note.length > 1000) {
            return { ok: false, status: 413, error: 'Texto excede o limite de 1000 caracteres.' };
        }
        return { ok: true, mode: 'text', cleanBase64: '', mimeType: 'text/plain', textNote: note };
    }

    const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();
    if (!ALLOWED_MIME_TYPES.has(mime)) {
        return { ok: false, status: 400, error: 'Formato de arquivo não suportado. Use imagem (JPG/PNG/WebP) ou áudio (MP3/OGG/WAV/WebM).' };
    }

    const cleanBase64 = String(mediaBase64).replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
    const estimatedBytes = estimateBase64Bytes(cleanBase64);
    if (estimatedBytes <= 0) {
        return { ok: false, status: 400, error: 'Arquivo vazio ou inválido.' };
    }
    if (estimatedBytes > MAX_MEDIA_BYTES) {
        return { ok: false, status: 413, error: 'Arquivo excede o limite máximo de 4 MB.' };
    }

    return { ok: true, mode: mime.startsWith('audio/') ? 'audio' : 'image', cleanBase64, mimeType: mime, textNote: note, bytes: estimatedBytes };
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

    const rawValor = typeof parsed.valor === 'string'
        ? Number(parsed.valor.replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, ''))
        : Number(parsed.valor);
    if (!Number.isFinite(rawValor) || rawValor <= 0 || rawValor > 10000000) {
        throw new Error('Valor extraído inválido.');
    }
    const valor = Math.round((rawValor + Number.EPSILON) * 100) / 100;

    const descricao = String(parsed.descricao || 'Despesa').trim().slice(0, 120) || 'Despesa';

    const allowedCats = Array.isArray(categories) && categories.length > 0 ? categories : DEFAULT_CATEGORIES;
    const rawCat = String(parsed.categoria || 'Outros').trim();
    const matchedCat = allowedCats.find(c => c.toLowerCase() === rawCat.toLowerCase()) || rawCat.slice(0, 40) || 'Outros';

    const rawData = String(parsed.data || '').trim();
    const data = /^\d{4}-\d{2}-\d{2}$/.test(rawData) ? rawData : getSaoPauloTodayISO();

    return {
        valor,
        descricao,
        categoria: matchedCat,
        data
    };
}

async function parseExpenseWithGemini({ apiKey, mediaBase64, mimeType, textNote, categories = DEFAULT_CATEGORIES }) {
    const validatedMedia = validateMediaPayload({ mediaBase64, mimeType, textNote });
    if (!validatedMedia.ok) {
        const err = new Error(validatedMedia.error);
        err.statusCode = validatedMedia.status;
        throw err;
    }

    const catList = (Array.isArray(categories) && categories.length > 0 ? categories : DEFAULT_CATEGORIES).join(', ');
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
    let lastError = null;

    for (const model of models) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (!resp.ok) {
            const errBody = await resp.text().catch(() => '');
            lastError = new Error(`Gemini (${model}) HTTP ${resp.status}: ${errBody.slice(0, 180)}`);
            continue;
        }
        const json = await resp.json();
        const textOut = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const expense = validateParsedExpenseJson(textOut, categories);
        return { expense, model };
    }

    throw lastError || new Error('Não foi possível extrair o gasto com a IA.');
}

async function handler(req, res) {
    const cors = applySecureCors(req, res, {
        methods: 'POST,OPTIONS',
        headers: 'Content-Type, Authorization, X-Requested-With, X-Gemini-Key, x-gemini-key'
    });

    if (req.method === 'OPTIONS') {
        return res.status(cors.allowed ? 200 : 403).end();
    }
    if (!cors.allowed) {
        return res.status(403).json({ ok: false, error: 'Origem não autorizada.' });
    }
    if (req.method !== 'POST') {
        return res.status(405).json({ ok: false, error: 'Método não permitido.' });
    }

    try {
        const authCheck = await verifySupabaseUserJwt(req);
        if (!authCheck.ok) {
            return res.status(authCheck.status || 401).json({
                ok: false,
                code: 'UNAUTHORIZED',
                error: authCheck.error || 'Sessão inválida ou expirada.'
            });
        }

        const rate = checkUserRateLimit(authCheck.user.id);
        if (!rate.allowed) {
            res.setHeader('Retry-After', String(rate.retryAfterSec));
            return res.status(429).json({
                ok: false,
                code: 'RATE_LIMITED',
                error: `Muitas requisições seguidas. Aguarde ${rate.retryAfterSec}s.`
            });
        }

        const userKeyHeader = req.headers['x-gemini-key'] || req.headers['X-Gemini-Key'];
        const apiKey = String(userKeyHeader || process.env.GEMINI_API_KEY || '').trim();
        if (!apiKey || !/^AIza[0-9A-Za-z\-_]{20,100}$/.test(apiKey)) {
            return res.status(400).json({
                ok: false,
                code: 'API_KEY_INVALID',
                error: 'Chave Gemini ausente ou inválida.'
            });
        }

        const { mediaBase64, mimeType, textNote, categories } = req.body || {};
        const check = validateMediaPayload({ mediaBase64, mimeType, textNote });
        if (!check.ok) {
            return res.status(check.status).json({ ok: false, error: check.error });
        }

        const result = await parseExpenseWithGemini({ apiKey, mediaBase64, mimeType, textNote, categories });
        return res.status(200).json({ ok: true, expense: result.expense, model: result.model });
    } catch (err) {
        return res.status(err.statusCode || 500).json({
            ok: false,
            error: err?.message || 'Erro ao analisar gasto.'
        });
    }
}

module.exports = handler;
module.exports.MAX_MEDIA_BYTES = MAX_MEDIA_BYTES;
module.exports.checkUserRateLimit = checkUserRateLimit;
module.exports.validateMediaPayload = validateMediaPayload;
module.exports.validateParsedExpenseJson = validateParsedExpenseJson;
module.exports.parseExpenseWithGemini = parseExpenseWithGemini;
module.exports._resetRateLimitForTests = () => _rateLimitStore.clear();
