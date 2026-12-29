'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const FinanCore = require('../js/finance-core.js');
const pluggySync = require('../api/pluggy-sync.js');

test('Saldo previsto por conta com saldo zero + entradas e saídas pendentes mantém coerência matemática', () => {
    const txs = [
        { id: 1, month: '2026-11', day: 5, type: 'income', amount: 3000, bankId: 'bank_mp', paid: false },
        { id: 2, month: '2026-11', day: 10, type: 'expense', amount: 1200, bankId: 'bank_mp', paid: false },
        { id: 3, month: '2026-11', day: 15, type: 'expense', amount: 300, bankId: 'bank_mp', paid: false }
    ];
    const metrics = FinanCore.computeBankAccountMonthSummary({
        transactions: txs,
        bankId: 'bank_mp',
        monthKey: '2026-11',
        pluggyLiveBalance: 0
    });

    assert.equal(metrics.currentBalance, 0);
    assert.equal(metrics.pendingIncomeMonth, 3000);
    assert.equal(metrics.pendingExpenseMonth, 1500);
    assert.equal(metrics.pendingNetMonth, 1500);
    assert.equal(metrics.projectedBalance, 1500);
});

test('Previsão operacional do mês soma saldo atual + receitas pendentes - despesas pendentes sem duplicar fatura paga parcialmente', () => {
    const operationalMonthTxs = [
        { id: 10, month: '2026-11', day: 5, type: 'income', amount: 4000, paid: true },
        { id: 11, month: '2026-11', day: 25, type: 'income', amount: 1000, paid: false },
        { id: 12, month: '2026-11', day: 10, type: 'expense', amount: 500, paid: false },
        {
            id: 'bill_mp_2026-11',
            month: '2026-11',
            day: 7,
            type: 'expense',
            amount: 2000,
            total_amount: 2000,
            paid_amount: 1200,
            pending_amount: 800,
            isConsolidatedBill: true,
            paid: false
        }
    ];

    const summary = FinanCore.computeMonthOperationalForecast(operationalMonthTxs, 1500);
    assert.equal(summary.totalIncome, 5000);
    assert.equal(summary.receivedIncome, 4000);
    assert.equal(summary.pendingIncome, 1000);
    assert.equal(summary.totalExpense, 2500);
    assert.equal(summary.paidExpense, 1200);
    assert.equal(summary.pendingExpense, 1300); // 500 avulsa + 800 restante da fatura
    // 1500 (atual) + 1000 (receita pendente) - 1300 (despesa pendente) = 1200
    assert.equal(summary.projectedEndOfMonthBalance, 1200);
});

test('Cartão com limite próximo ao teto calcula usado, disponível e percentual corretamente', () => {
    const limits = FinanCore.computeCardLimitMetrics({
        creditLimit: 5600,
        availableCreditLimit: 209.09,
        creditLimitUsed: 5390.91
    });
    assert.equal(limits.total, 5600);
    assert.equal(limits.available, 209.09);
    assert.equal(limits.used, 5390.91);
    assert.equal(limits.pctUsed, 96);

    // Quando o banco informa apenas total e disponível, calcula o usado por diferença
    const inferredUsed = FinanCore.computeCardLimitMetrics({
        creditLimit: 350,
        availableCreditLimit: 326,
        creditLimitUsed: 0
    });
    assert.equal(inferredUsed.used, 24);
    assert.equal(inferredUsed.pctUsed, 7);
});

test('Motor de faturas e parcelas: pagamentos parciais, antecipações, estornos e virada de ciclo', () => {
    const cardConfig = { closingDay: 2, dueDay: 7 };
    const txs = [
        // Compra antes do fechamento (dia 01/11 <= closingDay 2 -> ciclo 2026-11)
        {
            id: 'tx_spot_1',
            accountType: 'CREDIT',
            isCreditCardTx: true,
            type: 'expense',
            desc: 'Mercado Dia 1',
            amount: 500,
            rawDate: '2026-11-01',
            purchase_date: '2026-11-01'
        },
        // Compra após o fechamento (dia 05/11 > closingDay 2 -> ciclo 2026-12)
        {
            id: 'tx_spot_2',
            accountType: 'CREDIT',
            isCreditCardTx: true,
            type: 'expense',
            desc: 'Farmácia Dia 5',
            amount: 200,
            rawDate: '2026-11-05',
            purchase_date: '2026-11-05'
        },
        // Estorno dentro do ciclo de dezembro (dia 15/11 > closingDay 2 e > janela -> ciclo 2026-12)
        {
            id: 'tx_refund_1',
            accountType: 'CREDIT',
            isCreditCardTx: true,
            type: 'income',
            desc: 'Estorno Farmácia',
            amount: 50,
            rawDate: '2026-11-15',
            purchase_date: '2026-11-15'
        },
        // Pagamento parcial na conta corrente após fechamento de novembro (dia 06/11 entre closingDay+1 e vencimento)
        {
            id: 'tx_pay_nov',
            accountType: 'BANK',
            isCreditCardTx: false,
            type: 'expense',
            desc: 'Pagamento de fatura cartão',
            amount: 300,
            rawDate: '2026-11-06',
            purchase_date: '2026-11-06'
        }
    ];

    const bills = pluggySync.calculateHomologatedCardBills(
        txs,
        [],
        cardConfig,
        { year: '2026', monthNum: 11, month: '2026-11', day: 20 }
    );

    const novBill = bills.get('2026-11');
    const decBill = bills.get('2026-12');

    assert.equal(novBill.total_amount, 500);
    assert.equal(novBill.paid_amount, 300);
    assert.equal(novBill.pending_amount, 200);

    // Dezembro: 200 de compra - 50 de estorno no ciclo = 150 líquido
    assert.equal(decBill.total_amount, 150);
    assert.equal(decBill.pending_amount, 150);
});

test('Parcelamento impacta apenas a parcela referente ao mês vigente sem distorcer os próximos meses', () => {
    const txs = [
        { id: 101, month: '2026-11', day: 10, type: 'expense', desc: 'Notebook', inst: '1/3', amount: 500, paid: true },
        { id: 102, month: '2026-12', day: 10, type: 'expense', desc: 'Notebook', inst: '2/3', amount: 500, paid: false },
        { id: 103, month: '2027-01', day: 10, type: 'expense', desc: 'Notebook', inst: '3/3', amount: 500, paid: false }
    ];

    const novSummary = FinanCore.summarizeInstallmentsForMonth(txs, '2026-11');
    const decSummary = FinanCore.summarizeInstallmentsForMonth(txs, '2026-12');
    const janSummary = FinanCore.summarizeInstallmentsForMonth(txs, '2027-01');

    assert.equal(novSummary.total, 500);
    assert.equal(novSummary.pending, 0);
    assert.equal(decSummary.total, 500);
    assert.equal(decSummary.pending, 500);
    assert.equal(janSummary.total, 500);
    assert.equal(janSummary.pending, 500);
});

