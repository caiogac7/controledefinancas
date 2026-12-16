'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const FinanCore = require('../js/finance-core.js');

// Cenário da auditoria (testes lacuna 5): dez/2026 -> dez/2027 com férias em maio,
// salário menor em junho, PIS em agosto, FGTS em novembro e 13º em dezembro.
test('N4/N5 acumulado dez/2026->dez/2027 fecha e é invariante', () => {
    const transactions = [];
    for (let i = 0; i < 13; i++) {
        const mk = FinanCore.shiftMonthKey('2026-12', i);
        transactions.push({ id: `sal_${mk}`, month: mk, day: 5, type: 'income', amount: 4000, paid: false, bankId: 'bank_mp', desc: 'Salário' });
        transactions.push({ id: `desp_${mk}`, month: mk, day: 10, type: 'expense', amount: 3500, paid: false, bankId: 'bank_mp', desc: 'Despesas do mês' });
    }
    // PIS já lançado de verdade em agosto: o evento não pode duplicar.
    transactions.push({ id: 'pis_real', month: '2027-08', day: 15, type: 'income', amount: 1518, paid: false, bankId: 'bank_mp', desc: 'PIS abono salarial' });

    const proj = FinanCore.computeMonthlyProjection({
        initialBalance: 1000,
        startMonth: '2026-12',
        months: 13,
        basis: 'month_result',
        transactions,
        events: [
            { id: 'ferias27', type: 'vacation', month: '2027-05', amount: 5333.33 },
            { id: 'sal_red_jun', type: 'reduced_salary', month: '2027-06', amount: 2000 },
            { id: 'pis27', type: 'pis', month: '2027-08', amount: 1518 },
            { id: 'fgts27', type: 'fgts', month: '2027-11', amount: 2000 },
            { id: 'decimo27', type: 'thirteenth', month: '2027-12', amount: 4000 }
        ]
    });

    const byMonth = Object.fromEntries(proj.months.map(m => [m.monthKey, m]));
    assert.equal(byMonth['2026-12'].accumulatedBalance, 1500);
    assert.equal(byMonth['2027-04'].accumulatedBalance, 3500);
    assert.equal(byMonth['2027-05'].income, 9333.33); // salário + férias estimadas
    assert.equal(byMonth['2027-05'].accumulatedBalance, 9333.33);
    assert.equal(byMonth['2027-06'].income, 2000); // salário reduzido no retorno
    assert.equal(byMonth['2027-06'].accumulatedBalance, 7833.33);
    assert.equal(byMonth['2027-08'].income, 5518); // PIS real uma vez só
    assert.equal(byMonth['2027-08'].eventsSkipped.length, 1);
    assert.equal(byMonth['2027-08'].eventsSkipped[0].reason, 'real_equivalent');
    assert.equal(byMonth['2027-11'].accumulatedBalance, 13851.33);
    assert.equal(byMonth['2027-12'].accumulatedBalance, 18351.33);
    assert.equal(proj.finalBalance, 18351.33);
    assert.equal(proj.minBalance, 1000);
    assert.equal(proj.minMonthKey, '2026-12');

    // Invariância: acumulado = saldo inicial + soma dos resultados, mês a mês.
    let acc = proj.initialBalance;
    proj.months.forEach(m => {
        acc = FinanCore.round2(acc + m.result);
        assert.equal(m.accumulatedBalance, acc, m.monthKey);
        assert.equal(m.result, FinanCore.round2(m.income - m.expense), m.monthKey);
    });
    assert.equal(proj.totalResult, FinanCore.round2(proj.finalBalance - proj.initialBalance));
});

test('F1 cenário lançado + variável estimada fica separado do lançado', () => {
    const base = {
        initialBalance: 0, startMonth: '2027-01', months: 3,
        monthly: {
            '2027-01': { income: 4000, expense: 2000 },
            '2027-02': { income: 4000, expense: 2000 },
            '2027-03': { income: 4000, expense: 2000 }
        }
    };
    const onlyLaunched = FinanCore.computeMonthlyProjection(base);
    const withVariable = FinanCore.computeMonthlyProjection(
        Object.assign({}, base, { variableExpenseEstimate: 800 }));
    assert.equal(onlyLaunched.finalBalance, 6000);
    assert.equal(withVariable.finalBalance, 3600);
    assert.equal(withVariable.months[0].estimatedExpense, 800);
    assert.equal(withVariable.months[0].hasEstimate, true);
});
