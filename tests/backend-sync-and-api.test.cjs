const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    getPreviousMonthKey,
    getDaysInMonth,
    calculateBillingCycleDates,
    calculateInvoiceDetails
} = require('../api/invoice-calculator.js');

const {
    isCardBillPayment,
    isCardPaymentReceivedMirror,
    isVaultTransactionDesc,
    allocateTransactionToCardCycle,
    fillInstallmentGaps,
    doesBankPaymentBelongToCreditAccount,
    classifyPluggyTransaction,
    calculateHomologatedCardBills
} = require('../api/pluggy-sync.js');

const configHandler = require('../api/config.js');
const geminiHandler = require('../api/gemini.js');
const connectTokenHandler = require('../api/pluggy-connect-token.js');
const webhookHandler = require('../api/pluggy-webhook.js');

function createHttpMock() {
    const res = {
        statusCode: 200,
        headers: {},
        body: null,
        ended: false,
        setHeader(k, v) {
            this.headers[k] = v;
        },
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            this.ended = true;
            return this;
        },
        end() {
            this.ended = true;
            return this;
        }
    };
    return res;
}

// =========================================================================
// 1. TESTES DO CALCULADOR DE FATURAS (api/invoice-calculator.js)
// =========================================================================

test('invoice-calculator calcula mês anterior e dias do mês corretamente', () => {
    assert.equal(getPreviousMonthKey('2026-01'), '2025-12');
    assert.equal(getPreviousMonthKey('2026-12'), '2026-11');
    assert.equal(getDaysInMonth('2024-02'), 29);
    assert.equal(getDaysInMonth('2026-02'), 28);
});

test('calculateBillingCycleDates define corretamente início após fechamento e término no fechamento', () => {
    const cycle = calculateBillingCycleDates('2026-12', 3);
    assert.equal(cycle.startDate, '2026-11-04');
    assert.equal(cycle.endDate, '2026-12-03');
    assert.equal(cycle.closingDay, 3);
});

test('calculateInvoiceDetails filtra ciclo corretamente e quita fatura via pagamento detectado', async () => {
    const txs = [
        // Compra à vista dentro do ciclo (2026-11-04 a 2026-12-03) -> entra
        {
            id: 1,
            accountId: 'acc_card_1',
            isCreditCardTx: true,
            type: 'expense',
            desc: 'Supermercado Centro',
            amount: 250.00,
            purchaseDate: '2026-11-15'
        },
        // Compra à vista após fechamento (2026-12-05) -> NÃO entra na fatura de Dez
        {
            id: 2,
            accountId: 'acc_card_1',
            isCreditCardTx: true,
            type: 'expense',
            desc: 'Farmácia Ciclo Seguinte',
            amount: 99.00,
            purchaseDate: '2026-12-05'
        },
        // Parcela da competência 2026-12 -> entra
        {
            id: 3,
            accountId: 'acc_card_1',
            isCreditCardTx: true,
            type: 'expense',
            desc: 'Notebook 2/10',
            amount: 300.00,
            inst: '2/10',
            month: '2026-12',
            creditCardMetadata: { totalInstallments: 10, installmentNumber: 2, billForecastDate: '2026-12-07' }
        },
        // Pagamento da fatura registrado na conta corrente no mesmo mês -> quita total (550)
        {
            id: 4,
            accountId: 'acc_bank_1',
            accountType: 'BANK',
            isCreditCardTx: false,
            type: 'expense',
            desc: 'Pagamento de fatura cartão',
            amount: 550.00,
            month: '2026-12',
            date: '2026-12-07'
        }
    ];

    const result = await calculateInvoiceDetails({
        accountId: 'acc_card_1',
        targetMonth: '2026-12',
        cardClosingDay: 3,
        cardDueDay: 7,
        memoryTransactions: txs
    });

    assert.equal(result.metrics.grossCalculatedAmount, 550);
    assert.equal(result.metrics.totalPaymentsDetected, 550);
    assert.equal(result.metrics.pendingBalance, 0);
    assert.equal(result.metrics.isFullyPaid, true);
    assert.equal(result.status, 'PAID');
    assert.equal(result.breakdown.singleTransactionsCount, 1);
    assert.equal(result.breakdown.installmentTransactionsCount, 1);
});

// =========================================================================
// 2. TESTES DE CLASSIFICAÇÃO, CICLO E PARCELAS (api/pluggy-sync.js)
// =========================================================================

test('Classificadores de pagamento de fatura e cofrinho distinguem estornos e reservas reais', () => {
    assert.equal(isCardBillPayment('Pagamento de fatura cartão de crédito'), true);
    assert.equal(isCardBillPayment('Estorno de pagamento de fatura'), false);
    assert.equal(isCardPaymentReceivedMirror('Pagamento recebido'), true);
    assert.equal(isCardPaymentReceivedMirror('Cashback pagamento recebido'), false);
    assert.equal(isVaultTransactionDesc('Dinheiro reservado Cofrinho'), true);
    assert.equal(isVaultTransactionDesc('Compra Supermercado'), false);
    // Adiantamento de fatura MP pago de outra conta vem sem a palavra fatura.
    assert.equal(isCardBillPayment('Pix MERCADO PAGO INSTITUICAO DE PAGAMENTO LTDA'), true);
    assert.equal(isCardBillPayment('Pagamento de boleto MERCADO PAGO INSTITUICAO DE PAGAMENTO LTDA'), true);
    assert.equal(isCardBillPayment('Pix Fulano de Tal'), false);
    assert.equal(classifyPluggyTransaction({
        accountType: 'BANK', isCreditCardTx: false, type: 'expense',
        desc: 'Pix MERCADO PAGO INSTITUICAO DE PAGAMENTO LTDA'
    }).tx_group, 'BILL_PAYMENT');
});

