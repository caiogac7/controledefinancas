const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const invoice = require('../api/invoice-calculator.js');
const gemini = require('../api/gemini.js');
const excluirConta = require('../api/excluir-conta.js');
const pluggyWebhook = require('../api/pluggy-webhook.js');

function createMockRes() {
    return {
        statusCode: 200,
        headers: {},
        body: null,
        setHeader(k, v) { this.headers[k] = v; },
        status(c) { this.statusCode = c; return this; },
        json(obj) { this.body = obj; return this; },
        send(txt) { this.sentText = txt; return this; },
        end() { return this; }
    };
}

// ---------- F4: fechamento 25 / vencimento 5 ----------
test('F4: compra em 20/01 com fechamento 25 e vencimento 5 vence em 05/02, nunca antes da compra', async () => {
    const cycle = invoice.calculateBillingCycleDates('2026-01', 25, 5);
    assert.equal(cycle.startDate, '2025-12-26');
    assert.equal(cycle.endDate, '2026-01-25');
    assert.equal(cycle.dueDate, '2026-02-05');

    const result = await invoice.calculateInvoiceDetails({
        accountId: 'acc_card_1',
        targetMonth: '2026-01',
        cardClosingDay: 25,
        cardDueDay: 5,
        today: '2026-01-21',
        memoryTransactions: [{
            id: 1, accountId: 'acc_card_1', isCreditCardTx: true,
            type: 'expense', desc: 'Compra', amount: 100, purchaseDate: '2026-01-20'
        }]
    });
    assert.equal(result.cycle.dueDate, '2026-02-05');
    assert.equal(result.metrics.totalAmount, 100);
    assert.equal(result.status, 'OPEN');
});

test('F4: defaults da API iguais aos do app (fechamento 2 / vencimento 7)', () => {
    assert.equal(invoice.DEFAULT_CLOSING_DAY, 2);
    assert.equal(invoice.DEFAULT_DUE_DAY, 7);
    const cycle = invoice.calculateBillingCycleDates('2026-12', undefined, undefined);
    assert.equal(cycle.closingDay, 2);
    assert.equal(cycle.dueDay, 7);
    assert.equal(cycle.dueDate, '2026-12-07');
});

// ---------- F5: fechamento 31 em fevereiro ----------
test('F5: fechamento 31 não sobrepõe ciclos de fevereiro e março', async () => {
    const feb = invoice.calculateBillingCycleDates('2026-02', 31, 10);
    assert.equal(feb.startDate, '2026-02-01');
    assert.equal(feb.endDate, '2026-02-28');
    const mar = invoice.calculateBillingCycleDates('2026-03', 31, 10);
    assert.equal(mar.startDate, '2026-03-01');
    assert.equal(mar.endDate, '2026-03-31');

    const txs = [{
        id: 1, accountId: 'acc_card_1', isCreditCardTx: true,
        type: 'expense', desc: 'Compra 28/02', amount: 50, purchaseDate: '2026-02-28'
    }];
    const febResult = await invoice.calculateInvoiceDetails({
        accountId: 'acc_card_1', targetMonth: '2026-02',
        cardClosingDay: 31, cardDueDay: 10, today: '2026-02-28', memoryTransactions: txs
    });
    const marResult = await invoice.calculateInvoiceDetails({
        accountId: 'acc_card_1', targetMonth: '2026-03',
        cardClosingDay: 31, cardDueDay: 10, today: '2026-03-01', memoryTransactions: txs
    });
    assert.equal(febResult.metrics.totalAmount, 50);
    assert.equal(marResult.metrics.totalAmount, 0);
});

// ---------- F6: cartão, OVERDUE, saldo credor ----------
test('F6: só entram transações do cartão solicitado', async () => {
    const result = await invoice.calculateInvoiceDetails({
        accountId: 'acc_card_1',
        targetMonth: '2026-12',
        cardClosingDay: 3,
        cardDueDay: 7,
        today: '2026-12-01',
        memoryTransactions: [
            { id: 1, accountId: 'acc_card_1', isCreditCardTx: true, type: 'expense', desc: 'Do cartão certo', amount: 100, purchaseDate: '2026-11-15' },
            { id: 2, accountId: 'acc_card_2', isCreditCardTx: true, type: 'expense', desc: 'De outro cartão', amount: 999, purchaseDate: '2026-11-15' },
            { id: 3, isCreditCardTx: true, type: 'expense', desc: 'Sem identificador', amount: 888, purchaseDate: '2026-11-15' }
        ]
    });
    assert.equal(result.metrics.totalAmount, 100);
    assert.equal(result.breakdown.singleTransactionsCount, 1);
});

