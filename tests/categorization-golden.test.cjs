const test = require('node:test');
const assert = require('node:assert/strict');

const {
    resolveCategory, isIntermediaryCnpj, isIntermediaryDesc, strongDescriptionCategory
} = require('../api/_categorization.js');
const {
    mapCnaeToCategory, resolveCategoriesByCnpjDetailed, MAPPING_VERSION, NEGATIVE_CACHE_CATEGORY
} = require('../api/_cnpj-categorizer.js');
const {
    mapPluggyCategory, fillInstallmentGaps, extractPluggyVaultBalance, fetchPagedBankStatements
} = require('../api/pluggy-sync.js');

function makeCnpj(base12) {
    const calc = (base, weights) => {
        const sum = weights.reduce((acc, w, i) => acc + Number(base[i]) * w, 0);
        const mod = sum % 11;
        return mod < 2 ? 0 : 11 - mod;
    };
    const d1 = calc(base12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    const d2 = calc(base12 + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    return `${base12}${d1}${d2}`;
}
const CNPJ_LOJA = makeCnpj('112223330001'); // raiz não-intermediária

test('golden N1/N7/N8: precedência descrição > marketplace > CNPJ > Pluggy > fallback', () => {
    const cases = [
        // [input, categoria, source]
        [{ desc: 'MERCADOLIVRE*WINNER', pluggyMappedCategory: 'Transporte', cnpj: '03007331000141', cnpjCategory: 'Transporte' }, 'Compras', 'marketplace'],
        [{ desc: 'SHOPEE*LOJA X', pluggyMappedCategory: 'Outros', cnpj: '35635824000112', cnpjCategory: 'Casa' }, 'Compras', 'marketplace'],
        [{ desc: 'MP*VITORCARNES', pluggyMappedCategory: 'Compras', cnpj: '10573521000191', cnpjCategory: 'Outros' }, 'Alimentação', 'description'],
        [{ desc: 'POSTO VALE PARAISO', pluggyMappedCategory: 'Compras', cnpj: CNPJ_LOJA, cnpjCategory: 'Compras' }, 'Transporte', 'description'],
        [{ desc: 'LOJA GENERICA', pluggyMappedCategory: 'Compras', cnpj: CNPJ_LOJA, cnpjCategory: 'Saúde' }, 'Saúde', 'cnpj'],
        [{ desc: 'LOJA GENERICA', pluggyMappedCategory: 'Saúde', cnpj: CNPJ_LOJA, cnpjCategory: 'Transporte' }, 'Saúde', 'pluggy'],
        [{ desc: 'LOJA GENERICA', pluggyMappedCategory: 'Outros', cnpj: '03007331000141', cnpjCategory: 'Transporte' }, 'Outros', 'fallback'],
        [{ desc: 'PIX RECEBIDO LOJA', pluggyMappedCategory: 'Transferências' }, 'Transferências', 'pluggy'],
        [{ desc: 'DESCONHECIDO XYZ', pluggyMappedCategory: 'Outros' }, 'Outros', 'fallback'],
        [{ desc: 'MERCADOLIVRE*WINNER', pluggyMappedCategory: 'Compras', currentCategory: 'Pets', categorySource: 'manual' }, 'Pets', 'manual']
    ];
    cases.forEach(([input, category, source]) => {
        assert.deepEqual(resolveCategory({ isExpense: true, ...input }), { category, source }, JSON.stringify(input));
    });
    assert.equal(isIntermediaryCnpj('03.007.331/0001-41'), true);
    assert.equal(isIntermediaryCnpj('10573521000515'), true); // filial mesma raiz
    assert.equal(isIntermediaryCnpj(CNPJ_LOJA), false);
    assert.equal(isIntermediaryDesc('MP*VITORCARNES'), true);
    assert.equal(strongDescriptionCategory('IFD*CAVANA BURGU'), 'Alimentação');
});

test('golden N1: divisão CNAE 52 não é Transporte; 49 continua', () => {
    assert.equal(mapCnaeToCategory('5211701', 'Armazenamento'), 'Outros');
    assert.equal(mapCnaeToCategory('5250803', 'Logística de transporte de carga'), 'Outros');
    assert.equal(mapCnaeToCategory('4921301', 'Transporte rodoviário coletivo de passageiros'), 'Transporte');
    assert.equal(mapCnaeToCategory('4731800', 'Combustíveis'), 'Transporte');
});

test('golden N7: fallback Pluggy sem Compras genérico', () => {
    assert.equal(mapPluggyCategory('', 'DESCONHECIDO XYZ', true), 'Outros');
    assert.equal(mapPluggyCategory('Transfers', 'PIX ENVIADO', true), 'Transferências');
    assert.equal(mapPluggyCategory('', 'PIX 123 LOJA', true), 'Transferências');
    assert.equal(mapPluggyCategory('Taxes', 'DARF', true), 'Outros');
    assert.equal(mapPluggyCategory('Shopping', 'LOJA X', true), 'Compras');
    assert.equal(mapPluggyCategory('', 'MERCADOLIVRE*WINNER', true), 'Compras');
    assert.equal(mapPluggyCategory('', 'SHOPEE*ABC', true), 'Compras');
});

test('N6: cache exige mapping_version atual e TTL; chunk na leitura', async () => {
    const origFetch = global.fetch;
    const readUrls = [];
    const cnpjs = Array.from({ length: 250 }, (_, i) => makeCnpj(String(100000000000 + i * 37).slice(0, 12)));
    global.fetch = async (url) => {
        const u = String(url);
        if (u.includes('cnpj_category_cache')) {
            readUrls.push(u);
            const now = new Date().toISOString();
            const old = new Date(Date.now() - 400 * 24 * 3600 * 1000).toISOString();
            return {
                ok: true,
                json: async () => ([
                    { cnpj: cnpjs[0], category: 'Saúde', mapping_version: MAPPING_VERSION, updated_at: now },
                    { cnpj: cnpjs[1], category: 'Transporte', mapping_version: 1, updated_at: now },
                    { cnpj: cnpjs[2], category: 'Casa', mapping_version: MAPPING_VERSION, updated_at: old },
                    { cnpj: cnpjs[3], category: NEGATIVE_CACHE_CATEGORY, mapping_version: MAPPING_VERSION, updated_at: now }
                ])
            };
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    try {
        const detailed = await resolveCategoriesByCnpjDetailed(cnpjs, {
            supabaseUrl: 'https://example.supabase.co', serviceKey: 'k', maxExternalLookups: 0
        });
        assert.equal(readUrls.length, 3); // 250 em chunks de 100
        assert.equal(detailed.categories.get(cnpjs[0]), 'Saúde');
        assert.equal(detailed.categories.has(cnpjs[1]), false); // versão antiga ignorada
        assert.equal(detailed.categories.has(cnpjs[2]), false); // TTL positivo vencido
        assert.ok(detailed.unresolvable.includes(cnpjs[3])); // cache negativo fresco
        assert.equal(detailed.truncated, true); // resto não tentado (limite 0)
    } finally { global.fetch = origFetch; }
});

test('N6/N10: fallback entre provedores, cache negativo e deadline global', async () => {
    const origFetch = global.fetch;
    let cacheWrite = null;
    global.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes('cnpj_category_cache') && u.includes('on_conflict')) {
            cacheWrite = JSON.parse(opts.body);
            return { ok: true, status: 201, json: async () => [] };
        }
        if (u.includes('cnpj_category_cache')) return { ok: true, json: async () => [] };
        if (u.includes('minhareceita.org')) {
            // Primeiro provedor sem CNAE: não encerra a busca.
            return { ok: true, json: async () => ({ cnpj: CNPJ_LOJA, razao_social: 'LOJA', cnae_fiscal: '', cnae_fiscal_descricao: '' }) };
        }
        if (u.includes('brasilapi.com.br')) {
            return { ok: true, json: async () => ({ cnpj: CNPJ_LOJA, razao_social: 'DROGARIA', cnae_fiscal: 4771701, cnae_fiscal_descricao: 'Farmacêuticos' }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    try {
        const detailed = await resolveCategoriesByCnpjDetailed([CNPJ_LOJA], {
            supabaseUrl: 'https://example.supabase.co', serviceKey: 'k'
        });
        assert.equal(detailed.categories.get(CNPJ_LOJA), 'Saúde');
        assert.equal(cacheWrite[0].mapping_version, MAPPING_VERSION);

        // Todos os provedores falham -> cache negativo curto gravado.
        global.fetch = async (url, opts) => {
            const u = String(url);
            if (u.includes('cnpj_category_cache') && u.includes('on_conflict')) {
                cacheWrite = JSON.parse(opts.body);
                return { ok: true, status: 201, json: async () => [] };
            }
            if (u.includes('cnpj_category_cache')) return { ok: true, json: async () => [] };
            return { ok: false, status: 503, json: async () => ({}) };
        };
        const failed = await resolveCategoriesByCnpjDetailed([CNPJ_LOJA], {
            supabaseUrl: 'https://example.supabase.co', serviceKey: 'k'
        });
        assert.deepEqual(failed.unresolvable, [CNPJ_LOJA]);
        assert.equal(cacheWrite[0].category, NEGATIVE_CACHE_CATEGORY);

        // Deadline curto: segundo lote nem começa, truncated sinalizado.
        global.fetch = async (url, opts) => {
            const u = String(url);
            if (u.includes('cnpj_category_cache')) return { ok: true, json: async () => [] };
            return new Promise((_, reject) => {
                opts?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
                setTimeout(() => reject(new Error('slow')), 5000).unref?.();
            });
        };
        const many = Array.from({ length: 16 }, (_, i) => makeCnpj(String(200000000000 + i * 91).slice(0, 12)));
        const started = Date.now();
        const timed = await resolveCategoriesByCnpjDetailed(many, {
            supabaseUrl: 'https://example.supabase.co', serviceKey: 'k', deadlineMs: 80
        });
        assert.ok(Date.now() - started < 2000, 'deadline respeitado');
        assert.equal(timed.truncated, true);
        assert.ok(timed.notAttempted.length >= 8);
    } finally { global.fetch = origFetch; }
});

test('N1: CNPJ intermediário nem consulta provedor', async () => {
    const origFetch = global.fetch;
    let calls = 0;
    global.fetch = async () => { calls += 1; return { ok: true, json: async () => [] }; };
    try {
        const detailed = await resolveCategoriesByCnpjDetailed(['03007331000141'], {
            supabaseUrl: 'https://example.supabase.co', serviceKey: 'k'
        });
        assert.equal(calls, 0);
        assert.deepEqual(detailed.unresolvable, ['03007331000141']);
        assert.deepEqual(detailed.notAttempted, []);
    } finally { global.fetch = origFetch; }
});

test('N3/N14: séries distintas não colidem, gêmea não é descartada, sintética limpa', () => {
    const base = {
        accountType: 'CREDIT', tx_group: 'CARD_EXPENSE', type: 'expense',
        accountId: 'acc1', cardNumber: '0845', amount: 100, inst: '1/3',
        cycleMonth: '2026-11', month: '2026-11',
        raw_data: { merchant: { cnpj: '03007331000141' } },
        merchant_data: { cnpj: '03007331000141' },
        creditCardMetadata: { installmentNumber: 1, totalInstallments: 3, billId: 'bill-nov' }
    };
    const txs = [
        { ...base, id: 'a1', desc: 'MERCADOLIVRE*LOJAALPHA', rawPurchaseDate: '2026-11-02' },
        { ...base, id: 'b1', desc: 'MERCADOLIVRE*LOJABETA', rawPurchaseDate: '2026-11-03' },
        { ...base, id: 'c1', desc: 'MERCADOLIVRE*LOJAALPHA', rawPurchaseDate: '2026-10-02', cycleMonth: '2026-10', month: '2026-10' },
        // Gêmea idêntica da primeira: parcela duplicada na mesma série.
        { ...base, id: 'a1-twin', desc: 'MERCADOLIVRE*LOJAALPHA', rawPurchaseDate: '2026-11-02' }
    ];
    const expanded = fillInstallmentGaps(txs, { closingDay: 3, dueDay: 7 });
    const realIds = expanded.filter(t => !t.isSyntheticGapFill).map(t => t.id).sort();
    assert.deepEqual(realIds, ['a1', 'a1-twin', 'b1', 'c1']); // nada descartado
    const synthetics = expanded.filter(t => t.isSyntheticGapFill);
    assert.equal(synthetics.length, 8); // 4 séries x 2 faltantes
    synthetics.forEach(syn => {
        assert.equal(syn.is_synthetic_gap_fill, true);
        assert.equal(syn.cycle_month, syn.cycleMonth);
        assert.equal(syn.installment_number, Number(syn.inst.split('/')[0]));
        assert.equal(syn.raw_data, null); // sem CNPJ da âncora
        assert.equal(syn.merchant_data, null);
        assert.equal(syn.bill_id, null);
    });
});

test('N11: cofrinho Pluggy sem somar reserved + automático', () => {
    assert.equal(extractPluggyVaultBalance({ type: 'BANK', bankData: { reservedBalances: [{ balance: 300 }, { balance: 50 }] } }), 350);
    assert.equal(extractPluggyVaultBalance({ type: 'BANK', bankData: { automaticallyInvestedBalance: 123.456 } }), 123.46);
    assert.equal(extractPluggyVaultBalance({ type: 'BANK', bankData: { reservedBalances: [{ balance: 300 }], automaticallyInvestedBalance: 300 } }), 300);
    assert.equal(extractPluggyVaultBalance({ type: 'BANK', bankData: {} }), null);
    assert.equal(extractPluggyVaultBalance({ type: 'CREDIT', bankData: { automaticallyInvestedBalance: 10 } }), null);
});

test('N9: fetchPagedBankStatements pagina com ordem e sinaliza teto', async () => {
    const total = 2500;
    const fake = {
        from() {
            const state = { range: [0, 999] };
            const builder = {
                select() { return builder; },
                eq() { return builder; },
                order() { return builder; },
                range(from, to) { state.range = [from, to]; return builder; },
                then(resolve) {
                    const rows = [];
                    for (let i = state.range[0]; i <= Math.min(state.range[1], total - 1); i += 1) rows.push({ id: i });
                    resolve({ data: rows, error: null });
                }
            };
            return builder;
        }
    };
    const paged = await fetchPagedBankStatements(fake, 'u1', 'id');
    assert.equal(paged.rows.length, 2500);
    assert.equal(paged.truncated, false);
    const capped = await fetchPagedBankStatements(fake, 'u1', 'id', { pageSize: 1000, maxRows: 2000 });
    assert.equal(capped.rows.length, 2000);
    assert.equal(capped.truncated, true);
});

test('N8/N9: retroativo corrige passado, respeita manual e pagina', async () => {
    const handler = require('../api/recategorize-cnpj.js');
    const origFetch = global.fetch;
    const patches = [];
    const rows = [
        { id: 1, description: 'MERCADOLIVRE*WINNER', pluggy_category: 'Transporte', category_source: 'cnpj', merchant_data: { cnpj: '03007331000141' }, raw_data: { category: 'Shopping' } },
        { id: 2, description: 'DESCONHECIDO XYZ', pluggy_category: 'Compras', category_source: null, raw_data: {} },
        { id: 3, description: 'MERCADOLIVRE*WINNER', pluggy_category: 'Pets', category_source: 'manual', merchant_data: { cnpj: '03007331000141' }, raw_data: {} },
        { id: 4, description: 'PIX ENVIADO', pluggy_category: 'Compras', category_source: null, raw_data: { category: 'Transfers' } }
    ];
    // 1001 linhas para provar paginação além da primeira página.
    for (let i = 5; i <= 1001; i += 1) {
        rows.push({ id: i, description: 'POSTO X', pluggy_category: 'Transporte', category_source: 'description', raw_data: {} });
    }
    global.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes('/auth/v1/user')) return { ok: true, json: async () => ({ id: 'u1' }) };
        if (u.includes('/rest/v1/bank_statements') && opts?.method === 'PATCH') {
            patches.push({ url: u, body: JSON.parse(opts.body) });
            return { ok: true, status: 204, text: async () => '' };
        }
        if (u.includes('/rest/v1/bank_statements')) {
            const offset = Number(new URL(u).searchParams.get('offset') || 0);
            return { ok: true, json: async () => rows.slice(offset, offset + 1000) };
        }
        return { ok: true, json: async () => [] };
    };
    const res = {
        statusCode: 0, body: null, headers: {},
        setHeader(k, v) { this.headers[k] = v; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
        end() { return this; }
    };
    try {
        await handler({
            method: 'POST',
            headers: { origin: 'https://controledefinancas.vercel.app', authorization: 'Bearer jwt' }
        }, res);
        assert.equal(res.statusCode, 200);
        assert.equal(res.body.scanned, 1001);
        assert.equal(res.body.truncated, false);
        assert.equal(res.body.manualLockedCount, 1);
        const byCategory = Object.fromEntries(patches.map(p => [p.body.pluggy_category, p]));
        assert.ok(byCategory.Compras.url.includes('id=in.(1)')); // Transporte -> Compras (marketplace)
        assert.ok(byCategory.Outros.url.includes('id=in.(2)')); // Compras genérico -> Outros
        assert.ok(byCategory['Transferências'].url.includes('id=in.(4)'));
        assert.ok(!patches.some(p => p.url.includes('(3)') || p.url.includes(',3)') || p.url.includes(',3,'))); // manual intocado
    } finally { global.fetch = origFetch; }
});