test('Normalização de categorias, classificação visual e filtros de Pendentes no Mês', () => {
    assert.equal(FinanCore.normalizeCategoryLabel('Clothing'), 'Vestuário');
    assert.equal(FinanCore.normalizeCategoryLabel('alimentação'), 'Alimentação');

    const sampleTxs = [
        { id: 1, type: 'expense', desc: 'Fatura Itaú', isConsolidatedBill: true, amount: 24, pending_amount: 24, paid: false, bankId: 'bank_itau', cat: 'Cartão de Crédito' },
        { id: 2, type: 'expense', desc: 'Notebook', inst: '5/10', amount: 350, paid: false, bankId: 'bank_mp', cat: 'Clothing' },
        { id: 3, type: 'expense', desc: 'Internet', inst: 'Fixa', amount: 120, paid: true, bankId: 'bank_mp', cat: 'Assinatura' },
        { id: 4, type: 'income', desc: '13º Salário', inst: 'Única', amount: 2615, paid: false, bankId: 'bank_mp', cat: 'Bonificação' }
    ];

    assert.equal(FinanCore.classifyTransactionVisualKind(sampleTxs[0]).kind, 'BILL');
    assert.equal(FinanCore.classifyTransactionVisualKind(sampleTxs[1]).kind, 'INSTALLMENT');
    assert.equal(FinanCore.classifyTransactionVisualKind(sampleTxs[2]).kind, 'FIXED');
    assert.equal(FinanCore.classifyTransactionVisualKind(sampleTxs[3]).kind, 'SINGLE');

    const onlyPendingInstallments = FinanCore.filterDashboardTransactions(sampleTxs, {
        filterStatus: 'pending',
        filterKind: 'installment'
    });
    assert.equal(onlyPendingInstallments.length, 1);
    assert.equal(onlyPendingInstallments[0].id, 2);

    const searchByPortugueseCat = FinanCore.filterDashboardTransactions(sampleTxs, {
        searchQuery: 'vestuário'
    });
    assert.equal(searchByPortugueseCat.length, 1);
    assert.equal(searchByPortugueseCat[0].id, 2);

    assert.equal(FinanCore.maskSensitiveLabel('caiogarcia2020@gmail.com', true), 'ca••••@gmail.com');
    assert.equal(FinanCore.maskSensitiveLabel('Salário', true), '•••• ••••');
});

test('Pagamentos parciais de fatura feitos em conta corrente são abatidos corretamente e isolados por instituição', () => {
    const mpCreditAcc = { id: 'd7900258-13c6-41db-a696-a4d15fb131f9', name: 'Mercado Pago', number: '6240' };
    const itauCreditAcc = { id: '627d91a8-a400-4470-adec-b46b4f8c9172', name: 'ITAU VISA PLATINUM', number: '4302' };
    const mpItemBanks = new Set(['2350304a-9dab-4fe5-8e57-032ce5718ab9', 'bank_pluggy_2350304a']);
    const dbBanks = [
        { id: 'bank_pluggy_2350304a', name: 'Conta • Mercado Pago', pluggyItemId: 'item_mp', pluggyAccountId: '2350304a-9dab-4fe5-8e57-032ce5718ab9' },
        { id: 'bank_pluggy_d7900258', name: 'Cartão • Mercado Pago', pluggyItemId: 'item_mp', pluggyAccountId: 'd7900258-13c6-41db-a696-a4d15fb131f9' },
        { id: 'bank_pluggy_627d91a8', name: 'Cartão • Itau', pluggyItemId: 'item_itau', pluggyAccountId: '627d91a8-a400-4470-adec-b46b4f8c9172' }
    ];

    const pay1 = {
        id: 'pay1',
        accountId: 'bank_pluggy_2350304a',
        accountType: 'BANK',
        isCreditCardTx: false,
        type: 'expense',
        desc: 'Pagamento de fatura Cartão de crédito',
        amount: 1562.01,
        rawDate: '2026-12-03',
        purchase_date: '2026-12-03T11:31:51.975Z'
    };
    const pay2 = {
        id: 'pay2',
        accountId: 'bank_pluggy_2350304a',
        accountType: 'BANK',
        isCreditCardTx: false,
        type: 'expense',
        desc: 'Pagamento de fatura Cartão de crédito',
        amount: 833.92,
        rawDate: '2026-12-03',
        purchase_date: '2026-12-03T11:54:00.817Z'
    };

    assert.equal(pluggySync.doesBankPaymentBelongToCreditAccount(pay1, mpCreditAcc, mpItemBanks, dbBanks), true);
    assert.equal(pluggySync.doesBankPaymentBelongToCreditAccount(pay2, mpCreditAcc, mpItemBanks, dbBanks), true);
    // Garante que pagamentos da conta Mercado Pago NÃO contaminam o cartão Itaú
    assert.equal(pluggySync.doesBankPaymentBelongToCreditAccount(pay1, itauCreditAcc, new Set(['bank_pluggy_aaf5d849']), dbBanks), false);

    const cardExpense = {
        id: 'exp_dec',
        accountType: 'CREDIT',
        isCreditCardTx: true,
        type: 'expense',
        desc: 'Compras Ciclo Dezembro',
        amount: 3062.02,
        rawDate: '2026-11-20',
        purchase_date: '2026-11-20'
    };

    const bills = pluggySync.calculateHomologatedCardBills(
        [cardExpense, pay1, pay2],
        [],
        { closingDay: 2, dueDay: 7 },
        { year: '2026', monthNum: 12, month: '2026-12', day: 3 }
    );

    const decBill = bills.get('2026-12');
    assert.equal(decBill.total_amount, 3062.02);
    assert.equal(decBill.paid_amount, 2395.93);
    assert.equal(decBill.pending_amount, 666.09);
    assert.equal(decBill.status, 'OPEN');
});

test('Conciliação multi-pagamento (1:M e N:M) soma débitos do extrato, deduplica fitids e faz rateio proporcional exato', () => {
    assert.deepEqual(
        FinanCore.parseReconciledFitids(' pluggy_1 , pluggy_2,pluggy_1 , , pluggy_3 '),
        ['pluggy_1', 'pluggy_2', 'pluggy_3']
    );
    assert.equal(
        FinanCore.serializeReconciledFitids(['pluggy_a', 'pluggy_b', 'pluggy_a']),
        'pluggy_a,pluggy_b'
    );

    // Caso 1:M -> 1 conta conjunta ("Internet e Spotify" R$ 175,00) paga via 2 Pix separados (R$ 153,10 + R$ 21,90)
    const singleToMulti = FinanCore.computeMultiStatementReconciliation({
        plannedTransactions: [{ id: 10, amount: 175 }],
        selectedStatements: [
            { fitid: 'pix_net', amount: 153.10, date: '2026-12-04' },
            { fitid: 'pix_spotify', amount: 21.90, date: '2026-12-05' }
        ]
    });
    assert.equal(singleToMulti.fitidKey, 'pix_net,pix_spotify');
    assert.equal(singleToMulti.statementCount, 2);
    assert.equal(singleToMulti.statementTotal, 175);
    assert.equal(singleToMulti.diff, 0);
    assert.equal(singleToMulti.shouldProRate, false);
    assert.equal(singleToMulti.latestDate, '2026-12-05');
    assert.equal(singleToMulti.allocations[0].reconciledAmount, 175);

    // Caso N:M -> 2 títulos ("Aluguel" R$ 750 + "Internet e Spotify" R$ 175 = R$ 925) contra 3 Pix no extrato somando R$ 900 (desconto de R$ 25)
    const batchToMulti = FinanCore.computeMultiStatementReconciliation({
        plannedTransactions: [
            { id: 1, amount: 750 },
            { id: 2, amount: 175 }
        ],
        selectedStatements: [
            { fitid: 'pix_aluguel', amount: 725, date: '2026-12-03' },
            { fitid: 'pix_internet', amount: 150, date: '2026-12-05' },
            { fitid: 'pix_spotify', amount: 25, date: '2026-12-04' },
            { fitid: 'pix_spotify', amount: 25, date: '2026-12-04' } // duplicata ignorada
        ]
    });
    assert.equal(batchToMulti.fitidKey, 'pix_aluguel,pix_internet,pix_spotify');
    assert.equal(batchToMulti.statementCount, 3);
    assert.equal(batchToMulti.statementTotal, 900);
    assert.equal(batchToMulti.plannedTotal, 925);
    assert.equal(batchToMulti.diff, -25);
    assert.equal(batchToMulti.shouldProRate, true);
    assert.equal(batchToMulti.latestDate, '2026-12-05');
    const sumAllocated = Number(batchToMulti.allocations.reduce((a, x) => a + x.reconciledAmount, 0).toFixed(2));
    assert.equal(sumAllocated, 900);
});

