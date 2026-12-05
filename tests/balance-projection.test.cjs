const test = require('node:test');
const assert = require('node:assert/strict');
const FinanCore = require('../js/finance-core.js');
const FinanProjection = require('../js/balance-projection.js');

test('projectDailyBalance separa realizado até hoje e projetado depois com parcelas e recorrente fixa', () => {
    const banks = [
        { id: 'bank_main', type: 'CHECKING', initialBalance: 1000, includeInTotal: true }
    ];
    const txs = [
        { id: 1, month: '2026-12', day: 3, type: 'expense', amount: 200, paid: true, bankId: 'bank_main' },     // realizado dia 3 -> 800
        { id: 2, month: '2026-12', day: 10, type: 'expense', inst: '2/5', amount: 300, paid: false, bankId: 'bank_main' }, // parcela dia 10 -> 500
        { id: 3, month: '2026-12', day: 15, type: 'expense', inst: 'Fixa', amount: 150, paid: false, bankId: 'bank_main' }, // fixa dia 15 -> 350
        { id: 4, month: '2026-12', day: 20, type: 'income', amount: 500, paid: false, bankId: 'bank_main' }      // receita dia 20 -> 850
    ];

    const res = FinanCore.projectDailyBalance(txs, banks, '2026-12', { referenceDate: '2026-12-05' });
    assert.equal(res.cutoffDay, 5);
    assert.equal(res.startingBalance, 1000);
    assert.equal(res.points[2].realizedBalance, 800); // dia 3
    assert.equal(res.points[4].realizedBalance, 800); // dia 5 (junção)
    assert.equal(res.points[4].projectedBalance, 800);
    assert.equal(res.points[9].realizedBalance, null); // dia 10 é futuro
    assert.equal(res.points[9].projectedBalance, 500);
    assert.equal(res.points[14].projectedBalance, 350);
    assert.equal(res.endingBalance, 850);
    assert.equal(res.hasNegativeProjection, false);
});

test('projectDailyBalance reflete fatura de cartão vencendo após hoje', () => {
    const banks = [
        { id: 'bank_mp', type: 'CHECKING', initialBalance: 2000, includeInTotal: true },
        { id: 'card_mp', type: 'CREDIT' }
    ];
    const txs = [
        { id: 10, month: '2026-12', day: 12, type: 'expense', bankId: 'card_mp', amount: 250, paid: true }, // compra cartão ignorada
        {
            id: 11,
            month: '2026-12',
            day: 12,
            type: 'expense',
            bankId: 'card_mp',
            isConsolidatedBill: true,
            total_amount: 1200,
            paid_amount: 200,
            pending_amount: 1000
        }
    ];

    const res = FinanCore.projectDailyBalance(txs, banks, '2026-12', { referenceDate: '2026-12-05' });
    // Pago de 200 ocorreu em <= dia 5 (realizado), restante de 1000 cai no vencimento dia 12
    assert.equal(res.points[4].balance, 1800);
    assert.equal(res.points[11].projectedBalance, 800);
    assert.equal(res.endingBalance, 800);
});

test('projectDailyBalance projeta corretamente virada de mês (Dezembro -> Janeiro)', () => {
    const banks = [{ id: 'bank_1', type: 'CHECKING', initialBalance: 500, includeInTotal: true }];
    const txs = [
        { id: 21, month: '2026-12', day: 10, type: 'income', amount: 1000, paid: false, bankId: 'bank_1' },
        { id: 22, month: '2026-12', day: 20, type: 'expense', amount: 400, paid: false, bankId: 'bank_1' },
        { id: 23, month: '2027-01', day: 5, type: 'expense', inst: 'Fixa', amount: 300, paid: false, bankId: 'bank_1' }
    ];

    const jan = FinanCore.projectDailyBalance(txs, banks, '2027-01', { referenceDate: '2026-12-05' });
    assert.equal(jan.cutoffDay, 0);
    assert.equal(jan.startingBalance, 1100); // 500 + 1000 - 400
    assert.equal(jan.points[4].projectedBalance, 800); // dia 5 de Jan após -300
    assert.equal(jan.endingBalance, 800);
});

test('projectDailyBalance sinaliza saldo negativo e dia mínimo corretamente + datasets de gráfico', () => {
    const banks = [{ id: 'bank_1', type: 'CHECKING', initialBalance: 300, includeInTotal: true }];
    const txs = [
        { id: 31, month: '2026-12', day: 8, type: 'expense', amount: 750, paid: false, bankId: 'bank_1' },
        { id: 32, month: '2026-12', day: 25, type: 'income', amount: 1000, paid: false, bankId: 'bank_1' }
    ];

    const res = FinanCore.projectDailyBalance(txs, banks, '2026-12', { referenceDate: '2026-12-05' });
    assert.equal(res.hasNegativeProjection, true);
    assert.equal(res.minBalance, -450);
    assert.equal(res.minDay, 8);
    assert.equal(res.endingBalance, 550);

    const chart = FinanProjection.buildChartDatasets(res);
    assert.equal(chart.labels.length, 31);
    assert.equal(chart.projected[7], -450);
});
