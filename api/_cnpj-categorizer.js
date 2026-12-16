const { isIntermediaryCnpj } = require('./_categorization');

const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';
const MAX_EXTERNAL_CNPJ_LOOKUPS_PER_SYNC = 16;
const BRASIL_API_TIMEOUT_MS = 4500;
// N6: versão do mapeamento CNAE->categoria. Subir a versão invalida o cache
// gravado com mapeamento antigo (ex.: divisão 52 -> Transporte) sem precisar
// limpar a tabela. Linhas legadas sem mapping_version contam como versão 0.
const MAPPING_VERSION = 2;
// TTL geral do cache positivo; 'Outros' (irresolúvel) vale 30 dias como
// "já tentado" para o retroativo terminar; falha de provedor gera cache
// negativo curto para não consumir os lookups de todo sync (starvation).
const POSITIVE_CACHE_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const OUTROS_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NEGATIVE_CACHE_CATEGORY = '__provider_error__';
const CACHE_READ_CHUNK = 100;
// N10: orçamento global padrão do resolver, bem abaixo do maxDuration=30
// das functions (sync ainda tem polling Pluggy + gravações depois).
const DEFAULT_DEADLINE_MS = 12000;

function cleanDigits(raw) {
    return String(raw || '').replace(/\D+/g, '');
}

function isValidCnpj(raw) {
    const digits = cleanDigits(raw);
    if (digits.length !== 14) return false;
    if (/^(\d)\1{13}$/.test(digits)) return false;

    const calcDigit = (base, weights) => {
        let sum = 0;
        for (let i = 0; i < weights.length; i += 1) {
            sum += Number(base[i]) * weights[i];
        }
        const mod = sum % 11;
        return mod < 2 ? 0 : 11 - mod;
    };

    const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const d1 = calcDigit(digits.slice(0, 12), w1);
    const d2 = calcDigit(digits.slice(0, 13), w2);
    return d1 === Number(digits[12]) && d2 === Number(digits[13]);
}

function extractCnpjFromPluggyTx(tx) {
    if (!tx || typeof tx !== 'object') return '';
    const receiver = tx.paymentData?.receiver || tx.payment_data?.receiver || tx.raw_data?.paymentData?.receiver || tx.raw_data?.payment_data?.receiver || {};
    const candidates = [
        tx.merchant?.cnpj, tx.merchant?.taxId, tx.merchant?.document,
        tx.merchant_data?.cnpj, tx.merchant_data?.taxId, tx.merchant_data?.document,
        tx.raw_data?.merchant?.cnpj, tx.raw_data?.merchant?.taxId,
        receiver?.documentNumber?.value, receiver?.documentNumber,
        receiver?.document_number?.value, receiver?.document_number,
        receiver?.taxId, receiver?.cpfCnpj, receiver?.document
    ];

    for (let i = 0; i < candidates.length; i += 1) {
        const digits = cleanDigits(candidates[i]);
        if (isValidCnpj(digits)) return digits;
    }

    const descText = String(tx.desc || tx.description || tx.raw_description || tx.raw_data?.description || '');
    const formattedMatch = descText.match(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/);
    if (formattedMatch) {
        const digits = cleanDigits(formattedMatch[0]);
        if (isValidCnpj(digits)) return digits;
    }
    // CNPJ puro de 14 dígitos na descrição (comum em Pix): os dígitos
    // verificadores filtram números de pedido/protocolo que não são CNPJ.
    const pureMatches = descText.match(/\b\d{14}\b/g) || [];
    for (let i = 0; i < pureMatches.length; i += 1) {
        if (isValidCnpj(pureMatches[i])) return pureMatches[i];
    }

    return '';
}