test('Fatura consolidada com resíduo de até 5 centavos após pagamento conta como quitada na previsão do mês', () => {
    const forecast = FinanCore.computeMonthOperationalForecast([
        {
            id: 9001,
            type: 'expense',
            isConsolidatedBill: true,
            bankId: 'card_mp',
            total_amount: 3062.02,
            paid_amount: 3062.01,
            pending_amount: 0.01
        },
        {
            id: 9002,
            type: 'expense',
            bankId: 'bank_mp',
            amount: 1430.00,
            paid: false
        },
        {
            id: 9003,
            type: 'income',
            bankId: 'bank_mp',
            amount: 295.00,
            paid: false
        }
    ], 1169.31);

    assert.equal(forecast.pendingExpense, 1430.00);
    assert.equal(forecast.pendingIncome, 295.00);
    assert.equal(forecast.projectedEndOfMonthBalance, 34.31);
});

test('Conta reserva/cofrinho isolada não contamina previsão do mês e adiantamento parcial abate fatura corretamente', () => {
    const activeBankIds = new Set(['bank_conta_principal']);
    const forecast = FinanCore.computeMonthOperationalForecast([
        {
            id: 9101,
            type: 'expense',
            isConsolidatedBill: true,
            bankId: 'card_itau',
            total_amount: 1200.00,
            paid_amount: 450.00, // adiantamento / pagamento parcial de fatura
            pending_amount: 750.00
        },
        {
            id: 9102,
            type: 'expense',
            bankId: 'bank_cofrinho_reserva',
            amount: 500.00,
            paid: false
        },
        {
            id: 9103,
            type: 'income',
            bankId: 'bank_cofrinho_reserva',
            amount: 200.00,
            paid: false
        },
        {
            id: 9104,
            type: 'income',
            bankId: 'bank_conta_principal',
            amount: 300.00,
            paid: false
        }
    ], 1000.00, {
        activeBankIds,
        excludeIsolatedBanksFromForecast: true
    });

    // Cofrinho (bank_cofrinho_reserva) entra nos totais gerais, mas NÃO altera projectedEndOfMonthBalance
    assert.equal(forecast.paidExpense, 450.00);
    assert.equal(forecast.pendingExpense, 1250.00);
    assert.equal(forecast.pendingIncome, 500.00);
    // Previsto no mês considera apenas Saldo Atual (1000) + 300 (principal) - 750 (fatura pendente) = 550,00
    assert.equal(forecast.projectedEndOfMonthBalance, 550.00);
});

test('computePayablesWindows separa corretamente vencidas, hoje, próximos 7 dias, restante do mês e pagas no mês atual', () => {
    const txs = [
        { id: 1, type: 'expense', day: 2, amount: 150.00, paid: false },  // overdue (< 5)
        { id: 2, type: 'expense', day: 5, amount: 220.50, paid: false },  // today (== 5)
        { id: 3, type: 'expense', day: 9, amount: 300.00, paid: false },  // next7 (5 < 9 <= 12)
        { id: 4, type: 'expense', day: 20, amount: 500.00, paid: false }, // later (> 12)
        { id: 5, type: 'expense', day: 3, amount: 90.00, paid: true },    // paid
        { id: 6, type: 'income', day: 4, amount: 4000.00, paid: false }   // receita ignorada
    ];
    const w = FinanCore.computePayablesWindows(txs, 5, '2026-12', '2026-12');
    assert.equal(w.overdueCount, 1);
    assert.equal(w.overdueTotal, 150.00);
    assert.equal(w.dueTodayCount, 1);
    assert.equal(w.dueTodayTotal, 220.50);
    assert.equal(w.next7DaysCount, 1);
    assert.equal(w.next7DaysTotal, 300.00);
    assert.equal(w.next30DaysCount, 3);
    assert.equal(w.next30DaysTotal, 1020.50);
    assert.equal(w.totalPendingCount, 4);
    assert.equal(w.totalPendingAmount, 1170.50);
    assert.equal(w.paidCount, 1);
    assert.equal(w.paidTotal, 90.00);
});

test('computePayablesWindows trata mês passado não pago como vencido e mês futuro como a vencer', () => {
    const txs = [{ id: 10, type: 'expense', day: 28, amount: 410.00, paid: false }];
    const past = FinanCore.computePayablesWindows(txs, 5, '2026-11', '2026-12');
    assert.equal(past.overdueCount, 1);
    assert.equal(past.overdueTotal, 410.00);
    assert.equal(past.dueTodayCount, 0);

    const future = FinanCore.computePayablesWindows(txs, 5, '2027-01', '2026-12');
    assert.equal(future.overdueCount, 0);
    assert.equal(future.next30DaysCount, 1);
    assert.equal(future.next30DaysTotal, 410.00);
});

test('computePayablesWindows respeita tolerância de 5 centavos em fatura consolidada paga', () => {
    const txs = [
        {
            id: 11,
            type: 'expense',
            day: 7,
            isConsolidatedBill: true,
            total_amount: 3062.02,
            paid_amount: 3062.01,
            pending_amount: 0.01
        }
    ];
    const w = FinanCore.computePayablesWindows(txs, 5, '2026-12', '2026-12');
    assert.equal(w.totalPendingCount, 0);
    assert.equal(w.totalPendingAmount, 0);
    assert.equal(w.paidCount, 1);
});

test('computePayablesWindows agrupa corretamente por janela e nunca inclui receitas nos grupos', () => {
    const txs = [
        { id: 21, type: 'income', day: 5, amount: 5000, paid: false },
        { id: 22, type: 'expense', day: 1, amount: 100, paid: false },
        { id: 23, type: 'expense', day: 5, amount: 200, paid: false },
        { id: 24, type: 'expense', day: 10, amount: 300, paid: false },
        { id: 25, type: 'expense', day: 25, amount: 400, paid: false },
        { id: 26, type: 'expense', day: 5, amount: 50, paid: true }
    ];
    const w = FinanCore.computePayablesWindows(txs, 5, '2026-12', '2026-12');
    assert.deepEqual(w.groups.overdue.map(x => x.id), [22]);
    assert.deepEqual(w.groups.today.map(x => x.id), [23]);
    assert.deepEqual(w.groups.next7.map(x => x.id), [24]);
    assert.deepEqual(w.groups.later.map(x => x.id), [25]);
    assert.deepEqual(w.groups.paid.map(x => x.id), [26]);
});

