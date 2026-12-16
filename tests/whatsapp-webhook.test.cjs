const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const whatsapp = require('../api/whatsapp-webhook.js');

function createMockRes() {
    return {
        statusCode: 200,
        headers: {},
        body: null,
        sentText: null,
        setHeader(k, v) { this.headers[k] = v; },
        status(c) { this.statusCode = c; return this; },
        json(obj) { this.body = obj; return this; },
        send(txt) { this.sentText = txt; return this; },
        end() { return this; }
    };
}

test('GET whatsapp-webhook valida hub.verify_token e devolve hub.challenge', async () => {
    const prev = process.env.WHATSAPP_VERIFY_TOKEN;
    process.env.WHATSAPP_VERIFY_TOKEN = 'meu-token-meta-123';
    try {
        const resOk = createMockRes();
        await whatsapp({
            method: 'GET',
            query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'meu-token-meta-123', 'hub.challenge': '998877' }
        }, resOk);
        assert.equal(resOk.statusCode, 200);
        assert.equal(resOk.sentText, '998877');

        const resBad = createMockRes();
        await whatsapp({
            method: 'GET',
            query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'token-errado', 'hub.challenge': '998877' }
        }, resBad);
        assert.equal(resBad.statusCode, 403);
    } finally {
        if (prev === undefined) delete process.env.WHATSAPP_VERIFY_TOKEN;
        else process.env.WHATSAPP_VERIFY_TOKEN = prev;
    }
});

