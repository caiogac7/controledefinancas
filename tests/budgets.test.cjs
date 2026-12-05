const test = require('node:test');
const assert = require('node:assert/strict');
const FinanBudgets = require('../js/budgets.js');

test('evaluateBudgetRow detecta normal (<80%), alerta (80%) e estouro (100%+)', () => {
    const ok = FinanBudgets.evaluateBudgetRow({ category_name: 'Transporte', monthly_limit: 500 }, 300);
    assert.equal(ok.pct, 60);
    assert.equal(ok.alertLevel, 'ok');
    assert.equal(ok.remaining, 200);

    const warn = FinanBudgets.evaluateBudgetRow({ category_name: 'Alimentação', monthly_limit: 1000, alert_threshold_pct: 80 }, 800);
    assert.equal(warn.pct, 80);
    assert.equal(warn.alertLevel, 'warning');

    const exc = FinanBudgets.evaluateBudgetRow({ category_name: 'Lazer', monthly_limit: 400 }, 450);
    assert.equal(exc.pct, 112.5);
    assert.equal(exc.alertLevel, 'exceeded');
    assert.equal(exc.remaining, -50);
});

test('computeBudgetAlerts ignora receitas e ajustes de saldo e contabiliza faturas consolidadas', () => {
    const budgets = [
        { category_name: 'Alimentação', monthly_limit: 500, alert_threshold_pct: 80 },
        { category_name: 'Cartão', monthly_limit: 1000, alert_threshold_pct: 80 },
        { category_name: 'SemLimite', monthly_limit: 0 }
    ];
    const txs = [
        { type: 'expense', cat: 'Alimentação', amount: 420 },
        { type: 'income', cat: 'Alimentação', amount: 2000 },
        { type: 'expense', cat: 'Saldo Inicial', isInitialBalance: true, amount: 900 },
        { type: 'expense', cat: 'Cartão', isConsolidatedBill: true, total_amount: 1050, amount: 1050 }
    ];
    const report = FinanBudgets.computeBudgetAlerts(budgets, txs);
    assert.equal(report.items.length, 2);
    assert.equal(report.warningCount, 1);
    assert.equal(report.exceededCount, 1);
    assert.equal(report.totalLimit, 1500);
    assert.equal(report.totalSpent, 1470);
});