test('computeFixedExpensesSummary soma apenas despesas fixas, exclui receitas/parcelas/faturas e ordena por dia e categoria', () => {
    const txs = [
        { id: 31, type: 'expense', day: 10, desc: 'Aluguel', cat: 'Moradia', inst: 'Fixa', amount: 1800, paid: true },
        { id: 32, type: 'expense', day: 5, desc: 'Internet Fibra', cat: 'Contas', entry_kind: 'FIXED', amount: 150, paid: false },
        { id: 33, type: 'expense', day: 20, desc: 'Academia', cat: 'Saúde', isFixed: true, amount: 120, paid: false },
        { id: 34, type: 'expense', day: 7, desc: 'TV 2/10', cat: 'Casa', inst: '2/10', amount: 300, paid: false }, // parcela ignorada
        { id: 35, type: 'expense', day: 8, desc: 'Fatura MP', isConsolidatedBill: true, amount: 900, paid: false }, // fatura ignorada
        { id: 36, type: 'income', day: 5, desc: 'Salário', inst: 'Fixa', amount: 5000, paid: true } // receita ignorada
    ];
    const s = FinanCore.computeFixedExpensesSummary(txs);
    assert.deepEqual(s.items.map(x => x.id), [32, 31, 33]);
    assert.equal(s.totalFixed, 2070);
    assert.equal(s.paidFixed, 1800);
    assert.equal(s.pendingFixed, 270);
    assert.equal(s.paidPct, 87);
    assert.equal(s.byCategory[0].category, 'Moradia');
    assert.equal(s.byCategory[0].total, 1800);
});

test('computeFixedExpensesSummary retorna zeros limpos para lista vazia ou sem gastos fixos', () => {
    const s = FinanCore.computeFixedExpensesSummary([
        { id: 40, type: 'expense', day: 3, desc: 'Padaria', inst: '', amount: 25, paid: true }
    ]);
    assert.equal(s.items.length, 0);
    assert.equal(s.totalFixed, 0);
    assert.equal(s.paidFixed, 0);
    assert.equal(s.pendingFixed, 0);
    assert.equal(s.paidPct, 0);
    assert.deepEqual(s.byCategory, []);
});

test('computeCategoryBudgetProgress calcula corretamente ok, warning, exceeded, unset e totais', () => {
    const cats = [
        { name: 'Moradia', emoji: '🏠', monthly_budget: 2000 },
        { name: 'Alimentação', emoji: '🍔', monthly_budget: 1000 },
        { name: 'Lazer', emoji: '🎬', monthly_budget: 300 },
        { name: 'Transporte', emoji: '🚗', monthly_budget: 0 }
    ];
    const txs = [
        { id: 51, type: 'expense', cat: 'Moradia', amount: 1200 },      // 60% -> ok
        { id: 52, type: 'expense', cat: 'Alimentação', amount: 850 },   // 85% -> warning
        { id: 53, type: 'expense', cat: 'Lazer', amount: 420 },         // 140% -> exceeded
        { id: 54, type: 'expense', cat: 'Transporte', amount: 150 },    // 0 budget -> unset
        { id: 55, type: 'income', cat: 'Moradia', amount: 3000 }        // receita ignorada
    ];
    const res = FinanCore.computeCategoryBudgetProgress(cats, txs);
    assert.equal(res.totalBudget, 3300);
    assert.equal(res.totalSpent, 2620);
    assert.equal(res.totalRemaining, 680);

    const byName = new Map(res.items.map(i => [i.name, i]));
    assert.equal(byName.get('Moradia').status, 'ok');
    assert.equal(byName.get('Moradia').pct, 60);
    assert.equal(byName.get('Alimentação').status, 'warning');
    assert.equal(byName.get('Alimentação').pct, 85);
    assert.equal(byName.get('Lazer').status, 'exceeded');
    assert.equal(byName.get('Lazer').remaining, -120);
    assert.equal(byName.get('Transporte').status, 'unset');
});

test('computeCategoryBudgetProgress cria entrada automática para categoria não listada presente nos gastos', () => {
    const res = FinanCore.computeCategoryBudgetProgress(['Outros'], [
        { id: 60, type: 'expense', cat: 'Educação', amount: 450, paid: false },
        { id: 61, type: 'expense', cat: 'Cartão de Crédito', isConsolidatedBill: true, total_amount: 800, amount: 800 }
    ]);
    assert.equal(res.totalBudget, 0);
    assert.equal(res.totalSpent, 1250);
    assert.equal(res.items.find(i => i.name === 'Educação').spent, 450);
    assert.equal(res.items.find(i => i.name === 'Cartão de Crédito').spent, 800);
});

test('projectDailyBalance com anchorCurrentBalance ancora o saldo de hoje sem distorções históricas', () => {
    const banks = [{ id: 'bank_1', name: 'MP', type: 'CHECKING', initialBalance: -4000, includeInTotal: true }];
    const txs = [
        { id: 1, month: '2026-12', day: 2, type: 'expense', amount: 200, paid: true, bankId: 'bank_1' },
        { id: 2, month: '2026-12', day: 10, type: 'expense', amount: 300, paid: false, bankId: 'bank_1' },
        { id: 3, month: '2026-12', day: 20, type: 'income', amount: 1500, paid: false, bankId: 'bank_1' }
    ];
    const proj = FinanCore.projectDailyBalance(txs, banks, '2026-12', {
        referenceDate: '2026-12-05',
        anchorCurrentBalance: 1000
    });
    const pointDay5 = proj.points.find(p => p.day === 5);
    assert.equal(pointDay5.realizedBalance, 1000);
    assert.equal(proj.endingBalance, 2200);
    assert.equal(proj.minBalance, 700);
    assert.equal(proj.minDay, 10);
});

test('FinanNextMonthPreview.computeNextMonthPreview calcula comprometimento e alerta antecipado', () => {
    const NextMonth = require('../js/next-month-preview.js');
    const prevDanger = NextMonth.computeNextMonthPreview([
        { type: 'income', amount: 3000 },
        { type: 'expense', amount: 1200, inst: '3/10' },
        { type: 'expense', amount: 1500, isFixed: true },
        { type: 'expense', amount: 800, isConsolidatedBill: true, total_amount: 800 }
    ], '2027-01', 'Jan 2027');
    assert.equal(prevDanger.totalIncome, 3000);
    assert.equal(prevDanger.totalExpense, 3500);
    assert.equal(prevDanger.netBalance, -500);
    assert.equal(prevDanger.commitmentPct, 117);
    assert.equal(prevDanger.installmentsCount, 1);
    assert.equal(prevDanger.fixedCount, 1);
    assert.equal(prevDanger.cardsBillTotal, 800);
    assert.equal(prevDanger.alertLevel, 'danger');

    const prevWarn = NextMonth.computeNextMonthPreview([
        { type: 'income', amount: 2000 },
        { type: 'expense', amount: 1700, inst: '2/4' }
    ], '2027-01', 'Jan 2027');
    assert.equal(prevWarn.alertLevel, 'warning');
    assert.equal(prevWarn.commitmentPct, 85);
});