function mapCnaeToCategory(cnaeCode, cnaeDesc = '', merchantName = '') {
    const code = cleanDigits(cnaeCode).padStart(7, '0');
    const div2 = code.slice(0, 2);
    const group3 = code.slice(0, 3);
    const cls4 = code.slice(0, 4);
    const text = `${String(cnaeDesc || '')} ${String(merchantName || '')}`.toLowerCase();
    const hasCode = /[1-9]/.test(code);

    // O CNAE principal é a fonte mais confiável. Nome fantasia/descrição só
    // desempata quando o código é genérico ou ausente; caso contrário, uma
    // farmácia chamada "Mercado..." ou uma loja de roupas "Alimentos..." seria
    // classificada pela palavra do nome, ignorando a atividade registrada.
    if (hasCode) {
        if (div2 === '56' || cls4 === '4711' || cls4 === '4712' || group3 === '472') return 'Alimentação';
        if (div2 === '86' || cls4 === '4771' || cls4 === '4773') return 'Saúde';
        // N1: divisão 52 (armazenamento/logística) NÃO é Transporte por si
        // só — é o CNAE típico de marketplace/intermediário e jogava compra
        // do Mercado Livre dentro de Transporte.
        if (div2 === '49' || div2 === '50' || div2 === '51' || cls4 === '4731' || cls4 === '4732' || cls4 === '4520' || cls4 === '4530') return 'Transporte';
        if (div2 === '52') return 'Outros';
        if (div2 === '85' || cls4 === '4761') return 'Educação';
        if (div2 === '35' || div2 === '36' || div2 === '61' || cls4 === '4744' || cls4 === '4741' || cls4 === '4784' || div2 === '68') return 'Moradia';
        if (cls4 === '4781' || cls4 === '4782' || cls4 === '4772' || cls4 === '9602') return 'Vestuário';
        if (div2 === '58' || div2 === '59' || div2 === '60' || div2 === '62' || div2 === '63') return 'Lazer';
        if (div2 === '75') return 'Pets';
        if (cls4 === '4753' || cls4 === '4754' || cls4 === '4755' || cls4 === '4759') return 'Casa';
        if (div2 === '45') return 'Transporte';
        if (div2 === '10' || div2 === '11') return 'Alimentação';
        if (div2 === '13' || div2 === '14' || div2 === '15' || div2 === '96') return 'Vestuário';
        if (div2 === '31' || div2 === '81' || div2 === '95') return 'Casa';
        if (div2 === '55' || div2 === '79' || div2 === '90' || div2 === '91' || div2 === '92' || div2 === '93') return 'Lazer';
        if (cls4 === '4742' || cls4 === '4743') return 'Moradia';
        if (cls4 === '4774') return 'Saúde';
        if (cls4 === '4762' || cls4 === '4763') return 'Lazer';
    }

    if (/supermercado|hipermercado|mercearia|padaria|panificadora|restaurante|lanchonete|lanches?|aliment|hortifruti|açougue|acougue|carnes|cafeteria|doceria/.test(text)) return 'Alimentação';
    if (/farmác|farmac|drogaria|médic|medic|clínic|clinic|hospital|odont|dentist|laboratór|laborator|ótica|otica|saúde|saude/.test(text)) return 'Saúde';
    if (/combust[ií]ve|posto|estacionamento|transporte|rodovi|uber|99app|oficina|mecânic|mecanic|autopeç|autopec|pedágio|pedagio/.test(text)) return 'Transporte';
    if (/educa[çc][aã]o|escola|faculdade|universidade|curso|ensino|livraria|papelaria/.test(text)) return 'Educação';
    if (/energia el[ée]trica|saneamento|[áa]gua|telecom|internet|g[áa]s liquefeito|condom[ií]nio|material de constru|ferragens|imobili/.test(text)) return 'Moradia';
    if (/vestu[áa]rio|roupa|confec[çc]|cal[çc]ado|cosm[ée]tico|perfumaria|cabeleireir|barbearia/.test(text)) return 'Vestuário';
    if (/streaming|software|portais|conte[úu]do|assinatura|jogos|cinema|teatro|entretenimento/.test(text)) return 'Lazer';
    if (/veterin[áa]r|pet\s?shop|animais dom[ée]sticos/.test(text)) return 'Pets';
    if (/m[óo]veis|eletrodom[ée]st|utilidades dom[ée]sticas|colch[õo]es|decora[çc]/.test(text)) return 'Casa';

    // Comércio varejista geral / eletrônicos
    if (div2 === '47') return 'Compras';

    return 'Outros';
}

