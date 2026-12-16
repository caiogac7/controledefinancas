const test = require('node:test');
const assert = require('node:assert/strict');
const parseExpense = require('../api/parse-expense.js');

test('parse-expense bloqueia CORS proibido, método inválido e requisição sem token JWT', async () => {
    const res403 = createMockRes();
    await parseExpense({ method: 'POST', headers: { origin: 'https://evil.com', host: 'controledefinancas.vercel.app' }, body: {} }, res403);
    assert.equal(res403.statusCode, 403);

    const res405 = createMockRes();
    await parseExpense({ method: 'GET', headers: { origin: 'https://controledefinancas.vercel.app', host: 'controledefinancas.vercel.app' } }, res405);
    assert.equal(res405.statusCode, 405);

    const res401 = createMockRes();
    await parseExpense({ method: 'POST', headers: { origin: 'https://controledefinancas.vercel.app', host: 'controledefinancas.vercel.app' }, body: { textNote: 'cafe 10' } }, res401);
    assert.equal(res401.statusCode, 401);
});

test('validateMediaPayload valida tamanho máximo de 4MB e tipos de arquivo permitidos', () => {
    const okImg = parseExpense.validateMediaPayload({
        mediaBase64: Buffer.from('fake-jpeg-bytes').toString('base64'),
        mimeType: 'image/jpeg'
    });
    assert.equal(okImg.ok, true);
    assert.equal(okImg.mode, 'image');

    const badMime = parseExpense.validateMediaPayload({
        mediaBase64: Buffer.from('exe').toString('base64'),
        mimeType: 'application/x-msdownload'
    });
    assert.equal(badMime.ok, false);
    assert.equal(badMime.status, 400);

    const tooBig = parseExpense.validateMediaPayload({
        mediaBase64: 'A'.repeat(6 * 1024 * 1024),
        mimeType: 'image/png'
    });
    assert.equal(tooBig.ok, false);
    assert.equal(tooBig.status, 413);
});

test('validateParsedExpenseJson valida e normaliza saída JSON estrita da IA', () => {
    const valid = parseExpense.validateParsedExpenseJson(
        '```json\n{"valor":"48,90","descricao":"Almoço Executivo","categoria":"alimentação","data":"2026-12-05"}\n```'
    );
    assert.deepEqual(valid, {
        valor: 48.9,
        descricao: 'Almoço Executivo',
        categoria: 'Alimentação',
        data: '2026-12-05'
    });

    assert.throws(() => parseExpense.validateParsedExpenseJson('texto sem json'), /JSON válido/);
    assert.throws(() => parseExpense.validateParsedExpenseJson({ valor: -10, descricao: 'x', categoria: 'Outros', data: '2026-12-05' }), /Valor extraído inválido/);
});

test('checkUserRateLimit aplica limite por usuário e janela de 1 minuto', () => {
    parseExpense._resetRateLimitForTests();
    for (let i = 0; i < 15; i++) {
        assert.equal(parseExpense.checkUserRateLimit('user-abc', 100000).allowed, true);
    }
    const blocked = parseExpense.checkUserRateLimit('user-abc', 100500);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1);
    assert.equal(parseExpense.checkUserRateLimit('user-other', 100500).allowed, true);
    parseExpense._resetRateLimitForTests();
});

function createMockRes() {
    return {
        statusCode: 200,
        headers: {},
        body: null,
        setHeader(k, v) { this.headers[k] = v; },
        status(c) { this.statusCode = c; return this; },
        json(obj) { this.body = obj; return this; },
        end() { return this; }
    };
}

test('validateParsedExpenseJson rejeita data impossível e valor ambíguo "1.234" (P2)', () => {
    assert.throws(
        () => parseExpense.validateParsedExpenseJson({ valor: 10, descricao: 'x', categoria: 'Outros', data: '2026-02-30' }),
        /Data extraída inválida/
    );
    assert.throws(
        () => parseExpense.validateParsedExpenseJson({ valor: '1.234', descricao: 'x', categoria: 'Outros', data: '2026-12-05' }),
        /Valor extraído inválido/
    );
    assert.equal(parseExpense.parseValorValue('1.234,56'), 1234.56);
    assert.equal(parseExpense.parseValorValue('48.90'), 48.9);
    assert.equal(parseExpense.parseValorValue('R$ 1.234,56'), 1234.56);
    assert.ok(Number.isNaN(parseExpense.parseValorValue('1.234')));
});

test('resolveGeminiApiKey não usa a chave do servidor sem opt-in explícito (S8)', () => {
    const serverKey = 'AIza' + 's'.repeat(30);
    // Sem opt-in: nenhuma chave (antes caía na do servidor).
    assert.equal(parseExpense.resolveGeminiApiKey({
        userKeyHeader: '', userId: 'user-1',
        env: { GEMINI_API_KEY: serverKey }
    }).apiKey, '');
    // Com opt-in e sem dono definido: usa a do servidor.
    assert.equal(parseExpense.resolveGeminiApiKey({
        userKeyHeader: '', userId: 'user-1',
        env: { GEMINI_API_KEY: serverKey, ALLOW_SERVER_GEMINI_KEY: 'true' }
    }).source, 'server');
    // Com dono definido: só o dono usa.
    assert.equal(parseExpense.resolveGeminiApiKey({
        userKeyHeader: '', userId: 'outro',
        env: { GEMINI_API_KEY: serverKey, ALLOW_SERVER_GEMINI_KEY: 'true', GEMINI_SERVER_KEY_OWNER_ID: 'dono' }
    }).apiKey, '');
    // Chave do usuário sempre vence.
    const userKey = 'AIza' + 'u'.repeat(30);
    assert.equal(parseExpense.resolveGeminiApiKey({
        userKeyHeader: userKey, userId: 'user-1',
        env: { GEMINI_API_KEY: serverKey, ALLOW_SERVER_GEMINI_KEY: 'true' }
    }).apiKey, userKey);
});
