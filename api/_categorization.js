'use strict';
// N1/N7/N8: precedência única de categorização (sync + retroativo).
// Ordem: trava manual > descrição forte > marketplace explícito (Compras) >
// CNPJ não-intermediário (só sobre categoria genérica) > Pluggy mapeado >
// fallback Outros/Transferências. CNPJ de intermediário nunca decide.

function normalizeDesc(desc) {
    return String(desc || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/\s+/g, ' ').trim();
}

// Raízes (8 primeiros dígitos) verificadas em fontes públicas das próprias
// empresas/arranjos de pagamento em 16/12/2026. Só a raiz: filiais do mesmo
// grupo também são intermediário. Sem raiz confirmada, vale o padrão de
// descrição abaixo — não inventar CNPJ.
const INTERMEDIARY_CNPJ_ROOTS = new Set([
    '03007331', // Mercado Livre (Ebazar)
    '03361252', // MercadoLivre.com Atividades de Internet
    '03499243', // Ibazar (grupo Mercado Livre)
    '20121850', // Mercado Envios (logística do marketplace)
    '10573521', // Mercado Pago
    '35635824', // Shopee (SHPS Tecnologia)
    '47960950', // Magazine Luiza (marketplace)
    '15436940', // Amazon Serviços de Varejo do Brasil (marketplace)
    '14380200', // iFood
    '19468242', // iFood Pago IP
    '08561701', // PagSeguro/PagBank
    '16501555', // Stone Pagamentos
    '01027058'  // Cielo
]);

// Prefixos típicos de fatura/extrato de marketplace, adquirente e PSP.
// O que vem depois do prefixo é o lojista real (ex.: MP*VITORCARNES).
const INTERMEDIARY_DESC_PATTERN = /^(mp|mercado ?pago|mercado ?livre|mercadolivre|shopee|ifd|ifood|pg|pagseguro|pagbank|stone|stn|cielo|cie|rede|getnet|picpay|pp|pagar\.?me|pgm|adyen|ebanx|sumup|ton|nu ?pay|amazon|amzn|magalu|magazine luiza)\b[\s*]/;
const MARKETPLACE_DESC_PATTERN = /mercado ?livre|mercadolivre|\bshopee\b|\bamazon\b|\bamzn\b|magalu|magazine luiza|aliexpress|\bshein\b/;

function isIntermediaryCnpj(cnpj) {
    const digits = String(cnpj || '').replace(/\D+/g, '');
    return digits.length === 14 && INTERMEDIARY_CNPJ_ROOTS.has(digits.slice(0, 8));
}

function isIntermediaryDesc(desc) {
    return INTERMEDIARY_DESC_PATTERN.test(normalizeDesc(desc));
}

function isExplicitMarketplaceDesc(desc) {
    return MARKETPLACE_DESC_PATTERN.test(normalizeDesc(desc));
}

// Remove o prefixo do intermediário para a regra forte enxergar o lojista.
function stripIntermediaryPrefix(desc) {
    const dn = normalizeDesc(desc);
    const star = dn.indexOf('*');
    if (star > 0 && star <= 16 && INTERMEDIARY_DESC_PATTERN.test(dn)) {
        return dn.slice(star + 1).trim();
    }
    return dn;
}

// Regra forte de descrição: estabelecimento reconhecível pelo nome.
// Retorna null quando a descrição não decide sozinha.
function strongDescriptionCategory(desc) {
    const dn = stripIntermediaryPrefix(desc);
    if (!dn) return null;
    if (/\bposto\b|combust|gasolina|etanol|diesel|estacionamento|pedagio|\buber\b|99app|99pop/.test(dn)) return 'Transporte';
    if (/farmacia|drogaria|\braia\b|pague menos|ultrafarma/.test(dn)) return 'Saúde';
    if (/petshop|pet shop|veterinar/.test(dn)) return 'Pets';
    if (/faculdade|universidade|escola|unicesumar/.test(dn)) return 'Educação';
    if (!dn.includes('mercadolivre') && !dn.includes('mercado pago') &&
        /acougue|carnes|lanche|lanchonete|restaurante|padaria|hortifruti|supermercado|mercearia|ifood|ifd\*|mercado|biscoitao|pizzaria|hamburguer|burguer|burger|burgu|sushi/.test(dn)) return 'Alimentação';
    // Prefixo IFD*/IFOOD* é delivery de comida (farmácia/mercado já
    // teriam vencido acima pelo nome do lojista).
    if (/^(ifd|ifood)\b/.test(normalizeDesc(desc))) return 'Alimentação';
    return null;
}