test('FinanDashboardLayout enumera cards individuais (incluindo widget-card-*) e reordena com moveLayoutItem', () => {
    const DashLayout = require('../js/dashboard-layout.js');
    const extras = [
        { id: 'widget-card-mp-1', label: '💳 Cartão • Mercado Pago' },
        { id: 'widget-card-itau-2', label: '💳 Cartão • Itau' }
    ];
    const normalized = DashLayout.normalizeDashboardLayout([
        { widget_id: 'widget-card-itau-2', visible: true, position: 1 },
        { widget_id: 'widget-kpi-balance', visible: false, position: 2 },
        { widget_id: 'id-invalido-ignorado', visible: true, position: 3 }
    ], extras);

    assert.equal(normalized.length, DashLayout.DEFAULT_LAYOUT.length + 2);
    assert.equal(normalized[0].id, 'widget-card-itau-2');
    assert.equal(normalized[0].position, 1);
    assert.equal(normalized[1].id, 'widget-kpi-balance');
    assert.equal(normalized[1].visible, false);
    assert.equal(normalized[1].position, 2);
    assert.ok(normalized.some(w => w.id === 'widget-card-mp-1'));

    const movedDown = DashLayout.moveLayoutItem(normalized, 'widget-card-itau-2', 1);
    assert.equal(movedDown[1].id, 'widget-card-itau-2');
    assert.equal(movedDown[1].position, 2);

    const movedUp = DashLayout.moveLayoutItem(movedDown, 'widget-card-itau-2', -1);
    assert.equal(movedUp[0].id, 'widget-card-itau-2');

    const fromOrderArray = DashLayout.normalizeDashboardLayout({
        layout_order: ['dashboard-bank-accounts-card', 'dashboard-budgets-widget']
    }, extras);
    assert.equal(fromOrderArray[0].id, 'dashboard-bank-accounts-card');
    assert.equal(fromOrderArray[1].id, 'dashboard-budgets-widget');
});

// --- Bloco números (N2/N4/N5/F2/F3/P2) ---
const CashflowOverview = require('../js/cashflow-overview.js');

test('N2 análise expandida: sem dupla contagem, estorno abate, sintética fora, 2º cartão sem detalhe fica', () => {
    const monthTxs = [
        { id: 1, month: '2026-12', type: 'income', amount: 4000, paid: true, bankId: 'bank_mp', desc: 'Salário' },
        { id: 2, month: '2026-12', type: 'expense', amount: 1200, paid: true, bankId: 'bank_mp', desc: 'Aluguel', reconciledWithStatement: true, reconciledFitid: 'pix_aluguel' },
        { id: 3, month: '2026-12', type: 'expense', amount: 300, paid: true, bankId: 'bank_pluggy_abc', cardId: 'card_abc', desc: 'Loja X (manual espelho)' },
        { id: 4, month: '2026-12', type: 'expense', amount: 200, paid: true, bankId: 'bank_mp', desc: 'Mercado (manual conciliado)', reconciledWithStatement: true, reconciledFitid: 'fit_mercado' },
        { id: 5, month: '2026-12', type: 'expense', amount: 50, paid: true, bankId: 'bank_mp', desc: 'Assinatura', fitid: 'dup_1' },
        { id: 6, month: '2026-12', type: 'expense', amount: 50, paid: true, bankId: 'bank_mp', desc: 'Assinatura duplicada', fitid: 'dup_1' },
        { id: 'bill_a', month: '2026-12', type: 'expense', amount: 1000, total_amount: 1000, pending_amount: 1000, isConsolidatedBill: true, fitid: 'pluggy_bill_a', bankId: 'bank_pluggy_abc', cardId: 'card_bank_pluggy_abc', desc: 'Fatura A' },
        { id: 'bill_b', month: '2026-12', type: 'expense', amount: 700, total_amount: 700, pending_amount: 700, isConsolidatedBill: true, fitid: 'pluggy_bill_b', bankId: 'bank_xyz', cardId: 'card_bank_xyz', desc: 'Fatura B' }
    ];
    const statements = [
        { id: 101, fitid: 'fit_mercado', month: '2026-12', cycleMonth: '2026-12', type: 'expense', amount: 200, bankId: 'bank_pluggy_abc', cardId: 'card_abc', accountType: 'CREDIT', tx_group: 'CARD_EXPENSE', desc: 'Mercado', pluggyCategory: 'Alimentação' },
        { id: 102, fitid: 'fit_loja', month: '2026-12', cycleMonth: '2026-12', type: 'expense', amount: 300, bankId: 'bank_pluggy_abc', cardId: 'card_abc', accountType: 'CREDIT', tx_group: 'CARD_EXPENSE', desc: 'Loja X', pluggyCategory: 'Compras' },
        { id: 103, fitid: 'fit_loja', month: '2026-12', cycleMonth: '2026-12', type: 'expense', amount: 300, bankId: 'bank_pluggy_abc', cardId: 'card_abc', accountType: 'CREDIT', tx_group: 'CARD_EXPENSE', desc: 'Loja X duplicada' },
        { id: 104, fitid: 'fit_estorno', month: '2026-12', cycleMonth: '2026-12', type: 'income', amount: 50, bankId: 'bank_pluggy_abc', cardId: 'card_abc', accountType: 'CREDIT', tx_group: 'CARD_REFUND', desc: 'Estorno Loja X', pluggyCategory: 'Compras' },
        { id: 'syn_1', fitid: 'pluggy_syn_1', month: '2026-12', cycleMonth: '2026-12', type: 'expense', amount: 999, bankId: 'bank_pluggy_abc', cardId: 'card_abc', accountType: 'CREDIT', tx_group: 'CARD_EXPENSE', isSyntheticGapFill: true, desc: 'Parcela sintética' },
        { id: 105, fitid: 'fit_pgto', month: '2026-12', cycleMonth: '2026-12', type: 'income', amount: 1000, bankId: 'bank_pluggy_abc', cardId: 'card_abc', accountType: 'CREDIT', tx_group: 'BILL_PAYMENT', desc: 'Pagamento recebido' },
        { id: 106, fitid: 'fit_jan', month: '2026-12', cycleMonth: '2027-01', type: 'expense', amount: 888, bankId: 'bank_pluggy_abc', cardId: 'card_abc', accountType: 'CREDIT', tx_group: 'CARD_EXPENSE', desc: 'Compra do ciclo de janeiro' }
    ];

    const expanded = CashflowOverview.buildCashflowAnalysisItems(monthTxs, statements, '2026-12', { expandCards: true });
    // 1200 aluguel (conciliado c/ Pix fica) + 50 assinatura + (200+300-50) cartão A + 700 fatura B sem detalhe
    assert.equal(expanded.totalExpense, 2400);
    assert.equal(expanded.totalIncome, 4000);
    assert.equal(expanded.excluded.duplicateStatements, 1);
    assert.equal(expanded.excluded.syntheticTotal, 999);
    assert.equal(expanded.excluded.cardLinkedManuals, 1);
    assert.equal(expanded.excluded.reconciledManuals, 1);
    assert.ok(expanded.expenseItems.some(t => t._analysisSource === 'consolidated_bill_no_detail' && t.amount === 700));
    assert.ok(expanded.expenseItems.some(t => t._analysisSource === 'card_refund' && t.amount === -50));

    const rec = expanded.reconciliation;
    const cardA = rec.cards.find(c => c.desc === 'Fatura A');
    assert.equal(cardA.consolidatedTotal, 1000);
    assert.equal(cardA.detailedNetTotal, 450);
    assert.equal(cardA.difference, -550);
    assert.equal(cardA.status, 'divergent');
    assert.equal(rec.cardsWithoutDetail, 1);
    assert.equal(rec.difference, -550);

    const consolidated = CashflowOverview.buildCashflowAnalysisItems(monthTxs, statements, '2026-12', { expandCards: false });
    assert.equal(consolidated.totalExpense, 2950); // 1200+50+1000+700, sem espelhos
});

