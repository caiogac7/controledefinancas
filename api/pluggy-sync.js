const { applySecureCors, verifyPluggyItemOwnership, getRequestId, logServerError, logServerWarn, sendGenericError } = require('./_security');
const { extractCnpjFromPluggyTx, resolveCategoriesByCnpjDetailed } = require('./_cnpj-categorizer');
const { strongDescriptionCategory, isExplicitMarketplaceDesc, resolveCategory, isManualCategorySource } = require('./_categorization');
const FinanCore = require('../js/finance-core.js');
const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';
const DEFAULT_SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5jcGRnY3hvemlla3d1cmFsd3p4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMwNzIzODAsImV4cCI6MjEwODY0ODM4MH0.sQ2fzs3rRbwVKjHrwa6wAP5mAugKtPIbOeSzbSpxD1Y';

/**
 * Sanitiza URLs vindas de variáveis de ambiente que possam conter formatação Markdown [https://...](https://...)
 */
function sanitizeEnvUrl(rawUrl, fallback = DEFAULT_SUPABASE_URL) {
    if (!rawUrl) return fallback;
    let str = String(rawUrl).trim();
    const mdMatch = str.match(/\((https?:\/\/[^)]+)\)/) || str.match(/(https?:\/\/[^\s\]"')]+)/);
    if (mdMatch && mdMatch[1]) {
        str = mdMatch[1];
    }
    return str.replace(/\/+$/, '') || fallback;
}

function sanitizeEnvSecret(rawSecret, fallback = '') {
    if (!rawSecret) return fallback;
    return String(rawSecret).trim().replace(/^['"`]+|['"`]+$/g, '') || fallback;
}

/**
 * Cliente REST nativo para o Supabase (Node 18+ fetch) sem dependência de pacotes ESM externos.
 *
 * S5: dois modos explícitos e nunca misturados —
 *  - 'user': apikey anon + JWT do usuário. RLS ligado; só enxerga/grava
 *    linhas do próprio usuário. É o modo de pluggy-sync e
 *    invoice-calculator (requisições em nome do usuário logado).
 *  - 'service': service_role, RLS desligado. Só para fluxos
 *    server-to-server sem usuário (pluggy-webhook) e tabelas
 *    server-only (pluggy_items, cache de CNPJ). Exige a chave explícita.
 * A presença de SUPABASE_SERVICE_ROLE_KEY no ambiente NUNCA promove um
 * cliente 'user' a service (esse era o bug S5).
 */
function createSupabaseRestClient(supabaseUrl, apiKey, userJwt, options = {}) {
    const baseUrl = sanitizeEnvUrl(supabaseUrl, DEFAULT_SUPABASE_URL);
    const mode = options.mode || (userJwt ? 'user' : 'service');
    let effectiveKey;
    let bearer;
    if (mode === 'user') {
        if (!userJwt) throw new Error('Cliente Supabase de usuário exige JWT.');
        effectiveKey = sanitizeEnvSecret(
            options.anonKey || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY,
            DEFAULT_SUPABASE_ANON
        );
        bearer = userJwt;
    } else {
        effectiveKey = sanitizeEnvSecret(apiKey || process.env.SUPABASE_SERVICE_ROLE_KEY, '');
        if (!effectiveKey) throw new Error('Cliente Supabase service exige service_role configurada no servidor.');
        bearer = effectiveKey;
    }

    return {
        mode,
        auth: {
            async getUser(jwtToken) {
                const tokenToCheck = jwtToken || userJwt;
                if (!tokenToCheck) return { data: { user: null }, error: new Error('Token de autenticação ausente') };
                const res = await fetch(`${baseUrl}/auth/v1/user`, {
                    headers: {
                        'apikey': sanitizeEnvSecret(
                            process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY,
                            DEFAULT_SUPABASE_ANON
                        ),
                        'Authorization': `Bearer ${tokenToCheck}`
                    }
                });
                if (!res.ok) {
                    // S12: não propagar corpo da resposta de auth no erro.
                    return { data: { user: null }, error: new Error(`Sessão inválida (${res.status})`) };
                }
                const userObj = await res.json();
                return { data: { user: userObj }, error: null };
            }
        },
        from(table) {
            const state = {
                table,
                method: 'GET',
                selectCols: '*',
                filters: [],
                body: null,
                onConflict: null,
                single: false,
                order: null,
                range: null
            };

            const builder = {
                select(cols = '*') {
                    state.method = 'GET';
                    state.selectCols = cols;
                    return builder;
                },
                eq(col, val) {
                    state.filters.push([col, `eq.${val}`]);
                    return builder;
                },
                or(filter) {
                    state.filters.push(['or', `(${filter})`]);
                    return builder;
                },
                in(col, vals) {
                    const list = (Array.isArray(vals) ? vals : []).map(v => `"${String(v).replace(/"/g, '')}"`).join(',');
                    state.filters.push([col, `in.(${list})`]);
                    return builder;
                },
                order(col, opts = {}) {
                    state.order = `${col}.${opts.ascending === false ? 'desc' : 'asc'}`;
                    return builder;
                },
                range(from, to) {
                    state.range = [Number(from) || 0, Number(to) || 0];
                    return builder;
                },
                delete() {
                    state.method = 'DELETE';
                    return builder;
                },
                maybeSingle() {
                    state.single = true;
                    return builder;
                },
                upsert(rows, opts = {}) {
                    state.method = 'UPSERT';
                    state.body = rows;
                    state.onConflict = opts.onConflict || null;
                    return builder;
                },
                update(patch) {
                    state.method = 'PATCH';
                    state.body = patch;
                    return builder;
                },
                then(resolve, reject) {
                    return execute().then(resolve, reject);
                }
            };

            async function execute() {
                const url = new URL(`${baseUrl}/rest/v1/${state.table}`);
                if (state.method === 'GET') {
                    url.searchParams.set('select', state.selectCols);
                }
                if (state.method === 'UPSERT' && state.onConflict) {
                    url.searchParams.set('on_conflict', state.onConflict);
                }
                for (const [k, v] of state.filters) {
                    url.searchParams.append(k, v);
                }
                if (state.method === 'GET' && state.order) {
                    url.searchParams.set('order', state.order);
                }
                if (state.method === 'GET' && state.range) {
                    url.searchParams.set('offset', String(state.range[0]));
                    url.searchParams.set('limit', String(Math.max(0, state.range[1] - state.range[0] + 1)));
                }

                const headers = {
                    'apikey': effectiveKey,
                    'Authorization': `Bearer ${bearer}`,
                    'Content-Type': 'application/json'
                };

                let fetchMethod = 'GET';
                if (state.method === 'UPSERT') {
                    fetchMethod = 'POST';
                    headers['Prefer'] = 'resolution=merge-duplicates,return=minimal';
                } else if (state.method === 'PATCH') {
                    fetchMethod = 'PATCH';
                    headers['Prefer'] = 'return=minimal';
                } else if (state.method === 'DELETE') {
                    fetchMethod = 'DELETE';
                    headers['Prefer'] = 'return=minimal';
                }

                const res = await fetch(url.toString(), {
                    method: fetchMethod,
                    headers,
                    body: state.body ? JSON.stringify(state.body) : undefined
                });

                if (!res.ok) {
                    // S12: erro sem corpo da resposta (pode conter dados
                    // da linha); só tabela, status e código PostgREST.
                    const errBody = await res.json().catch(() => null);
                    const err = new Error(`Supabase ${state.table} (${res.status})`);
                    err.status = res.status;
                    if (errBody?.code) err.code = String(errBody.code).slice(0, 64);
                    return { data: null, error: err };
                }

                if (fetchMethod !== 'GET') {
                    return { data: null, error: null };
                }

                const json = await res.json().catch(() => []);
                if (state.single) {
                    return { data: Array.isArray(json) ? (json[0] || null) : json, error: null };
                }
                return { data: json, error: null };
            }

            return builder;
        }
    };
}

function createUserSupabaseClient(supabaseUrl, userJwt) {
    return createSupabaseRestClient(supabaseUrl, null, userJwt, { mode: 'user' });
}

function createServiceSupabaseClient(supabaseUrl, serviceKey) {
    return createSupabaseRestClient(supabaseUrl, serviceKey, null, { mode: 'service' });
}

const round2 = (num) => Math.round((Number(num || 0) + Number.EPSILON) * 100) / 100;

/**
 * Formata um timestamp ISO completo no fuso America/Sao_Paulo
 */
function getSaoPauloTimestamp() {
    try {
        const now = new Date();
        const str = now.toLocaleString('en-CA', { timeZone: 'America/Sao_Paulo', hour12: false });
        const [dPart, tPart] = str.replace(',', '').trim().split(/\s+/);
        if (dPart && tPart && /^\d{4}-\d{2}-\d{2}$/.test(dPart)) {
            return `${dPart}T${tPart.slice(0, 8)}-03:00`;
        }
    } catch (e) {}
    const spDate = new Date(Date.now() - 3 * 3600 * 1000);
    return spDate.toISOString().replace('Z', '-03:00');
}

/**
 * Formata uma data ISO para YYYY-MM e dia numérico no fuso America/Sao_Paulo
 */
function parseDateInSaoPaulo(isoString) {
    if (!isoString) isoString = new Date().toISOString();
    let s = String(isoString).trim();
    if (/^\d{4}-\d{2}$/.test(s)) {
        const y = s.slice(0, 4);
        const m = Number(s.slice(5, 7)) || 1;
        return { year: y, monthNum: m, month: s, day: 1, isYearMonthOnly: true };
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(s) && !s.includes('T')) {
        const y = s.slice(0, 4);
        const m = Number(s.slice(5, 7)) || 1;
        const d = Number(s.slice(8, 10)) || 1;
        return { year: y, monthNum: m, month: s.slice(0, 7), day: d, isYearMonthOnly: false };
    }
    try {
        const dt = new Date(s);
        if (!isNaN(dt.getTime())) {
            const locStr = dt.toLocaleString('en-CA', { timeZone: 'America/Sao_Paulo', hour12: false });
            const [dPart] = locStr.replace(',', '').trim().split(/\s+/);
            if (dPart && /^\d{4}-\d{2}-\d{2}$/.test(dPart)) {
                const y = dPart.slice(0, 4);
                const m = Number(dPart.slice(5, 7)) || 1;
                const d = Number(dPart.slice(8, 10)) || 1;
                return { year: y, monthNum: m, month: `${y}-${String(m).padStart(2, '0')}`, day: d, isYearMonthOnly: false };
            }
        }
    } catch (e) {}
    const fallbackY = s.slice(0, 4) || '2026';
    const fallbackM = Number(s.slice(5, 7)) || 11;
    const fallbackD = Number(s.slice(8, 10)) || 1;
    return { year: fallbackY, monthNum: fallbackM, month: `${fallbackY}-${String(fallbackM).padStart(2, '0')}`, day: fallbackD, isYearMonthOnly: false };
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function normalizeTextForClassification(desc) {
    if (!desc) return '';
    return String(desc)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

function isCardBillPayment(desc) {
    if (!desc) return false;
    const clean = normalizeTextForClassification(desc);
    if (clean.includes('estorno') || clean.includes('reembolso') || clean.includes('cashback') || clean.includes('refund')) {
        return false;
    }
    return clean.includes('pagamento de fatura cartao de credito') ||
           clean.includes('cartao de credito pagamento de fatura') ||
           clean.includes('pagamento cartao de credito') ||
           clean.includes('pagamento do cartao') ||
           clean.includes('pgto do cartao') ||
           clean.includes('pagamento de fatura') ||
           clean.includes('pagamento fatura') ||
           clean.includes('pgto fatura') ||
           clean.includes('pagto fatura') ||
           clean.includes('pagamento cartao') ||
           clean.includes('pgto cartao') ||
           clean.includes('pagto cartao') ||
           clean.includes('pagamento com saldo') ||
           clean.includes('pgto com saldo') ||
           clean.includes('liquidacao de fatura') ||
           clean.includes('liquidacao fatura') ||
           (clean.includes('pagamento') && clean.includes('fatura')) ||
           (clean.includes('pagamento') && clean.includes('credito')) ||
           // Adiantamento de fatura do Mercado Pago pago de outra conta
           // (ex.: Pix da InfinitePay) vem só com a instituição, sem a
           // palavra fatura. Sem isto ele não abate a fatura aberta.
           ((clean.startsWith('pix ') || clean.includes('pagamento de boleto')) &&
            clean.includes('mercado pago instituicao de pagamento'));
}

function isCardPaymentReceivedMirror(desc) {
    if (!desc) return false;
    const clean = normalizeTextForClassification(desc);
    // Garante que estornos, reembolsos e cashbacks nunca sejam tratados como pagamento de fatura
    if (clean.includes('estorno') || clean.includes('reembolso') || clean.includes('cashback') || clean.includes('refund')) {
        return false;
    }
    return clean.includes('pagamento recebido') ||
           clean.includes('pgto recebido') ||
           clean.includes('pagamento do cartao') ||
           clean.includes('pgto do cartao') ||
           clean.includes('pagamento de fatura') ||
           clean.includes('pagamento fatura') ||
           clean.includes('pgto fatura') ||
           clean.includes('pagto fatura') ||
           clean.includes('pagamento com saldo') ||
           clean.includes('pgto com saldo') ||
           clean.includes('pagamento efetuado') ||
           clean.includes('inclusao de pagamento') ||
           clean.includes('liquidacao de fatura') ||
           clean.includes('liquidacao fatura') ||
           clean.includes('debito automatico fatura') ||
           (clean.includes('pagamento') && clean.includes('fatura'));
}

function isVaultTransactionDesc(desc) {
    if (!desc) return false;
    const clean = normalizeTextForClassification(desc);
    return clean.includes('reserva por gasto') ||
           clean.includes('reserva programada') ||
           clean.includes('dinheiro reservado') ||
           clean.includes('reserva autom') ||
           clean.includes('dinheiro retirado') ||
           clean.includes('dinheiro guardado') ||
           clean.includes('cofrinho') ||
           (clean.includes('reserva') && (clean.includes('carro') || clean.includes('emergencia'))) ||
           (clean.includes('retirado') && (clean.includes('carro') || clean.includes('emergencia')));
}

/**
 * Classificador Exato de 5 Dimensões na Ingestão (Pluggy Open Finance):
 * - GRUPO 1: CARD_EXPENSE (Compras do Cartão -> compõem total_amount)
 * - GRUPO 2: BILL_PAYMENT (Pagamentos de Fatura na conta BANK -> compõem paid_amount; ou espelho "Pagamento recebido" no CREDIT)
 * - GRUPO 3: CARD_REFUND (Estornos/Créditos no Cartão -> abatem de total_amount ou pós-virada)
 * - GRUPO 4: VAULT_TX (Cofre/Reservas -> atualizam vault_balance)
 * - GRUPO 5: BANK_REGULAR_TX (Movimentações Bancárias Comuns -> show_on_home = false)
 */
function classifyPluggyTransaction(txObj) {
    if (!txObj) {
        return { tx_group: 'BANK_REGULAR_TX', show_on_home: false, paymentSource: null };
    }
    const isCredit = txObj.accountType === 'CREDIT' || Boolean(txObj.isCreditCardTx);
    const isExpense = txObj.type === 'expense';
    const desc = txObj.desc || txObj.description || '';

    if (isCredit) {
        if (isExpense) {
            return {
                tx_group: 'CARD_EXPENSE',
                show_on_home: false,
                paymentSource: null
            };
        }
        // Transação de entrada (income/CREDIT) no cartão: verifica se é espelho de pagamento recebido ou estorno de compra
        if (isCardPaymentReceivedMirror(desc)) {
            return {
                tx_group: 'BILL_PAYMENT',
                show_on_home: false,
                paymentSource: 'CREDIT_MIRROR'
            };
        }
        return {
            tx_group: 'CARD_REFUND',
            show_on_home: false,
            paymentSource: null
        };
    }

    // Conta Bancária (accountType === 'BANK', isCreditCardTx === false)
    if (isExpense && isCardBillPayment(desc)) {
        return {
            tx_group: 'BILL_PAYMENT',
            show_on_home: false,
            paymentSource: 'BANK'
        };
    }

    if (isVaultTransactionDesc(desc)) {
        return {
            tx_group: 'VAULT_TX',
            show_on_home: false,
            paymentSource: null
        };
    }

    return {
        tx_group: 'BANK_REGULAR_TX',
        show_on_home: false,
        paymentSource: null
    };
}

function mapPluggyCategory(rawCat, desc, isExpense) {
    const c = String(rawCat || '').toLowerCase();
    const d = String(desc || '').toLowerCase();
    if (!isExpense) {
        if (c.includes('salary') || c.includes('salário') || d.includes('salario')) return 'Salário';
        return 'Bonificação';
    }
    if (c.includes('cashback')) return 'Cashback';
    // Descrição forte vence a categoria genérica do Pluggy (posto/açougue
    // costumam vir como "Shopping").
    const strong = strongDescriptionCategory(desc);
    if (strong) return strong;
    // N7: marketplace explícito é Compras; transferência/Pix/imposto não.
    if (isExplicitMarketplaceDesc(desc)) return 'Compras';
    if (/transfer|pix|ted|doc\b|same person|between accounts/.test(c) || /\bpix\b|transferencia|transferência/.test(d)) return 'Transferências';
    if (/tax|imposto|tributo|darf|das\b|fgts|inss/.test(c) || /imposto|tributo|\bdarf\b/.test(d)) return 'Outros';
    if (c.includes('food') || c.includes('restaurant') || c.includes('groceries') || c.includes('aliment') || c.includes('supermarket')) return 'Alimentação';
    if (c.includes('transport') || c.includes('automotive') || c.includes('taxi') || c.includes('fuel')) return 'Transporte';
    if (c.includes('housing') || c.includes('utilities') || c.includes('rent') || c.includes('moradia')) return 'Casa';
    if (c.includes('health') || c.includes('pharmacy') || c.includes('medical') || c.includes('saúde')) return 'Saúde';
    if (c.includes('education') || c.includes('educação')) return 'Educação';
    if (c.includes('service') || c.includes('subscription') || c.includes('digital') || c.includes('telecom')) return 'Assinatura';
    if (c.includes('clothing') || c.includes('apparel') || c.includes('fashion') || c.includes('beauty') || c.includes('personal care')) return 'Vestuário';
    if (c.includes('entertainment') || c.includes('leisure') || c.includes('travel') || c.includes('hotel') || c.includes('airline')) return 'Lazer';
    if (c.includes('pet')) return 'Pets';
    if (c.includes('home') || c.includes('furniture') || c.includes('appliance')) return 'Casa';
    if (c.includes('shopping')) return 'Compras';
    if (c.includes('bank') || c.includes('fee') || c.includes('interest') || c.includes('loan') || c.includes('insurance')) return 'Outros';
    // N7: desconhecido é Outros, não Compras silencioso.
    return 'Outros';
}

/**
 * Normaliza descrição do estabelecimento para assinatura de compra parcelada
 */
function getCleanMerchantSignature(desc) {
    let s = String(desc || '')
        .toUpperCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\(••••\s*\d+\)/g, '')
        .replace(/(?:\(|\b)\d{1,2}\s*\/\s*\d{1,2}(?:\)|\b)/g, '')
        .replace(/#\w+/g, '');
    // N14: prefixo de intermediário não é identidade — o lojista depois do
    // "*" é. Sem isso, toda compra MERCADOLIVRE/SHOPEE colapsava numa série.
    const star = s.indexOf('*');
    if (star > 0 && star <= 16) s = s.slice(star + 1);
    s = s.replace(/[^A-Z0-9]/g, '');
    // Sem truncar em 14: descrições distintas com mesmo prefixo são séries
    // distintas. Teto só para sanidade da chave.
    return s.slice(0, 48);
}

// N14: identidade da série = data da compra + valor total + billId (quando
// é o único discriminador disponível). Sem data de compra, deriva o mês da
// 1ª parcela do ciclo da âncora.
function installmentSeriesIdentity(tx, cur, tot) {
    const amt = Number(Number(tx.amount || 0).toFixed(2));
    const totalAmount = Number((amt * tot).toFixed(2));
    const purchaseRaw = String(
        tx.rawPurchaseDate || tx.purchase_date ||
        tx.creditCardMetadata?.purchaseDate ||
        tx.raw_data?.creditCardMetadata?.purchaseDate || ''
    ).slice(0, 10);
    const cycleMonth = String(tx.cycleMonth || tx.month || '').slice(0, 7);
    const firstCycleMonth = /^\d{4}-\d{2}$/.test(cycleMonth) ? shiftMonthKey(cycleMonth, -(cur - 1)) : '';
    const purchaseDate = /^\d{4}-\d{2}-\d{2}$/.test(purchaseRaw) ? purchaseRaw : (firstCycleMonth ? `${firstCycleMonth}-01` : '');
    const billId = String(tx.billId || tx.bill_id || tx.creditCardMetadata?.billId || '');
    return { purchaseDate, firstCycleMonth, totalAmount, billId, amount: amt };
}

function sameInstallmentSeries(grp, identity) {
    if (Math.abs(grp.sampleAmount - identity.amount) > 0.25) return false;
    // Data da compra diferente = compra diferente, mesmo com mesmo valor.
    if (grp.purchaseDate && identity.purchaseDate && grp.purchaseDate !== identity.purchaseDate) return false;
    if (!grp.purchaseDate && !identity.purchaseDate) {
        // Sem data dos dois lados, billId é o discriminador restante.
        if (grp.billId && identity.billId && grp.billId !== identity.billId) return false;
    }
    return true;
}

function shiftMonthKey(yearMonthStr, deltaMonths) {
    if (!yearMonthStr || typeof yearMonthStr !== 'string') return yearMonthStr;
    const parts = yearMonthStr.slice(0, 7).split('-');
    if (parts.length < 2) return yearMonthStr;
    let y = parseInt(parts[0], 10);
    let m = parseInt(parts[1], 10) - 1; // 0-indexed (0=Jan, 11=Dec)
    if (isNaN(y) || isNaN(m)) return yearMonthStr;
    m += deltaMonths;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + '-' + String(m + 1).padStart(2, '0');
}

function getPrevMonthKey(ym) {
    return shiftMonthKey(ym, -1);
}

function getNextMonthKey(ym) {
    return shiftMonthKey(ym, 1);
}

/**
 * Resolve a configuração oficial de ciclo do cartão (closingDay e dueDay) a partir do banco de dados
 * (public.credit_cards / public.banks / settings_json), com fallback para os metadados da conta Pluggy.
 */
function resolveCardCycleConfig(acc, creditBills = [], dbCards = [], dbBanks = []) {
    const accIdStr = String(acc?.id || '');
    const shortId = accIdStr.slice(0, 8);
    const expectedCardId = shortId ? `card_${shortId}` : '';
    const expectedBankId = shortId ? `bank_pluggy_${shortId}` : '';
    const accNameNorm = normalizeTextForClassification(acc?.name || '');

    // 1. Prioridade absoluta: Cartão cadastrado no banco de dados (public.credit_cards / settings_json.cards)
    const matchedCard = (Array.isArray(dbCards) ? dbCards : []).find(c => {
        if (!c) return false;
        const cId = String(c.id || '');
        const cBankId = String(c.bank_id || c.bankId || '');
        const cPluggyAccId = String(c.pluggy_account_id || c.pluggyAccountId || '');
        const cNameNorm = normalizeTextForClassification(c.name || c.alias || '');
        return (accIdStr && cPluggyAccId === accIdStr) ||
               (expectedCardId && cId === expectedCardId) ||
               (expectedBankId && cBankId === expectedBankId) ||
               (accNameNorm && cNameNorm && (cNameNorm.includes(accNameNorm) || accNameNorm.includes(cNameNorm)));
    });

    // 2. Segunda prioridade: Configuração de cartão vinculada ao registro do banco (public.banks / settings_json.banks)
    const matchedBank = (Array.isArray(dbBanks) ? dbBanks : []).find(b => {
        if (!b) return false;
        const bId = String(b.id || '');
        const bPluggyAccId = String(b.pluggy_account_id || b.pluggyAccountId || '');
        return (accIdStr && bPluggyAccId === accIdStr) || (expectedBankId && bId === expectedBankId);
    });

    let closingDay = Number(
        matchedCard?.closing_day ??
        matchedCard?.closingDay ??
        matchedBank?.card_closing_day ??
        matchedBank?.cardClosingDay ??
        0
    );
    let dueDay = Number(
        matchedCard?.due_day ??
        matchedCard?.dueDay ??
        matchedBank?.card_due_day ??
        matchedBank?.cardDueDay ??
        0
    );

    // 3. Fallback: Metadados oficiais de fechamento/vencimento da própria conta/fatura na Pluggy
    if (!closingDay || closingDay < 1 || closingDay > 31) {
        if (acc?.creditData?.balanceCloseDate) {
            closingDay = parseDateInSaoPaulo(acc.creditData.balanceCloseDate).day;
        } else if (Array.isArray(creditBills) && creditBills[0]?.billClosingDate) {
            closingDay = parseDateInSaoPaulo(creditBills[0].billClosingDate).day;
        } else if (Array.isArray(creditBills) && creditBills[0]?.closingDate) {
            closingDay = parseDateInSaoPaulo(creditBills[0].closingDate).day;
        } else {
            closingDay = 2; // Padrão homologado Mercado Pago (fecha dia 02)
        }
    }

    if (!dueDay || dueDay < 1 || dueDay > 31) {
        if (acc?.creditData?.balanceDueDate) {
            dueDay = parseDateInSaoPaulo(acc.creditData.balanceDueDate).day;
        } else if (Array.isArray(creditBills) && creditBills[0]?.dueDate) {
            dueDay = parseDateInSaoPaulo(creditBills[0].dueDate).day;
        } else {
            dueDay = 7; // Padrão homologado Mercado Pago (vence dia 07)
        }
    }

    closingDay = Math.max(1, Math.min(31, closingDay));
    dueDay = Math.max(1, Math.min(31, dueDay));
    const settlementWindowEnd = dueDay >= closingDay
        ? Math.min(31, Math.max(dueDay + 3, closingDay + 1, 10))
        : Math.min(31, Math.max(dueDay + 5, 10));

    return {
        closingDay,
        dueDay,
        settlementWindowEnd,
        cardId: matchedCard?.id || expectedCardId || 'card_default',
        bankId: matchedCard?.bank_id || matchedCard?.bankId || matchedBank?.id || expectedBankId || 'bank_default'
    };
}

/**
 * MOTOR CENTRAL E INVIOLÁVEL DE ALOCAÇÃO DE CICLO POR DATA DE VIRADA DO CARTÃO
 * Regras aplicadas:
 * 1. Compras realizadas até `closingDay` pertencem ao ciclo que fecha naquele dia (M).
 * 2. Compras realizadas a partir de `closingDay + 1` pertencem à próxima fatura (M + 1).
 * 3. Considera `closingDay` e `dueDay` na classificação de compras à vista, parceladas, parcelas futuras,
 *    pagamentos, antecipações, reembolsos e estornos.
 * 4. Não aplica deslocamento duplo se a transação já estiver associada ao ciclo correto (`billId`, `isSyntheticGapFill`, `isAlreadyCycleAllocated` ou `day === 1`).
 */
function allocateTransactionToCardCycle(tx, cardConfig = {}) {
    if (!tx) return tx;
    const closingDay = Math.max(1, Math.min(31, Number(cardConfig.closingDay ?? tx.closingDayUsed ?? 2)));
    const dueDay = Math.max(1, Math.min(31, Number(cardConfig.dueDay ?? tx.dueDayUsed ?? 7)));
    const settlementWindowEnd = cardConfig.settlementWindowEnd || (
        dueDay >= closingDay
            ? Math.min(31, Math.max(dueDay + 3, closingDay + 1, 10))
            : Math.min(31, Math.max(dueDay + 5, 10))
    );

    const cls = tx.tx_group ? {
        tx_group: tx.tx_group,
        show_on_home: Boolean(tx.show_on_home),
        paymentSource: tx.paymentSource || null
    } : classifyPluggyTransaction(tx);

    const group = cls.tx_group;
    const rawDateCandidate = String(tx.rawDate || tx.date || tx.transactionDate || '');
    const dayNum = Math.max(1, Math.min(31, Number(tx.day || (rawDateCandidate.length >= 10 ? parseInt(rawDateCandidate.slice(8, 10), 10) : 1) || 1)));
    const fallbackMonth = parseDateInSaoPaulo(new Date().toISOString()).month;
    const rawMonth = String(tx.rawMonth || tx.month || (rawDateCandidate.length >= 7 ? rawDateCandidate.slice(0, 7) : fallbackMonth)).slice(0, 7);
    const descNorm = normalizeTextForClassification(tx.desc || tx.description || '');

    // Data real do evento (fundamental para pagamentos/estornos cujo postDate/purchaseDate difere da competência)
    const eventDateCandidate = String(
        tx.purchase_date ||
        tx.rawPurchaseDate ||
        tx.raw_data?.creditCardMetadata?.billPostDate ||
        tx.raw_data?.date ||
        rawDateCandidate ||
        ''
    );
    const parsedEvent = /^\d{4}-\d{2}-\d{2}/.test(eventDateCandidate) ? parseDateInSaoPaulo(eventDateCandidate) : null;
    const evalMonth = parsedEvent ? parsedEvent.month : rawMonth;
    const evalDay = parsedEvent ? parsedEvent.day : dayNum;

    const isSynthetic = Boolean(tx.isSyntheticGapFill || String(tx.id || '').startsWith('syn_'));
    const hasBillId = Boolean(tx.billId || tx.creditCardMetadata?.billId);
    const forecastMonth = (
        (tx.creditCardMetadata?.billForecastDate && String(tx.creditCardMetadata.billForecastDate).slice(0, 7)) ||
        (tx.raw_data?.creditCardMetadata?.billForecastDate && String(tx.raw_data.creditCardMetadata.billForecastDate).slice(0, 7)) ||
        null
    );

    // Parcela: o ciclo é determinístico pela compra + fechamento + nº da parcela.
    // Vence billForecastDate/billId herdados da fatura anterior (ex.: parcela 7/12
    // de compra em 17/06 com fechamento dia 2 é janeiro, mesmo com forecast de dezembro).
    if (group === 'CARD_EXPENSE' && !isSynthetic) {
        const meta = tx.creditCardMetadata || tx.raw_data?.creditCardMetadata || {};
        const instMatch = String(tx.inst || '').match(/^(\d+)\s*\/\s*(\d+)$/);
        const curInst = Number(meta.installmentNumber || tx.installment_number || (instMatch ? instMatch[1] : 0));
        const totInst = Number(meta.totalInstallments || tx.total_installments || (instMatch ? instMatch[2] : 0));
        const purchaseCandidate = String(meta.purchaseDate || tx.purchase_date || tx.rawPurchaseDate || '');
        if (totInst > 1 && curInst >= 1 && /^\d{4}-\d{2}-\d{2}/.test(purchaseCandidate)) {
            const parsedPurchase = parseDateInSaoPaulo(purchaseCandidate);
            const firstCycle = parsedPurchase.day > closingDay
                ? shiftMonthKey(parsedPurchase.month, 1)
                : parsedPurchase.month;
            const expectedCycle = shiftMonthKey(firstCycle, curInst - 1);
            return {
                ...tx,
                rawMonth,
                rawDay: dayNum,
                tx_group: group,
                txGroup: group,
                cycleMonth: expectedCycle,
                month: expectedCycle,
                settlementPhase: 'IN_CYCLE',
                isAlreadyCycleAllocated: true
            };
        }
    }

    // Autoridade do emissor para compras de cartão (CARD_EXPENSE):
    // Se a transação de compra possui billForecastDate oficial do banco emissor, respeita essa competência diretamente.
    if (group === 'CARD_EXPENSE' && forecastMonth && forecastMonth.length === 7) {
        return {
            ...tx,
            rawMonth,
            rawDay: dayNum,
            tx_group: group,
            txGroup: group,
            cycleMonth: forecastMonth,
            month: forecastMonth,
            settlementPhase: 'IN_CYCLE',
            isAlreadyCycleAllocated: true
        };
    }

    const isPreAllocated = Boolean(
        hasBillId ||
        isSynthetic ||
        tx.isAlreadyCycleAllocated ||
        Boolean(forecastMonth) ||
        (tx.accountType === 'CREDIT' && dayNum === 1 && !tx.rawPurchaseDate)
    );

    let cycleMonth = forecastMonth || rawMonth;
    let settlementPhase = 'IN_CYCLE';

    if (group === 'BILL_PAYMENT') {
        if (evalDay > settlementWindowEnd) {
            // Pagamento após a janela de vencimento entra como antecipação no ciclo aberto (M + 1)
            cycleMonth = shiftMonthKey(evalMonth, 1);
            settlementPhase = 'ADVANCE_BEFORE_CLOSING';
        } else if (evalDay >= closingDay + 1 && evalDay <= settlementWindowEnd) {
            // Pagamento entre o fechamento e o vencimento quita a fatura fechada do mês M
            cycleMonth = evalMonth;
            settlementPhase = 'POST_CLOSING_PAYMENT';
        } else {
            // Pagamento efetuado até o dia de fechamento (evalDay <= closingDay)
            cycleMonth = evalMonth;
            if ((tx.accountType === 'BANK' && evalDay > 1) || descNorm.includes('antecipado')) {
                settlementPhase = 'ADVANCE_BEFORE_CLOSING';
            } else {
                settlementPhase = 'POST_CLOSING_PAYMENT';
            }
        }
    } else if (group === 'CARD_REFUND') {
        if (evalDay >= closingDay + 1 && evalDay <= settlementWindowEnd) {
            // Estorno/reembolso pós-fechamento abate o saldo fechado da fatura do próprio mês M
            cycleMonth = evalMonth;
            settlementPhase = 'POST_CLOSING_REFUND';
        } else {
            cycleMonth = forecastMonth || ((!isPreAllocated && evalDay > closingDay)
                ? shiftMonthKey(evalMonth, 1)
                : evalMonth);
            settlementPhase = 'IN_CYCLE_REFUND';
        }
    } else if (group === 'CARD_EXPENSE' || tx.accountType === 'CREDIT') {
        if (tx.rawPurchaseDate && !hasBillId && !isSynthetic) {
            const parsedPurchase = parseDateInSaoPaulo(tx.rawPurchaseDate);
            const pMonth = parsedPurchase.month;
            const pDay = parsedPurchase.day;
            const instMatch = String(tx.inst || '').match(/^(\d+)\s*\/\s*(\d+)$/);
            const curInst = instMatch ? parseInt(instMatch[1], 10) : 1;
            const firstInstCycle = pDay > closingDay ? shiftMonthKey(pMonth, 1) : pMonth;
            const expectedCycleByClosingDay = shiftMonthKey(firstInstCycle, Math.max(0, curInst - 1));

            if (rawMonth === pMonth && pDay > closingDay && curInst === 1) {
                cycleMonth = expectedCycleByClosingDay;
            } else {
                cycleMonth = rawMonth;
            }
        } else if (!isPreAllocated && dayNum > closingDay) {
            cycleMonth = shiftMonthKey(rawMonth, 1);
        } else {
            cycleMonth = rawMonth;
        }
        settlementPhase = 'IN_CYCLE';
    } else {
        // Transações de conta corrente (VAULT_TX, BANK_REGULAR_TX) mantêm sempre seu mês real de ocorrência
        cycleMonth = rawMonth;
        settlementPhase = 'IN_CYCLE';
    }

    const isSettlementGroup = group === 'BILL_PAYMENT' || group === 'CARD_REFUND';
    return {
        ...tx,
        rawMonth: isSettlementGroup ? evalMonth : rawMonth,
        rawDay: isSettlementGroup ? evalDay : dayNum,
        tx_group: group,
        txGroup: group,
        show_on_home: cls.show_on_home,
        showOnHome: cls.show_on_home,
        paymentSource: cls.paymentSource,
        isSyntheticGapFill: isSynthetic,
        isAlreadyCycleAllocated: true,
        cycleMonth,
        settlementPhase,
        closingDayUsed: closingDay,
        dueDayUsed: dueDay
    };
}

/**
 * Projeção de parcelas futuras. Sintética só nasce depois da maior parcela
 * real conhecida da série: nunca retroativa nem em lacuna interior.
 *
 * @param {Array<Object>} txList - Lista de transações da API
 * @param {Object} cardConfig - Configuração de ciclo do cartão ({ closingDay, dueDay })
 * @returns {Array<Object>} Transações reais + previsões futuras
 */
function fillInstallmentGaps(txList, cardConfig = { closingDay: 2, dueDay: 7 }) {
    if (!Array.isArray(txList)) return [];

    const nonInstallmentTxs = [];
    const installmentGroups = [];

    txList.forEach(rawTx => {
        if (!rawTx) return;
        if (FinanCore.isSyntheticTx(rawTx)) return;

        const t = rawTx.cycleMonth ? rawTx : allocateTransactionToCardCycle(rawTx, cardConfig);
        const effectiveTx = (t.accountType === 'CREDIT' && (t.tx_group === 'CARD_EXPENSE' || t.type === 'expense'))
            ? { ...t, month: t.cycleMonth, isAlreadyCycleAllocated: true }
            : t;

        let cur = null;
        let tot = null;
        if (effectiveTx.inst && typeof effectiveTx.inst === 'string') {
            const m = effectiveTx.inst.trim().match(/^(\d+)\s*\/\s*(\d+)$/);
            if (m) { cur = parseInt(m[1], 10); tot = parseInt(m[2], 10); }
        }
        if ((!tot || tot <= 1) && effectiveTx.creditCardMetadata) {
            tot = Number(effectiveTx.creditCardMetadata.totalInstallments || 0);
            cur = Number(effectiveTx.creditCardMetadata.installmentNumber || 1);
        }
        if (!tot || tot <= 1 || !cur) {
            nonInstallmentTxs.push(effectiveTx);
            return;
        }

        const merchantKey = getCleanMerchantSignature(effectiveTx.desc || effectiveTx.description);
        const cardNum = String(effectiveTx.cardNumber || '');
        const accKey = String(effectiveTx.accountId || 'acc');
        const identity = installmentSeriesIdentity(effectiveTx, cur, tot);

        const compatible = installmentGroups.filter(g =>
            g.accKey === accKey && g.cardNumber === cardNum &&
            g.merchantKey === merchantKey && g.tot === tot &&
            sameInstallmentSeries(g, identity)
        );
        // N14: nunca descartar compra real. Se a série compatível já tem
        // esta parcela, é outra compra (gêmea) — abre série nova e loga.
        let grp = compatible.find(g => !g.known.has(cur));
        if (!grp) {
            if (compatible.length > 0) {
                logServerWarn('pluggy_sync_installment_series_duplicate');
            }
            const groupKey = `${accKey}_${cardNum}_${merchantKey}_${tot}_${Math.round(identity.totalAmount * 100)}_${identity.purchaseDate.replace(/-/g, '') || 'nodate'}_${installmentGroups.length}`;
            grp = {
                groupKey,
                accKey,
                merchantKey,
                accountId: effectiveTx.accountId,
                accountName: effectiveTx.accountName,
                accountType: effectiveTx.accountType || 'CREDIT',
                cardNumber: cardNum,
                desc: effectiveTx.desc || effectiveTx.description,
                cat: effectiveTx.pluggyCategory || effectiveTx.cat || 'Outros',
                tot,
                sampleAmount: identity.amount,
                purchaseDate: identity.purchaseDate,
                billId: identity.billId,
                totalAmount: identity.totalAmount,
                known: new Map()
            };
            installmentGroups.push(grp);
        }
        grp.known.set(cur, effectiveTx);
        if (cur > 1) grp.sampleAmount = identity.amount;
        if (!grp.purchaseDate && identity.purchaseDate) grp.purchaseDate = identity.purchaseDate;
    });

    const result = [...nonInstallmentTxs];

    installmentGroups.forEach(grp => {
        const sortedKnownCurs = Array.from(grp.known.keys()).sort((a, b) => a - b);
        const maxKnownReal = sortedKnownCurs[sortedKnownCurs.length - 1];
        const sampleTx = grp.known.get(maxKnownReal);
        const sampleMonth = sampleTx.cycleMonth || sampleTx.month || (sampleTx.creditCardMetadata?.billForecastDate ? String(sampleTx.creditCardMetadata.billForecastDate).slice(0, 7) : '2026-11');
        grp.sampleAmount = Number(Number(sampleTx.amount || grp.sampleAmount || 0).toFixed(2));

        sortedKnownCurs.forEach(cur => result.push(grp.known.get(cur)));

        for (let i = maxKnownReal + 1; i <= grp.tot; i++) {
            const targetMonth = shiftMonthKey(sampleMonth, i - maxKnownReal);
            const syntheticId = `syn_${grp.groupKey}_p${i}`;
            const syntheticMeta = sampleTx.creditCardMetadata
                ? { ...sampleTx.creditCardMetadata, installmentNumber: i, totalInstallments: grp.tot, billForecastDate: `${targetMonth}-01`, billPostDate: null, billId: null }
                : undefined;
            // N3: sintética é previsão em memória, sem raw_data/merchant/payment.
            const { raw_data, merchant_data, payment_data, ...sampleClean } = sampleTx;
            result.push({
                ...sampleClean,
                ...(syntheticMeta ? { creditCardMetadata: syntheticMeta } : {}),
                id: syntheticId,
                fitid: `pluggy_${syntheticId}`,
                rawMonth: targetMonth,
                rawDay: 1,
                month: targetMonth,
                cycleMonth: targetMonth,
                cycle_month: targetMonth,
                day: 1,
                inst: `${i}/${grp.tot}`,
                installment_number: i,
                total_installments: grp.tot,
                bill_id: null,
                billId: null,
                amount: grp.sampleAmount,
                desc: grp.desc,
                pluggyCategory: grp.cat,
                raw_data: null,
                merchant_data: null,
                payment_data: null,
                isSyntheticGapFill: true,
                is_synthetic_gap_fill: true,
                isAlreadyCycleAllocated: true,
                closingDayUsed: Number(cardConfig?.closingDay || sampleTx.closingDayUsed || 2),
                dueDayUsed: Number(cardConfig?.dueDay || sampleTx.dueDayUsed || 7)
            });
        }
    });

    // Série partida por descrição truncada: previsão que já existe como
    // parcela real em outro grupo não entra; real nunca é descartada.
    return FinanCore.dedupeSyntheticInstallments(result);
}

// Retrocompatibilidade
function processInstallments(transaction) {
    return fillInstallmentGaps([transaction]);
}

/**
 * Motor Homologado de Conciliação de Faturas por Ciclo de Virada (`dashboard_financeiro_pluggy`)
 * Calcula para cada mês de fatura:
 * - grossCardExpenses (Compras à vista + parcelas do ciclo)
 * - inCycleRefunds (Estornos antes da virada)
 * - advancePaymentsBeforeClosing (Pagamentos antecipados antes da virada)
 * - postClosingPayments (Pagamentos pós-virada entre closingDay+1 e vencimento)
 * - postClosingRefunds (Reembolsos pós-virada entre closingDay+1 e vencimento)
 * - total_amount, paid_amount, pending_amount, status
 */
/**
 * Verifica se um pagamento de fatura ocorrido em conta corrente (BANK) pertence
 * a uma conta de cartão de crédito específica (evita contaminação cruzada entre bancos).
 */
function doesBankPaymentBelongToCreditAccount(payment, creditAcc, itemBankAccountIds = new Set(), dbBanks = []) {
    if (!payment || !creditAcc) return false;
    const pAccId = String(payment.accountId || payment.bank_id || '');
    const pShort = pAccId.replace('bank_pluggy_', '').slice(0, 8);
    const cardAccId = String(creditAcc.id || '');
    const cardName = normalizeTextForClassification(creditAcc.name || '');
    const pDesc = normalizeTextForClassification(payment.desc || payment.description || '');
    const cardNum = String(creditAcc.number || '');

    // 1. Mesmo item Open Finance (conta corrente e cartão pertencem à mesma conexão/instituição)
    if (pAccId && itemBankAccountIds.has(pAccId)) return true;
    if (pShort && Array.from(itemBankAccountIds).some(id => String(id).replace('bank_pluggy_', '').startsWith(pShort))) {
        return true;
    }

    // 2. Final do cartão citado na descrição do pagamento
    if (cardNum.length >= 4 && pDesc.includes(cardNum.slice(-4))) return true;

    const stopWords = new Set([
        'conta', 'corrente', 'digital', 'cartao', 'credito', 'meupluggy', 'pluggy',
        'banco', 'bank', 'card', 'visa', 'mastercard', 'elo', 'black', 'platinum',
        'gold', 'nacional', 'internacional', 'infinite', 'fatura', 'pagamento'
    ]);
    const tokensOf = (txt) => normalizeTextForClassification(txt)
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(tok => tok.length >= 3 && !stopWords.has(tok));

    const cardTokens = tokensOf(cardName);
    if (cardTokens.length > 0 && cardTokens.some(tok => pDesc.includes(tok))) return true;

    // 3. Mesmo pluggyItemId ou mesma instituição via tabela banks
    const listBanks = Array.isArray(dbBanks) ? dbBanks : [];
    const matchedCardBank = listBanks.find(b =>
        String(b.pluggyAccountId || b.pluggy_account_id || '') === cardAccId ||
        String(b.id || '') === `bank_pluggy_${cardAccId.slice(0, 8)}`
    );
    const matchedDebitedBank = listBanks.find(b =>
        String(b.id || '') === pAccId ||
        String(b.pluggyAccountId || b.pluggy_account_id || '') === pAccId ||
        (pShort && String(b.id || '').includes(pShort))
    );
    if (matchedCardBank && matchedDebitedBank) {
        const cItem = String(matchedCardBank.pluggyItemId || matchedCardBank.pluggy_item_id || '');
        const dItem = String(matchedDebitedBank.pluggyItemId || matchedDebitedBank.pluggy_item_id || '');
        if (cItem && dItem && cItem === dItem) return true;
        const debTokens = tokensOf(matchedDebitedBank.name || '');
        const cBankTokens = tokensOf(matchedCardBank.name || cardName);
        if (debTokens.some(tok => cBankTokens.includes(tok))) return true;
    }

    return false;
}

function calculateHomologatedCardBills(allTransactions, officialBills = [], cardConfig = { closingDay: 2, dueDay: 7 }, nowSp = null) {
    const currentSp = nowSp || parseDateInSaoPaulo(new Date().toISOString());
    const closingDay = Math.max(1, Math.min(31, Number(cardConfig?.closingDay || 2)));
    const dueDay = Math.max(1, Math.min(31, Number(cardConfig?.dueDay || 7)));

    // Sintética que duplica parcela real já gravada não entra no total:
    // sync parcial traz parcela futura, o gap-fill gera as anteriores e a
    // real anterior já está em bank_statements (jan/2027: +R$ 714,80).
    const allocatedTxs = FinanCore.dedupeSyntheticInstallments(
        (Array.isArray(allTransactions) ? allTransactions : []).map(tx =>
            tx.cycleMonth && tx.settlementPhase ? tx : allocateTransactionToCardCycle(tx, { closingDay, dueDay })
        )
    );

    const monthsSet = new Set();
    allocatedTxs.forEach(t => {
        if (t.accountType === 'CREDIT' && t.cycleMonth) monthsSet.add(t.cycleMonth);
        if (t.tx_group === 'BILL_PAYMENT' && t.cycleMonth) monthsSet.add(t.cycleMonth);
    });
    (Array.isArray(officialBills) ? officialBills : []).forEach(b => {
        if (b?.month) monthsSet.add(b.month);
    });

    const sortedMonths = Array.from(monthsSet).sort();
    const billsByMonth = new Map();

    sortedMonths.forEach(m => {
        const officialBill = (Array.isArray(officialBills) ? officialBills : []).find(b => b.month === m) || null;
        const cycleTxs = allocatedTxs.filter(t => t.cycleMonth === m);

        // 1. Gasto Bruto de Compras + Parcelas do Ciclo (Grupo 1)
        const grossCardExpenses = round2(
            cycleTxs
                .filter(t => {
                    if (t.tx_group !== 'CARD_EXPENSE') return false;
                    const forecastMonth = String(t.billForecastDate || t.bill_forecast_date ||
                        t.raw_data?.creditCardMetadata?.billForecastDate ||
                        t.creditCardMetadata?.billForecastDate || '').slice(0, 7);
                    // Forecast herdado de fatura antiga nao entra no bruto
                    // do ciclo (JIM.COM 43.09 forecast 2026-07 em jan/2027).
                    return !forecastMonth || forecastMonth >= shiftMonthKey(m, -1);
                })
                .reduce((acc, t) => acc + Number(t.amount || 0), 0)
        );

        // 2. Estornos ocorridos ANTES do fechamento (abatidos direto na fatura antes de closingDay)
        const inCycleRefunds = round2(
            cycleTxs
                .filter(t => t.tx_group === 'CARD_REFUND' && t.settlementPhase === 'IN_CYCLE_REFUND')
                .reduce((acc, t) => acc + Number(t.amount || 0), 0)
        );

        // 3. Pagamentos Antecipados feitos ANTES do fechamento (ex: 29/09, 13/10, 31/10, 17/08)
        // Fonte primária: conta BANK (evita duplicar com espelho "Pagamento recebido" no cartão)
        const advanceBankPays = round2(
            cycleTxs
                .filter(t => t.tx_group === 'BILL_PAYMENT' && t.paymentSource === 'BANK' && t.settlementPhase === 'ADVANCE_BEFORE_CLOSING')
                .reduce((acc, t) => acc + Number(t.amount || 0), 0)
        );
        const advanceCreditPays = round2(
            cycleTxs
                .filter(t => t.tx_group === 'BILL_PAYMENT' && t.paymentSource === 'CREDIT_MIRROR' && t.settlementPhase === 'ADVANCE_BEFORE_CLOSING')
                .reduce((acc, t) => acc + Number(t.amount || 0), 0)
        );
        const advancePaymentsBeforeClosing = advanceBankPays > 0 ? advanceBankPays : advanceCreditPays;

        // 4. Pagamentos feitos APÓS o fechamento (entre closingDay+1 e janela de vencimento, ex: 03/11, 06/10, 04/09, 06/08)
        const postClosingBankPays = round2(
            cycleTxs
                .filter(t => t.tx_group === 'BILL_PAYMENT' && t.paymentSource === 'BANK' && t.settlementPhase === 'POST_CLOSING_PAYMENT')
                .reduce((acc, t) => acc + Number(t.amount || 0), 0)
        );
        const postClosingCreditPays = round2(
            cycleTxs
                .filter(t => t.tx_group === 'BILL_PAYMENT' && t.paymentSource === 'CREDIT_MIRROR' && t.settlementPhase === 'POST_CLOSING_PAYMENT')
                .reduce((acc, t) => acc + Number(t.amount || 0), 0)
        );
        const postClosingPayments = postClosingBankPays > 0 ? postClosingBankPays : postClosingCreditPays;

        // 5. Reembolsos que caíram APÓS o fechamento (ex: 03/08 R$ 32,34)
        const postClosingRefunds = round2(
            cycleTxs
                .filter(t => t.tx_group === 'CARD_REFUND' && t.settlementPhase === 'POST_CLOSING_REFUND')
                .reduce((acc, t) => acc + Number(t.amount || 0), 0)
        );

        const netExpensesAfterInCycleRefunds = round2(Math.max(0, grossCardExpenses - inCycleRefunds));
        const calculatedClosingBalance = round2(Math.max(0, netExpensesAfterInCycleRefunds - advancePaymentsBeforeClosing));
        const totalSettledAfterClosing = round2(postClosingPayments + postClosingRefunds);

        // Determinação do total_amount (Total da Fatura no Mês):
        // - Se houver fatura oficial fechada no creditBills da Pluggy (ex: Out R$ 2.198,09, Set R$ 1.871,20, Ago R$ 1.897,59),
        //   ela já reflete o saldo oficial fechado no dia da virada.
        // - Caso contrário (fatura atual/futura calculada pelas compras + parcelas do ciclo, ex: Nov R$ 2.929,08, Dez R$ 647,26, Jan R$ 484,40),
        //   usamos `netExpensesAfterInCycleRefunds`.
        const officialTotal = officialBill ? round2(Number(officialBill.totalAmount ?? officialBill.total_amount ?? 0)) : 0;
        const isCycleAlreadyClosed = currentSp.month > m || (currentSp.month === m && currentSp.day > closingDay);
        // Ciclo fechado: total oficial manda. Ciclo ainda aberto: o total oficial
        // parcial da Pluggy pode vir menor que compras + parcelas do ciclo
        // (ex.: janeiro R$ 2.254,35 contra bruto R$ 2.821,35); vale o maior.
        const totalAmount = officialTotal > 0
            ? (isCycleAlreadyClosed ? officialTotal : Math.max(officialTotal, netExpensesAfterInCycleRefunds))
            : netExpensesAfterInCycleRefunds;

        // Determinação do paid_amount (Valor Abatido / Pago na Fatura):
        // - Pagamentos pós-fechamento + reembolsos pós-fechamento (ex: R$ 1.250,00 em 03/11; R$ 2.198,09 em 06/10; R$ 1.897,59 em Ago).
        // - Se o ciclo ainda estiver aberto (sem pagamento pós-fechamento) e houver antecipação no ciclo aberto, considera a antecipação.
        const rawPaidAmount = totalSettledAfterClosing > 0
            ? totalSettledAfterClosing
            : (!isCycleAlreadyClosed ? advancePaymentsBeforeClosing : 0);
        const paidAmount = round2(Math.min(totalAmount, rawPaidAmount));
        const pendingAmount = round2(Math.max(0, totalAmount - paidAmount));

        const isPastMonth = currentSp.month > m;
        const status = (pendingAmount <= 0.009 || isPastMonth) ? 'PAID' : 'OPEN';

        billsByMonth.set(m, {
            month: m,
            closingDay,
            dueDay,
            dueDate: officialBill?.dueDate || `${m}-${String(dueDay).padStart(2, '0')}`,
            billClosingDate: officialBill?.billClosingDate || `${m}-${String(closingDay).padStart(2, '0')}`,
            grossCardExpenses,
            inCycleRefunds,
            advancePaymentsBeforeClosing,
            calculatedClosingBalance,
            postClosingPayments,
            postClosingRefunds,
            totalSettledAfterClosing,
            total_amount: totalAmount,
            totalAmount,
            paid_amount: paidAmount,
            paidAmount,
            pending_amount: pendingAmount,
            pendingAmount,
            status
        });
    });

    return billsByMonth;
}

/**
 * Cliente REST nativo para a API da Pluggy V2 (Node 18+ fetch) sem dependência de pluggy-sdk
 */
function createPluggyRestClient(apiKey) {
    const headers = {
        'X-API-KEY': apiKey,
        'Accept': 'application/json',
        'Content-Type': 'application/json'
    };

    return {
        apiKey,
        async updateItem(itemId) {
            try {
                const res = await fetch(`https://api.pluggy.ai/items/${encodeURIComponent(String(itemId))}`, {
                    method: 'PATCH',
                    headers,
                    body: JSON.stringify({})
                });
                if (!res.ok) {
                    const errTxt = await res.text().catch(() => '');
                    let errJson = null;
                    try { errJson = JSON.parse(errTxt); } catch (_) {}
                    const errMsg = errJson?.message || errTxt || `HTTP ${res.status}`;
                    return { ok: false, status: res.status, message: errMsg };
                }
                const data = await res.json().catch(() => ({}));
                return { ok: true, status: res.status, data };
            } catch (netErr) {
                return { ok: false, status: 0, message: netErr?.message || String(netErr) };
            }
        },
        async fetchItem(itemId) {
            const res = await fetch(`https://api.pluggy.ai/items/${encodeURIComponent(String(itemId))}`, { headers });
            if (!res.ok) return null;
            return await res.json().catch(() => null);
        },
        async fetchAccounts(itemId) {
            const res = await fetch(`https://api.pluggy.ai/accounts?itemId=${encodeURIComponent(String(itemId))}`, { headers });
            if (!res.ok) {
                const errTxt = await res.text().catch(() => '');
                let parsed = null;
                try { parsed = JSON.parse(errTxt); } catch (_) {}
                const errMsg = parsed?.message || errTxt || `HTTP ${res.status}`;
                if (res.status === 429 || errMsg.toLowerCase().includes('quota') || errMsg.toLowerCase().includes('exceeded')) {
                    logServerWarn('pluggy_accounts_quota_exceeded');
                    return { results: [], quotaExceeded: true, message: errMsg };
                }
                throw new Error(`Falha ao buscar contas na Pluggy (${res.status}): ${errMsg}`);
            }
            return await res.json();
        },
        async fetchCreditCardBills(accountId) {
            const res = await fetch(`https://api.pluggy.ai/bills?accountId=${encodeURIComponent(String(accountId))}`, { headers });
            if (!res.ok) return { results: [] };
            return await res.json().catch(() => ({ results: [] }));
        },
        async fetchAccountBalance(accountId) {
            const res = await fetch(`https://api.pluggy.ai/accounts/${encodeURIComponent(String(accountId))}`, { headers });
            if (!res.ok) return null;
            const acc = await res.json().catch(() => null);
            return acc?.bankData || acc || null;
        }
    };
}

/**
 * Aguarda o conector da Pluggy concluir a extração no banco (status UPDATING -> UPDATED)
 * com verificação estrita de novo snapshot (mudança de lastUpdatedAt ou passagem comprovada por UPDATING).
 * Limite de segurança de 25s para proteger contra timeout na Serverless Function da Vercel.
 */
async function waitForItemSync(pluggyClient, itemId, { previousUpdatedAt = null, maxWaitMs = 25000, initialDelayMs = 4000 } = {}) {
    const startTime = Date.now();
    const pollInterval = 3000;
    let jaViuStatusUpdating = false;
    let lastItem = null;

    // 2. DELAY INICIAL OBRIGATÓRIO (4 segundos) ANTES DA PRIMEIRA CHECAGEM
    // Permite que a Pluggy receba o comando PATCH, inicie o conector do banco e mude status para 'UPDATING'
    if (initialDelayMs > 0) {
        console.log(`[Pluggy Polling] Aguardando delay inicial obrigatório de ${initialDelayMs / 1000}s para transição de status na Pluggy...`);
        await sleep(initialDelayMs);
    }

    while (Date.now() - startTime < maxWaitMs) {
        lastItem = await pluggyClient.fetchItem(String(itemId));
        if (lastItem) {
            const st = String(lastItem.status || '').toUpperCase();
            const currentUpdatedAt = lastItem.lastUpdatedAt || lastItem.updatedAt || null;

            if (st === 'UPDATING' || st === 'WAITING_USER_INPUT') {
                jaViuStatusUpdating = true;
                console.log(`[Pluggy Polling] Item confirmado em execução no banco (status: ${st})...`);
            }

            // 3. CONDIÇÃO REAL DE PARADA DO POLLING:
            // Só considera a atualização concluída quando:
            // status === 'UPDATED' E (lastUpdatedAt mudou OU comprovadamente passou por status intermediário UPDATING)
            const hasNewTimestamp = Boolean(currentUpdatedAt && previousUpdatedAt && currentUpdatedAt !== previousUpdatedAt);
            if (st === 'UPDATED' && (hasNewTimestamp || jaViuStatusUpdating)) {
                console.log(`[Pluggy Polling] Item atualizado com novo snapshot do banco (${Date.now() - startTime}ms, viuUpdating: ${jaViuStatusUpdating})`);
                return { success: true, item: lastItem, newSnapshot: true };
            }

            // Se o banco reportar falha de login ou desatualizado, interrompe
            if (st === 'LOGIN_ERROR' || st === 'OUTDATED') {
                console.warn(`[Pluggy Polling] Item encerrou com status ${st}. Prosseguindo com dados disponíveis.`);
                return { success: false, status: st, item: lastItem };
            }

            console.log(`[Pluggy Polling] Verificação em ${Date.now() - startTime}ms: status=${st}, viuUpdating=${jaViuStatusUpdating}`);
        }

        await sleep(pollInterval);
    }

    console.warn(`[Pluggy Polling] Limite de ${maxWaitMs / 1000}s atingido aguardando item. Prosseguindo.`);
    return { success: false, timeout: true, item: lastItem };
}

/**
 * Coletor Oficial Pluggy V2 com Paginação por Cursor (GET /v2/transactions) via fetch nativo
 * Substitui definitivamente o endpoint v1 descontinuado (HTTP 410 Gone) e o SDK legado.
 */
async function fetchAllTransactionsV2(pluggyClientOrApiKey, accountId, { dateFrom, dateTo } = {}) {
    const transactions = [];
    const seenIds = new Set();
    const apiKey = typeof pluggyClientOrApiKey === 'string'
        ? pluggyClientOrApiKey
        : pluggyClientOrApiKey?.apiKey;

    // Suporte opcional caso um mock de teste injete fetchTransactionsCursor
    if (typeof pluggyClientOrApiKey?.fetchTransactionsCursor === 'function') {
        try {
            const cursorOptions = {};
            if (dateFrom) cursorOptions.dateFrom = String(dateFrom).slice(0, 10);
            if (dateTo) cursorOptions.dateTo = String(dateTo).slice(0, 10);
            let page = await pluggyClientOrApiKey.fetchTransactionsCursor(String(accountId), cursorOptions);
            if (Array.isArray(page?.results)) {
                for (const t of page.results) {
                    if (t?.id && !seenIds.has(String(t.id))) {
                        seenIds.add(String(t.id));
                        transactions.push(t);
                    }
                }
            }
            if (transactions.length > 0) return transactions;
        } catch (_) {}
    }

    const headers = { 'Accept': 'application/json' };
    if (apiKey) headers['X-API-KEY'] = apiKey;

    let cursorTruncated = false;
    async function runCursorLoop(useDateFilter) {
        let nextUrl = null;
        let pageCount = 0;

        do {
            let fetchUrl;
            if (nextUrl) {
                fetchUrl = nextUrl.startsWith('http') ? nextUrl : `https://api.pluggy.ai${nextUrl.startsWith('/') ? '' : '/v2/transactions'}${nextUrl}`;
            } else {
                const url = new URL('https://api.pluggy.ai/v2/transactions');
                url.searchParams.set('accountId', String(accountId));
                // NOTA: Na API V2 da Pluggy NÃO passar pageSize (retorna erro HTTP 400)
                if (useDateFilter && dateFrom) url.searchParams.set('from', String(dateFrom).slice(0, 10));
                if (useDateFilter && dateTo) url.searchParams.set('to', String(dateTo).slice(0, 10));
                fetchUrl = url.toString();
            }

            const res = await fetch(fetchUrl, { headers });
            if (!res.ok) {
                if (pageCount === 0 && useDateFilter && (dateFrom || dateTo)) {
                    return false; // Sinaliza para tentar sem filtro de data
                }
                cursorTruncated = true; // N9: coleta parcial, não silenciosa
                break;
            }

            const data = await res.json().catch(() => ({}));
            if (Array.isArray(data?.results)) {
                for (const t of data.results) {
                    if (t?.id && !seenIds.has(String(t.id))) {
                        seenIds.add(String(t.id));
                        transactions.push(t);
                    }
                }
            }

            nextUrl = null;
            if (data?.next) {
                nextUrl = String(data.next);
            } else if (data?.nextPageCursor) {
                const u = new URL('https://api.pluggy.ai/v2/transactions');
                u.searchParams.set('accountId', String(accountId));
                u.searchParams.set('after', String(data.nextPageCursor));
                nextUrl = u.toString();
            }
            pageCount++;
        } while (nextUrl && pageCount < 20);
        if (nextUrl && pageCount >= 20) cursorTruncated = true;

        return true;
    }

    try {
        const okWithFilter = await runCursorLoop(true);
        if (!okWithFilter && transactions.length === 0) {
            await runCursorLoop(false);
        }
    } catch (restErr) {
        cursorTruncated = true;
        logServerError('pluggy_v2_transactions_failed', restErr);
    }

    transactions.truncated = cursorTruncated;
    return transactions;
}

// N11: cofrinho Pluggy — reservedBalances (lista ou objeto) e
// automaticallyInvestedBalance. Retorna null quando a Pluggy não informa
// (diferente de zero confirmado), para não apagar valor conhecido.
function extractPluggyVaultBalance(acc) {
    if (!acc || acc.type === 'CREDIT') return null;
    const bankData = acc.bankData || {};
    const candidates = [];
    const reserved = bankData.reservedBalances ?? acc.reservedBalances;
    if (Array.isArray(reserved)) {
        let sum = 0; let seen = false;
        reserved.forEach(r => {
            const v = Number(r?.balance ?? r?.amount ?? r?.value ?? (typeof r === 'number' ? r : NaN));
            if (Number.isFinite(v)) { sum += v; seen = true; }
        });
        if (seen) candidates.push(sum);
    } else if (reserved && typeof reserved === 'object') {
        const v = Number(reserved.balance ?? reserved.amount ?? reserved.total ?? reserved.value);
        if (Number.isFinite(v)) candidates.push(v);
    } else if (typeof reserved === 'number' && Number.isFinite(reserved)) {
        candidates.push(reserved);
    }
    const auto = Number(bankData.automaticallyInvestedBalance ?? acc.automaticallyInvestedBalance);
    if (Number.isFinite(auto) && (bankData.automaticallyInvestedBalance != null || acc.automaticallyInvestedBalance != null)) {
        candidates.push(auto);
    }
    if (candidates.length === 0) return null;
    // reservedBalances e automaticallyInvestedBalance podem descrever o
    // mesmo cofrinho: nunca somar os dois, vale o maior valor informado.
    return Number(Math.max(0, ...candidates).toFixed(2));
}

function isSyntheticStatementRow(row) {
    return Boolean(row?.is_synthetic_gap_fill || row?.isSyntheticGapFill ||
        String(row?.fitid || '').startsWith('pluggy_syn_') ||
        String(row?.id || '').startsWith('syn_'));
}

// N9: leitura paginada com ordem estável; PostgREST corta em 1.000 linhas
// sem avisar. Retorna truncated=true se bater no teto de segurança.
async function fetchPagedBankStatements(supabase, userId, selectCols, { pageSize = 1000, maxRows = 20000 } = {}) {
    const rows = [];
    let truncated = false;
    let lastError = null;
    for (let from = 0; from < maxRows; from += pageSize) {
        const { data, error } = await supabase
            .from('bank_statements')
            .select(selectCols)
            .eq('user_id', userId)
            .order('id', { ascending: true })
            .range(from, from + pageSize - 1);
        if (error) { lastError = error; break; }
        const page = Array.isArray(data) ? data : [];
        rows.push(...page);
        if (page.length < pageSize) break;
        if (from + pageSize >= maxRows) truncated = true;
    }
    return { rows, truncated, error: lastError };
}

async function handler(req, res) {
    const requestId = getRequestId(req, res);
    // Configuração de cabeçalhos CORS restritos por allowlist fixa (OWASP A05)
    const cors = applySecureCors(req, res, {
        methods: 'POST,OPTIONS',
        headers: 'Content-Type, Authorization, X-Requested-With'
    });

    if (req.method === 'OPTIONS') {
        return res.status(cors.allowed ? 200 : 403).end();
    }
    if (!cors.allowed) {
        return res.status(403).json({ ok: false, error: 'Origem não autorizada', erro: 'Origem não autorizada' });
    }
    if (req.method !== 'POST') {
        return res.status(405).json({ ok: false, error: 'Método não permitido', erro: 'Método não permitido' });
    }

    let currentStep = 'init';
    // N10: deadline global respeitando maxDuration=30 (vercel.json):
    // reserva ~4s para gravações/resposta depois das etapas lentas.
    const handlerDeadlineAt = Date.now() + 26000;
    const partialErrors = [];

    try {
        const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL;
        const PLUGGY_CLIENT_ID = process.env.PLUGGY_CLIENT_ID;
        const PLUGGY_CLIENT_SECRET = process.env.PLUGGY_CLIENT_SECRET;

        if (!PLUGGY_CLIENT_ID || !PLUGGY_CLIENT_SECRET) {
            return sendGenericError(res, {
                status: 500,
                message: 'Configuração do servidor incompleta.',
                requestId,
                event: 'pluggy_sync_missing_pluggy_credentials',
                extra: { step: 'env_check' }
            });
        }

        // Validação de autenticação JWT Supabase (OWASP A01 / A07)
        currentStep = 'auth_header';
        const authHeader = req.headers.authorization || '';
        const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
        if (!jwt) {
            return res.status(401).json({ ok: false, step: currentStep, error: 'Token de autenticação ausente', erro: 'Token de autenticação ausente' });
        }

        currentStep = 'validate_body';
        const { itemId, from, to, triggerUpdate, fullSync, forceRefresh, syncMode, fetchRawAll } = req.body || {};
        if (!itemId || !/^[a-zA-Z0-9-]{10,64}$/.test(String(itemId))) {
            return res.status(400).json({ ok: false, step: currentStep, error: 'Identificador de conexão (itemId) inválido', erro: 'Identificador de conexão (itemId) inválido' });
        }
        const effectiveSyncMode = String(syncMode || (fullSync ? 'total' : 'delta')).toLowerCase();

        currentStep = 'supabase_auth';
        // S5: cliente do usuário (anon + JWT, RLS ligado). A service_role
        // só é usada dentro de verifyPluggyItemOwnership (pluggy_items)
        // e na gravação do cache de CNPJ, nunca para ler/gravar dados
        // do usuário neste endpoint.
        const supabase = createUserSupabaseClient(SUPABASE_URL, jwt);
        const { data: authData, error: authError } = await supabase.auth.getUser(jwt);
        if (authError || !authData?.user) {
            return res.status(401).json({ ok: false, step: currentStep, error: 'Sessão inválida ou expirada', erro: 'Sessão inválida ou expirada' });
        }

        const user = authData.user;

        // 0. Carrega a configuração oficial de cartões (closing_day e due_day) do banco de dados
        currentStep = 'load_card_configs';
        let dbCards = [];
        let dbBanks = [];
        try {
            const [cardsRes, banksRes, profileRes] = await Promise.all([
                supabase.from('credit_cards').select('*').eq('user_id', user.id),
                supabase.from('banks').select('*').eq('user_id', user.id),
                supabase.from('profiles').select('settings_json').eq('id', user.id).maybeSingle()
            ]);
            const relCards = Array.isArray(cardsRes?.data) ? cardsRes.data : [];
            const relBanks = Array.isArray(banksRes?.data) ? banksRes.data : [];
            const settingsJson = profileRes?.data?.settings_json || {};
            const settingsCards = Array.isArray(settingsJson.cards) ? settingsJson.cards : [];
            const settingsBanks = Array.isArray(settingsJson.banks) ? settingsJson.banks : [];

            dbCards = [...settingsCards, ...relCards];
            dbBanks = [...settingsBanks, ...relBanks];
        } catch (dbCfgErr) {
            logServerError('pluggy_sync_load_card_configs_failed', dbCfgErr, requestId);
        }

        // Autenticação REST direta na Pluggy para obter apiKey
        currentStep = 'pluggy_auth';
        const pluggyAuthRes = await fetch('https://api.pluggy.ai/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ clientId: PLUGGY_CLIENT_ID, clientSecret: PLUGGY_CLIENT_SECRET })
        });
        if (!pluggyAuthRes.ok) {
            const authErr = new Error('Falha na autenticação da Pluggy');
            authErr.status = pluggyAuthRes.status;
            throw authErr;
        }
        const { apiKey: pluggyApiKey } = await pluggyAuthRes.json();
        if (!pluggyApiKey) {
            throw new Error('Pluggy não retornou apiKey válida na autenticação.');
        }

        const pluggyClient = createPluggyRestClient(pluggyApiKey);

        // 1. Busca Metadados Iniciais da Conexão (Item) e valida posse fail-closed (suporta MeuPluggy sem clientUserId via vínculo no banco)
        currentStep = 'pluggy_fetch_item';
        let itemData = await pluggyClient.fetchItem(String(itemId));
        const ownsItem = await verifyPluggyItemOwnership({
            itemData,
            itemId: String(itemId),
            userId: user.id,
            authHeader: req.headers?.authorization
        });
        if (!ownsItem) {
            return res.status(403).json({ ok: false, step: currentStep, error: 'Acesso negado a esta conexão bancária', erro: 'Acesso negado a esta conexão bancária' });
        }

        // 1. CAPTURAR O lastUpdatedAt ANTES DO PATCH
        const previousUpdatedAt = itemData.lastUpdatedAt || itemData.updatedAt || null;
        let patchTriggered = false;
        let patchRes = null;

        // 2. Trava Inteligente Anti-Quota e Disparo do Refresh no Banco Real (PATCH /items/{id})
        let bankRefreshed = false;
        let quotaNotice = null;
        const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
        const lastUpdatedTs = itemData.lastUpdatedAt ? new Date(itemData.lastUpdatedAt).getTime() : 0;
        const isRecentEnough = lastUpdatedTs > 0 && (Date.now() - lastUpdatedTs < FIFTEEN_MINUTES_MS) && String(itemData.status || '').toUpperCase() === 'UPDATED';
        const shouldTriggerPatch = Boolean(triggerUpdate || forceRefresh);

        const connectorNameLower = String(itemData.connector?.name || itemData.connectorName || '').toLowerCase();
        const isMeuPluggyItem = connectorNameLower.includes('meupluggy');

        if (shouldTriggerPatch) {
            if (isMeuPluggyItem) {
                // A API da Pluggy proíbe PATCH /items/{id} para conexões geradas no portal MeuPluggy (retorna HTTP 400 'MeuPluggy item cant be updated').
                // Para conexões MeuPluggy, a atualização no banco é feita diretamente pelo portal do usuário via popup!
                console.log('[Pluggy] Item gerenciado pelo MeuPluggy; leitura direta dos dados mais recentes.');
                patchRes = {
                    ok: false,
                    status: 200,
                    message: 'Conexão gerenciada via MeuPluggy. Atualize pelo botão "Atualizar no Banco (Popup)" caso queira forçar nova consulta no banco.'
                };
                quotaNotice = 'Conexão MeuPluggy: dados lidos da versão mais recente disponível no portal.';
            } else if (isRecentEnough && !forceRefresh) {
                console.log('[Pluggy] Item já atualizado no banco há menos de 15 minutos. Pulando PATCH para economizar cota.');
                quotaNotice = 'O banco já estava na versão mais recente da Pluggy; extratos e saldos sincronizados com sucesso.';
            } else {
                currentStep = 'pluggy_trigger_update';
                console.log('[Pluggy] Disparando atualização do item no banco real...');
                patchRes = await pluggyClient.updateItem(String(itemId));

                if (patchRes.ok) {
                    patchTriggered = true;
                    console.log('[Pluggy] Atualização aceita; iniciando polling.');
                    const pollBudgetMs = Math.max(0, Math.min(25000, handlerDeadlineAt - Date.now() - 10000));
                    const pollRes = pollBudgetMs >= 1000
                        ? await waitForItemSync(pluggyClient, String(itemId), {
                            previousUpdatedAt,
                            maxWaitMs: pollBudgetMs,
                            initialDelayMs: Math.min(4000, Math.floor(pollBudgetMs / 4))
                        })
                        : { success: false, timeout: true, item: itemData };
                    if (pollRes.timeout) partialErrors.push('pluggy_polling_timeout');
                    if (pollRes.item) itemData = pollRes.item;
                    bankRefreshed = Boolean(pollRes.success);
                } else {
                    const msg = String(patchRes.message || patchRes.error || '');
                    console.warn(`[Pluggy] Atualização do item retornou status ${patchRes.status}.`);
                    if (msg.toLowerCase().includes('quota') || patchRes.status === 429) {
                        console.warn('[Pluggy] Cota de refresh direto atingida. Prosseguindo com os dados mais recentes.');
                        quotaNotice = 'Cota temporária de atualização direta do banco já utilizada recentemente. Sincronizando com a última versão disponível na Pluggy.';
                    } else if (msg.toLowerCase().includes('meupluggy')) {
                        console.warn('[Pluggy] Item MeuPluggy não permite atualização externa. Leitura direta concluída.');
                        quotaNotice = 'Conexão MeuPluggy: dados lidos com sucesso.';
                    } else {
                        console.warn('[Pluggy] Aviso ao atualizar item.');
                    }
                }
            }
        }

        // 3. Busca todas as Contas (Corrente e Cartões de Crédito)
        currentStep = 'pluggy_fetch_accounts';
        let accounts = [];
        for (let attempt = 0; attempt < 2; attempt++) {
            const accResp = await pluggyClient.fetchAccounts(String(itemId));
            accounts = Array.isArray(accResp?.results) ? accResp.results : [];
            if (accounts.length > 0 || attempt === 1) break;
            await sleep(1000);
        }

        // Estruturas de saída especializadas
        const normalizedAccounts = [];
        const normalizedBills = [];
        const cardStatementTransactions = []; // Extrato detalhado do cartão (sem poluir Visão Mensal)
        const bankAccountTransactions = [];   // Transações de conta corrente
        const monthlyConsolidatedBills = [];  // Fatura consolidada por mês para a Visão Mensal
        const accountCycleConfigs = new Map(); // accountId -> { closingDay, dueDay, settlementWindowEnd }
        const nowSp = parseDateInSaoPaulo(new Date().toISOString());

        // Processa cada conta aplicando a REGRA 1 (Separação BANK vs CREDIT) e a DATA DE VIRADA DO CARTÃO
        await Promise.allSettled(accounts.map(async (acc) => {
            if (!acc.id || !/^[a-zA-Z0-9-]+$/.test(String(acc.id))) return;
            try {

            const isCredit = acc.type === 'CREDIT';
            const rawBalance = Number(acc.balance || 0);

            let txResults = [];
            let creditBills = [];

            // REGRA 2: Leitura de Faturas Fechadas e Atuais (creditBills)
            if (isCredit && typeof pluggyClient.fetchCreditCardBills === 'function') {
                try {
                    const billsResp = await pluggyClient.fetchCreditCardBills(String(acc.id));
                    if (Array.isArray(billsResp?.results)) {
                        creditBills = billsResp.results;
                    }
                } catch (bErr) {
                    logServerError('pluggy_sync_fetch_bills_failed', bErr, requestId);
                }
            }

            // Resolve a configuração oficial de virada (`closingDay`) e vencimento (`dueDay`) do cartão no banco de dados
            const cardCycleConfig = isCredit
                ? resolveCardCycleConfig(acc, creditBills, dbCards, dbBanks)
                : { closingDay: 2, dueDay: 7, settlementWindowEnd: 10 };
            accountCycleConfigs.set(String(acc.id), cardCycleConfig);

            const rawCreditLimit = Number(
                acc.creditData?.creditLimit ??
                acc.creditLimit ??
                acc.limit ??
                acc.creditData?.creditLimitCash ??
                0
            );
            let rawAvailableLimit = Number(
                acc.creditData?.availableCreditLimit ??
                acc.availableCreditLimit ??
                acc.availableLimit ??
                acc.creditData?.availableCreditLimitCash ??
                0
            );
            const rawCreditDataBalance = Number(
                acc.creditData?.currentBalance ??
                acc.creditData?.balance ??
                0
            );
            let rawCreditUsed = isCredit
                ? Math.max(Math.abs(Number(rawBalance.toFixed(2))), Math.abs(Number(rawCreditDataBalance.toFixed(2))))
                : 0;
            if (Number(acc.creditData?.creditLimitUsed) > 0 && rawCreditUsed <= 0) {
                rawCreditUsed = Number(acc.creditData.creditLimitUsed);
            }
            if (rawCreditLimit > 0 && rawAvailableLimit > 0 && rawCreditUsed <= 0) {
                rawCreditUsed = Math.max(0, Number((rawCreditLimit - rawAvailableLimit).toFixed(2)));
            } else if (rawCreditLimit > 0 && rawCreditUsed > 0 && rawAvailableLimit <= 0) {
                rawAvailableLimit = Math.max(0, Number((rawCreditLimit - rawCreditUsed).toFixed(2)));
            }

            // N11: cofrinho informado pela Pluggy vai para
            // pluggy_vault_balance; o manual do usuário é override na UI,
            // nunca soma com este valor.
            const nativeReserved = extractPluggyVaultBalance(acc);

            normalizedAccounts.push({
                id: String(acc.id),
                name: String(acc.name || (isCredit ? 'Cartão de Crédito' : 'Conta Corrente')),
                type: isCredit ? 'CREDIT' : 'BANK',
                subtype: String(acc.subtype || ''),
                number: String(acc.number || ''),
                balance: isCredit ? 0 : Number(rawBalance.toFixed(2)),
                creditLimitUsed: rawCreditUsed,
                creditLimit: rawCreditLimit,
                availableCreditLimit: rawAvailableLimit,
                vaultBalance: isCredit ? 0 : Number((nativeReserved || 0).toFixed(2)),
                vault_balance: isCredit ? 0 : Number((nativeReserved || 0).toFixed(2)),
                pluggyVaultBalance: isCredit ? null : nativeReserved,
                pluggy_vault_balance: isCredit ? null : nativeReserved,
                hasReservedBalance: Boolean(acc.bankData?.hasReservedBalance || (nativeReserved || 0) > 0),
                reservedBalances: acc.bankData?.reservedBalances || null,
                bankData: acc.bankData || null,
                balanceDueDate: acc.creditData?.balanceDueDate || null,
                balanceCloseDate: acc.creditData?.balanceCloseDate || null,
                closingDay: cardCycleConfig.closingDay,
                dueDay: cardCycleConfig.dueDay
            });

            // REGRA 3: Coleta otimizada de transações via V2 com cursor pagination (/v2/transactions)
            // Modos de sincronização:
            // 1. 'delta' (padrão ultra-rápido): busca apenas novidades das últimas 48h (D-2 para cobrir hoje e ontem)
            // 2. '7d': busca os últimos 7 dias
            // 3. 'total': busca todo o histórico disponível na instituição
            let dateFrom = undefined;

            if (effectiveSyncMode === 'total') {
                dateFrom = undefined;
            } else if (effectiveSyncMode === '7d') {
                const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
                dateFrom = from ? String(from).slice(0, 10) : sevenDaysAgo;
            } else {
                // Modo Delta (Apenas Novidades - 48h): ultra leve, responde em segundos sem puxar o banco todo
                const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
                dateFrom = from ? String(from).slice(0, 10) : twoDaysAgo;
            }
            const dateTo = to ? String(to).slice(0, 10) : undefined;

            try {
                txResults = await fetchAllTransactionsV2(pluggyClient, String(acc.id), { dateFrom, dateTo });
                if (txResults.truncated) partialErrors.push(`transactions_truncated:${String(acc.id).slice(0, 8)}`);
            } catch (v2Err) {
                logServerError('pluggy_sync_fetch_transactions_failed', v2Err, requestId);
                txResults = [];
            }

            // Associa fatura somente a transações dentro da janela do ciclo dela
            // (fechamento anterior + 1 até o fechamento). Nunca carimba a primeira
            // fatura da lista em todas as transações: item de janeiro (compra após
            // o fechamento de dezembro) não pode receber forecast de dezembro.
            if (isCredit && Array.isArray(creditBills) && creditBills.length > 0) {
                creditBills.forEach(bill => {
                    if (!bill.id || !bill.dueDate) return;
                    const bMonth = String(bill.dueDate).slice(0, 7);
                    const closeDay = Math.max(1, Math.min(31, Number(cardCycleConfig.closingDay || 2)));
                    const windowStart = `${shiftMonthKey(bMonth, -1)}-${String(closeDay + 1).padStart(2, '0')}`;
                    const windowEnd = `${bMonth}-${String(closeDay).padStart(2, '0')}`;
                    txResults.forEach(t => {
                        const txDate = String(t.date || '').slice(0, 10);
                        if (!/^\d{4}-\d{2}-\d{2}$/.test(txDate) || txDate < windowStart || txDate > windowEnd) return;
                        if (!t.creditCardMetadata) t.creditCardMetadata = {};
                        if (!t.creditCardMetadata.billId) {
                            t.creditCardMetadata.billId = bill.id;
                        }
                        if (!t.creditCardMetadata.billForecastDate) {
                            t.creditCardMetadata.billForecastDate = bMonth;
                        }
                    });
                });
            }

            // Normaliza as Faturas Oficiais (creditBills) respeitando closingDay e dueDay do cartão
            creditBills.forEach((b) => {
                const totalAmt = Number(b.totalAmount || 0);
                if (totalAmt <= 0.009) return;

                const dueParsed = parseDateInSaoPaulo(b.dueDate);
                const billMonth = dueParsed.month;
                const billDay = cardCycleConfig.dueDay || dueParsed.day;
                const closeDay = cardCycleConfig.closingDay || 2;

                const dueDateStr = b.dueDate ? String(b.dueDate).slice(0, 10) : `${billMonth}-${String(billDay).padStart(2, '0')}`;
                const closeDateStr = b.billClosingDate
                    ? String(b.billClosingDate).slice(0, 10)
                    : `${billMonth}-${String(closeDay).padStart(2, '0')}`;
                const isPastDue = nowSp.month > billMonth || (nowSp.month === billMonth && nowSp.day >= billDay);

                const billEntry = {
                    id: String(b.id || `bill_${acc.id}_${billMonth}`),
                    accountId: String(acc.id),
                    cardName: String(acc.name || 'Cartão de Crédito'),
                    month: billMonth,
                    dueDate: dueDateStr,
                    dueDay: billDay,
                    closingDay: closeDay,
                    billClosingDate: closeDateStr,
                    totalAmount: Number(totalAmt.toFixed(2)),
                    minimumPaymentAmount: b.minimumPaymentAmount ? Number(Number(b.minimumPaymentAmount).toFixed(2)) : null,
                    status: isPastDue ? 'PAID' : 'OPEN',
                    raw_data: b,
                    finance_charges: b.financeCharges || null
                };
                normalizedBills.push(billEntry);
            });

            // Processa as Transações detalhadas — REGRA 3 + MOTOR DE CICLO (DATA DE VIRADA)
            const rawCardTxs = [];

            txResults.forEach((t) => {
                const rawAmt = Number(t.amount ?? t.amountInAccountCurrency ?? 0);
                if (Math.abs(rawAmt) < 0.009) return;

                const ccMeta = t.creditCardMetadata || null;
                const isExpense = t.type === 'DEBIT' || (!isCredit && rawAmt < 0);
                const hasForecastOrPost = Boolean(ccMeta?.billForecastDate || ccMeta?.billPostDate);
                const hasBillId = Boolean(ccMeta?.billId);

                let targetDateStr = t.date;
                if (isCredit) {
                    // Despesas usam o mês previsto da fatura; estornos e espelhos de pagamento usam a data real do evento
                    targetDateStr = isExpense
                        ? (ccMeta?.billForecastDate || ccMeta?.billPostDate || t.date)
                        : (ccMeta?.billPostDate || t.date || ccMeta?.purchaseDate || ccMeta?.billForecastDate);
                } else {
                    targetDateStr = t.date || ccMeta?.purchaseDate;
                }

                const parsedDate = parseDateInSaoPaulo(targetDateStr);
                const targetMonth = parsedDate.month;
                const targetDay = parsedDate.day;

                const totalInst = Number(ccMeta?.totalInstallments || 0);
                const curInst = Number(ccMeta?.installmentNumber || 1);
                const instLabel = totalInst > 1 ? `${Math.min(curInst, totalInst)}/${totalInst}` : 'Única';

                let baseDesc = String(t.description || t.descriptionRaw || t.merchant?.name || 'Movimentação Open Finance').trim();
                const cardSuffix = ccMeta?.cardNumber || acc.number || '';
                const shortCode = String(t.id || '').slice(0, 4);

                if (baseDesc.toUpperCase() === 'PGTO' || baseDesc.length <= 4) {
                    const parts = [baseDesc];
                    if (acc.name) parts.push(acc.name);
                    if (cardSuffix) parts.push(`•••• ${cardSuffix}`);
                    if (shortCode) parts.push(`#${shortCode}`);
                    baseDesc = parts.join(' • ');
                } else if (cardSuffix && isCredit && !baseDesc.includes(cardSuffix)) {
                    baseDesc = `${baseDesc} (•••• ${cardSuffix})`;
                }

                const catName = mapPluggyCategory(t.category, baseDesc, isExpense);
                const baseTxObj = {
                    id: String(t.id),
                    fitid: `pluggy_${t.id}`,
                    accountId: String(acc.id),
                    accountName: String(acc.name || itemData.connector?.name || 'Conta'),
                    accountType: isCredit ? 'CREDIT' : 'BANK',
                    cardNumber: String(cardSuffix),
                    month: targetMonth,
                    day: targetDay,
                    rawMonth: targetMonth,
                    rawDay: targetDay,
                    rawPurchaseDate: ccMeta?.purchaseDate || t.date || null,
                    billId: ccMeta?.billId || null,
                    isAlreadyCycleAllocated: Boolean(isCredit && (hasBillId || (hasForecastOrPost && parsedDate.isYearMonthOnly))),
                    type: isExpense ? 'expense' : 'income',
                    desc: baseDesc,
                    amount: Number(Math.abs(rawAmt).toFixed(2)),
                    inst: instLabel,
                    status: String(t.status || 'POSTED'),
                    pluggyCategory: catName,
                    categorySource: null,
                    category_source: null,
                    rawPluggyCategory: t.category || null,
                    isCreditCardTx: isCredit,
                    // Campos estruturados completos e payload bruto íntegro
                    raw_data: t,
                    raw_description: t.descriptionRaw || t.description || null,
                    purchase_date: ccMeta?.purchaseDate || t.date || null,
                    transferred_at: t.date || ccMeta?.purchaseDate || null,
                    installment_number: ccMeta?.installmentNumber ? Number(ccMeta.installmentNumber) : (totalInst > 1 ? curInst : null),
                    total_installments: totalInst > 1 ? totalInst : null,
                    bill_id: ccMeta?.billId || null,
                    merchant_data: t.merchant || null,
                    payment_data: t.paymentData || null,
                    pluggy_status: String(t.status || 'POSTED')
                };

                const allocatedTx = allocateTransactionToCardCycle(baseTxObj, cardCycleConfig);

                if (isCredit) {
                    // Compras, estornos e espelhos de pagamento do cartão assumem o ciclo oficial determinado pelo motor
                    rawCardTxs.push({
                        ...allocatedTx,
                        rawMonth: targetMonth,
                        rawDay: targetDay,
                        month: allocatedTx.cycleMonth || allocatedTx.month,
                        isAlreadyCycleAllocated: true
                    });
                } else {
                    bankAccountTransactions.push({
                        ...allocatedTx,
                        rawMonth: targetMonth,
                        rawDay: targetDay,
                        month: targetMonth
                    });
                }
            });

            // Preenchimento Inteligente de Lacunas de Parcelas respeitando a data de virada do cartão
            if (isCredit) {
                const filledCardTxs = fillInstallmentGaps(rawCardTxs, cardCycleConfig);
                filledCardTxs.forEach((ctx) => {
                    const allocated = ctx.cycleMonth ? ctx : allocateTransactionToCardCycle(ctx, cardCycleConfig);
                    cardStatementTransactions.push({
                        ...allocated,
                        month: allocated.cycleMonth || allocated.month,
                        isAlreadyCycleAllocated: true
                    });
                });
            }
            } catch (accErr) {
                partialErrors.push(`account:${String(acc?.id || '').slice(0, 8)}`);
                logServerError('pluggy_sync_process_account_failed', accErr, requestId);
            }
        }));

        // Enriquecimento de categoria: precedência única (N1/N7/N8) —
        // descrição forte > marketplace > CNPJ não-intermediário sobre
        // categoria genérica > Pluggy > Outros/Transferências.
        let categorizationTruncated = false;
        try {
            const allCollected = [...bankAccountTransactions, ...cardStatementTransactions];
            const cnpjsToResolve = [];
            allCollected.forEach(tx => {
                if (!tx || tx.type !== 'expense' || tx.isSyntheticGapFill) return;
                const cnpj = extractCnpjFromPluggyTx(tx);
                if (cnpj) {
                    tx._extractedCnpj = cnpj;
                    cnpjsToResolve.push(cnpj);
                }
            });

            let cnpjCategories = new Map();
            if (cnpjsToResolve.length > 0) {
                const detailed = await resolveCategoriesByCnpjDetailed(cnpjsToResolve, {
                    supabaseUrl: sanitizeEnvUrl(SUPABASE_URL),
                    serviceKey: sanitizeEnvSecret(process.env.SUPABASE_SERVICE_ROLE_KEY, ''),
                    anonKey: sanitizeEnvSecret(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY, DEFAULT_SUPABASE_ANON),
                    authHeader: req.headers?.authorization,
                    // N10: não estourar o maxDuration=30 do sync.
                    deadlineMs: Math.max(0, Math.min(12000, handlerDeadlineAt - Date.now() - 6000))
                });
                cnpjCategories = detailed.categories;
                if (detailed.truncated) {
                    categorizationTruncated = true;
                    partialErrors.push('cnpj_categorization_truncated');
                }
            }
            allCollected.forEach(tx => {
                if (!tx) return;
                const resolved = resolveCategory({
                    desc: tx.desc,
                    pluggyMappedCategory: tx.pluggyCategory,
                    cnpj: tx._extractedCnpj || '',
                    cnpjCategory: tx._extractedCnpj ? cnpjCategories.get(tx._extractedCnpj) : '',
                    currentCategory: tx.pluggyCategory,
                    categorySource: tx.categorySource,
                    isExpense: tx.type === 'expense'
                });
                tx.pluggyCategory = resolved.category;
                tx.categorySource = resolved.source;
                tx.category_source = resolved.source;
                delete tx._extractedCnpj;
            });
        } catch (cnpjErr) {
            partialErrors.push('cnpj_categorization_error');
            logServerError('pluggy_sync_cnpj_enrichment_failed', cnpjErr, requestId);
        }

        // Determina a configuração de ciclo primária dos cartões para alocar os pagamentos de fatura da conta BANK
        const defaultCreditConfig = Array.from(accountCycleConfigs.values()).find(c => c && c.closingDay) || {
            closingDay: 2,
            dueDay: 7,
            settlementWindowEnd: 10
        };

        // Re-aloca as transações da conta bancária (especialmente Grupo 2: BILL_PAYMENT) usando o closingDay/dueDay oficial do cartão,
        // preservando SEMPRE `month` como o mês real do extrato bancário (`rawMonth`) para nunca corromper re-sincronizações
        for (let i = 0; i < bankAccountTransactions.length; i++) {
            const btx = bankAccountTransactions[i];
            const reallocated = allocateTransactionToCardCycle({
                ...btx,
                month: btx.rawMonth || btx.month,
                day: btx.rawDay || btx.day
            }, defaultCreditConfig);
            bankAccountTransactions[i] = {
                ...reallocated,
                month: btx.rawMonth || btx.month,
                rawMonth: btx.rawMonth || btx.month,
                rawDay: btx.rawDay || btx.day
            };
        }

        // =========================================================================
        // CONSOLIDAÇÃO FIXA DETERMINÍSTICA DAS 5 DIMENSÕES + MOTOR DE VIRADA DO CARTÃO
        // 1. Saldo fixo do Cofre/Reservas (GRUPO 4 - VAULT_TX) por conta bancária
        // 2. Conciliação de Faturas por Ciclo (Compras + Parcelas - Estornos - Antecipações / Pagamentos Pós-Virada)
        // =========================================================================
        // N11: mantém o cofrinho Pluggy importado (manual é override na UI).
        normalizedAccounts.forEach(acc => {
            if (acc.type === 'CREDIT') {
                acc.vaultBalance = 0;
                acc.vault_balance = 0;
                acc.pluggyVaultBalance = null;
                acc.pluggy_vault_balance = null;
            }
        });

        // Para cada conta de cartão (CREDIT), executa o motor homologado `calculateHomologatedCardBills`
        // Em sincronizações parciais ('7d'/'delta'), mescla lançamentos já persistidos em bank_statements
        // para garantir que faturas futuras (parcelas antigas ou compras do ciclo aberto) não fiquem incompletas.
        const creditAccounts = normalizedAccounts.filter(a => a.type === 'CREDIT');
        const finalNormalizedBills = [];
        const healedDbStmts = [];

        let existingStoredStatements = [];
        let historyTruncated = false;
        if (user?.id) {
            const selectCols = 'id, fitid, bank_id, month, day, type, description, raw_description, amount, tx_group, show_on_home, account_type, is_credit_card_tx, pluggy_category, category_source, is_synthetic_gap_fill, cycle_month, raw_data, purchase_date, transferred_at, installment_number, total_installments, bill_id, merchant_data, payment_data, pluggy_status';
            let paged = await fetchPagedBankStatements(supabase, user.id, selectCols);
            if (paged.error) {
                // Migration 009 ainda não aplicada: lê sem as colunas novas
                // e sinaliza, em vez de fingir histórico vazio.
                partialErrors.push('bank_statements_new_columns_unavailable');
                paged = await fetchPagedBankStatements(supabase, user.id,
                    selectCols.replace('category_source, is_synthetic_gap_fill, cycle_month, ', ''));
            }
            if (paged.error) partialErrors.push('bank_statements_history_error');
            existingStoredStatements = paged.rows;
            historyTruncated = paged.truncated;
            if (historyTruncated) partialErrors.push('bank_statements_history_truncated');
        }

        // N8: trava manual gravada vence qualquer recategorização do sync.
        const manualByFitid = new Map();
        existingStoredStatements.forEach(row => {
            if (row && isManualCategorySource(row.category_source) && row.fitid) {
                manualByFitid.set(`${row.bank_id}|${row.fitid}`, row);
            }
        });
        [...cardStatementTransactions, ...bankAccountTransactions].forEach(tx => {
            const bankId = `bank_pluggy_${String(tx.accountId || '').slice(0, 8)}`;
            const manual = manualByFitid.get(`${bankId}|${tx.fitid}`);
            if (manual && manual.pluggy_category) {
                tx.pluggyCategory = manual.pluggy_category;
                tx.categorySource = 'manual';
                tx.category_source = 'manual';
            }
        });

        // Sintética fresca que duplica parcela real já gravada sai da
        // resposta: sem isso o frontend mescla as duas e a fatura infla.
        if (existingStoredStatements.length > 0) {
            const storedReals = existingStoredStatements.filter(row => row && !isSyntheticStatementRow(row));
            const dedupedCardTxs = FinanCore.dedupeSyntheticInstallments([
                ...cardStatementTransactions,
                ...storedReals
            ]).filter(tx => cardStatementTransactions.includes(tx));
            cardStatementTransactions.splice(0, cardStatementTransactions.length, ...dedupedCardTxs);
        }

        // N3: sintética legada persistida é apagada quando a parcela real
        // correspondente já existe (fresca ou gravada). As demais ficam
        // fora da análise (frontend) até a real chegar.
        let syntheticsDeleted = 0;
        try {
            const realKeys = new Set();
            const keyOf = (bankId, month, amount, desc) =>
                `${bankId}|${month}|${Number(amount || 0).toFixed(2)}|${getCleanMerchantSignature(desc)}`;
            existingStoredStatements.forEach(row => {
                if (row && !isSyntheticStatementRow(row)) {
                    realKeys.add(keyOf(row.bank_id, row.month, row.amount, row.description));
                }
            });
            [...cardStatementTransactions, ...bankAccountTransactions].forEach(tx => {
                if (!tx.isSyntheticGapFill) {
                    realKeys.add(keyOf(`bank_pluggy_${String(tx.accountId || '').slice(0, 8)}`,
                        tx.cycleMonth || tx.month, tx.amount, tx.desc));
                }
            });
            const obsoleteIds = existingStoredStatements
                .filter(row => row && row.id != null && isSyntheticStatementRow(row) &&
                    realKeys.has(keyOf(row.bank_id, row.cycle_month || row.month, row.amount, row.description)))
                .map(row => row.id);
            for (let i = 0; i < obsoleteIds.length; i += 100) {
                const chunk = obsoleteIds.slice(i, i + 100);
                const { error: delErr } = await supabase
                    .from('bank_statements').delete()
                    .eq('user_id', user.id).in('id', chunk);
                if (delErr) partialErrors.push('synthetic_cleanup_error');
                else syntheticsDeleted += chunk.length;
            }
            if (obsoleteIds.length > 0) {
                const obsoleteSet = new Set(obsoleteIds.map(String));
                existingStoredStatements = existingStoredStatements.filter(r => !obsoleteSet.has(String(r.id)));
            }
        } catch (synErr) {
            partialErrors.push('synthetic_cleanup_error');
            logServerError('pluggy_sync_synthetic_cleanup_failed', synErr, requestId);
        }

        const freshCardFitids = new Set(cardStatementTransactions.map(t => String(t.fitid || '')));
        const freshBankFitids = new Set(bankAccountTransactions.map(t => String(t.fitid || '')));

        const storedBankPayments = [];
        existingStoredStatements.forEach(row => {
            if (!row || row.is_credit_card_tx) return;
            const fit = String(row.fitid || '');
            if (!fit || freshBankFitids.has(fit)) return;
            const cls = classifyPluggyTransaction({
                accountType: 'BANK',
                isCreditCardTx: false,
                type: row.type === 'expense' ? 'expense' : 'income',
                desc: row.description || ''
            });
            if (cls.tx_group !== 'BILL_PAYMENT') return;
            storedBankPayments.push({
                id: fit,
                fitid: fit,
                accountId: row.bank_id,
                accountType: 'BANK',
                isCreditCardTx: false,
                type: row.type === 'expense' ? 'expense' : 'income',
                desc: row.description || '',
                amount: Number(row.amount || 0),
                month: row.month,
                rawMonth: row.month,
                day: Number(row.day || 1),
                rawDay: Number(row.day || 1),
                purchase_date: row.purchase_date || row.raw_data?.date || null,
                rawPurchaseDate: row.purchase_date || row.raw_data?.date || null,
                raw_data: row.raw_data || null,
                tx_group: cls.tx_group,
                txGroup: cls.tx_group,
                paymentSource: cls.paymentSource
            });
        });

        const itemBankAccountIds = new Set(
            normalizedAccounts
                .filter(a => a && a.type !== 'CREDIT' && a.id)
                .flatMap(a => [String(a.id), `bank_pluggy_${String(a.id).slice(0, 8)}`])
        );

        creditAccounts.forEach(cAcc => {
            const cardCfg = accountCycleConfigs.get(String(cAcc.id)) || defaultCreditConfig;
            const accCardTxs = cardStatementTransactions.filter(t => String(t.accountId) === String(cAcc.id));
            const accOfficialBills = normalizedBills.filter(b => String(b.accountId) === String(cAcc.id));
            const expectedBankId = `bank_pluggy_${String(cAcc.id).slice(0, 8)}`;

            const storedCardTxsForAcc = [];
            existingStoredStatements.forEach(row => {
                if (!row || String(row.bank_id || '') !== expectedBankId) return;
                const fit = String(row.fitid || '');
                if (!fit || freshCardFitids.has(fit) || isSyntheticStatementRow(row)) return;

                const ccMeta = row.raw_data?.creditCardMetadata || null;
                const reconstructed = {
                    id: fit,
                    fitid: fit,
                    accountId: String(cAcc.id),
                    accountName: String(cAcc.name || 'Cartão de Crédito'),
                    accountType: 'CREDIT',
                    isCreditCardTx: true,
                    type: row.type === 'expense' ? 'expense' : 'income',
                    desc: row.description || row.raw_description || '',
                    raw_description: row.raw_description || null,
                    amount: Number(row.amount || 0),
                    month: row.month,
                    rawMonth: row.month,
                    day: Number(row.day || 1),
                    rawDay: Number(row.day || 1),
                    billId: row.bill_id || ccMeta?.billId || null,
                    bill_id: row.bill_id || ccMeta?.billId || null,
                    purchase_date: row.purchase_date || ccMeta?.purchaseDate || row.raw_data?.date || null,
                    rawPurchaseDate: row.purchase_date || ccMeta?.purchaseDate || row.raw_data?.date || null,
                    transferred_at: row.transferred_at || row.purchase_date || null,
                    installment_number: row.installment_number ?? null,
                    total_installments: row.total_installments ?? null,
                    pluggyCategory: row.pluggy_category || 'Outros',
                    categorySource: row.category_source || null,
                    category_source: row.category_source || null,
                    raw_data: row.raw_data || null,
                    merchant_data: row.merchant_data || null,
                    payment_data: row.payment_data || null,
                    pluggy_status: row.pluggy_status || 'POSTED',
                    creditCardMetadata: ccMeta
                };
                const reallocated = allocateTransactionToCardCycle(reconstructed, cardCfg);
                const finalMonth = reallocated.cycleMonth || row.month;
                storedCardTxsForAcc.push({
                    ...reallocated,
                    month: finalMonth,
                    isAlreadyCycleAllocated: true
                });

                // Se a reclassificação corrigiu grupo ou mês legado salvo anteriormente (ex: pagamento no cartão), auto-repara no Supabase
                if (reallocated.tx_group !== row.tx_group || finalMonth !== row.month) {
                    healedDbStmts.push({
                        ...reallocated,
                        month: finalMonth,
                        day: Number(reallocated.rawDay || row.day || 1)
                    });
                }
            });

            const relevantBankPayments = [...bankAccountTransactions, ...storedBankPayments].filter(pay =>
                doesBankPaymentBelongToCreditAccount(pay, cAcc, itemBankAccountIds, dbBanks)
            );

            const homologatedMap = calculateHomologatedCardBills(
                [...accCardTxs, ...storedCardTxsForAcc, ...relevantBankPayments],
                accOfficialBills,
                cardCfg,
                nowSp
            );

            homologatedMap.forEach((bCalc, mKey) => {
                if (bCalc.total_amount <= 0.009) return;
                const existingOfficial = accOfficialBills.find(ob => ob.month === mKey);
                const billId = existingOfficial?.id || `bill_${cAcc.id}_${mKey}`;
                const cardSuffix = cAcc.number ? ` (•••• ${cAcc.number})` : '';
                const isForecast = !existingOfficial;

                const billEntry = {
                    id: String(billId),
                    accountId: String(cAcc.id),
                    cardName: String(cAcc.name || 'Cartão de Crédito'),
                    month: mKey,
                    dueDate: bCalc.dueDate,
                    dueDay: bCalc.dueDay,
                    closingDay: bCalc.closingDay,
                    billClosingDate: bCalc.billClosingDate,
                    totalAmount: bCalc.total_amount,
                    total_amount: bCalc.total_amount,
                    paidAmount: bCalc.paid_amount,
                    paid_amount: bCalc.paid_amount,
                    pendingAmount: bCalc.pending_amount,
                    pending_amount: bCalc.pending_amount,
                    advancePaidAmount: bCalc.advancePaymentsBeforeClosing,
                    advance_paid_amount: bCalc.advancePaymentsBeforeClosing,
                    inCycleRefunds: bCalc.inCycleRefunds,
                    in_cycle_refunds: bCalc.inCycleRefunds,
                    postClosingRefunds: bCalc.postClosingRefunds,
                    post_closing_refunds: bCalc.postClosingRefunds,
                    minimumPaymentAmount: existingOfficial?.minimumPaymentAmount || null,
                    status: bCalc.status
                };
                finalNormalizedBills.push(billEntry);

                const isPaidBool = bCalc.status === 'PAID';
                // O valor da fatura consolidada (amount) representa SEMPRE o total da fatura no mês (total_amount),
                // enquanto paid_amount e pending_amount contabilizam o que já foi pago e o que falta pagar.
                const effectiveAmount = bCalc.total_amount;

                monthlyConsolidatedBills.push({
                    id: `bill_${billId}`,
                    fitid: isForecast ? `pluggy_bill_${cAcc.id}_${mKey}` : `pluggy_bill_${billId}`,
                    accountId: String(cAcc.id),
                    accountName: String(cAcc.name || 'Cartão de Crédito'),
                    accountType: 'CREDIT',
                    month: mKey,
                    day: bCalc.dueDay,
                    closingDay: bCalc.closingDay,
                    dueDay: bCalc.dueDay,
                    type: 'expense',
                    desc: isForecast
                        ? `Fatura ${cAcc.name || 'Cartão'}${cardSuffix} (Previsão)`
                        : `Fatura ${cAcc.name || 'Cartão'}${cardSuffix}`,
                    amount: effectiveAmount,
                    total_amount: bCalc.total_amount,
                    invoiceTotal: bCalc.total_amount,
                    paid_amount: bCalc.paid_amount,
                    paidAmount: bCalc.paid_amount,
                    pending_amount: bCalc.pending_amount,
                    pendingAmount: bCalc.pending_amount,
                    advance_paid_amount: bCalc.advancePaymentsBeforeClosing,
                    bill_status: bCalc.status,
                    billStatus: bCalc.status,
                    inst: 'Fatura',
                    status: 'POSTED',
                    paid: isPaidBool,
                    pluggyCategory: 'Cartão de Crédito',
                    isConsolidatedBill: true,
                    tx_group: 'CONSOLIDATED_BILL',
                    txGroup: 'CONSOLIDATED_BILL',
                    show_on_home: true,
                    showOnHome: true
                });
            });
        });

        // Gravação direta idempotente na tabela public.credit_bills do Supabase
        const spTimestamp = getSaoPauloTimestamp();
        if (finalNormalizedBills.length > 0 && user?.id) {
            try {
                const creditBillRows = finalNormalizedBills.map(b => ({
                    id: String(b.id),
                    user_id: user.id,
                    account_id: String(b.accountId),
                    bank_id: `bank_pluggy_${String(b.accountId).slice(0, 8)}`,
                    card_id: `card_${String(b.accountId).slice(0, 8)}`,
                    card_name: String(b.cardName || 'Cartão de Crédito'),
                    month: String(b.month),
                    due_date: b.dueDate || null,
                    closing_date: b.billClosingDate || null,
                    total_amount: b.total_amount,
                    paid_amount: b.paid_amount,
                    pending_amount: b.pending_amount,
                    minimum_payment_amount: b.minimumPaymentAmount || null,
                    status: b.status,
                    raw_data: b.raw_data || null,
                    finance_charges: b.finance_charges || null,
                    updated_at: spTimestamp
                }));
                const { error: cbUpsertErr } = await supabase.from('credit_bills').upsert(creditBillRows, { onConflict: 'user_id,id' });
                if (cbUpsertErr) {
                    partialErrors.push('credit_bills_upsert_error');
                    logServerError('pluggy_sync_save_credit_bills_failed', cbUpsertErr, requestId);
                }
            } catch (cbErr) {
                partialErrors.push('credit_bills_upsert_error');
                logServerError('pluggy_sync_save_credit_bills_failed', cbErr, requestId);
            }
        }

        // Gravação idempotente em bank_statements. N3: sintéticas NÃO são
        // persistidas (previsão em memória; a real chega pelo Pluggy).
        const allStmtsToSave = [...cardStatementTransactions, ...bankAccountTransactions, ...healedDbStmts]
            .filter(tx => tx && !tx.isSyntheticGapFill && !isSyntheticStatementRow(tx));
        if (allStmtsToSave.length > 0 && user?.id) {
            try {
                const stmtRows = allStmtsToSave.map(s => ({
                    user_id: user.id,
                    fitid: String(s.fitid || `pluggy_${s.id}`),
                    bank_id: `bank_pluggy_${String(s.accountId || '').slice(0, 8)}`,
                    month: String(s.month || nowSp.month),
                    day: Number(s.day || 1),
                    type: s.type === 'expense' ? 'expense' : 'income',
                    description: String(s.desc || s.description || 'Movimentação Open Finance'),
                    amount: Number(Number(s.amount || 0).toFixed(2)),
                    tx_group: String(s.tx_group || s.txGroup || 'BANK_REGULAR_TX'),
                    show_on_home: Boolean(s.show_on_home),
                    account_type: String(s.accountType || (s.isCreditCardTx ? 'CREDIT' : 'BANK')),
                    is_credit_card_tx: Boolean(s.isCreditCardTx),
                    pluggy_category: String(s.pluggyCategory || 'Outros'),
                    category_source: s.categorySource || s.category_source || null,
                    is_synthetic_gap_fill: false,
                    cycle_month: String(s.cycleMonth || s.cycle_month || s.month || nowSp.month),
                    raw_data: s.raw_data || null,
                    raw_description: s.raw_description || null,
                    purchase_date: s.purchase_date || null,
                    transferred_at: s.purchase_date || s.rawPurchaseDate || s.raw_data?.date || null,
                    installment_number: s.installment_number ?? null,
                    total_installments: s.total_installments ?? null,
                    bill_id: s.bill_id || null,
                    merchant_data: s.merchant_data || null,
                    payment_data: s.payment_data || null,
                    pluggy_status: s.pluggy_status || 'POSTED',
                    bill_forecast_date: s.billForecastDate || s.bill_forecast_date ||
                        s.raw_data?.creditCardMetadata?.billForecastDate || null,
                    is_advance_payment: Boolean(s.isAdvancePayment || s.is_advance_payment ||
                        s.settlementPhase === 'ADVANCE_BEFORE_CLOSING')
                }));

                // 1. DESDUPLICAÇÃO EM MEMÓRIA ANTES DO UPSERT (Evita erro 21000)
                const uniqueStatementsMap = new Map();
                for (const stmt of stmtRows) {
                    // Chave composta exatamente igual à constraint do banco (user_id, bank_id, fitid)
                    const compositeKey = `${stmt.user_id}_${stmt.bank_id}_${stmt.fitid}`;
                    // Mantém a última versão encontrada no payload
                    uniqueStatementsMap.set(compositeKey, stmt);
                }
                const safeStatementsArray = Array.from(uniqueStatementsMap.values());

                // 2. LOG DE SANITIZAÇÃO
                console.log(`[PluggySync] Total recebido: ${stmtRows.length} | Desduplicados para envio: ${safeStatementsArray.length}`);

                // 3. Inserção em lotes de 100 com onConflict alinhado com a constraint bank_statements_account_tx_unique
                const CHUNK_SIZE = 100;
                for (let i = 0; i < safeStatementsArray.length; i += CHUNK_SIZE) {
                    const chunk = safeStatementsArray.slice(i, i + CHUNK_SIZE);
                    const { error: upsertErr } = await supabase
                        .from('bank_statements')
                        .upsert(chunk, {
                            onConflict: 'user_id,bank_id,fitid',
                            ignoreDuplicates: false
                        });
                    if (upsertErr) {
                        // Sem migration 014 as colunas novas quebram o upsert:
                        // tenta sem elas e sinaliza erro parcial (N9), nunca
                        // responde ok silencioso sem gravar.
                        const stripped = chunk.map(({ category_source, is_synthetic_gap_fill, cycle_month, ...rest }) => rest);
                        const { error: retryErr } = await supabase
                            .from('bank_statements')
                            .upsert(stripped, { onConflict: 'user_id,bank_id,fitid', ignoreDuplicates: false });
                        partialErrors.push(retryErr ? 'bank_statements_upsert_error' : 'bank_statements_new_columns_unavailable');
                        logServerError('pluggy_sync_save_statements_chunk_failed', retryErr || upsertErr, requestId);
                    }
                }
            } catch (bsErr) {
                partialErrors.push('bank_statements_upsert_error');
                logServerError('pluggy_sync_save_statements_failed', bsErr, requestId);
            }
        }

        // Atualização dos saldos em public.banks (inclui cofrinho Pluggy)
        for (const acc of normalizedAccounts) {
            const isCredit = acc.type === 'CREDIT';
            const basePatch = {
                pluggy_direct_balance: isCredit ? 0 : Number(acc.balance || 0),
                updated_at: spTimestamp
            };
            try {
                let { error: bankErr } = await supabase
                    .from('banks')
                    .update(isCredit || acc.pluggy_vault_balance == null
                        ? basePatch
                        : { ...basePatch, pluggy_vault_balance: Number(acc.pluggy_vault_balance) })
                    .eq('user_id', user.id)
                    .eq('pluggy_account_id', String(acc.id));
                if (bankErr && acc.pluggy_vault_balance != null) {
                    partialErrors.push('pluggy_vault_column_unavailable');
                    ({ error: bankErr } = await supabase
                        .from('banks').update(basePatch)
                        .eq('user_id', user.id)
                        .eq('pluggy_account_id', String(acc.id)));
                }
                if (bankErr) partialErrors.push('banks_update_error');
            } catch (bErr) {
                partialErrors.push('banks_update_error');
                logServerError('pluggy_sync_update_bank_balance_failed', bErr, requestId);
            }
        }

        // REGRA 4: Objeto de auditoria bruta gerado EXCLUSIVAMENTE sob demanda (economiza 90% do payload na resposta HTTP)
        const includeDebugPayload = Boolean(fetchRawAll || req.body?.includeDebug);
        const rawDebugPayload = includeDebugPayload ? {
            capturedAt: spTimestamp,
            item: {
                id: String(itemData.id),
                connectorName: String(itemData.connector?.name || ''),
                status: String(itemData.status || '')
            },
            accounts: normalizedAccounts,
            creditBills: finalNormalizedBills,
            totalCardTransactions: cardStatementTransactions.length,
            totalBankTransactions: bankAccountTransactions.length,
            totalMonthlyBills: monthlyConsolidatedBills.length,
            totalAllTransactions: cardStatementTransactions.length + bankAccountTransactions.length,
            allTransactions: [...cardStatementTransactions, ...bankAccountTransactions],
            cardTransactions: cardStatementTransactions,
            bankTransactions: bankAccountTransactions
        } : null;

        currentStep = 'done';
        return res.status(200).json({
            ok: true,
            // N9: truncamento/erro parcial explícitos, nunca ok silencioso.
            partial: partialErrors.length > 0,
            partialErrors: Array.from(new Set(partialErrors)),
            truncated: Boolean(historyTruncated || categorizationTruncated ||
                partialErrors.some(e => e.includes('truncated'))),
            syntheticsDeleted,
            syncMode: effectiveSyncMode,
            item: {
                id: String(itemData.id),
                status: String(itemData.status || 'UPDATED'),
                connectorName: String(itemData.connector?.name || 'Instituição Open Finance'),
                primaryColor: String(itemData.connector?.primaryColor || '4f46e5'),
                lastUpdatedAt: itemData.lastUpdatedAt || itemData.updatedAt || spTimestamp,
                updatedAt: itemData.updatedAt || itemData.lastUpdatedAt || spTimestamp,
                executionStatus: itemData.executionStatus || itemData.status || 'UPDATED',
                patchTriggered: Boolean(patchTriggered),
                patchStatus: patchRes ? patchRes.status : null,
                patchMessage: patchRes ? patchRes.message : null,
                bankRefreshed: Boolean(bankRefreshed),
                quotaNotice: quotaNotice || null
            },
            accounts: normalizedAccounts,
            creditBills: finalNormalizedBills,
            transactions: [...cardStatementTransactions, ...bankAccountTransactions],
            monthlyTransactions: monthlyConsolidatedBills,
            cardStatementTransactions: cardStatementTransactions,
            bankStatementTransactions: bankAccountTransactions,
            rawDebugPayload: rawDebugPayload
        });
    } catch (error) {
        logServerError(`pluggy_sync_failed_${currentStep}`, error, requestId);
        const errMsg = String(error?.message || '');
        if (errMsg.toLowerCase().includes('quota') || errMsg.toLowerCase().includes('exceeded')) {
            console.warn('[Pluggy] Cota atingida capturada com segurança no handler. Devolvendo resposta estável.');
            return res.status(200).json({
                ok: true,
                quotaNotice: 'Cota temporária de atualização no Open Finance atingida pela instituição para hoje. Seus lançamentos e saldos já salvos foram preservados.',
                item: { id: String(req.body?.itemId || ''), status: 'UPDATED', connectorName: 'Instituição Open Finance' },
                accounts: [],
                transactions: [],
                monthlyTransactions: [],
                cardStatementTransactions: [],
                bankStatementTransactions: [],
                creditBills: []
            });
        }
        return sendGenericError(res, {
            status: 500,
            message: 'Erro interno ao sincronizar dados bancários.',
            requestId,
            extra: { step: currentStep, partialErrors }
        });
    }
}

module.exports = handler;
module.exports.getSaoPauloTimestamp = getSaoPauloTimestamp;
module.exports.parseDateInSaoPaulo = parseDateInSaoPaulo;
module.exports.sleep = sleep;
module.exports.normalizeTextForClassification = normalizeTextForClassification;
module.exports.isCardBillPayment = isCardBillPayment;
module.exports.isCardPaymentReceivedMirror = isCardPaymentReceivedMirror;
module.exports.isVaultTransactionDesc = isVaultTransactionDesc;
module.exports.classifyPluggyTransaction = classifyPluggyTransaction;
module.exports.mapPluggyCategory = mapPluggyCategory;
module.exports.getCleanMerchantSignature = getCleanMerchantSignature;
module.exports.shiftMonthKey = shiftMonthKey;
module.exports.getPrevMonthKey = getPrevMonthKey;
module.exports.getNextMonthKey = getNextMonthKey;
module.exports.resolveCardCycleConfig = resolveCardCycleConfig;
module.exports.allocateTransactionToCardCycle = allocateTransactionToCardCycle;
module.exports.fillInstallmentGaps = fillInstallmentGaps;
module.exports.processInstallments = processInstallments;
module.exports.calculateHomologatedCardBills = calculateHomologatedCardBills;
module.exports.doesBankPaymentBelongToCreditAccount = doesBankPaymentBelongToCreditAccount;
module.exports.fetchAllTransactionsV2 = fetchAllTransactionsV2;
module.exports.createSupabaseRestClient = createSupabaseRestClient;
module.exports.createUserSupabaseClient = createUserSupabaseClient;
module.exports.createServiceSupabaseClient = createServiceSupabaseClient;
module.exports.createPluggyRestClient = createPluggyRestClient;
module.exports.extractPluggyVaultBalance = extractPluggyVaultBalance;
module.exports.fetchPagedBankStatements = fetchPagedBankStatements;
module.exports.isSyntheticStatementRow = isSyntheticStatementRow;
module.exports.installmentSeriesIdentity = installmentSeriesIdentity;