test('adiantamentos de janeiro somam 1427 pela origem bancaria sem duplicar espelho', () => {
    const bankPay = (day, amount, desc) => ({
        accountType: 'BANK', isCreditCardTx: false, type: 'expense',
        desc, amount, month: '2026-12', rawMonth: '2026-12', day,
        purchase_date: `2026-12-${String(day).padStart(2, '0')}`
    });
    const mirror = (day, amount) => ({
        accountType: 'CREDIT', isCreditCardTx: true, type: 'income',
        desc: 'Pagamento recebido', amount, month: '2026-12', rawMonth: '2026-12', day,
        purchase_date: `2026-12-${String(day).padStart(2, '0')}`
    });
    const txs = [
        { accountType: 'CREDIT', isCreditCardTx: true, type: 'expense', tx_group: 'CARD_EXPENSE',
          desc: 'Compra janeiro', amount: 4011.06, month: '2027-01', rawMonth: '2027-01', day: 1,
          cycleMonth: '2027-01', settlementPhase: 'IN_CYCLE' },
        bankPay(17, 67, 'Pagamento de fatura Cartão de crédito'),
        bankPay(17, 420, 'Pix MERCADO PAGO INSTITUICAO DE PAGAMENTO LTDA'),
        bankPay(18, 500, 'Pagamento de fatura Cartão de crédito'),
        bankPay(23, 240, 'Pagamento de fatura Cartão de crédito'),
        bankPay(28, 200, 'Pix MERCADO PAGO INSTITUICAO DE PAGAMENTO LTDA'),
        mirror(17, 420), mirror(19, 500), mirror(23, 240)
    ].map(tx => tx.tx_group ? tx : { ...tx, tx_group: classifyPluggyTransaction(tx).tx_group,
        paymentSource: classifyPluggyTransaction(tx).paymentSource });
    const bills = calculateHomologatedCardBills(txs, [], { closingDay: 2, dueDay: 7 },
        { month: '2026-12', day: 28 });
    const jan = bills.get('2027-01');
    assert.equal(jan.advancePaymentsBeforeClosing, 1427);
    assert.equal(jan.paid_amount, 1427);
    assert.equal(jan.pending_amount, 2584.06);
});

test('allocateTransactionToCardCycle desloca compra feita após o fechamento para o próximo mês', () => {
    const cardConfig = { closingDay: 3, dueDay: 7 };

    const beforeClosing = allocateTransactionToCardCycle({
        id: 't1',
        accountType: 'CREDIT',
        tx_group: 'CARD_EXPENSE',
        type: 'expense',
        rawDate: '2026-11-02',
        rawMonth: '2026-11',
        day: 2,
        amount: 80
    }, cardConfig);
    assert.equal(beforeClosing.cycleMonth, '2026-11');

    const afterClosing = allocateTransactionToCardCycle({
        id: 't2',
        accountType: 'CREDIT',
        tx_group: 'CARD_EXPENSE',
        type: 'expense',
        rawDate: '2026-11-05',
        rawMonth: '2026-11',
        day: 5,
        amount: 120
    }, cardConfig);
    assert.equal(afterClosing.cycleMonth, '2026-12');
});

test('fillInstallmentGaps gera apenas parcelas futuras faltantes sem duplicar parcelas já existentes', () => {
    const txs = [
        {
            id: 'tx_1',
            accountType: 'CREDIT',
            tx_group: 'CARD_EXPENSE',
            type: 'expense',
            desc: 'Fone Bluetooth 1/3',
            amount: 100,
            inst: '1/3',
            rawDate: '2026-11-02',
            rawMonth: '2026-11',
            day: 2,
            cycleMonth: '2026-11',
            creditCardMetadata: { installmentNumber: 1, totalInstallments: 3 }
        }
    ];

    const expanded = fillInstallmentGaps(txs, { closingDay: 3, dueDay: 7 });
    const insts = expanded.map(x => `${x.inst}@${x.cycleMonth || x.month}`);
    assert.equal(expanded.length, 3);
    assert.deepEqual(insts, ['1/3@2026-11', '2/3@2026-12', '3/3@2027-01']);
});