test('F2 prévia: resultado do mês separado do acumulado, compromisso só pendente, fatura pelo pendente', () => {
    const NextMonth = require('../js/next-month-preview.js');
    const txs = [
        { type: 'income', amount: 4000, paid: false, bankId: 'bank_mp' },
        { type: 'income', amount: 500, paid: true, bankId: 'bank_mp' },
        { type: 'expense', amount: 1000, paid: true, isFixed: true, bankId: 'bank_mp' },
        { type: 'expense', amount: 300, paid: false, inst: '2/10', bankId: 'bank_mp' },
        { type: 'expense', isConsolidatedBill: true, total_amount: 1200, paid_amount: 450, pending_amount: 750, bankId: 'card_mp' }
    ];
    const prev = NextMonth.computeNextMonthPreview(txs, '2027-01', 'Jan 2027');
    assert.equal(prev.totalIncome, 4500);
    assert.equal(prev.totalExpense, 2500);
    assert.equal(prev.monthResult, 2000);
    assert.equal(prev.netBalance, 2000);
    assert.equal(prev.pendingExpense, 1050);
    assert.equal(prev.committedExpense, 1050);
    assert.equal(prev.installmentsTotal, 300);
    assert.equal(prev.fixedTotal, 0);
    assert.equal(prev.fixedTotalAll, 1000);
    assert.equal(prev.cardsBillTotal, 750);
    assert.equal(prev.cardsBillTotalAll, 1200);
    assert.equal(prev.commitmentPct, 23);
    assert.equal(prev.accumulatedBalance, null); // sem base, não disfarça resultado de saldo

    const withPrior = NextMonth.computeNextMonthPreview(txs, '2027-01', 'Jan 2027', { startingBalance: 1000 });
    assert.equal(withPrior.accumulatedBalance, 3000);
    const withCurrent = NextMonth.computeNextMonthPreview(txs, '2027-01', 'Jan 2027',
        { currentBalance: 1000, currentMonthPendingNet: -200 });
    assert.equal(withCurrent.accumulatedBalance, 3750);
    const danger = NextMonth.computeNextMonthPreview(txs, '2027-01', 'Jan 2027', { startingBalance: -2500 });
    assert.equal(danger.accumulatedBalance, -500);
    assert.equal(danger.alertLevel, 'danger'); // resultado positivo, acumulado negativo
});

test('F3 escopo único: resolveIncludedBankIds e forecast com banks', () => {
    const banks = [
        { id: 'bank_mp', type: 'Conta Digital', includeInTotal: true },
        { id: 'bank_reserva', type: 'Poupança / Reserva', includeInTotal: false },
        { id: 'bank_geral', type: 'Conta Corrente', includeInTotal: false },
        { id: 'card_mp', type: 'Cartão de Crédito', includeInTotal: false }
    ];
    const ids = FinanCore.resolveIncludedBankIds(banks);
    assert.deepEqual(Array.from(ids), ['bank_mp']); // geral excluído pelo flag, cartão fora
    const idsSemGeral = FinanCore.resolveIncludedBankIds(banks.filter(b => b.id !== 'bank_geral'));
    assert.ok(idsSemGeral.has('bank_geral')); // ausente da lista: carteira padrão incluída (compat.)

    const forecast = FinanCore.computeMonthOperationalForecast([
        { type: 'income', amount: 300, paid: false, bankId: 'bank_mp' },
        { type: 'expense', amount: 500, paid: false, bankId: 'bank_reserva' },
        { type: 'expense', amount: 999, paid: false, bankId: 'bank_geral' },
        { type: 'expense', isConsolidatedBill: true, bankId: 'card_mp', total_amount: 1200, paid_amount: 450, pending_amount: 750 }
    ], 1000, { banks });
    assert.equal(forecast.activePendingIncome, 300);
    assert.equal(forecast.activePendingExpense, 750);
    assert.equal(forecast.activeTotalExpense, 1200);
    assert.equal(forecast.projectedEndOfMonthBalance, 550);
});

test('P2 arredondamento simétrico em centavos', () => {
    assert.equal(FinanCore.round2(-1.005), -1.01);
    assert.equal(FinanCore.round2(1.005), 1.01);
    assert.ok(Object.is(FinanCore.round2(-0.004), 0));
    assert.equal(FinanCore.toCents(0.1) + FinanCore.toCents(0.2), 30);
    const forecast = FinanCore.computeMonthOperationalForecast([
        { type: 'income', amount: 0.1, paid: false },
        { type: 'income', amount: 0.2, paid: false },
        { type: 'expense', amount: 0.3, paid: false }
    ], 0);
    assert.equal(forecast.projectedEndOfMonthBalance, 0);
});

test('N5 eventos: recorrência anual, idempotência e salário reduzido', () => {
    const expanded = FinanCore.expandScheduledEvents([
        { id: 'decimo', type: 'thirteenth', month: '2026-12', amount: 4000, recurrence: 'annual' },
        { id: 'decimo', type: 'thirteenth', month: '2026-12', amount: 4000, recurrence: 'annual' },
        { type: 'pis', month: '2027-08', amount: 1518 }
    ], '2026-12', 13);
    assert.deepEqual(expanded.map(e => `${e.type}@${e.monthKey}`),
        ['thirteenth@2026-12', 'pis@2027-08', 'thirteenth@2027-12']);
    assert.equal(expanded[0].estimated, true);

    const proj = FinanCore.computeMonthlyProjection({
        initialBalance: 0, startMonth: '2027-06', months: 1,
        transactions: [{ month: '2027-06', day: 5, type: 'income', amount: 4000, paid: false, desc: 'Salário' }],
        events: [{ type: 'reduced_salary', month: '2027-06', amount: 2000 }]
    });
    assert.equal(proj.months[0].income, 2000);
    assert.equal(proj.months[0].eventIncome, -2000);
    assert.equal(proj.months[0].hasEstimate, true);
});

test('N4 motor: fatura pelo total x pendente conforme basis, compra de cartão não duplica', () => {
    const txs = [
        { month: '2026-12', day: 5, type: 'income', amount: 4000, paid: true, bankId: 'bank_mp' },
        { month: '2026-12', day: 7, type: 'expense', isConsolidatedBill: true, bankId: 'bank_pluggy_abc', cardId: 'card_abc', total_amount: 1000, paid_amount: 400, pending_amount: 600 },
        { month: '2026-12', day: 3, type: 'expense', amount: 1000, paid: true, isCreditCardTx: true, cardId: 'card_abc', bankId: 'bank_pluggy_abc', desc: 'Compra cartão' },
        { month: '2027-01', day: 5, type: 'income', amount: 4000, paid: false, bankId: 'bank_mp' },
        { month: '2027-01', day: 10, type: 'expense', amount: 1500, paid: false, bankId: 'bank_mp' }
    ];
    const byResult = FinanCore.computeMonthlyProjection({
        initialBalance: 500, startMonth: '2026-12', months: 2, basis: 'month_result', transactions: txs
    });
    assert.equal(byResult.months[0].result, 3000);
    assert.equal(byResult.months[0].accumulatedBalance, 3500);
    assert.equal(byResult.months[1].accumulatedBalance, 6000);

    const byPending = FinanCore.computeMonthlyProjection({
        initialBalance: 4100, startMonth: '2026-12', months: 2, basis: 'pending_cash', transactions: txs
    });
    // saldo atual já tem salário recebido e 400 da fatura pagos: só pendências daqui pra frente
    assert.equal(byPending.months[0].result, -600);
    assert.equal(byPending.months[1].accumulatedBalance, 6000);
});

