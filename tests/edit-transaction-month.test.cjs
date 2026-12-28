const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const FinanCore = require('../js/finance-core.js');

const root = path.join(__dirname, '..');
const appJs = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');

test('abrir edição de lançamento de mês futuro mantém mês/ano reais', () => {
    const txs = [
        { id: 123, desc: 'Premiação', month: '2026-10', amount: 550 },
        { id: 123, desc: 'Premiação', month: '2027-02', amount: 550 },
    ];
    // Clicado na visão de Fev/2027: abre a ocorrência de Fev, não a antiga.
    const tx = FinanCore.resolveTransactionForEdit(txs, 123, '2027-02');
    assert.equal(tx.month, '2027-02');

    // Mês fora das opções (lista cortada) entra ordenado e rotulado.
    const months = FinanCore.ensureMonthOption(
        [{ key: '2026-10', label: 'Out 2026' }, { key: '2026-11', label: 'Nov 2026' }],
        tx.month
    );
    assert.deepEqual(months.map(m => m.key), ['2026-10', '2026-11', '2027-02']);
    assert.equal(months[2].label, 'Fev 2027');
});

test('formatos legados de mês normalizam para YYYY-MM', () => {
    assert.equal(FinanCore.normalizeTxMonthKey('2027-02'), '2027-02');
    assert.equal(FinanCore.normalizeTxMonthKey('2027-2'), '2027-02');
    assert.equal(FinanCore.normalizeTxMonthKey('02/2027'), '2027-02');
    assert.equal(FinanCore.normalizeTxMonthKey('Fev 2027'), '2027-02');
    assert.equal(FinanCore.normalizeTxMonthKey('2027-02-07'), '2027-02');
    assert.equal(FinanCore.normalizeTxMonthKey(''), '');
    assert.equal(FinanCore.normalizeTxMonthKey('lixo'), '');
});

test('salvar edição de valor sem tocar no mês não move o lançamento', () => {
    // Formulário com o mês real: mantém.
    assert.equal(FinanCore.resolveSaveMonth('2027-02', '2027-02'), '2027-02');
    // Campo vazio/inválido: mantém o original, nunca cai na primeira opção.
    assert.equal(FinanCore.resolveSaveMonth('', '2027-02'), '2027-02');
    assert.equal(FinanCore.resolveSaveMonth('NaN-NaN', '2027-02'), '2027-02');
});

test('trocar o mês move para o mês escolhido', () => {
    assert.equal(FinanCore.resolveSaveMonth('2027-03', '2027-02'), '2027-03');
    const months = FinanCore.ensureMonthOption(
        [{ key: '2027-02', label: 'Fev 2027' }],
        FinanCore.resolveSaveMonth('2027-03', '2027-02')
    );
    assert.deepEqual(months.map(m => m.key), ['2027-02', '2027-03']);
});

test('app.js usa os helpers na edição e preserva seleção do select de mês', () => {
    assert.match(appJs, /resolveTransactionForEdit\(transactions, id, activeMonthKey\)/);
    assert.match(appJs, /resolveSaveMonth\(document\.getElementById\('tx-month'\)\.value, editingTxOriginalMonth\)/);
    assert.match(appJs, /ensureMonthOption\(MONTHS, txMonthKey\)/);
    assert.match(appJs, /const prevValue = sel\.value;/);
    assert.match(appJs, /setSelectValueEnsuringOption\(\s*document\.getElementById\('tx-month'\)/);
});
