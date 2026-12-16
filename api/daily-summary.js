const { timingSafeCompare, getRequestId, sendGenericError } = require('./_security');
const FinanCore = require('../js/finance-core.js');
const FinanBudgets = require('../js/budgets.js');

const DEFAULT_SUPABASE_URL = 'https://ncpdgcxoziekwuralwzx.supabase.co';

function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function getSaoPauloTodayISO() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
}

function isValidDateISO(value) {
    const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function addOneDayISO(dateIso) {
    const m = String(dateIso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m || !isValidDateISO(dateIso)) return getSaoPauloTodayISO();
    const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));
    return dt.toISOString().slice(0, 10);
}

function verifyCronSecret(req, expectedSecret = process.env.CRON_SECRET) {
    const secret = String(expectedSecret || '').trim();
    if (!secret) {
        return { ok: false, status: 500, error: 'Configuração do servidor incompleta.' };
    }

    const authHdr = String(req?.headers?.authorization || '').trim();
    const bearer = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
    const hdrSecret = String(req?.headers?.['x-cron-secret'] || '').trim();
    const provided = bearer || hdrSecret;

    if (!provided || !timingSafeCompare(provided, secret)) {
        return { ok: false, status: 401, error: 'Não autorizado para executar Cron.' };
    }
    return { ok: true };
}

