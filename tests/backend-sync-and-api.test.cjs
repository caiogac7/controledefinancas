const test = require('node:test');
const assert = require('node:assert/strict');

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
    doesBankPaymentBelongToCreditAccount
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