test('fillInstallmentGaps nunca gera sintética retroativa nem em lacuna interior', () => {
    const base = {
        accountType: 'CREDIT', tx_group: 'CARD_EXPENSE', type: 'expense',
        accountId: 'acc_mp', bankId: 'bank_pluggy_d7900258', cardNumber: '0845',
        desc: 'MERCADOLIVRE*MERCADOLI (•••• 0845)', amount: 20,
        purchase_date: '2026-11-15', rawPurchaseDate: '2026-11-15'
    };
    const cfg = { closingDay: 2, dueDay: 7 };

    // Âncora futura de fevereiro gera só março; janeiro não é inventado.
    const februaryAnchor = {
        ...base, id: 'feb-real', inst: '2/3', month: '2027-02', cycleMonth: '2027-02',
        creditCardMetadata: { installmentNumber: 2, totalInstallments: 3, purchaseDate: '2026-11-15' }
    };
    const expanded = fillInstallmentGaps([februaryAnchor], cfg);
    assert.deepEqual(expanded.map(x => `${x.inst}@${x.cycleMonth}`), ['2/3@2027-02', '3/3@2027-03']);
    assert.equal(expanded.filter(x => x.isSyntheticGapFill).length, 1);

    // Reexecutar sobre a saída é idempotente: sintética não vira âncora.
    const signature = list => list.map(x => [x.id, x.inst, x.cycleMonth, x.amount, Boolean(x.isSyntheticGapFill)]);
    assert.deepEqual(signature(fillInstallmentGaps(expanded, cfg)), signature(expanded));

    // Lacuna interior 2/4 não é preenchida; só a previsão depois de 3/4.
    const interior = fillInstallmentGaps([
        { ...base, id: 'jan-real', inst: '1/4', month: '2027-01', cycleMonth: '2027-01',
          creditCardMetadata: { installmentNumber: 1, totalInstallments: 4, purchaseDate: '2026-11-15' } },
        { ...base, id: 'mar-real', inst: '3/4', month: '2027-03', cycleMonth: '2027-03',
          creditCardMetadata: { installmentNumber: 3, totalInstallments: 4, purchaseDate: '2026-11-15' } }
    ], cfg);
    assert.deepEqual(interior.map(x => `${x.inst}@${x.cycleMonth}`),
        ['1/4@2027-01', '3/4@2027-03', '4/4@2027-04']);
});

test('fillInstallmentGaps colapsa série partida por descrição truncada sem descartar real', () => {
    const base = {
        accountType: 'CREDIT', tx_group: 'CARD_EXPENSE', type: 'expense',
        accountId: 'acc_mp', bankId: 'bank_pluggy_d7900258', cardNumber: '0845',
        purchase_date: '2026-11-15', rawPurchaseDate: '2026-11-15'
    };
    const cfg = { closingDay: 2, dueDay: 7 };

    for (const truncatedAmount of [19.99, 19.98]) {
        const expanded = fillInstallmentGaps([
            { ...base, id: 'feb-truncated', desc: 'MERCADOLIVRE*MERC (•••• 0845)',
              amount: truncatedAmount, inst: '2/4', month: '2027-02', cycleMonth: '2027-02',
              creditCardMetadata: { installmentNumber: 2, totalInstallments: 4, purchaseDate: '2026-11-15' } },
            { ...base, id: 'mar-long', desc: 'MERCADOLIVRE*MERCADOLI (•••• 0845)',
              amount: 20, inst: '3/4', month: '2027-03', cycleMonth: '2027-03',
              creditCardMetadata: { installmentNumber: 3, totalInstallments: 4, purchaseDate: '2026-11-15' } }
        ], cfg);
        assert.deepEqual(expanded.filter(x => !x.isSyntheticGapFill).map(x => x.id),
            ['feb-truncated', 'mar-long']);
        assert.equal(expanded.some(x => x.isSyntheticGapFill && x.cycleMonth === '2027-03'), false);
        assert.equal(expanded.filter(x => x.isSyntheticGapFill && x.cycleMonth === '2027-04').length, 1);
    }

    // Compras gêmeas idênticas continuam duas, inclusive na previsão.
    const twin = {
        ...base, desc: 'MERCADOLIVRE*MERCADOLI (•••• 0845)', amount: 20,
        inst: '2/3', month: '2027-02', cycleMonth: '2027-02',
        creditCardMetadata: { installmentNumber: 2, totalInstallments: 3, purchaseDate: '2026-11-15' }
    };
    const twins = fillInstallmentGaps([{ ...twin, id: 'twin-a' }, { ...twin, id: 'twin-b' }], cfg);
    assert.deepEqual(twins.filter(x => !x.isSyntheticGapFill).map(x => x.id), ['twin-a', 'twin-b']);
    assert.equal(twins.filter(x => x.isSyntheticGapFill && x.cycleMonth === '2027-03').length, 2);
});

test('geradores backend e frontend só projetam depois da maior parcela real', () => {
    for (const rel of ['api/pluggy-sync.js', 'js/app.js']) {
        const source = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
        assert.ok(source.includes('for (let i = maxKnownReal + 1; i <= grp.tot; i++)'), rel);
        assert.equal(source.includes('for (let i = 1; i <= grp.tot; i++)'), false, rel);
    }
});