function formatBRLShort(val) {
    return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function computeDailySummaryForUser({
    userId,
    referenceDate = getSaoPauloTodayISO(),
    transactions = [],
    banks = [],
    budgets = []
} = {}) {
    const todayIso = isValidDateISO(referenceDate)
        ? String(referenceDate)
        : getSaoPauloTodayISO();
    const tomorrowIso = addOneDayISO(todayIso);

    const todayMonth = todayIso.slice(0, 7);
    const todayDay = Number(todayIso.slice(8, 10));
    const tomorrowMonth = tomorrowIso.slice(0, 7);
    const tomorrowDay = Number(tomorrowIso.slice(8, 10));

    const list = Array.isArray(transactions) ? transactions : [];
    const bankList = Array.isArray(banks) ? banks : [];
    const creditBankIds = new Set(
        bankList
            .filter(b => b && (String(b.type || '').toUpperCase() === 'CREDIT' || String(b.id).startsWith('card_')))
            .map(b => String(b.id))
    );

    const dueTodayItems = [];
    const dueTomorrowItems = [];
    const currentMonthExpensesForBudgets = [];

    for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (!t || t.type === 'income') continue;
        if (t.isInitialBalance || t.isBalanceAdjustment) continue;
        const cat = String(t.cat || t.category || 'Outros').trim();
        if (cat === 'Saldo Inicial' || cat === 'Ajuste de Saldo') continue;

        const isBill = Boolean(t.isConsolidatedBill || String(t.fitid || '').startsWith('pluggy_bill_'));
        const bankStr = String(t.bankId || t.bank_id || '');
        if (!isBill && creditBankIds.has(bankStr)) continue;

        if (String(t.month) === todayMonth) {
            currentMonthExpensesForBudgets.push(t);
        }

        if (!Number.isFinite(Number(t.amount ?? 0)) && !isBill) continue;
        let pend = 0;
        let settled = false;
        if (isBill) {
            const tot = Number(t.total_amount ?? t.invoiceTotal ?? t.amount ?? 0);
            const paid = Math.min(tot, Math.max(0, Number(t.paid_amount ?? t.paidAmount ?? (t.paid ? tot : 0))));
            pend = Math.max(0, Number(t.pending_amount ?? t.pendingAmount ?? (tot - paid)));
            if (paid > 0 && pend <= 0.05) pend = 0;
            settled = Boolean(t.paid || pend <= 0.05 || t.bill_status === 'PAID');
        } else {
            pend = Math.max(0, Number(t.amount || 0));
            settled = Boolean(t.paid);
        }

        if (settled || pend <= 0) continue;

        const txMonth = String(t.month || '');
        const txDay = Number(t.day || 1);
        const itemSummary = {
            desc: String(t.desc || t.description || 'Despesa'),
            amount: round2(pend),
            category: cat
        };

        if (txMonth === todayMonth && txDay === todayDay) {
            dueTodayItems.push(itemSummary);
        } else if (txMonth === tomorrowMonth && txDay === tomorrowDay) {
            dueTomorrowItems.push(itemSummary);
        }
    }

    const dueTodayTotal = round2(dueTodayItems.reduce((acc, x) => acc + x.amount, 0));
    const dueTomorrowTotal = round2(dueTomorrowItems.reduce((acc, x) => acc + x.amount, 0));

    const budgetReport = FinanBudgets.computeBudgetAlerts(budgets, currentMonthExpensesForBudgets);
    const budgetsUsage = budgetReport.items.map(b => ({
        category: b.categoryName,
        pct: b.pct,
        spent: b.spent,
        limit: b.monthlyLimit,
        alertLevel: b.alertLevel
    }));

    const projection = FinanCore.projectDailyBalance(list, bankList, todayMonth, { referenceDate: todayIso });
    const projectedBalance = round2(projection.endingBalance);

    const summaryText = [
        `Resumo ${todayIso}:`,
        `Hoje vencem ${dueTodayItems.length} conta(s) (${formatBRLShort(dueTodayTotal)}).`,
        `Amanhã vencem ${dueTomorrowItems.length} conta(s) (${formatBRLShort(dueTomorrowTotal)}).`,
        `Saldo previsto fim do mês: ${formatBRLShort(projectedBalance)}.`,
        budgetsUsage.length > 0
            ? `Orçamentos monitorados: ${budgetsUsage.length} (${budgetReport.warningCount} em alerta 80%+, ${budgetReport.exceededCount} em 100%+).`
            : 'Nenhum orçamento mensal definido.'
    ].join(' ');

    return {
        user_id: userId,
        summary_date: todayIso,
        due_today_count: dueTodayItems.length,
        due_today_total: dueTodayTotal,
        due_tomorrow_count: dueTomorrowItems.length,
        due_tomorrow_total: dueTomorrowTotal,
        budgets_summary_json: budgetsUsage,
        projected_balance: projectedBalance,
        summary_text: summaryText
    };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function supabaseServiceFetch(pathWithQuery, { method = 'GET', body, prefer, range } = {}) {
    const supabaseUrl = String(process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
    const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!serviceKey) {
        const err = new Error('Configuração do servidor incompleta.');
        err.statusCode = 500;
        throw err;
    }

    const headers = {
        'apikey': serviceKey,
        'Authorization': `Bearer ${serviceKey}`,
        'Content-Type': 'application/json'
    };
    if (prefer) headers['Prefer'] = prefer;
    if (range) headers['Range'] = range;

    const resp = await fetchWithTimeout(`${supabaseUrl}/rest/v1/${pathWithQuery}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
    });
    if (!resp.ok) {
        // S12: sem corpo da resposta no erro/log (pode conter dados).
        const err = new Error('supabase_rest_failed');
        err.status = resp.status;
        err.statusCode = 502;
        throw err;
    }
    const raw = await resp.text();
    return raw ? JSON.parse(raw) : [];
}

// Paginação estável (N9): PostgREST corta em 1.000 linhas sem avisar.
const PAGE_SIZE = 1000;
async function supabaseServiceFetchAll(pathWithQuery, order = 'id.asc') {
    const separator = pathWithQuery.includes('?') ? '&' : '?';
    const all = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
        const page = await supabaseServiceFetch(
            `${pathWithQuery}${separator}order=${order}&limit=${PAGE_SIZE}&offset=${offset}`
        );
        const rows = Array.isArray(page) ? page : [];
        all.push(...rows);
        if (rows.length < PAGE_SIZE) break;
    }
    return all;
}

async function handler(req, res) {
    const requestId = getRequestId(req, res);
    if (req.method !== 'GET' && req.method !== 'POST') {
        return res.status(405).json({ ok: false, error: 'Método não permitido.', requestId });
    }

    const auth = verifyCronSecret(req);
    if (!auth.ok) {
        return res.status(auth.status).json({ ok: false, error: auth.status === 500 ? 'Cron não configurado no servidor.' : 'Não autorizado.', requestId });
    }

    try {
        const todayIso = getSaoPauloTodayISO();
        const [profiles, allBanks, allTxs, allBudgets] = await Promise.all([
            supabaseServiceFetchAll('profiles?select=id'),
            supabaseServiceFetchAll('banks?select=id,user_id,name,type,initial_balance,initial_balance_date,include_in_total', 'id.asc,user_id.asc'),
            supabaseServiceFetchAll('transactions?select=id,user_id,month,day,type,description,amount,category,paid,bank_id,is_consolidated_bill,total_amount,paid_amount,pending_amount,bill_status,fitid', 'id.asc,user_id.asc'),
            supabaseServiceFetchAll('category_budgets?select=id,user_id,category_name,monthly_limit,alert_threshold_pct', 'id.asc,user_id.asc')
        ]);

        const rowsToUpsert = [];
        for (const p of (Array.isArray(profiles) ? profiles : [])) {
            const uid = p.id;
            if (!uid) continue;
            const userBanks = (allBanks || []).filter(b => b.user_id === uid).map(b => ({
                id: b.id,
                type: b.type,
                initialBalance: Number(b.initial_balance || 0),
                initialBalanceDate: b.initial_balance_date,
                includeInTotal: b.include_in_total !== false
            }));
            const userTxs = (allTxs || []).filter(t => t.user_id === uid).map(t => ({
                id: t.id,
                month: t.month,
                day: t.day,
                type: t.type,
                desc: t.description,
                amount: Number(t.amount || 0),
                cat: t.category,
                paid: Boolean(t.paid),
                bankId: t.bank_id,
                isConsolidatedBill: Boolean(t.is_consolidated_bill),
                total_amount: t.total_amount,
                paid_amount: t.paid_amount,
                pending_amount: t.pending_amount,
                bill_status: t.bill_status,
                fitid: t.fitid
            }));
            const userBudgets = (allBudgets || []).filter(b => b.user_id === uid);

            rowsToUpsert.push(computeDailySummaryForUser({
                userId: uid,
                referenceDate: todayIso,
                transactions: userTxs,
                banks: userBanks,
                budgets: userBudgets
            }));
        }

        if (rowsToUpsert.length > 0) {
            await supabaseServiceFetch('daily_summaries?on_conflict=user_id,summary_date', {
                method: 'POST',
                prefer: 'resolution=merge-duplicates,return=minimal',
                body: rowsToUpsert
            });
        }

        return res.status(200).json({
            ok: true,
            summaryDate: todayIso,
            processedUsers: rowsToUpsert.length,
            requestId
        });
    } catch (err) {
        return sendGenericError(res, {
            status: err?.statusCode || 500,
            message: 'Erro ao gerar resumo diário.',
            requestId,
            event: 'daily_summary_failed',
            error: err
        });
    }
}

module.exports = handler;
module.exports.verifyCronSecret = verifyCronSecret;
module.exports.computeDailySummaryForUser = computeDailySummaryForUser;
module.exports.addOneDayISO = addOneDayISO;
module.exports.isValidDateISO = isValidDateISO;
module.exports.supabaseServiceFetchAll = supabaseServiceFetchAll;
