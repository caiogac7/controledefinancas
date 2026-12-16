const test = require('node:test');
const assert = require('node:assert/strict');
const dailySummary = require('../api/daily-summary.js');

test('verifyCronSecret falha fechado sem CRON_SECRET e rejeita token inválido', () => {
    const missing = dailySummary.verifyCronSecret({ headers: {} }, '');
    assert.equal(missing.ok, false);
    assert.equal(missing.status, 500);

    const invalid = dailySummary.verifyCronSecret({ headers: { authorization: 'Bearer wrong' } }, 'secret-xyz');
    assert.equal(invalid.ok, false);
    assert.equal(invalid.status, 401);

    const validBearer = dailySummary.verifyCronSecret({ headers: { authorization: 'Bearer secret-xyz' } }, 'secret-xyz');
    assert.equal(validBearer.ok, true);

    const validHeader = dailySummary.verifyCronSecret({ headers: { 'x-cron-secret': 'secret-xyz' } }, 'secret-xyz');
    assert.equal(validHeader.ok, true);
});

test('computeDailySummaryForUser calcula contas hoje, amanhã (com virada de mês), % orçamentos e saldo previsto', () => {
    const res = dailySummary.computeDailySummaryForUser({
        userId: '00000000-0000-0000-0000-000000000001',
        referenceDate: '2026-12-31',
        banks: [{ id: 'bank_1', type: 'CHECKING', initialBalance: 1500, includeInTotal: true }],
        budgets: [
            { category_name: 'Moradia', monthly_limit: 1000, alert_threshold_pct: 80 }
        ],
        transactions: [
            { id: 1, month: '2026-12', day: 31, type: 'expense', desc: 'Internet', cat: 'Moradia', amount: 150, paid: false, bankId: 'bank_1' },
            { id: 2, month: '2026-12', day: 10, type: 'expense', desc: 'Condomínio', cat: 'Moradia', amount: 700, paid: true, bankId: 'bank_1' },
            { id: 3, month: '2027-01', day: 1, type: 'expense', desc: 'Streaming', cat: 'Assinaturas', amount: 50, paid: false, bankId: 'bank_1' },
            { id: 4, month: '2026-12', day: 31, type: 'income', desc: 'Reembolso', cat: 'Outros', amount: 200, paid: false, bankId: 'bank_1' }
        ]
    });

    assert.equal(res.summary_date, '2026-12-31');
    assert.equal(res.due_today_count, 1);
    assert.equal(res.due_today_total, 150);
    assert.equal(res.due_tomorrow_count, 1); // Dia 01/01 na virada de mês!
    assert.equal(res.due_tomorrow_total, 50);
    assert.equal(res.budgets_summary_json.length, 1);
    assert.equal(res.budgets_summary_json[0].pct, 85); // (700 + 150) / 1000
    assert.equal(res.budgets_summary_json[0].alertLevel, 'warning');
    assert.equal(res.projected_balance, 850); // 1500 - 700 - 150 + 200
});

test('computeDailySummaryForUser rejeita data de referência impossível (P2)', () => {
    assert.equal(dailySummary.isValidDateISO('2026-02-30'), false);
    assert.equal(dailySummary.isValidDateISO('2024-02-29'), true);
    const res = dailySummary.computeDailySummaryForUser({
        userId: 'u1', referenceDate: '2026-02-30', transactions: [], banks: [], budgets: []
    });
    assert.notEqual(res.summary_date, '2026-02-30');
    assert.equal(dailySummary.isValidDateISO(res.summary_date), true);
});

test('handler daily-summary pagina e devolve erro genérico com requestId (S12/N9)', async () => {
    const prevEnv = { ...process.env };
    process.env.CRON_SECRET = 'cron-segredo-teste';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-key';
    const origFetch = global.fetch;
    const seenUrls = [];
    global.fetch = async (url) => {
        const u = String(url);
        seenUrls.push(u);
        if (u.includes('/profiles')) {
            return { ok: true, status: 200, text: async () => JSON.stringify([{ id: 'user-1' }]) };
        }
        return { ok: true, status: 200, text: async () => '[]' };
    };
    const res = {
        statusCode: 200, headers: {}, body: null,
        setHeader(k, v) { this.headers[k] = v; },
        status(c) { this.statusCode = c; return this; },
        json(o) { this.body = o; return this; }
    };
    try {
        await dailySummary({ method: 'GET', headers: { authorization: 'Bearer cron-segredo-teste' } }, res);
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.processedUsers, 1);
        assert.ok(res.body.requestId);
        assert.ok(seenUrls.every(u => u.includes('order=id.asc') && u.includes('limit=1000') || u.includes('daily_summaries')));

        global.fetch = async () => ({ ok: false, status: 500, text: async () => 'detalhe interno do supabase' });
        const resErr = { ...res, statusCode: 200, body: null, headers: {} };
        await dailySummary({ method: 'GET', headers: { authorization: 'Bearer cron-segredo-teste' } }, resErr);
        assert.equal(resErr.statusCode, 502);
        assert.ok(!JSON.stringify(resErr.body).includes('detalhe interno'));
        assert.ok(resErr.body.requestId);
    } finally {
        global.fetch = origFetch;
        process.env = prevEnv;
    }
});