test('doesBankPaymentBelongToCreditAccount isola pagamento do Mercado Pago de cartão Itaú', () => {
    const creditItau = { id: 'itau_card_1', name: 'Itau Visa Platinum', number: '9876' };
    const creditMp = { id: 'mp_card_1', name: 'Mercado Pago', number: '4321' };
    const itemBankIds = new Set(['mp_bank_1']);

    const pagamentoMp = {
        accountId: 'mp_bank_1',
        desc: 'Pagamento de fatura Mercado Pago'
    };

    assert.equal(doesBankPaymentBelongToCreditAccount(pagamentoMp, creditMp, itemBankIds, []), true);
    assert.equal(doesBankPaymentBelongToCreditAccount(pagamentoMp, creditItau, new Set(), []), false);
});

// =========================================================================
// 3. TESTES DE ROTAS SERVERLESS HTTP (CORS, MÉTODOS, JWT, WEBHOOK)
// =========================================================================

test('Handlers HTTP bloqueiam origem não autorizada (CORS 403) e métodos indevidos (405)', async () => {
    for (const h of [configHandler, geminiHandler, connectTokenHandler]) {
        const resCors = createHttpMock();
        await h({ method: 'POST', headers: { origin: 'https://atacante.exemplo.com', host: 'controledefinancas.vercel.app' } }, resCors);
        assert.equal(resCors.statusCode, 403);
        assert.equal(resCors.headers['Access-Control-Allow-Origin'], undefined);
    }

    const resConfig = createHttpMock();
    configHandler({ method: 'GET', headers: { origin: 'https://controledefinancas.vercel.app', host: 'controledefinancas.vercel.app' } }, resConfig);
    assert.equal(resConfig.statusCode, 200);
    assert.equal(resConfig.headers['Access-Control-Allow-Origin'], 'https://controledefinancas.vercel.app');
    assert.ok(resConfig.body.supabaseUrl);
    assert.ok(resConfig.body.supabaseAnon);

    const resMethod = createHttpMock();
    await geminiHandler({ method: 'GET', headers: { origin: 'https://controledefinancas.vercel.app' } }, resMethod);
    assert.equal(resMethod.statusCode, 405);
});

test('Rotas protegidas (/api/gemini, /api/pluggy-connect-token e /api/pluggy-webhook) exigem credenciais válidas', async () => {
    const resGemini = createHttpMock();
    await geminiHandler({ method: 'POST', headers: { origin: 'https://controledefinancas.vercel.app' }, body: {} }, resGemini);
    assert.equal(resGemini.statusCode, 401);

    const resToken = createHttpMock();
    await connectTokenHandler({ method: 'POST', headers: { origin: 'https://controledefinancas.vercel.app' }, body: {} }, resToken);
    assert.equal(resToken.statusCode, 401);

    const prevSecret = process.env.PLUGGY_WEBHOOK_SECRET;
    try {
        delete process.env.PLUGGY_WEBHOOK_SECRET;
        const resHookNoCfg = createHttpMock();
        await webhookHandler({ method: 'POST', headers: {}, body: { itemId: '1234567890' } }, resHookNoCfg);
        assert.equal(resHookNoCfg.statusCode, 503);

        process.env.PLUGGY_WEBHOOK_SECRET = 'segredo_webhook_teste';
        const resHookBad = createHttpMock();
        await webhookHandler({ method: 'POST', headers: { 'x-webhook-secret': 'errado' }, body: { itemId: '1234567890' } }, resHookBad);
        assert.equal(resHookBad.statusCode, 401);
    } finally {
        if (prevSecret === undefined) delete process.env.PLUGGY_WEBHOOK_SECRET;
        else process.env.PLUGGY_WEBHOOK_SECRET = prevSecret;
    }
});

test('excluir-conta aborta com 500 e NÃO apaga auth.users se algum DELETE relacional falhar', async () => {
    const excluirConta = require('../api/excluir-conta.js');
    const origFetch = global.fetch;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-for-test';
    let authDeleted = false;

    global.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes('/auth/v1/user')) {
            return { ok: true, json: async () => ({ id: '00000000-0000-0000-0000-000000000099' }) };
        }
        if (u.includes('/auth/v1/admin/users/')) {
            authDeleted = true;
            return { ok: true, text: async () => '' };
        }
        if (opts?.method === 'DELETE' && u.includes('/rest/v1/transactions')) {
            return { ok: false, status: 500, text: async () => 'db error' };
        }
        return { ok: true, status: 204, json: async () => [], text: async () => '' };
    };

    try {
        const res = createHttpMock();
        await excluirConta({
            method: 'POST',
            headers: {
                origin: 'https://controledefinancas.vercel.app',
                authorization: 'Bearer user-jwt-valido'
            }
        }, res);
        assert.equal(res.statusCode, 500);
        assert.equal(authDeleted, false);
    } finally {
        global.fetch = origFetch;
        if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
        else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    }
});

