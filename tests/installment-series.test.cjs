const test = require('node:test');
const assert = require('node:assert/strict');
const FinanCore = require('../js/finance-core.js');

test('generateUniqueSeriesId cria IDs distintos e resolveInstallmentSeriesKey isola compras idênticas sem colisão', () => {
    const idA = FinanCore.generateUniqueSeriesId();
    const idB = FinanCore.generateUniqueSeriesId();
    assert.notEqual(idA, idB);
    assert.equal(FinanCore.isLegacySharedSeriesId(idA), false);
    assert.equal(FinanCore.isLegacySharedSeriesId('series_exp_mercadolivre'), true);

    const compraA = {
        type: 'expense',
        desc: 'MERCADOLIVRE*MERCADOLIVRE',
        inst: '1/10',
        amount: 50.00,
        bankId: 'bank_pluggy_1',
        seriesId: idA
    };
    const compraB = {
        type: 'expense',
        desc: 'MERCADOLIVRE*MERCADOLIVRE',
        inst: '1/10',
        amount: 50.00,
        bankId: 'bank_pluggy_1',
        seriesId: idB
    };

    const keyA = FinanCore.resolveInstallmentSeriesKey(compraA);
    const keyB = FinanCore.resolveInstallmentSeriesKey(compraB);
    assert.notEqual(keyA, keyB);
    assert.equal(keyA, `uid:${idA}`);
    assert.equal(keyB, `uid:${idB}`);
});

test('resolveInstallmentSeriesKey diferencia registros legados com mesmo series_exp_* quando têm totais ou valores diferentes', () => {
    const ml8x = {
        type: 'expense',
        desc: 'MERCADOLIVRE*MERCADOLIVRE (•••• 0845)',
        inst: '7/8',
        amount: 25.58,
        bankId: 'bank_pluggy_d7900258',
        series_id: 'series_exp_mercadolivre_mercadolivre_0845'
    };
    const ml12x = {
        type: 'expense',
        desc: 'MERCADOLIVRE*MERCADOLIVRE (•••• 0845)',
        inst: '8/12',
        amount: 41.58,
        bankId: 'bank_pluggy_d7900258',
        series_id: 'series_exp_mercadolivre_mercadolivre_0845'
    };

    assert.notEqual(
        FinanCore.resolveInstallmentSeriesKey(ml8x),
        FinanCore.resolveInstallmentSeriesKey(ml12x)
    );
});
