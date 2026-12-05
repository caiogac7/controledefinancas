/**
 * finance-core.js
 * Núcleo isomórfico de regras financeiras do Controle de Finanças.
 * Padroniza cálculos de saldo atual/previsto, faturas consolidadas, limite de cartões,
 * impacto mensal de parcelas, normalização de categorias e classificação visual de pendentes.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FinanCore = factory();
    }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

    const CATEGORY_NORMALIZATION_MAP = {
        'clothing': 'Vestuário',
        'clothes': 'Vestuário',
        'vestuario': 'Vestuário',
        'vestuário': 'Vestuário',
        'food': 'Alimentação',
        'alimentacao': 'Alimentação',
        'alimentação': 'Alimentação',
        'shopping': 'Compras',
        'compras': 'Compras',
        'home': 'Casa',
        'house': 'Casa',
        'casa': 'Casa',
        'education': 'Educação',
        'educacao': 'Educação',
        'educação': 'Educação',
        'subscription': 'Assinatura',
        'subscriptions': 'Assinatura',
        'assinatura': 'Assinatura',
        'transport': 'Transporte',
        'transporte': 'Transporte',
        'health': 'Saúde',
        'saude': 'Saúde',
        'saúde': 'Saúde',
        'salary': 'Salário',
        'salario': 'Salário',
        'salário': 'Salário',
        'bonus': 'Bonificação',
        'bonificacao': 'Bonificação',
        'bonificação': 'Bonificação',
        'leisure': 'Lazer',
        'lazer': 'Lazer',
        'credit card': 'Cartão de Crédito',
        'cartao de credito': 'Cartão de Crédito',
        'cartão de crédito': 'Cartão de Crédito'
    };

    /**
     * Padroniza nomes de categorias para Português (pt-BR) mantendo compatibilidade com registros antigos.
     */
    function normalizeCategoryLabel(catName) {
        const raw = String(catName || '').trim();
        if (!raw) return 'Compras';
        const key = raw.toLowerCase();
        if (CATEGORY_NORMALIZATION_MAP[key]) {
            return CATEGORY_NORMALIZATION_MAP[key];
        }
        return raw.charAt(0).toUpperCase() + raw.slice(1);
    }

    /**
     * Mascara descrições/nomes sensíveis quando o modo privacidade está ativo.
     */
    function maskSensitiveLabel(text, isPrivate) {
        const str = String(text || '').trim();
        if (!isPrivate) return str;
        if (!str) return '••••';
        if (str.includes('@')) {
            const parts = str.split('@');
            const userPart = parts[0] || '';
            const prefix = userPart.slice(0, 2);
            return `${prefix}••••@${parts[1] || '•••'}`;
        }
        return '•••• ••••';
    }

    /**
     * Classifica o tipo visual de compromisso na lista da Visão Mensal (Fatura, Parcela, Fixa ou Única).
     */
    function classifyTransactionVisualKind(tx) {
        if (!tx) {
            return { kind: 'SINGLE', label: 'Única', shortBadge: 'Única', icon: '•' };
        }
        const fit = String(tx.fitid || '');
        const descLower = String(tx.desc || tx.description || '').toLowerCase();
        const isBill = Boolean(
            tx.isConsolidatedBill ||
            fit.startsWith('pluggy_bill_') ||
            descLower.startsWith('fatura ')
        );
        if (isBill) {
            return { kind: 'BILL', label: 'Fatura Consolidada', shortBadge: '💳 Fatura', icon: '💳' };
        }
        const instStr = String(tx.inst || '').trim();
        const instMatch = instStr.match(/^(\d+)\s*\/\s*(\d+)$/);
        if (instMatch) {
            const cur = Number(instMatch[1]);
            const tot = Number(instMatch[2]);
            return {
                kind: 'INSTALLMENT',
                label: `Parcela ${cur}/${tot}`,
                shortBadge: `📦 Parcela ${cur}/${tot}`,
                icon: '📦',
                currentInstallment: cur,
                totalInstallments: tot
            };
        }
        if (instStr.toLowerCase() === 'fixa') {
            return { kind: 'FIXED', label: 'Recorrente Fixa', shortBadge: '🔁 Fixa', icon: '🔁' };
        }
        return { kind: 'SINGLE', label: 'Lançamento Avulso', shortBadge: '⚡ Única', icon: '⚡' };
    }

    /**
     * Calcula Saldo Atual, Pendentes e Previsão de Fim de Mês para uma conta individual.
     */
    function computeBankAccountMonthSummary({
        transactions = [],
        bankId = '',
        rawBankId = '',
        monthKey = '2026-11',
        pluggyLiveBalance = null,
        lastSyncIso = '',
        isCreditCard = false,
        isLedgerEntryFn = null,
        getCashTimestampFn = null,
        isBalanceControlFn = null
    }) {
        const bId = String(bankId || '');
        const rId = String(rawBankId || bId);
        const curMonthKey = String(monthKey || '2026-11').slice(0, 7);

        const isLedger = isLedgerEntryFn || ((t) => {
            if (!t) return false;
            const tb = String(t.bankId || 'bank_geral');
            return tb === bId || tb === rId;
        });
        const isBalCtrl = isBalanceControlFn || ((t) => Boolean(
            t && (t.isInitialBalance || t.isBalanceAdjustment || t.cat === 'Saldo Inicial' || t.cat === 'Ajuste de Saldo')
        ));
        const getCashTs = getCashTimestampFn || ((t) => {
            if (!t || !t.paid) return '';
            if (t.paidAt) return String(t.paidAt);
            const m = String(t.month || curMonthKey).slice(0, 7);
            const d = String(Math.max(1, Math.min(31, Number(t.day) || 1))).padStart(2, '0');
            return `${m}-${d}T12:00:00-03:00`;
        });

        let carryIn = 0;
        let paidIncomeMonth = 0;
        let paidExpenseMonth = 0;
        let adjustmentsMonth = 0;
        let pendingIncomeMonth = 0;
        let pendingExpenseMonth = 0;

        for (let i = 0; i < transactions.length; i++) {
            const t = transactions[i];
            if (!t || !isLedger(t, bId, rId)) continue;
            const amt = Number(t.amount || 0);
            if (amt === 0) continue;
            const signed = t.type === 'income' ? amt : -amt;

            if (t.paid) {
                const cashMonth = String(getCashTs(t) || '').slice(0, 7);
                if (!cashMonth) continue;
                if (cashMonth < curMonthKey) {
                    carryIn += signed;
                } else if (cashMonth === curMonthKey) {
                    if (isBalCtrl(t)) adjustmentsMonth += signed;
                    else if (t.type === 'income') paidIncomeMonth += amt;
                    else paidExpenseMonth += amt;
                }
            } else if (String(t.month || '').slice(0, 7) === curMonthKey && !isBalCtrl(t)) {
                if (t.type === 'income') pendingIncomeMonth += amt;
                else pendingExpenseMonth += amt;
            }
        }

        const pendingNetMonth = round2(pendingIncomeMonth - pendingExpenseMonth);

        if (typeof pluggyLiveBalance === 'number' && !isCreditCard) {
            const pluggyBase = Number(pluggyLiveBalance);
            let deltaAfterSync = 0;
            for (let i = 0; i < transactions.length; i++) {
                const t = transactions[i];
                if (!t || !t.paid || !isLedger(t, bId, rId) || isBalCtrl(t)) continue;
                if (t.reconciledWithStatement) continue;
                const ts = getCashTs(t);
                if (lastSyncIso && ts && ts > lastSyncIso) {
                    deltaAfterSync += t.type === 'income' ? Number(t.amount || 0) : -Number(t.amount || 0);
                }
            }
            const currentBalance = round2(pluggyBase + deltaAfterSync);
            const projectedBalance = round2(currentBalance + pendingNetMonth);
            return {
                carryIn: round2(pluggyBase),
                paidIncomeMonth: round2(paidIncomeMonth),
                paidExpenseMonth: round2(paidExpenseMonth),
                adjustmentsMonth: 0,
                pendingIncomeMonth: round2(pendingIncomeMonth),
                pendingExpenseMonth: round2(pendingExpenseMonth),
                currentBalance,
                pendingNetMonth,
                projectedBalance
            };
        }

        const currentBalance = round2(carryIn + paidIncomeMonth - paidExpenseMonth + adjustmentsMonth);
        const projectedBalance = round2(currentBalance + pendingNetMonth);

        return {
            carryIn: round2(carryIn),
            paidIncomeMonth: round2(paidIncomeMonth),
            paidExpenseMonth: round2(paidExpenseMonth),
            adjustmentsMonth: round2(adjustmentsMonth),
            pendingIncomeMonth: round2(pendingIncomeMonth),
            pendingExpenseMonth: round2(pendingExpenseMonth),
            currentBalance,
            pendingNetMonth,
            projectedBalance
        };
    }

    /**
     * Consolida totais operacionais e previsão do mês garantindo coerência entre
     * Saldo Atual (Hoje), Receitas/Despesas Pendentes e Saldo Previsto no Mês.
     */
    function computeMonthOperationalForecast(operationalMonthTxs = [], currentRealActiveBalance = 0, options = {}) {
        const list = Array.isArray(operationalMonthTxs) ? operationalMonthTxs : [];
        const activeBankIds = options.activeBankIds instanceof Set ? options.activeBankIds : null;
        const onlyActiveForForecast = Boolean(activeBankIds && options.excludeIsolatedBanksFromForecast);

        const incomes = [];
        const expenses = [];
        let totalIncome = 0;
        let receivedIncome = 0;
        let totalExpense = 0;
        let paidExpense = 0;
        let activePendingIncome = 0;
        let activePendingExpense = 0;

        for (let i = 0; i < list.length; i++) {
            const t = list[i];
            if (!t) continue;
            const bankStr = String(t.bankId || 'bank_geral');
            const isBill = Boolean(t.isConsolidatedBill || String(t.fitid || '').startsWith('pluggy_bill_'));
            const countsInForecast = !onlyActiveForForecast || isBill || activeBankIds.has(bankStr);

            if (t.type === 'income') {
                incomes.push(t);
                const amt = Number(t.amount || 0);
                totalIncome += amt;
                if (t.paid) {
                    receivedIncome += amt;
                } else if (countsInForecast) {
                    activePendingIncome += amt;
                }
            } else {
                expenses.push(t);
                if (t.isConsolidatedBill) {
                    const bTot = Number(t.total_amount ?? t.invoiceTotal ?? t.amount ?? 0);
                    let bPaid = Math.min(bTot, Math.max(0, Number(t.paid_amount ?? t.paidAmount ?? (t.paid ? bTot : 0))));
                    let bPend = Math.max(0, Number(t.pending_amount ?? t.pendingAmount ?? (bTot - bPaid)));
                    // Tolerância de arredondamento de até R$ 0,05 quando há pagamento registrado
                    if (bPaid > 0 && bPend <= 0.05) {
                        bPend = 0;
                        bPaid = bTot;
                    }
                    totalExpense += bTot;
                    paidExpense += bPaid;
                    if (countsInForecast) activePendingExpense += bPend;
                } else {
                    const amt = Number(t.amount || 0);
                    totalExpense += amt;
                    if (t.paid) {
                        paidExpense += amt;
                    } else if (countsInForecast) {
                        activePendingExpense += amt;
                    }
                }
            }
        }

        const totalIncomeFixed = round2(totalIncome);
        const receivedIncomeFixed = round2(receivedIncome);
        const pendingIncome = round2(Math.max(0, totalIncomeFixed - receivedIncomeFixed));
        const totalExpenseFixed = round2(totalExpense);
        const paidExpenseFixed = round2(paidExpense);
        const pendingExpense = round2(Math.max(0, totalExpenseFixed - paidExpenseFixed));
        const paidPct = totalExpenseFixed > 0
            ? Math.round((paidExpenseFixed / totalExpenseFixed) * 100)
            : (paidExpenseFixed === 0 && receivedIncomeFixed > 0 ? 100 : 0);

        const realActiveBal = round2(currentRealActiveBalance);
        const forecastPendingNet = round2(activePendingIncome - activePendingExpense);
        const projectedEndOfMonthBalance = round2(realActiveBal + forecastPendingNet);

        return {
            incomes,
            expenses,
            totalIncome: totalIncomeFixed,
            receivedIncome: receivedIncomeFixed,
            pendingIncome,
            totalExpense: totalExpenseFixed,
            paidExpense: paidExpenseFixed,
            pendingExpense,
            paidPct,
            currentRealActiveBalance: realActiveBal,
            projectedEndOfMonthBalance
        };
    }

    /**
     * Consolida os valores de fatura e limite de um cartão de crédito, impedindo duplicação
     * de pagamentos e preservando saldo usado não faturado (Open Finance).
     */
    function computeCardLimitMetrics({ creditLimit = 0, availableCreditLimit = 0, creditLimitUsed = 0, openBillsSum = 0, currentInvoiceTotal = 0 }) {
        let total = Number(creditLimit || 0);
        let available = Number(availableCreditLimit || 0);
        let used = Number(creditLimitUsed || 0);

        if (total > 0 && available > 0 && used <= 0) {
            used = Math.max(0, round2(total - available));
        }
        if (used <= 0) {
            if (openBillsSum > 0) used = round2(openBillsSum);
            else if (currentInvoiceTotal > 0) used = round2(currentInvoiceTotal);
        }
        if (total > 0 && used > 0 && available <= 0) {
            available = Math.max(0, round2(total - used));
        } else if (total <= 0 && available > 0 && used > 0) {
            total = round2(available + used);
        }

        const hasTotalLimit = total > 0;
        const hasLimits = hasTotalLimit || available > 0 || used > 0;
        const pctUsed = hasTotalLimit ? Math.min(100, Math.max(0, Math.round((used / total) * 100))) : 0;

        return {
            total: Math.max(0, round2(total)),
            available: Math.max(0, round2(available)),
            used: Math.max(0, round2(used)),
            pctUsed,
            hasLimits,
            hasTotalLimit
        };
    }

    /**
     * Filtra exclusivamente a parcela/item pertencente ao mês vigente e calcula a soma de parcelas do mês.
     */
    function summarizeInstallmentsForMonth(transactions = [], monthKey = '2026-11') {
        const mKey = String(monthKey || '2026-11').slice(0, 7);
        const list = (Array.isArray(transactions) ? transactions : []).filter(t => {
            if (!t || String(t.month || '').slice(0, 7) !== mKey) return false;
            return /\d+\s*\/\s*\d+/.test(String(t.inst || ''));
        });
        let totalMonthInstallments = 0;
        let paidMonthInstallments = 0;
        let pendingMonthInstallments = 0;
        list.forEach(t => {
            const amt = Number(t.amount || 0);
            totalMonthInstallments += amt;
            if (t.paid) paidMonthInstallments += amt;
            else pendingMonthInstallments += amt;
        });
        return {
            items: list,
            count: list.length,
            total: round2(totalMonthInstallments),
            paid: round2(paidMonthInstallments),
            pending: round2(pendingMonthInstallments)
        };
    }

    /**
     * Filtra transações visíveis na tabela da Visão Mensal por tipo, status, modalidade (parcela/fatura/fixa), conta e busca.
     */
    function filterDashboardTransactions(monthTxs = [], filters = {}) {
        const list = Array.isArray(monthTxs) ? monthTxs : [];
        const {
            filterType = 'all',
            filterStatus = 'all',
            filterKind = 'all',
            filterBankId = 'all',
            searchQuery = '',
            banks = []
        } = filters;

        const q = String(searchQuery || '').trim().toLowerCase();
        const bankMap = new Map((Array.isArray(banks) ? banks : []).map(b => [String(b.id), b]));

        return list.filter(t => {
            if (!t) return false;
            if (filterType !== 'all' && t.type !== filterType) return false;

            const vKind = classifyTransactionVisualKind(t);
            const isBill = vKind.kind === 'BILL';
            const billPend = isBill ? Number(t.pending_amount ?? t.pendingAmount ?? (t.paid ? 0 : t.amount ?? 0)) : 0;
            const isSettled = isBill ? (Boolean(t.paid) || billPend <= 0.009) : Boolean(t.paid);

            if (filterStatus === 'pending' && isSettled) return false;
            if (filterStatus === 'paid' && !isSettled) return false;

            if (filterKind === 'installment' && vKind.kind !== 'INSTALLMENT') return false;
            if (filterKind === 'bill' && vKind.kind !== 'BILL') return false;
            if (filterKind === 'fixed_single' && vKind.kind !== 'FIXED' && vKind.kind !== 'SINGLE') return false;

            if (filterBankId !== 'all') {
                const txBId = String(t.bankId || 'bank_geral');
                if (txBId !== String(filterBankId)) return false;
            }

            if (q) {
                const bObj = bankMap.get(String(t.bankId || 'bank_geral'));
                const haystack = [
                    t.desc,
                    t.cat,
                    normalizeCategoryLabel(t.cat),
                    t.inst,
                    bObj?.name,
                    t._ownerName
                ].filter(Boolean).join(' ').toLowerCase();
                if (!haystack.includes(q)) return false;
            }

            return true;
        });
    }

    /**
     * Extrai lista deduplicada de identificadores de extrato (fitids) a partir de string separada por vírgula ou array.
     */
    function parseReconciledFitids(rawFitid) {
        if (!rawFitid) return [];
        const list = Array.isArray(rawFitid)
            ? rawFitid
            : String(rawFitid).split(',');
        const seen = new Set();
        const out = [];
        for (let i = 0; i < list.length; i++) {
            const clean = String(list[i] || '').trim();
            if (clean && !seen.has(clean)) {
                seen.add(clean);
                out.push(clean);
            }
        }
        return out;
    }

    /**
     * Serializa um ou múltiplos fitids de extrato em chave única determinística separada por vírgula.
     */
    function serializeReconciledFitids(fitids) {
        return parseReconciledFitids(fitids).join(',');
    }

    /**
     * Calcula a conciliação N:M (1 ou vários títulos planejados contra 1 ou vários pagamentos do extrato bancário),
     * retornando a soma real do extrato, diferença, data mais recente e rateio proporcional exato aos centavos.
     */
    function computeMultiStatementReconciliation(params = {}) {
        const plannedList = Array.isArray(params.plannedTransactions) ? params.plannedTransactions : [];
        const rawStmts = Array.isArray(params.selectedStatements) ? params.selectedStatements : [];

        const uniqueStmts = [];
        const seenFits = new Set();
        for (let i = 0; i < rawStmts.length; i++) {
            const st = rawStmts[i];
            if (!st) continue;
            const fit = String(st.fitid || '').trim();
            if (!fit || seenFits.has(fit)) continue;
            seenFits.add(fit);
            uniqueStmts.push({
                fitid: fit,
                amount: round2(Math.abs(Number(st.amount || 0))),
                date: String(st.date || '').slice(0, 10)
            });
        }

        const fitids = uniqueStmts.map(s => s.fitid);
        const fitidKey = fitids.join(',');
        const statementTotal = round2(uniqueStmts.reduce((acc, s) => acc + s.amount, 0));

        let latestDate = '';
        for (let i = 0; i < uniqueStmts.length; i++) {
            const d = uniqueStmts[i].date;
            if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (!latestDate || d > latestDate)) {
                latestDate = d;
            }
        }

        let plannedTotal = 0;
        const normalizedPlanned = plannedList.map(t => {
            const hasOrig = typeof t?.originalAmount === 'number' && Number.isFinite(t.originalAmount) && t.originalAmount > 0;
            const orig = round2(hasOrig ? t.originalAmount : Math.abs(Number(t?.amount || 0)));
            plannedTotal = round2(plannedTotal + orig);
            return {
                id: t?.id,
                originalAmount: orig
            };
        });

        const diff = round2(statementTotal - plannedTotal);
        const shouldProRate = Boolean(statementTotal > 0 && plannedTotal > 0 && Math.abs(diff) > 0.05);

        let allocatedSoFar = 0;
        const allocations = normalizedPlanned.map((item, idx) => {
            let reconciledAmount = item.originalAmount;
            if (shouldProRate) {
                if (idx === normalizedPlanned.length - 1) {
                    reconciledAmount = round2(statementTotal - allocatedSoFar);
                } else {
                    const proportion = item.originalAmount / plannedTotal;
                    reconciledAmount = round2(statementTotal * proportion);
                    allocatedSoFar = round2(allocatedSoFar + reconciledAmount);
                }
            } else if (normalizedPlanned.length === 1 && statementTotal > 0) {
                reconciledAmount = statementTotal;
            }
            return {
                id: item.id,
                originalAmount: item.originalAmount,
                reconciledAmount
            };
        });

        return {
            fitids,
            fitidKey,
            statementCount: uniqueStmts.length,
            statementTotal,
            plannedTotal,
            diff,
            shouldProRate,
            latestDate,
            allocations
        };
    }

    /**
     * Classifica contas a pagar (despesas) em janelas de vencimento:
     * Vencidas, Hoje, Próximos 7 dias, Restante do mês (30 dias) e Pagas.
     * Exclui receitas e aplica tolerância de até R$ 0,05 para faturas consolidadas pagas.
     */
    function computePayablesWindows(operationalMonthTxs = [], referenceDay = 1, monthKey = '', currentMonthKey = '') {
        const list = Array.isArray(operationalMonthTxs) ? operationalMonthTxs : [];
        const refDay = Math.max(1, Math.min(31, Number(referenceDay || 1)));
        const mKey = String(monthKey || '');
        const curKey = String(currentMonthKey || '');
        const isPastMonth = Boolean(mKey && curKey && mKey < curKey);
        const isFutureMonth = Boolean(mKey && curKey && mKey > curKey);

        const groups = { overdue: [], today: [], next7: [], later: [], paid: [] };
        let overdueTotal = 0;
        let dueTodayTotal = 0;
        let next7DaysTotal = 0;
        let laterTotal = 0;
        let paidTotal = 0;

        for (let i = 0; i < list.length; i++) {
            const t = list[i];
            if (!t || t.type === 'income') continue;

            const isBill = Boolean(t.isConsolidatedBill || String(t.fitid || '').startsWith('pluggy_bill_'));
            let pendingAmt = 0;
            let settled = false;

            if (isBill) {
                const bTot = Number(t.total_amount ?? t.invoiceTotal ?? t.amount ?? 0);
                const bPaid = Math.min(bTot, Math.max(0, Number(t.paid_amount ?? t.paidAmount ?? (t.paid ? bTot : 0))));
                let bPend = Math.max(0, Number(t.pending_amount ?? t.pendingAmount ?? (bTot - bPaid)));
                if (bPaid > 0 && bPend <= 0.05) {
                    bPend = 0;
                }
                settled = Boolean(t.paid || bPend <= 0.05 || t.bill_status === 'PAID');
                pendingAmt = settled ? 0 : round2(bPend);
                if (settled) paidTotal += round2(bPaid > 0 ? bPaid : bTot);
            } else {
                const amt = Math.max(0, Number(t.amount || 0));
                settled = Boolean(t.paid);
                pendingAmt = settled ? 0 : round2(amt);
                if (settled) paidTotal += round2(amt);
            }

            if (settled) {
                groups.paid.push(t);
                continue;
            }

            const day = Math.max(1, Math.min(31, Number(t.day || 1)));
            if (isPastMonth || (!isFutureMonth && day < refDay)) {
                groups.overdue.push(t);
                overdueTotal += pendingAmt;
            } else if (!isFutureMonth && day === refDay) {
                groups.today.push(t);
                dueTodayTotal += pendingAmt;
            } else if (!isFutureMonth && day <= refDay + 7) {
                groups.next7.push(t);
                next7DaysTotal += pendingAmt;
            } else {
                groups.later.push(t);
                laterTotal += pendingAmt;
            }
        }

        const overdueCount = groups.overdue.length;
        const dueTodayCount = groups.today.length;
        const next7DaysCount = groups.next7.length;
        const laterCount = groups.later.length;
        const next30DaysCount = dueTodayCount + next7DaysCount + laterCount;
        const next30DaysTotal = round2(dueTodayTotal + next7DaysTotal + laterTotal);
        const totalPendingCount = overdueCount + next30DaysCount;
        const totalPendingAmount = round2(overdueTotal + next30DaysTotal);

        return {
            overdueCount,
            overdueTotal: round2(overdueTotal),
            dueTodayCount,
            dueTodayTotal: round2(dueTodayTotal),
            next7DaysCount,
            next7DaysTotal: round2(next7DaysTotal),
            next30DaysCount,
            next30DaysTotal,
            totalPendingCount,
            totalPendingAmount,
            paidCount: groups.paid.length,
            paidTotal: round2(paidTotal),
            groups
        };
    }

    /**
     * Resume gastos fixos recorrentes do mês (total, pago, restante e agrupamento por categoria).
     */
    function computeFixedExpensesSummary(operationalMonthTxs = []) {
        const list = Array.isArray(operationalMonthTxs) ? operationalMonthTxs : [];
        const items = [];
        const catMap = new Map();
        let totalFixed = 0;
        let paidFixed = 0;

        for (let i = 0; i < list.length; i++) {
            const t = list[i];
            if (!t || t.type === 'income') continue;
            const visualKind = classifyTransactionVisualKind(t);
            const entryKindUpper = String(t.entry_kind || t.entryKind || '').toUpperCase();
            const isFixed = visualKind.kind === 'FIXED' || entryKindUpper === 'FIXED' || Boolean(t.isFixed);
            if (!isFixed || visualKind.kind === 'BILL' || visualKind.kind === 'INSTALLMENT') continue;

            const amt = round2(Math.max(0, Number(t.amount || 0)));
            const isPaid = Boolean(t.paid);
            totalFixed += amt;
            if (isPaid) paidFixed += amt;
            items.push(t);

            const catName = normalizeCategoryLabel(t.cat || t.category || 'Outros');
            if (!catMap.has(catName)) {
                catMap.set(catName, { category: catName, total: 0, paid: 0, pending: 0, pct: 0 });
            }
            const entry = catMap.get(catName);
            entry.total = round2(entry.total + amt);
            if (isPaid) entry.paid = round2(entry.paid + amt);
            else entry.pending = round2(entry.pending + amt);
        }

        items.sort((a, b) => Number(a.day || 1) - Number(b.day || 1));

        const totalFixedRounded = round2(totalFixed);
        const paidFixedRounded = round2(paidFixed);
        const pendingFixed = round2(Math.max(0, totalFixedRounded - paidFixedRounded));
        const paidPct = totalFixedRounded > 0 ? Math.round((paidFixedRounded / totalFixedRounded) * 100) : 0;

        const byCategory = Array.from(catMap.values())
            .map(c => Object.assign({}, c, {
                pct: totalFixedRounded > 0 ? Math.round((c.total / totalFixedRounded) * 100) : 0
            }))
            .sort((a, b) => b.total - a.total);

        return {
            items,
            totalFixed: totalFixedRounded,
            paidFixed: paidFixedRounded,
            pendingFixed,
            paidPct,
            byCategory
        };
    }

    /**
     * Compara o gasto realizado por categoria contra a meta mensal (monthly_budget).
     */
    function computeCategoryBudgetProgress(categories = [], operationalMonthTxs = []) {
        const cats = Array.isArray(categories) ? categories : [];
        const list = Array.isArray(operationalMonthTxs) ? operationalMonthTxs : [];
        const map = new Map();

        cats.forEach(c => {
            if (!c) return;
            const rawName = typeof c === 'string' ? c : (c.name || '');
            const name = normalizeCategoryLabel(rawName);
            if (!name) return;
            const emoji = typeof c === 'object' && c.emoji ? String(c.emoji) : '';
            const budget = typeof c === 'object' ? round2(Math.max(0, Number(c.monthly_budget ?? c.budget ?? 0))) : 0;
            map.set(name, { name, emoji, budget, spent: 0 });
        });

        for (let i = 0; i < list.length; i++) {
            const t = list[i];
            if (!t || t.type === 'income') continue;
            const catName = normalizeCategoryLabel(t.cat || t.category || 'Outros');
            const amt = t.isConsolidatedBill
                ? Number(t.total_amount ?? t.invoiceTotal ?? t.amount ?? 0)
                : Number(t.amount || 0);
            if (!map.has(catName)) {
                map.set(catName, { name: catName, emoji: '', budget: 0, spent: 0 });
            }
            const entry = map.get(catName);
            entry.spent = round2(entry.spent + Math.max(0, amt));
        }

        let totalBudget = 0;
        let totalSpent = 0;
        const items = Array.from(map.values()).map(entry => {
            const budget = round2(entry.budget);
            const spent = round2(entry.spent);
            const remaining = round2(budget - spent);
            const pct = budget > 0 ? Math.round((spent / budget) * 100) : 0;
            const status = budget <= 0
                ? 'unset'
                : (spent > budget ? 'exceeded' : (pct >= 80 ? 'warning' : 'ok'));
            totalBudget += budget;
            totalSpent += spent;
            return {
                name: entry.name,
                emoji: entry.emoji,
                budget,
                spent,
                remaining,
                pct,
                status
            };
        });

        items.sort((a, b) => {
            const aHas = a.budget > 0 ? 1 : 0;
            const bHas = b.budget > 0 ? 1 : 0;
            if (bHas !== aHas) return bHas - aHas;
            if (b.spent !== a.spent) return b.spent - a.spent;
            return b.budget - a.budget;
        });

        const totalBudgetRounded = round2(totalBudget);
        const totalSpentRounded = round2(totalSpent);
        return {
            totalBudget: totalBudgetRounded,
            totalSpent: totalSpentRounded,
            totalRemaining: round2(totalBudgetRounded - totalSpentRounded),
            items
        };
    }

    /**
     * Projeta a evolução diária do saldo ao longo de um mês:
     * - Dias <= hoje (cutoffDay): movimentações realizadas (pagas / recebidas + ajustes).
     * - Dias > hoje: faturas a vencer, parcelas, recorrentes fixas e demais pendências.
     */
    function projectDailyBalance(transactions = [], banks = [], month = '2026-12', options = {}) {
        const list = Array.isArray(transactions) ? transactions : [];
        const bankList = Array.isArray(banks) ? banks : [];
        const mKey = /^\d{4}-\d{2}$/.test(String(month || '')) ? String(month) : '2026-12';
        const [yearStr, monthStr] = mKey.split('-');
        const yearNum = Number(yearStr);
        const monthNum = Number(monthStr);
        const daysInMonth = new Date(yearNum, monthNum, 0).getDate();

        const refDateRaw = String(options.referenceDate || options.todayKey || '');
        const refMatch = refDateRaw.match(/^(\d{4}-\d{2})-(\d{2})$/);
        const refMonth = refMatch ? refMatch[1] : mKey;
        const refDay = refMatch ? Number(refMatch[2]) : daysInMonth;

        let cutoffDay = daysInMonth;
        if (mKey === refMonth) cutoffDay = Math.max(0, Math.min(daysInMonth, refDay));
        else if (mKey > refMonth) cutoffDay = 0;

        const creditIds = new Set();
        const activeCashIds = new Set();
        bankList.forEach(b => {
            if (!b) return;
            const idStr = String(b.id);
            const isCredit = String(b.type || '').toUpperCase() === 'CREDIT' || idStr.startsWith('card_');
            if (isCredit) {
                creditIds.add(idStr);
                return;
            }
            const included = b.includeInTotal !== false && b.include_in_total !== false;
            if (included) activeCashIds.add(idStr);
        });

        const hasCashFilter = activeCashIds.size > 0;
        let carryIn = 0;
        const dailyInitialDelta = new Array(daysInMonth + 1).fill(0);

        bankList.forEach(b => {
            if (!b || creditIds.has(String(b.id))) return;
            if (hasCashFilter && !activeCashIds.has(String(b.id))) return;
            const initBal = Number(b.initialBalance ?? b.initial_balance ?? 0);
            if (!Number.isFinite(initBal) || initBal === 0) return;
            const initDate = String(b.initialBalanceDate ?? b.initial_balance_date ?? '').slice(0, 10);
            const initMonth = initDate.slice(0, 7);
            if (!initMonth || initMonth < mKey) {
                carryIn += initBal;
            } else if (initMonth === mKey) {
                const initDay = Math.max(1, Math.min(daysInMonth, parseInt(initDate.slice(8, 10), 10) || 1));
                dailyInitialDelta[initDay] += initBal;
            }
        });

        const realizedDelta = new Array(daysInMonth + 1).fill(0);
        const projectedDelta = new Array(daysInMonth + 1).fill(0);

        for (let i = 0; i < list.length; i++) {
            const t = list[i];
            if (!t || !t.month) continue;
            const txMonth = String(t.month);
            const isBill = Boolean(t.isConsolidatedBill || String(t.fitid || '').startsWith('pluggy_bill_'));
            const bankStr = String(t.bankId || t.bank_id || 'bank_geral');

            // Ignora compras individuais em cartão de crédito (não duplicar com a fatura consolidada)
            if (!isBill && creditIds.has(bankStr)) continue;
            // Se não for fatura, respeita o filtro das contas ativas
            if (!isBill && hasCashFilter && bankStr !== 'bank_geral' && !activeCashIds.has(bankStr)) continue;

            const isIncome = t.type === 'income';
            const sign = isIncome ? 1 : -1;

            if (isBill) {
                const tot = Number(t.total_amount ?? t.invoiceTotal ?? t.amount ?? 0);
                let paid = Math.min(tot, Math.max(0, Number(t.paid_amount ?? t.paidAmount ?? (t.paid ? tot : 0))));
                let pend = Math.max(0, Number(t.pending_amount ?? t.pendingAmount ?? (tot - paid)));
                if (paid > 0 && pend <= 0.05) {
                    pend = 0;
                    paid = tot;
                }
                if (txMonth < mKey) {
                    if (paid > 0) carryIn += sign * paid;
                    if (pend > 0 && txMonth >= refMonth) carryIn += sign * pend;
                    continue;
                }
                if (txMonth === mKey) {
                    const d = Math.max(1, Math.min(daysInMonth, Number(t.day || 1)));
                    if (paid > 0) realizedDelta[Math.min(d, Math.max(1, cutoffDay))] += sign * paid;
                    if (pend > 0) projectedDelta[d > cutoffDay ? d : Math.min(daysInMonth, cutoffDay + 1)] += sign * pend;
                }
                continue;
            }

            const amt = Math.max(0, Number(t.amount || 0));
            const isPaid = Boolean(t.paid);

            if (txMonth < mKey) {
                if (isPaid) {
                    carryIn += sign * amt;
                } else if (txMonth >= refMonth && mKey > refMonth) {
                    // Virada de mês: pendentes do mês anterior em curso impactam o saldo inicial projetado do mês seguinte
                    carryIn += sign * amt;
                }
                continue;
            }

            if (txMonth === mKey) {
                const d = Math.max(1, Math.min(daysInMonth, Number(t.day || 1)));
                if (isPaid) {
                    const targetDay = cutoffDay > 0 ? Math.min(d, cutoffDay) : d;
                    realizedDelta[targetDay] += sign * amt;
                } else {
                    const targetDay = d > cutoffDay ? d : Math.min(daysInMonth, cutoffDay + 1);
                    projectedDelta[targetDay] += sign * amt;
                }
            }
        }

        if (Number.isFinite(options.anchorCurrentBalance) && mKey === refMonth) {
            let realizedUpToToday = 0;
            for (let d = 1; d <= cutoffDay; d++) {
                realizedUpToToday += dailyInitialDelta[d] + realizedDelta[d];
            }
            carryIn = round2(Number(options.anchorCurrentBalance) - realizedUpToToday);
        }

        carryIn = round2(carryIn);
        let running = carryIn;
        let minBalance = carryIn;
        let minDay = 1;
        const points = [];

        for (let d = 1; d <= daysInMonth; d++) {
            const baseDelta = round2(dailyInitialDelta[d] + realizedDelta[d]);
            const extraProjected = (d > cutoffDay || (d === daysInMonth && cutoffDay === daysInMonth))
                ? round2(projectedDelta[d])
                : 0;
            const realizedAtDay = round2(running + baseDelta);
            const delta = round2(baseDelta + extraProjected);
            running = round2(running + delta);

            if (d === 1 || running < minBalance) {
                minBalance = running;
                minDay = d;
            }

            points.push({
                day: d,
                date: `${mKey}-${String(d).padStart(2, '0')}`,
                realizedBalance: d <= cutoffDay ? realizedAtDay : null,
                projectedBalance: (d >= cutoffDay || cutoffDay === 0) ? running : null,
                balance: running,
                isFuture: d > cutoffDay,
                dayDelta: delta
            });
        }

        return {
            month: mKey,
            daysInMonth,
            cutoffDay,
            startingBalance: carryIn,
            endingBalance: running,
            minBalance: round2(minBalance),
            minDay,
            hasNegativeProjection: minBalance < 0,
            points
        };
    }

    function generateUniqueSeriesId() {
        try {
            if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
                return `series_uid_${crypto.randomUUID()}`;
            }
        } catch (_) {}
        const rand = Math.random().toString(36).slice(2, 10);
        return `series_uid_${Date.now().toString(36)}_${rand}`;
    }

    function isLegacySharedSeriesId(seriesId) {
        const s = String(seriesId || '').trim();
        if (!s) return true;
        return /^series_(exp|inc)_/i.test(s);
    }

    /**
     * Resolve a chave canônica de agrupamento de uma compra parcelada:
     * - Compras com seriesId único (UUID) são agrupadas estritamente pelo próprio ID (zero colisão mesmo com nome/valor idênticos).
     * - Compras legadas (series_exp_* / series_inc_* / vazias) são diferenciadas por nome + total de parcelas + conta + valor.
     */
    function resolveInstallmentSeriesKey(tx) {
        const rawSid = String(tx?.seriesId || tx?.series_id || '').trim();
        if (rawSid && !isLegacySharedSeriesId(rawSid)) {
            return `uid:${rawSid}`;
        }
        const typeKey = tx?.type === 'income' ? 'income' : 'expense';
        const cleanDesc = String(tx?.desc || tx?.description || '')
            .replace(/\s*\(\d+\/\d+\)\s*$/, '')
            .trim()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
        const m = String(tx?.inst || tx?.installment || '').trim().match(/^(\d+)\s*\/\s*(\d+)$/);
        const tot = m ? Number(m[2]) : 1;
        const bankKey = String(tx?.bankId || tx?.bank_id || 'bank_geral');
        const amtBucket = Math.round(Number(tx?.amount || 0));
        return `legacy:${typeKey}|${cleanDesc}|tot:${tot}|bank:${bankKey}|amt:${amtBucket}`;
    }

    return {
        round2,
        normalizeCategoryLabel,
        maskSensitiveLabel,
        classifyTransactionVisualKind,
        computeBankAccountMonthSummary,
        computeMonthOperationalForecast,
        computeCardLimitMetrics,
        summarizeInstallmentsForMonth,
        filterDashboardTransactions,
        parseReconciledFitids,
        serializeReconciledFitids,
        computeMultiStatementReconciliation,
        computePayablesWindows,
        computeFixedExpensesSummary,
        computeCategoryBudgetProgress,
        projectDailyBalance,
        generateUniqueSeriesId,
        isLegacySharedSeriesId,
        resolveInstallmentSeriesKey
    };
}));