// Categorias que não carregam informação: CNPJ pode preencher por cima.
const GENERIC_CATEGORIES = new Set(['', 'compras', 'outros', 'shopping', 'transferencias', 'transferência', 'transferencias e pagamentos']);
function isGenericCategory(cat) {
    return GENERIC_CATEGORIES.has(normalizeDesc(cat));
}

function isManualCategorySource(source) {
    return normalizeDesc(source) === 'manual';
}

/**
 * Resolve a categoria final e a origem (category_source).
 * @param {object} input
 * @param {string} input.desc descrição (com ou sem prefixo de intermediário)
 * @param {string} [input.pluggyMappedCategory] categoria já mapeada do Pluggy
 * @param {string} [input.cnpj] CNPJ extraído (14 dígitos)
 * @param {string} [input.cnpjCategory] categoria vinda do CNAE/cache
 * @param {string} [input.currentCategory] categoria atual gravada
 * @param {string} [input.categorySource] origem atual ('manual' = trava)
 * @param {boolean} [input.isExpense]
 */
function resolveCategory(input = {}) {
    const desc = String(input.desc || '');
    const current = String(input.currentCategory || '').trim();
    if (isManualCategorySource(input.categorySource) && current) {
        return { category: current, source: 'manual' };
    }
    if (input.isExpense === false) {
        const mapped = String(input.pluggyMappedCategory || '').trim();
        return { category: mapped || current || 'Outros', source: mapped ? 'pluggy' : 'fallback' };
    }

    const strong = strongDescriptionCategory(desc);
    if (strong) return { category: strong, source: 'description' };

    // Marketplace explícito sem lojista reconhecível: é compra, não é a
    // atividade do intermediário (logística/financeiro) nem "Outros".
    if (isExplicitMarketplaceDesc(desc)) return { category: 'Compras', source: 'marketplace' };

    const mapped = String(input.pluggyMappedCategory || '').trim();
    const cnpjCat = String(input.cnpjCategory || '').trim();
    const cnpjUsable = cnpjCat && cnpjCat !== 'Outros' && !isIntermediaryCnpj(input.cnpj);
    // CNPJ só preenche categoria genérica; categoria específica do Pluggy
    // (ex.: Saúde) não é sobrescrita pelo CNAE.
    if (cnpjUsable && isGenericCategory(mapped || current)) {
        return { category: cnpjCat, source: 'cnpj' };
    }
    if (mapped && !isGenericCategory(mapped)) return { category: mapped, source: 'pluggy' };
    // 'Compras' aqui só vem de sinal explícito de shopping/marketplace no
    // mapPluggyCategory (N7); 'Transferências' idem. Ambos se mantêm.
    if (mapped === 'Compras' || mapped === 'Transferências') return { category: mapped, source: 'pluggy' };
    // N7: desconhecido não vira Compras silenciosamente.
    return { category: 'Outros', source: 'fallback' };
}

module.exports = {
    normalizeDesc,
    INTERMEDIARY_CNPJ_ROOTS,
    isIntermediaryCnpj,
    isIntermediaryDesc,
    isExplicitMarketplaceDesc,
    stripIntermediaryPrefix,
    strongDescriptionCategory,
    isGenericCategory,
    isManualCategorySource,
    resolveCategory
};
