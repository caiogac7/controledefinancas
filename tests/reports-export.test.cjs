const test = require('node:test');
const assert = require('node:assert/strict');
const FinanReportsExport = require('../js/reports-export.js');

test('buildSafeExportFilename nunca inclui dados sensíveis e normaliza mês/extensão', () => {
    assert.equal(FinanReportsExport.buildSafeExportFilename('2026-12', 'xlsx'), 'relatorio-financeiro-2026-12.xlsx');
    assert.equal(FinanReportsExport.buildSafeExportFilename('2026-11', 'PDF'), 'relatorio-financeiro-2026-11.pdf');
    assert.equal(FinanReportsExport.buildSafeExportFilename('Caio Silva 1234', 'xlsx'), 'relatorio-financeiro-periodo.xlsx');
});

test('buildPeriodReportData consolida receitas, despesas por categoria, saldo e faturas corretamente', () => {
    const data = FinanReportsExport.buildPeriodReportData({
        monthKey: '2026-12',
        monthLabel: 'Dez 2026',
        currentBalance: 1000,
        banks: [{ id: 'card_1', name: 'Cartão XP' }],
        transactions: [
            { type: 'income', day: 5, desc: 'Salário', cat: 'Salário', amount: 5000, paid: true },
            { type: 'income', day: 20, desc: 'Freela', cat: 'Renda Extra', amount: 500, paid: false },
            { type: 'expense', day: 10, desc: 'Mercado', cat: 'Alimentação', amount: 800, paid: true },
            { type: 'expense', day: 15, desc: 'Fatura XP', cat: 'Cartão', bankId: 'card_1', isConsolidatedBill: true, total_amount: 1200, paid_amount: 1199.99, pending_amount: 0.01 }
        ]
    });

    assert.equal(data.totalIncome, 5500);
    assert.equal(data.receivedIncome, 5000);
    assert.equal(data.pendingIncome, 500);
    assert.equal(data.totalExpense, 2000);
    assert.equal(data.paidExpense, 2000); // tolerância <= 0.05 aplicada
    assert.equal(data.pendingExpense, 0);
    assert.equal(data.projectedBalance, 1500);
    assert.equal(data.netFlow, 3500);
    assert.equal(data.expensesByCategory[0].category, 'Cartão');
    assert.equal(data.expensesByCategory[0].pct, 60);
    assert.equal(data.invoices[0].cardName, 'Cartão XP');
    assert.equal(data.invoices[0].status, 'PAID');
});
