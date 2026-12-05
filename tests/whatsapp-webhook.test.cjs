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