test('Parcela de janeiro com forecast de dezembro cai em janeiro; dezembro pago não reabre', () => {
    const cfg = { closingDay: 2, dueDay: 7 };
    // Compra 17/06, fechamento dia 2: parcela 6/12 = dezembro, 7/12 = janeiro,
    // mesmo com billForecastDate/billId herdados da fatura de dezembro.
    const inst6 = pluggySync.allocateTransactionToCardCycle({
        accountType: 'CREDIT', isCreditCardTx: true, type: 'expense', desc: 'JIM.COM',
        amount: 118.91, rawDate: '2026-12-02', purchase_date: '2026-06-17',
        creditCardMetadata: { installmentNumber: 6, totalInstallments: 12, purchaseDate: '2026-06-17', billForecastDate: '2026-12', billId: 'bill_dec' }
    }, cfg);
    const inst7 = pluggySync.allocateTransactionToCardCycle({
        accountType: 'CREDIT', isCreditCardTx: true, type: 'expense', desc: 'JIM.COM',
        amount: 118.91, rawDate: '2026-12-28', purchase_date: '2026-06-17',
        creditCardMetadata: { installmentNumber: 7, totalInstallments: 12, purchaseDate: '2026-06-17', billForecastDate: '2026-12', billId: 'bill_dec' }
    }, cfg);
    assert.equal(inst6.cycleMonth, '2026-12');
    assert.equal(inst7.cycleMonth, '2027-01');

    // Cenário 19/12/2026: dezembro oficial fechado R$ 3.062,01 pago;
    // janeiro aberto bruto R$ 2.821,35, antecipado R$ 987, falta R$ 1.834,34,
    // mesmo com total oficial parcial de R$ 2.254,35 vindo da Pluggy.
    const txs = [
        { id: 'jan_spot', accountType: 'CREDIT', isCreditCardTx: true, type: 'expense', desc: 'Compras janeiro', amount: 2254.35, rawDate: '2026-12-18', purchase_date: '2026-12-18' },
        { id: 'jan_inst', accountType: 'CREDIT', isCreditCardTx: true, type: 'expense', desc: 'Parcelas janeiro', amount: 567.00, rawDate: '2026-12-28', purchase_date: '2026-06-17',
          creditCardMetadata: { installmentNumber: 7, totalInstallments: 12, purchaseDate: '2026-06-17', billForecastDate: '2026-12', billId: 'bill_dec' } },
        { id: 'dec_spot', accountType: 'CREDIT', isCreditCardTx: true, type: 'expense', desc: 'Compras dezembro', amount: 3062.01, rawDate: '2026-11-20', purchase_date: '2026-11-20' },
        { id: 'pay_dec', accountType: 'BANK', isCreditCardTx: false, type: 'expense', desc: 'Pagamento de fatura Cartão de crédito', amount: 3062.01, rawDate: '2026-12-03', purchase_date: '2026-12-03' },
        { id: 'adv_jan', accountType: 'BANK', isCreditCardTx: false, type: 'expense', desc: 'Pagamento de fatura Cartão de crédito', amount: 987.00, rawDate: '2026-12-18', purchase_date: '2026-12-18' }
    ];
    const bills = pluggySync.calculateHomologatedCardBills(
        txs,
        [
            { month: '2026-12', totalAmount: 3062.01, dueDate: '2026-12-07', billClosingDate: '2026-12-02' },
            { month: '2027-01', totalAmount: 2254.35, dueDate: '2027-01-07', billClosingDate: '2027-01-02' }
        ],
        cfg,
        { year: '2026', monthNum: 12, month: '2026-12', day: 19 }
    );
    assert.equal(bills.get('2026-12').total_amount, 3062.01);
    assert.equal(bills.get('2026-12').pending_amount, 0);
    assert.equal(bills.get('2026-12').status, 'PAID');
    assert.equal(bills.get('2027-01').total_amount, 2821.35);
    assert.equal(bills.get('2027-01').paid_amount, 987.00);
    assert.equal(bills.get('2027-01').pending_amount, 1834.35);
});

test('Ciclo aberto: total da fatura usa maior entre oficial parcial e bruto do extrato', () => {
    // Jan/2027 real: oficial parcial 2254.35, bruto 2821.35, pago 987.
    // Antes o frontend somava so delta de limite (351.54) e mostrava 2605.89.
    const total = FinanCore.resolveOpenCycleBillTotal({
        officialTotal: 2254.35, advanceTotal: 0, statementGrossTotal: 2821.35,
        isCycleOpen: true, isPaid: false
    });
    assert.equal(total, 2821.35);
    assert.equal(Number((total - 987).toFixed(2)), 1834.35);
    // Dezembro fechado/pago: oficial manda, bruto maior nao reabre.
    assert.equal(FinanCore.resolveOpenCycleBillTotal({
        officialTotal: 3062.01, advanceTotal: 0, statementGrossTotal: 3629.00,
        isCycleOpen: false, isPaid: true
    }), 3062.01);
    // Oficial maior que bruto no ciclo aberto continua valendo.
    assert.equal(FinanCore.resolveOpenCycleBillTotal({
        officialTotal: 1004.36, advanceTotal: 0, statementGrossTotal: 900.00,
        isCycleOpen: true, isPaid: false
    }), 1004.36);
});

test('Sintética de gap-fill que duplica parcela real gravada sai da soma da fatura', () => {
    // Jan/2027 real: sync parcial trouxe a parcela de fev, o gap-fill gerou
    // a de jan com descrição truncada e a real de jan já estava gravada.
    const real = {
        id: 1, fitid: 'pluggy_real', bankId: 'bank_pluggy_d7900258',
        month: '2027-01', cycleMonth: '2027-01', type: 'expense',
        desc: 'CABIDE ROSA MODA FEMIN (•••• 6240)', amount: 100,
        purchase_date: '2026-12-09', tx_group: 'CARD_EXPENSE',
        raw_data: { creditCardMetadata: { installmentNumber: 1, totalInstallments: 3, purchaseDate: '2026-12-09' } }
    };
    const synthetic = {
        id: 'syn_x_p1', fitid: 'pluggy_syn_x_p1', bankId: 'bank_pluggy_d7900258',
        month: '2027-01', cycleMonth: '2027-01', type: 'expense',
        desc: 'CABIDE ROSA MODA (•••• 6240)', amount: 100, inst: '1/3',
        purchase_date: '2026-12-09', tx_group: 'CARD_EXPENSE',
        isSyntheticGapFill: true, installment_number: 1, total_installments: 3
    };
    const futureSynthetic = { ...synthetic, id: 'syn_x_p3', fitid: 'pluggy_syn_x_p3', month: '2027-03', cycleMonth: '2027-03', inst: '3/3', installment_number: 3 };
    const deduped = FinanCore.dedupeSyntheticInstallments([real, synthetic, futureSynthetic]);
    assert.deepEqual(deduped.map(t => t.id), [1, 'syn_x_p3']);

    // No motor homologado, a duplicada não infla o total do ciclo.
    const bills = pluggySync.calculateHomologatedCardBills([
        { ...real, accountType: 'CREDIT', settlementPhase: 'IN_CYCLE' },
        { ...synthetic, accountType: 'CREDIT', settlementPhase: 'IN_CYCLE' }
    ], [], { closingDay: 2, dueDay: 7 }, { month: '2026-12', day: 24 });
    assert.equal(bills.get('2027-01').total_amount, 100);
});