test('pluggy-connect-token e pluggy-sync bloqueiam itemId sem dono ou de outro usuário (fail-closed 403)', async () => {
    const pluggySync = require('../api/pluggy-sync.js');
    const origFetch = global.fetch;
    const prevId = process.env.PLUGGY_CLIENT_ID;
    const prevSec = process.env.PLUGGY_CLIENT_SECRET;
    process.env.PLUGGY_CLIENT_ID = 'pluggy_id_test';
    process.env.PLUGGY_CLIENT_SECRET = 'pluggy_sec_test';

    global.fetch = async (url) => {
        const u = String(url);
        if (u.includes('/auth/v1/user')) {
            return { ok: true, json: async () => ({ id: 'user-owner-123', email: 'a@b.com' }) };
        }
        if (u.includes('api.pluggy.ai/auth')) {
            return { ok: true, json: async () => ({ apiKey: 'pluggy_key_test' }) };
        }
        if (u.includes('api.pluggy.ai/items/')) {
            return { ok: true, json: async () => ({ id: 'item-abcdef1234', clientUserId: null }) };
        }
        return { ok: false, status: 500, text: async () => 'unexpected' };
    };

    try {
        const resTok = createHttpMock();
        await connectTokenHandler({
            method: 'POST',
            headers: { origin: 'https://controledefinancas.vercel.app', authorization: 'Bearer jwt-valido' },
            body: { itemId: 'item-abcdef1234' }
        }, resTok);
        assert.equal(resTok.statusCode, 403);

        const resSync = createHttpMock();
        await pluggySync({
            method: 'POST',
            headers: { origin: 'https://controledefinancas.vercel.app', authorization: 'Bearer jwt-valido' },
            body: { itemId: 'item-abcdef1234' }
        }, resSync);
        assert.equal(resSync.statusCode, 403);
    } finally {
        global.fetch = origFetch;
        if (prevId === undefined) delete process.env.PLUGGY_CLIENT_ID;
        else process.env.PLUGGY_CLIENT_ID = prevId;
        if (prevSec === undefined) delete process.env.PLUGGY_CLIENT_SECRET;
        else process.env.PLUGGY_CLIENT_SECRET = prevSec;
    }
});