async function fetchJsonWithTimeout(url, timeoutMs = BRASIL_API_TIMEOUT_MS) {
    const budget = Math.max(0, Math.min(BRASIL_API_TIMEOUT_MS, Number(timeoutMs) || 0));
    if (budget <= 0) return { data: null, status: 0, timedOut: true };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budget);
    try {
        const resp = await fetch(url, {
            headers: {
                'Accept': 'application/json',
                'User-Agent': 'ControleFinancas/1.0'
            },
            signal: controller.signal
        });
        if (!resp.ok) return { data: null, status: resp.status, timedOut: false };
        return { data: await resp.json().catch(() => null), status: resp.status, timedOut: false };
    } catch {
        return { data: null, status: 0, timedOut: controller.signal.aborted };
    } finally {
        clearTimeout(timer);
    }
}

async function fetchCnpjFromBrasilApi(cnpj, deadlineAt = Infinity) {
    const safeCnpj = encodeURIComponent(cnpj);
    const providers = [
        {
            url: `https://minhareceita.org/${safeCnpj}`,
            parse: (data) => data && data.cnpj ? ({
                cnpj: cleanDigits(data.cnpj),
                cnaeCode: String(data.cnae_fiscal || ''),
                cnaeDesc: String(data.cnae_fiscal_descricao || ''),
                nomeFantasia: String(data.nome_fantasia || '').trim(),
                razaoSocial: String(data.razao_social || '').trim()
            }) : null
        },
        {
            url: `https://brasilapi.com.br/api/cnpj/v1/${safeCnpj}`,
            parse: (data) => data && data.cnpj ? ({
                cnpj: cleanDigits(data.cnpj),
                cnaeCode: String(data.cnae_fiscal || ''),
                cnaeDesc: String(data.cnae_fiscal_descricao || ''),
                nomeFantasia: String(data.nome_fantasia || '').trim(),
                razaoSocial: String(data.razao_social || '').trim()
            }) : null
        },
        {
            url: `https://publica.cnpj.ws/cnpj/${safeCnpj}`,
            parse: (data) => {
                const est = data?.estabelecimento;
                const doc = cleanDigits(est?.cnpj);
                if (!doc) return null;
                return {
                    cnpj: doc,
                    cnaeCode: String(est?.atividade_principal?.id || ''),
                    cnaeDesc: String(est?.atividade_principal?.descricao || ''),
                    nomeFantasia: String(est?.nome_fantasia || '').trim(),
                    razaoSocial: String(data?.razao_social || '').trim()
                };
            }
        }
    ];

    // N6/N10: fallback entre provedores — CNAE vazio ou categoria 'Outros'
    // num provedor não encerra a busca; tenta o próximo enquanto houver
    // orçamento. Guarda o melhor resultado parcial para cachear 'Outros'
    // só depois de esgotar os provedores dentro do deadline.
    let bestPartial = null;
    for (let i = 0; i < providers.length; i += 1) {
        const remaining = deadlineAt - Date.now();
        if (remaining <= 0) break;
        const { data } = await fetchJsonWithTimeout(providers[i].url, remaining);
        const parsed = providers[i].parse(data);
        // Nunca aceite/cacheie a resposta de outro CNPJ: um provedor pode
        // devolver payload divergente e isso contaminaria o cache.
        if (!parsed || parsed.cnpj !== cnpj) continue;
        const category = mapCnaeToCategory(parsed.cnaeCode, parsed.cnaeDesc, parsed.nomeFantasia || parsed.razaoSocial);
        const row = {
            cnpj: parsed.cnpj || cnpj,
            razao_social: parsed.razaoSocial || null,
            nome_fantasia: parsed.nomeFantasia || null,
            cnae_fiscal: parsed.cnaeCode || null,
            cnae_descricao: parsed.cnaeDesc || null,
            category,
            mapping_version: MAPPING_VERSION,
            updated_at: new Date().toISOString()
        };
        if (category !== 'Outros' && /[1-9]/.test(cleanDigits(parsed.cnaeCode))) return row;
        if (!bestPartial) bestPartial = row;
    }

    return bestPartial;
}

