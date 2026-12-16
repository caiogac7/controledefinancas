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

test('CORS S9: allowlist fixa + env; localhost só fora de produção; Host não deriva origem', () => {
    const prev = {
        NODE_ENV: process.env.NODE_ENV,
        VERCEL_ENV: process.env.VERCEL_ENV,
        ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
        VERCEL_URL: process.env.VERCEL_URL
    };
    const restore = () => {
        for (const [k, v] of Object.entries(prev)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    };
    try {
        // Produção: domínio oficial ok; localhost e origem derivada do
        // Host/X-Forwarded-Host (controlados pelo cliente) negados.
        process.env.VERCEL_ENV = 'production';
        delete process.env.ALLOWED_ORIGINS;
        delete process.env.VERCEL_URL;
        for (const [origin, expected] of [
            ['https://controledefinancas.vercel.app', true],
            ['https://controledefinancas-alpha.vercel.app', true],
            ['http://localhost:3000', false],
            ['http://127.0.0.1:3000', false],
            ['https://preview-abc123.vercel.app', false]
        ]) {
            const req = { headers: { origin, 'x-forwarded-host': 'preview-abc123.vercel.app', 'x-forwarded-proto': 'https' } };
            const res = createMockRes();
            assert.equal(applySecureCors(req, res).allowed, expected, origin);
        }

        // Origem extra só via ALLOWED_ORIGINS (env do servidor).
        process.env.ALLOWED_ORIGINS = 'https://app.exemplo.com, https://outro.exemplo.com';
        const resEnv = createMockRes();
        assert.equal(applySecureCors({ headers: { origin: 'https://app.exemplo.com' } }, resEnv).allowed, true);
        assert.equal(resEnv.headers['Access-Control-Allow-Origin'], 'https://app.exemplo.com');

        // Host injetado pela plataforma (VERCEL_URL) é permitido.
        delete process.env.ALLOWED_ORIGINS;
        process.env.VERCEL_URL = 'preview-abc123.vercel.app';
        assert.equal(applySecureCors({ headers: { origin: 'https://preview-abc123.vercel.app' } }, createMockRes()).allowed, true);
        delete process.env.VERCEL_URL;

        // Fora de produção, localhost volta a ser permitido.
        delete process.env.VERCEL_ENV;
        process.env.NODE_ENV = 'development';
        assert.equal(applySecureCors({ headers: { origin: 'http://localhost:3000' } }, createMockRes()).allowed, true);
    } finally {
        restore();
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
