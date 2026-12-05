const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { applySecureCors, verifyWebhookAuth, timingSafeCompare } = require('../api/_security.js');

function createMockRes() {
    const headers = {};
    return {
        headers,
        setHeader(k, v) {
            headers[k] = v;
        }
    };
}

test('CORS bloqueia origem maliciosa e nunca emite Access-Control-Allow-Origin *', () => {
    const req = {
        headers: {
            origin: 'https://evil.example.com',
            host: 'controledefinancas.vercel.app'
        }
    };
    const res = createMockRes();
    const result = applySecureCors(req, res, { methods: 'POST,OPTIONS' });

    assert.equal(result.allowed, false);
    assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
    assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(res.headers['Vary'], 'Origin');
});

test('CORS permite domínio oficial, localhost e same-origin derivado do Host', () => {
    for (const origin of [
        'https://controledefinancas.vercel.app',
        'http://localhost:3000',
        'https://preview-abc123.vercel.app'
    ]) {
        const req = {
            headers: {
                origin,
                'x-forwarded-host': 'preview-abc123.vercel.app',
                'x-forwarded-proto': 'https'
            }
        };
        const res = createMockRes();
        const result = applySecureCors(req, res);

        assert.equal(result.allowed, true);
        assert.equal(res.headers['Access-Control-Allow-Origin'], origin);
        assert.equal(res.headers['Access-Control-Allow-Credentials'], 'true');
    }
});

test('verifyWebhookAuth falha fechado quando PLUGGY_WEBHOOK_SECRET não está configurado', () => {
    const req = { headers: { 'x-webhook-secret': 'qualquer' }, body: { itemId: '1234567890' } };
    const result = verifyWebhookAuth(req, '');
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'secret_not_configured');
});

test('verifyWebhookAuth rejeita segredo inválido e na URL (?secret=), aceitando apenas header, Bearer e HMAC-SHA256', () => {
    const secret = 'segredo_super_forte_teste_12345';

    const bad = verifyWebhookAuth({ headers: { 'x-webhook-secret': 'errado' }, body: {} }, secret);
    assert.equal(bad.ok, false);
    assert.equal(bad.reason, 'invalid_credentials');

    const byHeader = verifyWebhookAuth({ headers: { 'x-webhook-secret': secret }, body: {} }, secret);
    assert.equal(byHeader.ok, true);
    assert.equal(byHeader.method, 'header_secret');

    const byBearer = verifyWebhookAuth({ headers: { authorization: `Bearer ${secret}` }, body: {} }, secret);
    assert.equal(byBearer.ok, true);
    assert.equal(byBearer.method, 'bearer_secret');

    const byQuery = verifyWebhookAuth({ headers: {}, query: { secret }, body: {} }, secret);
    assert.equal(byQuery.ok, false);
    assert.equal(byQuery.reason, 'invalid_credentials');

    const body = { event: 'item/updated', itemId: 'abcdef123456' };
    const sig = crypto.createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');
    const byHmac = verifyWebhookAuth({ headers: { 'x-pluggy-signature': `sha256=${sig}` }, body }, secret);
    assert.equal(byHmac.ok, true);
    assert.equal(byHmac.method, 'hmac_sha256');
});

test('timingSafeCompare trata tamanhos diferentes e entradas inválidas com segurança', () => {
    assert.equal(timingSafeCompare('abc', 'abc'), true);
    assert.equal(timingSafeCompare('abc', 'abcd'), false);
    assert.equal(timingSafeCompare('', ''), false);
    assert.equal(timingSafeCompare(null, 'abc'), false);
});