test('Sintética com 2 centavos de diferença só sai com identidade forte completa', () => {
    // Resíduo real de jan/2027: sintética truncada R$ 19,98 contra real
    // R$ 20,00, mesmo banco/ciclo/compra/parcela e descrição por prefixo.
    const real = {
        id: 2, fitid: 'pluggy_real_ml', bankId: 'bank_pluggy_d7900258',
        month: '2027-01', cycleMonth: '2027-01', type: 'expense',
        desc: 'MERCADOLIVRE*MERCADOLI (•••• 0845)', amount: 20,
        purchase_date: '2026-11-15', tx_group: 'CARD_EXPENSE',
        raw_data: { creditCardMetadata: { installmentNumber: 2, totalInstallments: 3, purchaseDate: '2026-11-15' } }
    };
    const synthetic = {
        id: 'syn_ml_p2', fitid: 'pluggy_syn_ml_p2', bankId: 'bank_pluggy_d7900258',
        month: '2027-01', cycleMonth: '2027-01', type: 'expense',
        desc: 'MERCADOLIVRE*MERC (•••• 0845)', amount: 19.98, inst: '2/3',
        purchase_date: '2026-11-15', tx_group: 'CARD_EXPENSE',
        isSyntheticGapFill: true, installment_number: 2, total_installments: 3
    };
    assert.deepEqual(
        FinanCore.dedupeSyntheticInstallments([real, synthetic]).map(t => t.id), [2]);

    // Controles negativos: 3 centavos, sem data de compra e compra diferente
    // mantêm a sintética como previsão.
    const threeCents = { ...synthetic, id: 'syn_ml_3c', amount: 19.97 };
    const noPurchase = { ...synthetic, id: 'syn_ml_sem_compra', purchase_date: '' };
    const otherPurchase = { ...synthetic, id: 'syn_ml_outra_compra', purchase_date: '2026-11-16' };
    assert.deepEqual(
        FinanCore.dedupeSyntheticInstallments([real, threeCents, noPurchase, otherPurchase]).map(t => t.id),
        [2, 'syn_ml_3c', 'syn_ml_sem_compra', 'syn_ml_outra_compra']);
});

test('Sintética só futura não reabre dezembro pago nem infla janeiro e fevereiro', () => {
    const cfg = { closingDay: 2, dueDay: 7 };
    const cardBase = {
        accountType: 'CREDIT', isCreditCardTx: true, tx_group: 'CARD_EXPENSE',
        type: 'expense', accountId: 'acc_mp', bankId: 'bank_pluggy_d7900258',
        cardNumber: '6240'
    };
    const expanded = pluggySync.fillInstallmentGaps([
        { ...cardBase, id: 'dec-spot', desc: 'Compras dezembro', amount: 3062.01,
          rawDate: '2026-11-20', purchase_date: '2026-11-20',
          month: '2026-12', cycleMonth: '2026-12' },
        { id: 'pay-dec', accountType: 'BANK', isCreditCardTx: false, type: 'expense',
          desc: 'Pagamento de fatura Cartão de crédito', amount: 3062.01,
          rawDate: '2026-12-03', purchase_date: '2026-12-03' },
        { ...cardBase, id: 'jan-real', desc: 'CABIDE ROSA MODA FEMIN (•••• 6240)',
          amount: 100, inst: '1/3', month: '2027-01', cycleMonth: '2027-01',
          purchase_date: '2026-12-09', rawPurchaseDate: '2026-12-09',
          creditCardMetadata: { installmentNumber: 1, totalInstallments: 3, purchaseDate: '2026-12-09' } },
        { ...cardBase, id: 'feb-real', desc: 'CABIDE ROSA MODA (•••• 6240)',
          amount: 100, inst: '2/3', month: '2027-02', cycleMonth: '2027-02',
          purchase_date: '2026-12-09', rawPurchaseDate: '2026-12-09',
          creditCardMetadata: { installmentNumber: 2, totalInstallments: 3, purchaseDate: '2026-12-09' } }
    ], cfg);

    const grossByMonth = {};
    expanded.filter(t => t.tx_group === 'CARD_EXPENSE').forEach(t => {
        grossByMonth[t.cycleMonth] = Number(((grossByMonth[t.cycleMonth] || 0) + t.amount).toFixed(2));
    });
    assert.deepEqual(grossByMonth, {
        '2026-12': 3062.01, '2027-01': 100, '2027-02': 100, '2027-03': 100
    });

    const bills = pluggySync.calculateHomologatedCardBills(expanded, [
        { month: '2026-12', totalAmount: 3062.01, dueDate: '2026-12-07', billClosingDate: '2026-12-02' },
        { month: '2027-01', totalAmount: 100, dueDate: '2027-01-07', billClosingDate: '2027-01-02' },
        { month: '2027-02', totalAmount: 100, dueDate: '2027-02-07', billClosingDate: '2027-02-02' }
    ], cfg, { month: '2026-12', day: 24 });
    assert.equal(bills.get('2026-12').total_amount, 3062.01);
    assert.equal(bills.get('2026-12').pending_amount, 0);
    assert.equal(bills.get('2026-12').status, 'PAID');
    assert.equal(bills.get('2027-01').total_amount, 100);
    assert.equal(bills.get('2027-02').total_amount, 100);
});

test('Ciclo aberto: adiantamento nao soma no total, entra no pago', () => {
    // Jan/2027 real apos sync: credit_bills total liquido antigo 2627.15,
    // bruto extrato 4011.06, adiantado banco 1427, espelho 1227.
    const total = FinanCore.resolveOpenCycleBillTotal({
        officialTotal: 2627.15, advanceTotal: 1427, statementGrossTotal: 4011.06,
        isCycleOpen: true, isPaid: false
    });
    assert.equal(total, 4011.06);
    assert.equal(Number((total - 1427).toFixed(2)), 2584.06);
    // Com credit_bills ja bruto, total nao infla de novo.
    assert.equal(FinanCore.resolveOpenCycleBillTotal({
        officialTotal: 4011.06, advanceTotal: 1427, statementGrossTotal: 4011.06,
        isCycleOpen: true, isPaid: false
    }), 4011.06);
});

test('Sintetica duplicada com purchaseDate UTC x local sai da soma', () => {
    // MERCADOLIVRE 7.07 e 20.17 de jan/2027 duplicados como sintetica:
    // real purchase_date local 2026-08-25, meta/sintetica UTC 2026-08-26.
    const real = {
        id: 1, fitid: 'pluggy_real707', bankId: 'bank_pluggy_d7900258',
        month: '2027-01', cycleMonth: '2027-01', type: 'expense',
        desc: 'MERCADOLIVRE*MERC (•••• 0845)', amount: 7.07,
        purchase_date: '2026-08-25 21:44:55-03', tx_group: 'CARD_EXPENSE',
        raw_data: { creditCardMetadata: { installmentNumber: 5, totalInstallments: 12, purchaseDate: '2026-08-26T00:44:55.000Z' } }
    };
    const synthetic = {
        id: 'syn_x_p5', fitid: 'pluggy_syn_x_p5', bankId: 'bank_pluggy_d7900258',
        month: '2027-01', cycleMonth: '2027-01', type: 'expense',
        desc: 'MERCADOLIVRE*MERC (•••• 0845)', amount: 7.07,
        purchase_date: '2026-08-26T00:44:55.000Z', tx_group: 'CARD_EXPENSE',
        isSyntheticGapFill: true,
        creditCardMetadata: { installmentNumber: 5, totalInstallments: 12, purchaseDate: '2026-08-26T00:44:55.000Z' }
    };
    const kept = FinanCore.dedupeSyntheticInstallments([real, synthetic]);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].fitid, 'pluggy_real707');
});