test('S2 verifyPluggyItemOwnership: posse server-side; item alheio declarado é negado (403)', async () => {
    const { verifyPluggyItemOwnership } = require('../api/_security.js');
    const origFetch = global.fetch;
    const prevServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevCutoff = process.env.PLUGGY_LEGACY_CLAIM_CUTOFF_ISO;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-for-test';
    process.env.PLUGGY_LEGACY_CLAIM_CUTOFF_ISO = '2026-12-16T00:00:00.000Z';

    // Estado server-side simulado: pluggy_items (só service_role) e
    // reivindicações legadas em banks (auto-declaradas).
    const registeredOwners = {
        'item-registrado-dono': 'user-owner-123',
        'item-registrado-alheio': 'outro-usuario-999'
    };
    const bankClaims = {
        // dono declarou antes do corte, reclamante único -> legado ok
        'item-legado-dono': [{ user_id: 'user-owner-123', created_at: '2026-11-01T00:00:00.000Z' }],
        // atacante declarou item alheio DEPOIS do corte -> negado
        'item-alheio-declarado-agora': [{ user_id: 'user-owner-123', created_at: '2026-12-20T00:00:00.000Z' }],
        // dois reclamantes -> ambíguo -> negado para ambos
        'item-ambiguo': [
            { user_id: 'user-owner-123', created_at: '2026-11-01T00:00:00.000Z' },
            { user_id: 'outro-usuario-999', created_at: '2026-11-02T00:00:00.000Z' }
        ],
        // registrado para outro, mas declarado pelo chamador -> negado
        'item-registrado-alheio': [{ user_id: 'user-owner-123', created_at: '2026-11-01T00:00:00.000Z' }]
    };
    const registeredWrites = [];

    global.fetch = async (url, opts = {}) => {
        const u = String(url);
        const itemMatch = u.match(/item_id=eq\.([^&]+)/) || u.match(/pluggy_item_id=eq\.([^&]+)/);
        const itemId = itemMatch ? decodeURIComponent(itemMatch[1]) : '';
        if (u.includes('/rest/v1/pluggy_items') && (!opts.method || opts.method === 'GET')) {
            const owner = registeredOwners[itemId];
            return { ok: true, status: 200, json: async () => (owner ? [{ user_id: owner }] : []) };
        }
        if (u.includes('/rest/v1/pluggy_items')) {
            registeredWrites.push({ method: opts.method, body: opts.body });
            return { ok: true, status: 201, json: async () => [] };
        }
        if (u.includes('/rest/v1/banks')) {
            return { ok: true, status: 200, json: async () => (bankClaims[itemId] || []) };
        }
        // profiles/settings_json não é mais fonte de posse: qualquer
        // consulta a ele aqui indicaria regressão ao comportamento antigo.
        throw new Error(`fetch inesperado no teste de posse: ${u.split('?')[0]}`);
    };

    const check = (itemId, clientUserId = null, userId = 'user-owner-123') =>
        verifyPluggyItemOwnership({
            itemData: { id: itemId, clientUserId },
            itemId,
            userId,
            authHeader: 'Bearer jwt-de-teste'
        });

    try {
        // clientUserId da Pluggy é autoritativo.
        assert.equal(await check('item-novo', 'user-owner-123'), true);
        assert.equal(await check('item-registrado-dono', 'outro-usuario-999'), false);

        // Registro server-side decide itens sem clientUserId.
        assert.equal(await check('item-registrado-dono'), true);
        assert.equal(await check('item-registrado-alheio'), false);

        // Compatibilidade legada degradada: único reclamante pré-corte.
        assert.equal(await check('item-legado-dono'), true);

        // Item alheio declarado agora / ambíguo / só em settings_json:
        // negado (os endpoints traduzem para 403).
        assert.equal(await check('item-alheio-declarado-agora'), false);
        assert.equal(await check('item-ambiguo'), false);
        assert.equal(await check('item-so-no-settings-json'), false);
        assert.equal(await check('item-desconhecido'), false);

        // Sem service key não há como consultar a posse: fail-closed.
        delete process.env.SUPABASE_SERVICE_ROLE_KEY;
        assert.equal(await check('item-legado-dono'), false);
        assert.equal(await check('item-registrado-dono'), false);
    } finally {
        global.fetch = origFetch;
        if (prevServiceKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
        else process.env.SUPABASE_SERVICE_ROLE_KEY = prevServiceKey;
        if (prevCutoff === undefined) delete process.env.PLUGGY_LEGACY_CLAIM_CUTOFF_ISO;
        else process.env.PLUGGY_LEGACY_CLAIM_CUTOFF_ISO = prevCutoff;
    }
});

test('CNPJ categorizer extrai CNPJ valido, mapeia CNAE corretamente e usa cache/BrasilAPI com segurança', async () => {
    const { extractCnpjFromPluggyTx, mapCnaeToCategory, resolveCategoriesByCnpj } = require('../api/_cnpj-categorizer.js');

    // CNPJ válido matematicamente (Receita Federal / Banco do Brasil: 00.000.000/0001-91)
    assert.equal(extractCnpjFromPluggyTx({ merchant: { cnpj: '00.000.000/0001-91' } }), '00000000000191');
    assert.equal(extractCnpjFromPluggyTx({ payment_data: { receiver: { documentNumber: { value: '12345678000199' } } } }), ''); // dígito inválido ignorado

    assert.equal(mapCnaeToCategory('4711302', 'Comércio varejista de mercadorias em geral, supermercados'), 'Alimentação');
    assert.equal(mapCnaeToCategory('4771701', 'Comércio varejista de produtos farmacêuticos'), 'Saúde');
    assert.equal(mapCnaeToCategory('4731800', 'Comércio varejista de combustíveis para veículos automotores'), 'Transporte');
    assert.equal(mapCnaeToCategory('4781400', 'Comércio varejista de artigos do vestuário'), 'Vestuário');
    // CNAE específico vence palavra enganosa no nome fantasia
    assert.equal(mapCnaeToCategory('4771701', 'Comércio varejista de produtos farmacêuticos', 'Mercado Alimentos'), 'Saúde');
    assert.equal(mapCnaeToCategory('4781400', 'Comércio varejista de artigos do vestuário', 'Alimentos da Moda'), 'Vestuário');
    // Posto em Transporte; açougue/lanche em Alimentação (CNAE e nome)
    assert.equal(mapCnaeToCategory('4732600', 'Comércio varejista de lubrificantes'), 'Transporte');
    assert.equal(mapCnaeToCategory('4722901', 'Comércio varejista de carnes - açougues'), 'Alimentação');
    assert.equal(mapCnaeToCategory('5611203', 'Lanchonetes, casas de chá, de sucos e similares'), 'Alimentação');
    assert.equal(mapCnaeToCategory('', '', 'VITORCARNES'), 'Alimentação');
    assert.equal(mapCnaeToCategory('', '', 'LuizLanches'), 'Alimentação');
    assert.equal(mapCnaeToCategory('', '', 'POSTO VALE PARAISO'), 'Transporte');

    // Descrição vence categoria genérica "Shopping" do Pluggy
    const { mapPluggyCategory } = require('../api/pluggy-sync.js');
    assert.equal(mapPluggyCategory('Shopping', 'POSTO VALE PARAISO', true), 'Transporte');
    assert.equal(mapPluggyCategory('Shopping', 'POSTO TREVO ERMITAGE', true), 'Transporte');
    assert.equal(mapPluggyCategory('Shopping', 'MP*VITORCARNES', true), 'Alimentação');
    assert.equal(mapPluggyCategory('Shopping', 'LuizLanches', true), 'Alimentação');
    assert.equal(mapPluggyCategory('Shopping', 'MERCADOLIVRE*WINNER', true), 'Compras');
    // Cobertura: descrição e categoria Pluggy mais amplas
    assert.equal(mapPluggyCategory('Shopping', 'RAIA DROGASIL SA', true), 'Saúde');
    assert.equal(mapPluggyCategory('Shopping', 'IFD*CAVANA BURGU', true), 'Alimentação');
    assert.equal(mapPluggyCategory('Shopping', 'MERCADO PAGO', true), 'Compras');
    assert.equal(mapPluggyCategory('Clothing', 'LOJA X', true), 'Vestuário');
    assert.equal(mapPluggyCategory('Entertainment', 'CINEMA X', true), 'Lazer');
    assert.equal(mapPluggyCategory('Pets', 'PET X', true), 'Pets');
    // CNPJ puro de 14 dígitos na descrição de Pix, validado pelos dígitos
    assert.equal(extractCnpjFromPluggyTx({ description: 'PIX 00000000000191 LOJA' }), '00000000000191');
    assert.equal(extractCnpjFromPluggyTx({ description: 'PEDIDO 12345678000199' }), '');
    assert.equal(extractCnpjFromPluggyTx({ payment_data: { receiver: { taxId: '00.000.000/0001-91' } } }), '00000000000191');
    // CNAE de divisões antes sem mapeamento
    assert.equal(mapCnaeToCategory('5510801', 'Hotéis'), 'Lazer');
    assert.equal(mapCnaeToCategory('4511101', 'Comércio de automóveis'), 'Transporte');
    assert.equal(mapCnaeToCategory('1011201', 'Frigorífico'), 'Alimentação');

    const origFetch = global.fetch;
    global.fetch = async (url) => {
        const u = String(url);
        if (u.includes('cnpj_category_cache') && !u.includes('on_conflict')) {
            return { ok: true, json: async () => [] };
        }
        if (u.includes('brasilapi.com.br/api/cnpj/v1/00000000000191')) {
            return {
                ok: true,
                json: async () => ({
                    cnpj: '00000000000191',
                    razao_social: 'DROGARIA TESTE LTDA',
                    nome_fantasia: 'DROGARIA TESTE',
                    cnae_fiscal: 4771701,
                    cnae_fiscal_descricao: 'Comércio varejista de produtos farmacêuticos'
                })
            };
        }
        return { ok: true, json: async () => ({}) };
    };

    try {
        const map = await resolveCategoriesByCnpj(['00.000.000/0001-91'], {
            supabaseUrl: 'https://example.supabase.co',
            serviceKey: 'service-key'
        });
        assert.equal(map.get('00000000000191'), 'Saúde');

        // maxExternalLookups=0 é respeitado (não vira o padrão)
        const noExternal = await resolveCategoriesByCnpj(['00000000000191'], {
            supabaseUrl: 'https://example.supabase.co',
            serviceKey: 'service-key',
            maxExternalLookups: 0
        });
        assert.equal(noExternal.size, 0);
    } finally {
        global.fetch = origFetch;
    }
});

test('POST /api/recategorize-cnpj exige auth (401) e atualiza extrato com CNPJ via lote', async () => {
    const recategorizeHandler = require('../api/recategorize-cnpj.js');
    const origFetch = global.fetch;

    const resUnauth = createHttpMock();
    await recategorizeHandler({
        method: 'POST',
        headers: { origin: 'https://controledefinancas.vercel.app' }
    }, resUnauth);
    assert.equal(resUnauth.statusCode, 401);

    let patchedPayload = null;
    global.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes('/auth/v1/user')) {
            return { ok: true, json: async () => ({ id: 'user-cnpj-1', email: 'u@x.com' }) };
        }
        if (u.includes('/rest/v1/bank_statements') && (!opts?.method || opts.method === 'GET')) {
            return {
                ok: true,
                json: async () => ([
                    {
                        id: 101,
                        description: 'LOJA TESTE',
                        pluggy_category: 'Compras',
                        merchant_data: { cnpj: '00.000.000/0001-91' }
                    }
                ])
            };
        }
        if (u.includes('cnpj_category_cache') && (!opts?.method || opts.method === 'GET')) {
            return { ok: true, json: async () => ([{ cnpj: '00000000000191', category: 'Saúde', mapping_version: 2, updated_at: new Date().toISOString() }]) };
        }
        if (u.includes('/rest/v1/bank_statements') && opts?.method === 'PATCH') {
            patchedPayload = JSON.parse(opts.body);
            return { ok: true, status: 204, text: async () => '' };
        }
        return { ok: true, json: async () => ({}) };
    };

    try {
        const resOk = createHttpMock();
        await recategorizeHandler({
            method: 'POST',
            headers: {
                origin: 'https://controledefinancas.vercel.app',
                authorization: 'Bearer jwt-valido'
            }
        }, resOk);
        assert.equal(resOk.statusCode, 200);
        assert.equal(resOk.body.ok, true);
        assert.equal(resOk.body.cnpjsFound, 1);
        assert.equal(resOk.body.updatedCount, 1);
        assert.deepEqual(patchedPayload, { pluggy_category: 'Saúde', category_source: 'cnpj' });
    } finally {
        global.fetch = origFetch;
    }
});