test('F6: fatura vencida não paga é OVERDUE, não PAID', async () => {
    const result = await invoice.calculateInvoiceDetails({
        accountId: 'acc_card_1',
        targetMonth: '2026-11',
        cardClosingDay: 3,
        cardDueDay: 7,
        today: '2026-12-16',
        memoryTransactions: [
            { id: 1, accountId: 'acc_card_1', isCreditCardTx: true, type: 'expense', desc: 'Compra', amount: 200, purchaseDate: '2026-10-20' }
        ]
    });
    assert.equal(result.cycle.dueDate, '2026-11-07');
    assert.equal(result.metrics.pendingBalance, 200);
    assert.equal(result.status, 'OVERDUE');
});

test('F6: estorno maior que as compras preserva saldo credor', async () => {
    const result = await invoice.calculateInvoiceDetails({
        accountId: 'acc_card_1',
        targetMonth: '2026-12',
        cardClosingDay: 3,
        cardDueDay: 7,
        today: '2026-12-01',
        memoryTransactions: [
            { id: 1, accountId: 'acc_card_1', isCreditCardTx: true, type: 'expense', desc: 'Compra', amount: 100, purchaseDate: '2026-11-15' },
            { id: 2, accountId: 'acc_card_1', isCreditCardTx: true, type: 'income', desc: 'Estorno', amount: 150, purchaseDate: '2026-11-20' }
        ]
    });
    assert.equal(result.metrics.grossCalculatedAmount, -50);
    assert.equal(result.metrics.creditBalance, 50);
    assert.equal(result.metrics.totalAmount, 0);
    assert.equal(result.metrics.pendingBalance, 0);
});

test('P2 invoice: targetMonth impossível e valor string ambíguo são rejeitados/ignorados', async () => {
    await assert.rejects(
        invoice.calculateInvoiceDetails({ accountId: 'acc_card_1', targetMonth: '2026-13', memoryTransactions: [] }),
        /targetMonth inválido/
    );
    assert.equal(invoice.parseAmountValue('1.234,56'), 1234.56);
    assert.ok(Number.isNaN(invoice.parseAmountValue('1.234')));
    assert.equal(invoice.isValidDateISO('2026-02-30'), false);
});

// ---------- S8: caps do proxy Gemini ----------
test('S8: sanitizeGenerationConfig aplica allowlist e faixas', () => {
    const clean = gemini.sanitizeGenerationConfig({
        temperature: 99,
        topP: 0.5,
        topK: 40,
        maxOutputTokens: 100000,
        responseMimeType: 'text/html',
        candidateCount: 8,
        seed: 42,
        stopSequences: ['fim', 'x'.repeat(200)]
    }, { temperature: 0.2, maxOutputTokens: 8192 });
    assert.equal(clean.temperature, 0.2); // fora de faixa: mantém default
    assert.equal(clean.topP, 0.5);
    assert.equal(clean.topK, 40);
    assert.equal(clean.maxOutputTokens, 8192);
    assert.equal(clean.responseMimeType, undefined);
    assert.equal(clean.candidateCount, undefined);
    assert.equal(clean.seed, undefined);
    assert.deepEqual(clean.stopSequences, ['fim']);
});

test('S8: sanitizeContents limita itens/partes e rejeita parte desconhecida', () => {
    assert.equal(gemini.sanitizeContents([{ role: 'user', parts: [{ text: 'oi' }] }]).ok, true);
    assert.equal(gemini.sanitizeContents([{ role: 'system', parts: [{ text: 'oi' }] }]).ok, false);
    assert.equal(gemini.sanitizeContents([{ role: 'user', parts: [{ fileData: { fileUri: 'https://evil.example/x' } }] }]).ok, false);
    assert.equal(gemini.sanitizeContents(Array.from({ length: 51 }, () => ({ role: 'user', parts: [{ text: 'x' }] }))).ok, false);
    assert.equal(gemini.sanitizeContents([{ role: 'user', parts: [{ text: 'x'.repeat(50001) }] }]).ok, false);
});