test('POST whatsapp-webhook valida X-Hub-Signature-256 com HMAC SHA-256 (fail-closed)', async () => {
    const secret = 'meta-app-secret-teste';
    const bodyObj = { entry: [] };
    const raw = JSON.stringify(bodyObj);
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');

    assert.equal(whatsapp.verifyMetaWebhookSignature(raw, sig, secret).ok, true);
    assert.equal(whatsapp.verifyMetaWebhookSignature(raw, 'sha256=deadbeef', secret).ok, false);
    assert.equal(whatsapp.verifyMetaWebhookSignature(raw, sig, '').status, 500);

    const prevSecret = process.env.WHATSAPP_APP_SECRET;
    process.env.WHATSAPP_APP_SECRET = secret;
    try {
        const res401 = createMockRes();
        await whatsapp({ method: 'POST', headers: { 'x-hub-signature-256': 'sha256=invalido' }, body: bodyObj }, res401);
        assert.equal(res401.statusCode, 401);

        const res200 = createMockRes();
        await whatsapp({ method: 'POST', headers: { 'x-hub-signature-256': sig }, rawBody: raw, body: bodyObj }, res200);
        assert.equal(res200.statusCode, 200);
        assert.equal(res200.body.ok, true);
    } finally {
        if (prevSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
        else process.env.WHATSAPP_APP_SECRET = prevSecret;
    }
});

test('Allowlist WhatsApp aceita somente número autorizado e formata resposta curta', () => {
    assert.equal(whatsapp.isSenderAllowed('+55 (11) 99999-8888', '5511999998888'), true);
    assert.equal(whatsapp.isSenderAllowed('5511000001111', '5511999998888'), false);
    assert.equal(whatsapp.isSenderAllowed('5511999998888', ''), false);

    const msg = whatsapp.formatShortWhatsappReply({
        valor: 35.5,
        descricao: 'Padaria',
        categoria: 'Alimentação',
        data: '2026-12-05'
    });
    assert.ok(msg.includes('Padaria'));
    assert.ok(msg.includes('Alimentação'));
    assert.ok(msg.includes('2026-12-05'));
});

test('HMAC WhatsApp valida bytes crus com espaços e unicode (S6)', async () => {
    const secret = 'meta-app-secret-teste';
    // Espaços extras e unicode: JSON.stringify do objeto parseado difere
    // dos bytes crus; só a assinatura sobre o cru pode passar.
    const raw = '{  "entry" : [ { "changes" : [ { "value" : { "messages" : [] } } ] } ], "nota": "Alimentação 🍔" }';
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(Buffer.from(raw, 'utf8')).digest('hex');
    assert.equal(whatsapp.verifyMetaWebhookSignature(Buffer.from(raw, 'utf8'), sig, secret).ok, true);
    const reserialized = JSON.stringify(JSON.parse(raw));
    assert.notEqual(reserialized, raw);
    assert.equal(whatsapp.verifyMetaWebhookSignature(reserialized, sig, secret).ok, false);

    const prevSecret = process.env.WHATSAPP_APP_SECRET;
    process.env.WHATSAPP_APP_SECRET = secret;
    try {
        // Corpo via stream (bodyParser desligado em produção).
        const req = {
            method: 'POST',
            headers: { 'x-hub-signature-256': sig },
            on() {},
            async *[Symbol.asyncIterator]() { yield Buffer.from(raw, 'utf8'); }
        };
        const res = createMockRes();
        await whatsapp(req, res);
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.ok, true);
    } finally {
        if (prevSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
        else process.env.WHATSAPP_APP_SECRET = prevSecret;
    }
});

test('Retry da Meta com mesmo wamid não duplica lançamento nem gasta IA de novo (S7)', async () => {
    const secret = 'meta-app-secret-teste';
    const payload = {
        entry: [{ changes: [{ value: { messages: [{
            id: 'wamid.TESTE123',
            from: '5511999998888',
            type: 'text',
            text: { body: 'padaria 25 reais' }
        }] } }] }]
    };
    const raw = JSON.stringify(payload);
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');

    const prevEnv = { ...process.env };
    process.env.WHATSAPP_APP_SECRET = secret;
    process.env.WHATSAPP_ALLOWED_NUMBER = '5511999998888';
    process.env.GEMINI_API_KEY = 'AIza' + 'x'.repeat(30);
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-key';
    process.env.WHATSAPP_DEFAULT_USER_ID = '00000000-0000-0000-0000-000000000001';
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    whatsapp._resetRateLimitForTests();

    const origFetch = global.fetch;
    let claimPosts = 0;
    let geminiCalls = 0;
    let transactionPosts = 0;
    global.fetch = async (url, opts = {}) => {
        const u = String(url);
        if (u.includes('/rest/v1/whatsapp_messages') && opts.method === 'POST') {
            claimPosts++;
            return claimPosts === 1
                ? { ok: true, status: 201, text: async () => '', json: async () => [] }
                : { ok: false, status: 409, text: async () => 'duplicate', json: async () => ({}) };
        }
        if (u.includes('/rest/v1/whatsapp_messages') && (!opts.method || opts.method === 'GET')) {
            return { ok: true, status: 200, json: async () => [{ status: 'processed', created_at: new Date().toISOString() }], text: async () => '' };
        }
        if (u.includes('/rest/v1/whatsapp_messages') && opts.method === 'PATCH') {
            return { ok: true, status: 204, json: async () => [], text: async () => '' };
        }
        if (u.includes('generativelanguage.googleapis.com')) {
            geminiCalls++;
            return {
                ok: true, status: 200,
                json: async () => ({ candidates: [{ content: { parts: [{ text: '{"valor":25,"descricao":"Padaria","categoria":"Alimentação","data":"2026-12-15"}' }] } }] }),
                text: async () => ''
            };
        }
        if (u.includes('/rest/v1/transactions')) {
            transactionPosts++;
            const row = JSON.parse(opts.body);
            assert.equal(row.id, whatsapp.deterministicTransactionId('wamid.TESTE123'));
            return { ok: true, status: 201, json: async () => [row], text: async () => '' };
        }
        throw new Error('fetch inesperado: ' + u);
    };

    try {
        const res1 = createMockRes();
        await whatsapp({ method: 'POST', headers: { 'x-hub-signature-256': sig }, rawBody: raw }, res1);
        assert.equal(res1.statusCode, 200);
        assert.equal(res1.body.processed, 1);

        const res2 = createMockRes();
        await whatsapp({ method: 'POST', headers: { 'x-hub-signature-256': sig }, rawBody: raw }, res2);
        assert.equal(res2.statusCode, 200);
        assert.equal(res2.body.processed, 0);
        assert.equal(res2.body.duplicates, 1);

        assert.equal(geminiCalls, 1);
        assert.equal(transactionPosts, 1);
    } finally {
        global.fetch = origFetch;
        process.env = prevEnv;
        whatsapp._resetRateLimitForTests();
    }
});

test('extractIncomingMessages preserva o wamid e limita o lote', () => {
    const msgs = whatsapp.extractIncomingMessages({
        entry: [{ changes: [{ value: { messages: [
            { id: 'wamid.ABC', from: '5511', type: 'text', text: { body: 'oi' } }
        ] } }] }]
    });
    assert.equal(msgs[0].id, 'wamid.ABC');
    assert.equal(
        whatsapp.deterministicTransactionId('wamid.ABC'),
        whatsapp.deterministicTransactionId('wamid.ABC')
    );
    assert.notEqual(
        whatsapp.deterministicTransactionId('wamid.ABC'),
        whatsapp.deterministicTransactionId('wamid.XYZ')
    );
});