test('recategorização termina: irresolúvel tentado não conta como restante', async () => {
    const { resolveCategoriesByCnpjDetailed } = require('../api/_cnpj-categorizer.js');
    const recategorizeHandler = require('../api/recategorize-cnpj.js');
    const origFetch = global.fetch;
    let cacheWrites = 0;

    global.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes('/auth/v1/user')) {
            return { ok: true, json: async () => ({ id: 'user-cnpj-2', email: 'u@x.com' }) };
        }
        if (u.includes('/rest/v1/bank_statements') && (!opts?.method || opts.method === 'GET')) {
            return {
                ok: true,
                json: async () => ([
                    { id: 201, description: 'INTERMEDIARIO', pluggy_category: 'Compras', merchant_data: { cnpj: '00.000.000/0001-91' } }
                ])
            };
        }
        if (u.includes('cnpj_category_cache') && u.includes('on_conflict')) {
            cacheWrites += 1;
            return { ok: true, status: 201, json: async () => ([]) };
        }
        if (u.includes('cnpj_category_cache')) {
            // 'Outros' fresco no cache = já tentado, não é pendência
            return { ok: true, json: async () => ([{ cnpj: '00000000000191', category: 'Outros', mapping_version: 2, updated_at: new Date().toISOString() }]) };
        }
        return { ok: true, json: async () => ({}) };
    };

    try {
        const detailed = await resolveCategoriesByCnpjDetailed(['00000000000191'], {
            supabaseUrl: 'https://example.supabase.co',
            anonKey: 'anon-key',
            authHeader: 'Bearer user-jwt',
            maxExternalLookups: 50
        });
        assert.deepEqual(detailed.unresolvable, ['00000000000191']);
        assert.deepEqual(detailed.notAttempted, []);

        const res = createHttpMock();
        await recategorizeHandler({
            method: 'POST',
            headers: { origin: 'https://controledefinancas.vercel.app', authorization: 'Bearer test-token' }
        }, res);
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.cnpjsFound, 1);
        assert.equal(res.body.remainingUnresolved, 0);
        assert.equal(res.body.unresolvableCnpjs, 1);
        assert.equal(cacheWrites, 0); // nada novo para gravar: já estava tentado
    } finally {
        global.fetch = origFetch;
    }
});

