const { fillInstallmentGaps, createUserSupabaseClient } = require('./pluggy-sync');
const { applySecureCors, getRequestId, logServerError, sendGenericError } = require('./_security');

const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';
// Defaults iguais aos do app (js/app.js resolveCardCycleConfig): fechamento 2 / vencimento 7.
// Antes a API usava 25/5 e divergia do frontend quando o cartão não tinha config (F4).
const DEFAULT_CLOSING_DAY = 2;
const DEFAULT_DUE_DAY = 7;
const MAX_TRANSACTIONS = 20000;
const MAX_CREDIT_BILLS = 500;

// Rate limit simples em memória por usuário (por instância serverless; não é
// distribuído — documentado como mitigação, não como garantia) (S8).
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 30;
const _rateStore = new Map();
function checkRateLimit(key, nowMs = Date.now()) {
    const prev = (_rateStore.get(key) || []).filter(ts => (nowMs - ts) < RATE_LIMIT_WINDOW_MS);
    if (prev.length >= RATE_LIMIT_MAX) {
        _rateStore.set(key, prev);
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (nowMs - prev[0])) / 1000)) };
    }
    prev.push(nowMs);
    if (_rateStore.size > 5000) _rateStore.clear();
    _rateStore.set(key, prev);
    return { allowed: true, retryAfterSec: 0 };
}

function getTodayInSaoPaulo() {
    const parts = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());
    const map = {};
    parts.forEach(p => { map[p.type] = p.value; });
    return `${map.year}-${map.month}-${map.day}`;
}