// ---------- S6: HMAC cru no webhook Pluggy ----------
test('S6: pluggy-webhook aceita HMAC sobre bytes crus com espaços/unicode', async () => {
    const secret = 'pluggy-webhook-secret-teste';
    const prevEnv = { ...process.env };
    process.env.PLUGGY_WEBHOOK_SECRET = secret;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
        const raw = '{  "event" : "item/updated", "itemId" : "item-1234567890", "nota": "conexão 🏦" }';
        const sig = crypto.createHmac('sha256', secret).update(Buffer.from(raw, 'utf8')).digest('hex');
        const res = createMockRes();
        await pluggyWebhook({
            method: 'POST',
            headers: { 'x-pluggy-signature': sig },
            rawBody: raw
        }, res);
        // Passou da autenticação; para na config ausente do Supabase (500),
        // não em 401.
        assert.equal(res.statusCode, 500);
        assert.ok(res.body.requestId);

        const resBad = createMockRes();
        await pluggyWebhook({
            method: 'POST',
            headers: { 'x-pluggy-signature': 'deadbeef' },
            rawBody: raw
        }, resBad);
        assert.equal(resBad.statusCode, 401);
    } finally {
        process.env = prevEnv;
    }
});

// ---------- S11: excluir-conta valida env e reauth antes de apagar ----------
test('S11: sem SUPABASE_SERVICE_ROLE_KEY nada é apagado', async () => {
    const prevEnv = { ...process.env };
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const origFetch = global.fetch;
    let fetchCalls = 0;
    global.fetch = async () => { fetchCalls++; throw new Error('não deveria chamar'); };
    try {
        const res = createMockRes();
        await excluirConta({
            method: 'POST',
            headers: { origin: 'https://controledefinancas.vercel.app', authorization: 'Bearer token-qualquer' },
            body: {}
        }, res);
        assert.equal(res.statusCode, 500);
        assert.equal(fetchCalls, 0);
        assert.ok(res.body.requestId);
    } finally {
        global.fetch = origFetch;
        process.env = prevEnv;
    }
});

test('S11: sem reautenticação recente nenhum DELETE é feito', async () => {
    const prevEnv = { ...process.env };
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-key';
    delete process.env.PLUGGY_CLIENT_ID;
    delete process.env.PLUGGY_CLIENT_SECRET;
    excluirConta._resetRateLimitForTests();
    const origFetch = global.fetch;
    let deletes = 0;
    global.fetch = async (url, opts = {}) => {
        const u = String(url);
        if (u.includes('/auth/v1/user')) {
            return {
                ok: true, status: 200,
                json: async () => ({
                    id: '00000000-0000-0000-0000-000000000099',
                    email: 'a@b.com',
                    last_sign_in_at: '2026-01-01T00:00:00Z'
                }),
                text: async () => ''
            };
        }
        if (opts.method === 'DELETE') deletes++;
        return { ok: true, status: 204, json: async () => [], text: async () => '' };
    };
    try {
        const res = createMockRes();
        await excluirConta({
            method: 'POST',
            headers: { origin: 'https://controledefinancas.vercel.app', authorization: 'Bearer token-sem-iat' },
            body: {}
        }, res);
        assert.equal(res.statusCode, 403);
        assert.equal(res.body.code, 'REAUTH_REQUIRED');
        assert.equal(deletes, 0);
    } finally {
        global.fetch = origFetch;
        process.env = prevEnv;
        excluirConta._resetRateLimitForTests();
    }
});

test('S11: hasFreshReauth aceita login recente e rejeita antigo/ausente', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    assert.equal(excluirConta.hasFreshReauth({
        user: { last_sign_in_at: new Date((nowSec - 60) * 1000).toISOString() },
        jwt: 'x.y.z', nowSec
    }), true);
    assert.equal(excluirConta.hasFreshReauth({
        user: { last_sign_in_at: new Date((nowSec - 3600) * 1000).toISOString() },
        jwt: 'x.y.z', nowSec
    }), false);
    assert.equal(excluirConta.hasFreshReauth({ user: {}, jwt: 'sem-pontos', nowSec }), false);
    // Lista de tabelas cobre as do schema (incl. widgets e auditoria).
    const tables = excluirConta.USER_TABLES_IN_DELETE_ORDER.map(t => t.table);
    for (const expected of ['transactions', 'bank_statements', 'credit_bills', 'banks',
        'user_dashboard_widgets', 'system_audit_items', 'system_audit_logs',
        'whatsapp_messages', 'account_links', 'profiles']) {
        assert.ok(tables.includes(expected), `falta ${expected}`);
    }
    assert.equal(tables[tables.length - 1], 'profiles');
});