async function resolveCategoriesByCnpjDetailed(cnpjs, { supabaseUrl = DEFAULT_SUPABASE_URL, serviceKey = '', anonKey = '', authHeader = '', maxExternalLookups = MAX_EXTERNAL_CNPJ_LOOKUPS_PER_SYNC, deadlineMs = DEFAULT_DEADLINE_MS, now = Date.now } = {}) {
    const startedAt = now();
    const deadlineAt = startedAt + Math.max(0, Number(deadlineMs) || 0);
    const result = new Map();
    const attempted = new Set();
    const unresolvable = new Set();
    const uniqueCnpjs = Array.from(new Set((Array.isArray(cnpjs) ? cnpjs : []).map(cleanDigits).filter(isValidCnpj)));
    let truncated = false;
    const finish = (notAttempted) => ({
        categories: result,
        attempted: Array.from(attempted),
        unresolvable: Array.from(unresolvable),
        notAttempted: Array.from(notAttempted || []),
        truncated: Boolean(truncated || (notAttempted && notAttempted.length > 0)),
        deadlineExceeded: now() >= deadlineAt && (notAttempted || []).length > 0
    });
    if (uniqueCnpjs.length === 0) return finish([]);

    // N1: intermediário conhecido nem consulta provedor/cache — a categoria
    // dele (logística/financeiro) não descreve a compra. Conta como tentado
    // e irresolúvel por CNPJ para o retroativo terminar.
    const toResolve = [];
    uniqueCnpjs.forEach(cnpj => {
        if (isIntermediaryCnpj(cnpj)) {
            attempted.add(cnpj);
            unresolvable.add(cnpj);
        } else {
            toResolve.push(cnpj);
        }
    });
    if (toResolve.length === 0) return finish([]);

    const cleanUrl = String(supabaseUrl || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
    const key = String(serviceKey || '').trim();
    const readApiKey = key || String(anonKey || '').trim();
    const bearer = key ? `Bearer ${key}` : String(authHeader || '').trim();

    // 1. Cache em lote, em chunks (URL com todos os CNPJs estourava) e só
    // aceitando linha da versão atual do mapeamento dentro do TTL.
    const missing = new Set(toResolve);
    if (readApiKey && bearer) {
        for (let i = 0; i < toResolve.length; i += CACHE_READ_CHUNK) {
            if (now() >= deadlineAt) { truncated = true; break; }
            const chunk = toResolve.slice(i, i + CACHE_READ_CHUNK);
            try {
                const inFilter = chunk.map(c => `"${c}"`).join(',');
                const cacheResp = await fetch(
                    `${cleanUrl}/rest/v1/cnpj_category_cache?select=cnpj,category,updated_at,mapping_version&cnpj=in.(${encodeURIComponent(inFilter)})`,
                    { headers: { 'apikey': readApiKey, 'Authorization': bearer } }
                );
                if (!cacheResp.ok) continue;
                const rows = await cacheResp.json().catch(() => null);
                if (!Array.isArray(rows)) continue;
                rows.forEach(r => {
                    const c = cleanDigits(r?.cnpj);
                    if (!c || !r?.category || !missing.has(c)) return;
                    if (Number(r.mapping_version || 0) !== MAPPING_VERSION) return;
                    const ageMs = now() - Date.parse(r.updated_at || '');
                    if (!Number.isFinite(ageMs) || ageMs < 0) return;
                    const cat = String(r.category);
                    if (cat === NEGATIVE_CACHE_CATEGORY) {
                        if (ageMs < NEGATIVE_CACHE_TTL_MS) {
                            attempted.add(c);
                            unresolvable.add(c);
                            missing.delete(c);
                        }
                        return;
                    }
                    if (cat !== 'Outros' && ageMs < POSITIVE_CACHE_TTL_MS) {
                        result.set(c, cat);
                        attempted.add(c);
                        missing.delete(c);
                    } else if (cat === 'Outros' && ageMs < OUTROS_CACHE_TTL_MS) {
                        result.set(c, 'Outros');
                        attempted.add(c);
                        unresolvable.add(c);
                        missing.delete(c);
                    }
                });
            } catch {
                // Falha no cache nunca aborta a sincronização
            }
        }
    }

    // 2. Externos até maxExternalLookups e até o deadline global (N10).
    const requestedLimit = Number(maxExternalLookups);
    const limitExternal = Math.max(0, Math.min(50, Number.isFinite(requestedLimit) ? requestedLimit : MAX_EXTERNAL_CNPJ_LOOKUPS_PER_SYNC));
    const missingList = Array.from(missing);
    const toFetch = missingList.slice(0, limitExternal);
    let notAttempted = missingList.slice(limitExternal);
    if (toFetch.length === 0) return finish(notAttempted);

    const fetchedRows = [];
    for (let i = 0; i < toFetch.length; i += 8) {
        const chunk = toFetch.slice(i, i + 8);
        if (now() >= deadlineAt) {
            truncated = true;
            notAttempted = [...chunk, ...toFetch.slice(i + 8), ...notAttempted];
            break;
        }
        const batch = await Promise.all(chunk.map(cnpj => fetchCnpjFromBrasilApi(cnpj, deadlineAt)));
        chunk.forEach((cnpj, idx) => {
            attempted.add(cnpj);
            const row = batch[idx];
            if (row && row.cnpj && row.category) {
                result.set(row.cnpj, row.category);
                if (row.category === 'Outros') unresolvable.add(cnpj);
                fetchedRows.push(row);
            } else {
                // N6: cache negativo curto — sem ele, os mesmos CNPJs que
                // falham consomem os lookups de todo sync (starvation).
                unresolvable.add(cnpj);
                fetchedRows.push({
                    cnpj,
                    razao_social: null,
                    nome_fantasia: null,
                    cnae_fiscal: null,
                    cnae_descricao: null,
                    category: NEGATIVE_CACHE_CATEGORY,
                    mapping_version: MAPPING_VERSION,
                    updated_at: new Date(now()).toISOString()
                });
            }
        });
    }

    // S4: grava o cache SOMENTE com service_role. O cache é global
    // (vale para todos os usuários); gravar com JWT de usuário permitia
    // envenenar a categoria de qualquer CNPJ. Sem service key o cache
    // vira só-leitura: a categoria resolvida vale para esta resposta,
    // mas não persiste — configure SUPABASE_SERVICE_ROLE_KEY na Vercel.
    // (deadline do bloco categorização preservado)
    if (fetchedRows.length > 0 && key && now() < deadlineAt + 2000) {
        try {
            await fetch(`${cleanUrl}/rest/v1/cnpj_category_cache?on_conflict=cnpj`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': key,
                    'Authorization': `Bearer ${key}`,
                    'Prefer': 'resolution=merge-duplicates,return=minimal'
                },
                body: JSON.stringify(fetchedRows)
            });
        } catch {
            // Cache opcional em falha transitória
        }
    }

    return finish(notAttempted);
}

async function resolveCategoriesByCnpj(cnpjs, options = {}) {
    const { categories } = await resolveCategoriesByCnpjDetailed(cnpjs, options);
    return categories;
}

module.exports = {
    cleanDigits,
    isValidCnpj,
    extractCnpjFromPluggyTx,
    mapCnaeToCategory,
    resolveCategoriesByCnpj,
    resolveCategoriesByCnpjDetailed,
    MAPPING_VERSION,
    NEGATIVE_CACHE_CATEGORY,
    POSITIVE_CACHE_TTL_MS,
    OUTROS_CACHE_TTL_MS,
    NEGATIVE_CACHE_TTL_MS,
    DEFAULT_DEADLINE_MS
};