function isValidMonthKey(value) {
    const m = String(value || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return false;
    const year = Number(m[1]);
    const month = Number(m[2]);
    return year >= 2000 && year <= 2100 && month >= 1 && month <= 12;
}

// Data real de calendário (rejeita 2026-02-30, 2026-13-01 etc.) (P2).
function isValidDateISO(value) {
    const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function getPreviousMonthKey(yearMonth) {
    if (!isValidMonthKey(yearMonth)) {
        return getTodayInSaoPaulo().slice(0, 7);
    }
    const [y, m] = yearMonth.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 2, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getNextMonthKey(yearMonth) {
    const [y, m] = String(yearMonth).split('-').map(Number);
    const d = new Date(Date.UTC(y, m, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getDaysInMonth(yearMonth) {
    const [y, m] = yearMonth.split('-').map(Number);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function addDaysISO(dateIso, days) {
    const [y, m, d] = dateIso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return dt.toISOString().slice(0, 10);
}

function clampDayToMonth(yearMonth, day) {
    return Math.min(Math.max(1, day), getDaysInMonth(yearMonth));
}

function dateInMonth(yearMonth, day) {
    return `${yearMonth}-${String(clampDayToMonth(yearMonth, day)).padStart(2, '0')}`;
}

function validDayOr(value, fallback) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 31 ? n : fallback;
}

/**
 * Ciclo da fatura que FECHA em targetMonth (F4/F5).
 * - endDate: dia de fechamento em targetMonth, limitado ao último dia do mês
 *   (fechamento 31 em fevereiro fecha dia 28/29).
 * - startDate: dia seguinte ao fechamento do mês anterior (também limitado).
 *   Assim ciclos vizinhos nunca se sobrepõem nem deixam buraco: com
 *   fechamento 31, fev = 01/02..28/02 e mar = 01/03..31/03.
 * - dueDate: dia de vencimento; se cair no fechamento ou antes dele no mesmo
 *   mês (ex.: fecha 25, vence 5), o vencimento é no mês seguinte — nunca
 *   antes do fechamento nem antes da compra.
 */
function calculateBillingCycleDates(targetMonth, closingDay, dueDay = DEFAULT_DUE_DAY) {
    if (!isValidMonthKey(targetMonth)) {
        throw new Error('targetMonth inválido. Formato esperado: YYYY-MM.');
    }
    const cleanClosingDay = validDayOr(closingDay, DEFAULT_CLOSING_DAY);
    const cleanDueDay = validDayOr(dueDay, DEFAULT_DUE_DAY);
    const prevMonthKey = getPreviousMonthKey(targetMonth);

    const prevClosingDate = dateInMonth(prevMonthKey, cleanClosingDay);
    const endDate = dateInMonth(targetMonth, cleanClosingDay);
    const startDate = addDaysISO(prevClosingDate, 1);

    let dueDate = dateInMonth(targetMonth, cleanDueDay);
    if (dueDate <= endDate) {
        dueDate = dateInMonth(getNextMonthKey(targetMonth), cleanDueDay);
    }

    return {
        startDate,
        endDate,
        closingDate: endDate,
        dueDate,
        closingDay: cleanClosingDay,
        dueDay: cleanDueDay
    };
}

/**
 * Valor monetário sem ambiguidade (P2): número finito ou string pt-BR
 * ("1.234,56", "48,90") / decimal simples ("48.90"). "1.234" sozinho é
 * ambíguo (milhar ou decimal) e é rejeitado em vez de virar 1234.
 */
function parseAmountValue(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
    if (typeof raw !== 'string') return NaN;
    const s = raw.trim().replace(/^R\$\s*/i, '');
    if (/^-?\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
    if (/^-?\d+,\d{1,2}$/.test(s)) return Number(s.replace(',', '.'));
    if (/^-?\d+\.\d{1,2}$/.test(s)) return Number(s);
    if (/^-?\d+$/.test(s)) return Number(s);
    return NaN;
}

function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

// Identificadores que ligam uma transação a um cartão específico (F6).
// isCreditCardTx sozinho NÃO basta: sem identificador não dá para atribuir
// a compra ao cartão solicitado (antes qualquer compra de qualquer cartão
// entrava em qualquer fatura).
function txCardIdentifiers(tx) {
    return [tx.accountId, tx.cardId, tx.bankId, tx.pluggyAccountId, tx.creditCardId]
        .filter(v => v !== undefined && v !== null && String(v) !== '')
        .map(String);
}

async function calculateInvoiceDetails({
    supabase,
    userId,
    accountId,
    targetMonth,
    cardClosingDay = null,
    cardDueDay = null,
    memoryTransactions = null,
    creditBills = [],
    today = null
}) {
    if (!isValidMonthKey(targetMonth)) {
        const err = new Error('Parâmetro targetMonth inválido. Formato esperado: YYYY-MM (ex: 2026-11).');
        err.statusCode = 400;
        throw err;
    }
    if (!accountId || !/^[A-Za-z0-9_-]{1,128}$/.test(String(accountId))) {
        const err = new Error('Parâmetro accountId inválido.');
        err.statusCode = 400;
        throw err;
    }
    if (cardClosingDay !== null && cardClosingDay !== undefined && validDayOr(cardClosingDay, null) === null) {
        const err = new Error('Parâmetro cardClosingDay inválido (1-31).');
        err.statusCode = 400;
        throw err;
    }
    if (cardDueDay !== null && cardDueDay !== undefined && validDayOr(cardDueDay, null) === null) {
        const err = new Error('Parâmetro cardDueDay inválido (1-31).');
        err.statusCode = 400;
        throw err;
    }

    const todayInSP = isValidDateISO(today) ? today : getTodayInSaoPaulo();
    const accountIdStr = String(accountId);

    let cardConfig = {
        closingDay: validDayOr(cardClosingDay, DEFAULT_CLOSING_DAY),
        dueDay: validDayOr(cardDueDay, DEFAULT_DUE_DAY),
        name: 'Cartão de Crédito',
        bankId: null
    };

    if (supabase && userId && (!cardClosingDay || !cardDueDay)) {
        try {
            const { data: cardRow } = await supabase
                .from('credit_cards')
                .select('id, name, closing_day, due_day, bank_id')
                .eq('user_id', userId)
                .or(`id.eq.${accountIdStr},bank_id.eq.${accountIdStr}`)
                .maybeSingle();
            if (cardRow) {
                cardConfig.closingDay = validDayOr(cardRow.closing_day, cardConfig.closingDay);
                cardConfig.dueDay = validDayOr(cardRow.due_day, cardConfig.dueDay);
                cardConfig.name = cardRow.name || cardConfig.name;
                cardConfig.bankId = cardRow.bank_id || null;
            }
        } catch (dbErr) {
            logServerError('invoice_calculator_load_card_failed', dbErr);
        }
    }

    const cycle = calculateBillingCycleDates(targetMonth, cardConfig.closingDay, cardConfig.dueDay);
    const calculatedDueDate = cycle.dueDate;
    // Vencimento do ciclo anterior: pagamentos sem vínculo explícito só são
    // atribuídos a esta fatura se caírem em (vencimento anterior, vencimento].
    const prevCycle = calculateBillingCycleDates(getPreviousMonthKey(targetMonth), cardConfig.closingDay, cardConfig.dueDay);

    const cardAliases = new Set([accountIdStr, `card_${accountIdStr.slice(0, 8)}`]);
    if (cardConfig.bankId) cardAliases.add(String(cardConfig.bankId));
    const belongsToCard = (tx) => txCardIdentifiers(tx).some(id => cardAliases.has(id));

    let allTransactions = [];
    if (Array.isArray(memoryTransactions) && memoryTransactions.length > 0) {
        allTransactions = memoryTransactions.slice(0, MAX_TRANSACTIONS);
    } else if (supabase && userId) {
        try {
            const { data: userProfile } = await supabase
                .from('profiles')
                .select('transactions_json, bank_statements_json')
                .eq('id', userId)
                .maybeSingle();
            const txsFromProfile = Array.isArray(userProfile?.transactions_json) ? userProfile.transactions_json : [];
            const stmtsFromProfile = Array.isArray(userProfile?.bank_statements_json) ? userProfile.bank_statements_json : [];
            allTransactions = [...txsFromProfile, ...stmtsFromProfile];
        } catch (fetchErr) {
            logServerError('invoice_calculator_load_profile_failed', fetchErr);
        }
    }

    const singleTransactionsInCycle = [];
    const installmentTransactionsForMonth = [];
    let grossTotal = 0;

    const expandedTransactions = fillInstallmentGaps(allTransactions, {
        closingDay: cardConfig.closingDay,
        dueDay: cardConfig.dueDay
    });

    expandedTransactions.forEach(tx => {
        if (!tx || typeof tx !== 'object') return;
        const parsed = parseAmountValue(tx.amount);
        if (!Number.isFinite(parsed)) return;
        const amt = Number(Math.abs(parsed).toFixed(2));
        if (amt <= 0.009) return;
        if (!belongsToCard(tx)) return;

        const isExpense = tx.type === 'expense' || tx.type === 'DEBIT' || (!tx.type && parsed < 0);
        const signedAmt = isExpense ? amt : -amt;

        const ccMeta = tx.creditCardMetadata || {};
        const totalInst = Number(ccMeta.totalInstallments || tx.totalInstallments || 0);
        const instLabel = String(tx.inst || '');
        const isInstallment = totalInst > 1 || /\d+\/\d+/.test(instLabel);

        const competenceMonth = tx.isSyntheticGapFill
            ? String(tx.cycleMonth || tx.month || '').slice(0, 7)
            : String(ccMeta.billForecastDate || ccMeta.billPostDate || tx.installmentMonth || tx.month || '').slice(0, 7);

        const rawDate = String(tx.purchaseDate || tx.date || (tx.paidAt ? String(tx.paidAt).slice(0, 10) : '') || '').slice(0, 10);

        if (isInstallment) {
            if (competenceMonth === targetMonth) {
                installmentTransactionsForMonth.push({
                    id: tx.id,
                    desc: tx.desc || tx.description || 'Parcela de Cartão',
                    amount: amt,
                    installment: instLabel || `${ccMeta.installmentNumber || 1}/${totalInst}`,
                    date: isValidDateISO(rawDate) ? rawDate : null,
                    competenceMonth
                });
                grossTotal += signedAmt;
            }
        } else if (isValidDateISO(rawDate) && rawDate >= cycle.startDate && rawDate <= cycle.endDate) {
            singleTransactionsInCycle.push({
                id: tx.id,
                desc: tx.desc || tx.description || 'Compra no Cartão',
                amount: amt,
                date: rawDate,
                cycle: `${cycle.startDate} a ${cycle.endDate}`
            });
            grossTotal += signedAmt;
        }
    });

    // Fatura oficial da Pluggy: casa pelo mês de fechamento ou pelo
    // vencimento calculado (que pode ser no mês seguinte ao fechamento).
    let officialBill = null;
    if (Array.isArray(creditBills) && creditBills.length > 0) {
        officialBill = creditBills.slice(0, MAX_CREDIT_BILLS).find(b => {
            if (!b || typeof b !== 'object') return false;
            const bAccId = String(b.accountId || '');
            if (bAccId && !cardAliases.has(bAccId)) return false;
            const closingMonth = String(b.closingDate || '').slice(0, 7);
            const dueDateStr = String(b.dueDate || '').slice(0, 10);
            if (closingMonth) return closingMonth === targetMonth;
            if (dueDateStr === calculatedDueDate) return true;
            // Legado sem closingDate e vencimento no mesmo mês do fechamento.
            return dueDateStr.slice(0, 7) === targetMonth && cardConfig.dueDay > cardConfig.closingDay;
        }) || null;
    }

    // Saldo credor preservado (F6): estorno maior que as compras não some.
    const signedGross = round2(grossTotal);
    const creditBalance = signedGross < 0 ? round2(-signedGross) : 0;
    const calculatedTotal = Math.max(0, signedGross);
    const officialTotal = officialBill ? parseAmountValue(officialBill.totalAmount) : NaN;
    const effectiveTotal = Number.isFinite(officialTotal) && officialTotal > 0
        ? round2(officialTotal)
        : calculatedTotal;

    // Pagamentos: vínculo explícito com a fatura/cartão vence; sem vínculo,
    // regex de descrição + janela (vencimento anterior, vencimento] para o
    // mesmo pagamento não abater duas faturas. Pagamento atrasado sem
    // vínculo cai na janela da fatura seguinte (limitação documentada).
    let totalPaymentsAmount = 0;
    const detectedPayments = [];
    const isBillPaymentRegex = /pagamento\s+(de\s+)?fatura|pgto\s+fatura|pagamento\s+cart[aã]o/i;
    const officialBillId = officialBill?.id ? String(officialBill.id) : null;

    allTransactions.forEach(tx => {
        if (!tx || typeof tx !== 'object') return;
        const parsed = parseAmountValue(tx.amount);
        if (!Number.isFinite(parsed)) return;
        const pVal = Math.abs(parsed);
        if (pVal <= 0.009) return;

        const linkedBillId = String(tx.billId || tx.invoiceId || tx.creditBillId || '');
        const explicitlyLinked = Boolean(
            (officialBillId && linkedBillId && linkedBillId === officialBillId) ||
            (linkedBillId && linkedBillId === `${accountIdStr}:${targetMonth}`)
        );
        const ids = txCardIdentifiers(tx);
        const mentionsOtherCard = ids.length > 0 && !ids.some(id => cardAliases.has(id)) &&
            (tx.isCreditCardTx || tx.accountType === 'CREDIT');
        if (mentionsOtherCard && !explicitlyLinked) return;

        const desc = String(tx.desc || tx.description || tx.descriptionRaw || '');
        const rawPayDate = String(tx.date || tx.paidAt || '').slice(0, 10);
        const payDate = isValidDateISO(rawPayDate)
            ? rawPayDate
            : (isValidMonthKey(tx.month) ? dateInMonth(String(tx.month), Number(tx.day) || 1) : null);

        let counts = false;
        if (explicitlyLinked) {
            counts = true;
        } else if (isBillPaymentRegex.test(desc) && payDate) {
            counts = payDate > prevCycle.dueDate && payDate <= calculatedDueDate;
        }
        if (!counts) return;

        detectedPayments.push({
            id: tx.id,
            desc,
            amount: round2(pVal),
            date: payDate
        });
        totalPaymentsAmount += pVal;
    });

    totalPaymentsAmount = round2(totalPaymentsAmount);
    const pendingBalance = round2(Math.max(0, effectiveTotal - totalPaymentsAmount));

    const officialDue = String(officialBill?.dueDate || '').slice(0, 10);
    const effectiveDueDate = isValidDateISO(officialDue) ? officialDue : calculatedDueDate;
    const isPastDue = todayInSP > effectiveDueDate;
    const isClosed = todayInSP > cycle.endDate;

    // F6: fatura vencida com pendente é OVERDUE, nunca PAID.
    let finalStatus;
    if (pendingBalance <= 0.009) {
        finalStatus = 'PAID';
    } else if (isPastDue) {
        finalStatus = 'OVERDUE';
    } else {
        finalStatus = 'OPEN';
    }

    return {
        accountId: accountIdStr,
        cardName: cardConfig.name,
        targetMonth,
        cycle: {
            closingDay: cardConfig.closingDay,
            dueDay: cardConfig.dueDay,
            startDate: cycle.startDate,
            endDate: cycle.endDate,
            closingDate: cycle.endDate,
            dueDate: effectiveDueDate,
            isClosed
        },
        metrics: {
            totalAmount: effectiveTotal,
            // Assinado: negativo indica saldo credor (ver creditBalance).
            grossCalculatedAmount: signedGross,
            creditBalance,
            officialApiAmount: Number.isFinite(officialTotal) ? round2(officialTotal) : null,
            totalPaymentsDetected: totalPaymentsAmount,
            pendingBalance,
            isFullyPaid: pendingBalance <= 0.009
        },
        status: finalStatus,
        breakdown: {
            singleTransactionsCount: singleTransactionsInCycle.length,
            singleTransactions: singleTransactionsInCycle,
            installmentTransactionsCount: installmentTransactionsForMonth.length,
            installmentTransactions: installmentTransactionsForMonth,
            paymentsCount: detectedPayments.length,
            payments: detectedPayments
        },
        calculatedAt: todayInSP
    };
}

async function handler(req, res) {
    const requestId = getRequestId(req, res);
    const cors = applySecureCors(req, res, {
        methods: 'POST,OPTIONS',
        headers: 'Content-Type, Authorization, X-Requested-With'
    });
    if (req.method === 'OPTIONS') {
        return res.status(cors.allowed ? 200 : 403).end();
    }
    if (!cors.allowed) {
        return res.status(403).json({ erro: 'Origem não autorizada.', requestId });
    }
    if (req.method !== 'POST') {
        return res.status(405).json({ erro: 'Método não permitido. Utilize POST.', requestId });
    }

    const authHeader = req.headers.authorization || '';
    const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (!jwt) {
        return res.status(401).json({ erro: 'Token de autenticação ausente ou inválido.', requestId });
    }

    const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL;
    // S5: cliente do usuário (RLS ligado); nunca service_role aqui.
    const supabase = createUserSupabaseClient(SUPABASE_URL, jwt);

    try {
        const { data: authData, error: authError } = await supabase.auth.getUser(jwt);
        if (authError || !authData?.user) {
            return res.status(401).json({ erro: 'Sessão inválida ou expirada.', requestId });
        }

        const rate = checkRateLimit(authData.user.id);
        if (!rate.allowed) {
            res.setHeader('Retry-After', String(rate.retryAfterSec));
            return res.status(429).json({ erro: 'Muitas requisições seguidas. Aguarde alguns segundos.', requestId });
        }

        const { accountId, targetMonth, creditBills, transactions, cardClosingDay, cardDueDay } = req.body || {};
        if (!accountId || !/^[A-Za-z0-9_-]{1,128}$/.test(String(accountId))) {
            return res.status(400).json({ erro: 'O parâmetro accountId é obrigatório e deve ser um identificador válido.', requestId });
        }
        if (Array.isArray(transactions) && transactions.length > MAX_TRANSACTIONS) {
            return res.status(413).json({ erro: 'Quantidade de transações excede o limite.', requestId });
        }

        const invoiceDetails = await calculateInvoiceDetails({
            supabase,
            userId: authData.user.id,
            accountId: String(accountId),
            targetMonth: String(targetMonth || getTodayInSaoPaulo().slice(0, 7)),
            cardClosingDay: cardClosingDay ?? null,
            cardDueDay: cardDueDay ?? null,
            memoryTransactions: Array.isArray(transactions) ? transactions : null,
            creditBills: Array.isArray(creditBills) ? creditBills : []
        });

        return res.status(200).json({ ...invoiceDetails, requestId });
    } catch (err) {
        if (err?.statusCode === 400) {
            return res.status(400).json({ erro: err.message, requestId });
        }
        return sendGenericError(res, {
            status: 500,
            message: 'Erro ao calcular detalhes da fatura.',
            requestId,
            event: 'invoice_calculator_failed',
            error: err
        });
    }
}

module.exports = handler;
module.exports.getTodayInSaoPaulo = getTodayInSaoPaulo;
module.exports.getPreviousMonthKey = getPreviousMonthKey;
module.exports.getDaysInMonth = getDaysInMonth;
module.exports.calculateBillingCycleDates = calculateBillingCycleDates;
module.exports.calculateInvoiceDetails = calculateInvoiceDetails;
module.exports.isValidDateISO = isValidDateISO;
module.exports.isValidMonthKey = isValidMonthKey;
module.exports.parseAmountValue = parseAmountValue;
module.exports.DEFAULT_CLOSING_DAY = DEFAULT_CLOSING_DAY;
module.exports.DEFAULT_DUE_DAY = DEFAULT_DUE_DAY;