test('S4 limite por clique gera restante real e cache só grava com service key', async () => {
    const { resolveCategoriesByCnpjDetailed } = require('../api/_cnpj-categorizer.js');
    const origFetch = global.fetch;
    let cacheWriteBody = null;

    // Três CNPJs válidos; provedor devolve CNAE genérico -> 'Outros'
    const cnpjs = ['00000000000191', '11222333000181', '34028316000103'];
    global.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes('cnpj_category_cache') && u.includes('on_conflict')) {
            cacheWriteBody = JSON.parse(opts.body);
            return { ok: true, status: 201, json: async () => ([]) };
        }
        if (u.includes('cnpj_category_cache')) {
            return { ok: true, json: async () => [] };
        }
        const match = u.match(/(\d{14})/);
        if (match) {
            return {
                ok: true,
                json: async () => ({
                    cnpj: match[1],
                    razao_social: 'INTERMEDIARIO PAGAMENTOS SA',
                    nome_fantasia: '',
                    cnae_fiscal: 6619302,
                    cnae_fiscal_descricao: 'Correspondentes de instituições financeiras'
                })
            };
        }
        return { ok: true, json: async () => ({}) };
    };

    try {
        // Sem service key: resolve em memória, mas NÃO grava o cache
        // global com JWT do usuário (era o envenenamento do S4).
        const detailed = await resolveCategoriesByCnpjDetailed(cnpjs, {
            supabaseUrl: 'https://example.supabase.co',
            anonKey: 'anon-key',
            authHeader: 'Bearer user-jwt',
            maxExternalLookups: 2
        });
        assert.equal(detailed.attempted.length, 2);
        assert.equal(detailed.unresolvable.length, 2);
        assert.equal(detailed.notAttempted.length, 1);
        assert.equal(cacheWriteBody, null);

        // Com service key: grava (inclusive 'Outros' tentado, com TTL).
        const detailedService = await resolveCategoriesByCnpjDetailed(cnpjs, {
            supabaseUrl: 'https://example.supabase.co',
            serviceKey: 'fake-service-role-for-test',
            anonKey: 'anon-key',
            authHeader: 'Bearer user-jwt',
            maxExternalLookups: 2
        });
        assert.equal(detailedService.attempted.length, 2);
        assert.ok(Array.isArray(cacheWriteBody));
        assert.equal(cacheWriteBody.length, 2);
        assert.equal(cacheWriteBody[0].category, 'Outros');
    } finally {
        global.fetch = origFetch;
    }
});

test('bruto de janeiro exclui parcela com forecast herdado de fatura antiga', () => {
    const txs = [
        { accountType: 'CREDIT', isCreditCardTx: true, type: 'expense', tx_group: 'CARD_EXPENSE',
          desc: 'Compra janeiro', amount: 4011.06, month: '2027-01', rawMonth: '2027-01', day: 1,
          cycleMonth: '2027-01', settlementPhase: 'IN_CYCLE',
          raw_data: { creditCardMetadata: { billForecastDate: '2027-01-02' } } },
        { accountType: 'CREDIT', isCreditCardTx: true, type: 'expense', tx_group: 'CARD_EXPENSE',
          desc: 'JIM.COM CAIO DE OLIVEIRA', amount: 43.09, month: '2027-01', rawMonth: '2027-01', day: 1,
          cycleMonth: '2027-01', settlementPhase: 'IN_CYCLE',
          raw_data: { creditCardMetadata: { billForecastDate: '2026-07-02', installmentNumber: 7, totalInstallments: 12 } } }
    ];
    const bills = calculateHomologatedCardBills(txs, [], { closingDay: 2, dueDay: 7 },
        { month: '2026-12', day: 28 });
    assert.equal(bills.get('2027-01').grossCardExpenses, 4011.06);
    assert.equal(bills.get('2027-01').total_amount, 4011.06);
});
