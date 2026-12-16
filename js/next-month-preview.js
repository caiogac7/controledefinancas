/**
 * next-month-preview.js
 * Card de alerta antecipado do próximo mês na Visão Geral.
 * Permite identificar com antecedência receitas, parcelas/fixas/faturas comprometidas e risco no vermelho.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FinanNextMonthPreview = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    function round2(n) {
        const v = Number(n || 0);
        if (!Number.isFinite(v)) return 0;
        const c = Math.round((Math.abs(v) + 1e-9) * 100);
        return (v < 0 ? -c : c) / 100 || 0;
    }

    function escapeSafe(str) {
        if (typeof window !== 'undefined' && typeof window.escapeHtml === 'function') {
            return window.escapeHtml(str);
        }
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatBRLSafe(val) {
        if (typeof window !== 'undefined' && typeof window.formatBRL === 'function') {
            return window.formatBRL(val);
        }
        return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    function shiftMonthKeySafe(monthKey, deltaMonths) {
        if (typeof window !== 'undefined' && typeof window.shiftMonthKey === 'function') {
            return window.shiftMonthKey(monthKey, deltaMonths);
        }
        const m = String(monthKey || '').match(/^(\d{4})-(\d{2})$/);
        if (!m) return '';
        const d = new Date(Number(m[1]), Number(m[2]) - 1 + Number(deltaMonths || 0), 1);
        const y = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        return `${y}-${mm}`;
    }

    function formatMonthLabelFallback(monthKey) {
        const m = String(monthKey || '').match(/^(\d{4})-(\d{2})$/);
        if (!m) return monthKey || 'Próximo Mês';
        const names = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
        const idx = Math.max(0, Math.min(11, Number(m[2]) - 1));
        return `${names[idx]} ${m[1]}`;
    }

    function isOperationalPreviewEntry(t) {
        if (!t) return false;
        if (typeof window !== 'undefined' && typeof window.isBalanceControlEntry === 'function' && window.isBalanceControlEntry(t)) {
            return false;
        }
        if (t.isInitialBalance || t.isBalanceAdjustment) return false;
        const cat = String(t.cat || t.category || '').trim();
        if (cat === 'Saldo Inicial' || cat === 'Ajuste de Saldo') return false;
        return true;
    }

    const toCentsNm = (n) => {
        const v = Number(n || 0);
        if (!Number.isFinite(v)) return 0;
        const c = Math.round((Math.abs(v) + 1e-9) * 100);
        return v < 0 ? -c : c;
    };
    const fromCentsNm = (c) => (Math.round(Number(c || 0)) || 0) / 100;

    function billAmountsNm(t) {
        const core = (typeof window !== 'undefined' && (window.FinanCore || window.FinanceCore)) || null;
        if (core && typeof core.getConsolidatedBillAmounts === 'function') return core.getConsolidatedBillAmounts(t);
        const totalC = Math.max(0, toCentsNm(t.total_amount ?? t.invoiceTotal ?? t.amount ?? 0));
        let paidC = Math.min(totalC, Math.max(0, toCentsNm(t.paid_amount ?? t.paidAmount ?? (t.paid ? fromCentsNm(totalC) : 0))));
        const rawPend = t.pending_amount ?? t.pendingAmount;
        let pendC = (rawPend != null && Number.isFinite(Number(rawPend)) && Number(rawPend) >= 0)
            ? Math.min(totalC, toCentsNm(rawPend)) : totalC - paidC;
        if (paidC > 0 && pendC <= 5) { pendC = 0; paidC = totalC; }
        return { total: fromCentsNm(totalC), paid: fromCentsNm(paidC), pending: fromCentsNm(pendC) };
    }

    function resolveAccumulatedNm(preview, nextMonthKey, options) {
        // 1) projeção do motor único (computeMonthlyProjection)
        const proj = options.projection || null;
        if (proj && Array.isArray(proj.months)) {
            const entry = proj.months.find(m => m && m.monthKey === nextMonthKey);
            if (entry && Number.isFinite(Number(entry.accumulatedBalance))) {
                return { accumulatedBalance: round2(entry.accumulatedBalance), accumulatedSource: 'monthly_projection' };
            }
        }
        // 2) valor direto / saldo acumulado no fim do mês anterior + resultado do mês
        if (options.accumulatedBalance != null && Number.isFinite(Number(options.accumulatedBalance))) {
            return { accumulatedBalance: round2(options.accumulatedBalance), accumulatedSource: 'provided' };
        }
        if ((options.startingBalance ?? options.priorAccumulatedBalance) != null && Number.isFinite(Number(options.startingBalance ?? options.priorAccumulatedBalance))) {
            const start = Number(options.startingBalance ?? options.priorAccumulatedBalance);
            return { accumulatedBalance: fromCentsNm(toCentsNm(start) + toCentsNm(preview.monthResult)), accumulatedSource: 'prior_balance_plus_result' };
        }
        // 3) saldo atual + pendências do mês corrente + pendências do próximo mês
        if (options.currentBalance != null && Number.isFinite(Number(options.currentBalance))) {
            let currentPendingNetC = null;
            if (options.currentMonthPendingNet != null && Number.isFinite(Number(options.currentMonthPendingNet))) {
                currentPendingNetC = toCentsNm(options.currentMonthPendingNet);
            } else if (Array.isArray(options.currentMonthTxs)) {
                const cur = computeNextMonthPreview(options.currentMonthTxs, options.currentMonthKey || '', '', {});
                currentPendingNetC = toCentsNm(cur.pendingIncome) - toCentsNm(cur.pendingExpense);
            }
            if (currentPendingNetC !== null) {
                const accC = toCentsNm(options.currentBalance) + currentPendingNetC +
                    toCentsNm(preview.pendingIncome) - toCentsNm(preview.pendingExpense);
                return { accumulatedBalance: fromCentsNm(accC), accumulatedSource: 'current_balance_plus_pending' };
            }
        }
        return { accumulatedBalance: null, accumulatedSource: null };
    }

    /**
     * F2: netBalance/monthResult = resultado DO mês (receitas - despesas totais);
     * accumulatedBalance = saldo acumulado previsto (motor/saldo anterior), ou null
     * quando não há base — nunca disfarça resultado de saldo.
     * Compromisso (installments/fixed/cardsBillTotal/commitmentPct) só com pendências;
     * fatura pelo pendente. Totais *All preservam o total cheio p/ conferência.
     * options: { activeBankIds|banks (F3), excludedBankIds, projection,
     *   startingBalance|priorAccumulatedBalance, currentBalance+currentMonthTxs|currentMonthPendingNet }
     */
    function computeNextMonthPreview(nextMonthTxs = [], nextMonthKey = '', nextMonthLabel = '', options = {}) {
        const opts = (options && typeof options === 'object') ? options : {};
        let scopeIds = null;
        if (opts.activeBankIds != null) {
            scopeIds = new Set((opts.activeBankIds instanceof Set ? Array.from(opts.activeBankIds) : opts.activeBankIds).map(String));
        } else if (Array.isArray(opts.banks) && opts.banks.length > 0) {
            const core = (typeof window !== 'undefined' && (window.FinanCore || window.FinanceCore)) || null;
            scopeIds = core && typeof core.resolveIncludedBankIds === 'function'
                ? core.resolveIncludedBankIds(opts.banks, opts)
                : new Set(opts.banks.filter(b => b && b.includeInTotal !== false).map(b => String(b.id)));
        }
        const excludedIds = new Set((Array.isArray(opts.excludedBankIds) ? opts.excludedBankIds : []).map(String));
        const list = (Array.isArray(nextMonthTxs) ? nextMonthTxs : []).filter(isOperationalPreviewEntry);
        let totalIncomeC = 0, receivedIncomeC = 0, totalExpenseC = 0, paidExpenseC = 0;
        let pendingIncomeC = 0, pendingExpenseC = 0;
        let installmentsCount = 0, installmentsPendingC = 0, installmentsAllC = 0;
        let fixedCount = 0, fixedPendingC = 0, fixedAllC = 0;
        let cardsPendingC = 0, cardsAllC = 0, cardsPaidC = 0;
        const seenFitids = new Set();
        let counted = 0;

        for (let i = 0; i < list.length; i += 1) {
            const t = list[i];
            const fit = String(t.fitid || '').trim();
            if (fit) {
                if (seenFitids.has(fit)) continue;
                seenFitids.add(fit);
            }
            const isBill = Boolean(t.isConsolidatedBill || fit.startsWith('pluggy_bill_'));
            const bankStr = String(t.bankId || t.bank_id || 'bank_geral');
            if (excludedIds.has(bankStr) || excludedIds.has(String(t.cardId || t.card_id || ''))) continue;
            // F3: fatura conta (obrigação de caixa); resto só contas incluídas.
            if (scopeIds && !isBill && !scopeIds.has(bankStr)) continue;
            counted += 1;

            if (t.type === 'income') {
                const amtC = toCentsNm(t.amount);
                totalIncomeC += amtC;
                if (t.paid) receivedIncomeC += amtC; else pendingIncomeC += amtC;
                continue;
            }
            let totC, paidC, pendC;
            if (isBill) {
                const bill = billAmountsNm(t);
                totC = toCentsNm(bill.total); paidC = toCentsNm(bill.paid); pendC = toCentsNm(bill.pending);
                cardsAllC += totC; cardsPaidC += paidC; cardsPendingC += pendC;
            } else {
                totC = toCentsNm(t.amount);
                paidC = t.paid ? totC : 0;
                pendC = t.paid ? 0 : totC;
                const instStr = String(t.inst || '').trim();
                const isInstallment = /^\d+\/\d+$/.test(instStr) || t.entry_kind === 'INSTALLMENT';
                const isFixed = Boolean(t.isFixed || t.entry_kind === 'FIXED' || /^fixa$/i.test(instStr));
                if (isInstallment) {
                    installmentsAllC += totC;
                    if (!t.paid) { installmentsCount += 1; installmentsPendingC += pendC; }
                } else if (isFixed) {
                    fixedAllC += totC;
                    if (!t.paid) { fixedCount += 1; fixedPendingC += pendC; }
                }
            }
            totalExpenseC += totC;
            paidExpenseC += paidC;
            pendingExpenseC += pendC;
        }

        const monthResultC = totalIncomeC - totalExpenseC;
        const commitmentPct = totalIncomeC > 0
            ? Math.round((pendingExpenseC / totalIncomeC) * 100)
            : (pendingExpenseC > 0 ? 100 : 0);

        const preview = {
            monthKey: String(nextMonthKey || ''),
            monthLabel: String(nextMonthLabel || formatMonthLabelFallback(nextMonthKey)),
            totalIncome: fromCentsNm(totalIncomeC),
            receivedIncome: fromCentsNm(receivedIncomeC),
            pendingIncome: fromCentsNm(pendingIncomeC),
            totalExpense: fromCentsNm(totalExpenseC),
            paidExpense: fromCentsNm(paidExpenseC),
            pendingExpense: fromCentsNm(pendingExpenseC),
            committedExpense: fromCentsNm(pendingExpenseC),
            monthResult: fromCentsNm(monthResultC),
            netBalance: fromCentsNm(monthResultC),
            commitmentPct,
            installmentsCount,
            installmentsTotal: fromCentsNm(installmentsPendingC),
            installmentsTotalAll: fromCentsNm(installmentsAllC),
            fixedCount,
            fixedTotal: fromCentsNm(fixedPendingC),
            fixedTotalAll: fromCentsNm(fixedAllC),
            cardsBillTotal: fromCentsNm(cardsPendingC),
            cardsBillTotalAll: fromCentsNm(cardsAllC),
            cardsBillPaid: fromCentsNm(cardsPaidC),
            txCount: counted,
            accumulatedBalance: null,
            accumulatedSource: null,
            alertLevel: 'ok'
        };
        const acc = resolveAccumulatedNm(preview, preview.monthKey, opts);
        preview.accumulatedBalance = acc.accumulatedBalance;
        preview.accumulatedSource = acc.accumulatedSource;
        if ((preview.accumulatedBalance !== null && preview.accumulatedBalance < 0) ||
            (preview.accumulatedBalance === null && preview.monthResult < 0)) {
            preview.alertLevel = 'danger';
        } else if (commitmentPct >= 80 || preview.monthResult < 0) {
            preview.alertLevel = 'warning';
        }
        return preview;
    }

    function renderNextMonthPreviewCard(explicitCurrentMonthKey, options = {}) {
        if (typeof document === 'undefined' || typeof window === 'undefined') return;
        const container = document.getElementById('dashboard-next-month-card');
        if (!container) return;

        const monthsList = Array.isArray(window.MONTHS) ? window.MONTHS : [];
        const curIdx = Number(window.currentMonthIndex || 0);
        const curMonthKey = explicitCurrentMonthKey || monthsList[curIdx]?.key || '2026-12';
        const nextMonthKey = shiftMonthKeySafe(curMonthKey, 1);
        if (!nextMonthKey) {
            container.classList.add('hidden');
            return;
        }
        container.classList.remove('hidden');

        const nextIdx = monthsList.findIndex(m => m && m.key === nextMonthKey);
        const nextLabel = (nextIdx >= 0 && monthsList[nextIdx]?.label)
            ? monthsList[nextIdx].label
            : formatMonthLabelFallback(nextMonthKey);

        const fetchMonthTxs = (mk) => {
            try {
                if (typeof window.getHomeVisibleTransactions === 'function') {
                    return window.getHomeVisibleTransactions(mk) || [];
                }
            } catch (_) { /* segue sem lançamentos */ }
            return [];
        };
        const nextTxs = Array.isArray(options.nextMonthTxs) ? options.nextMonthTxs : fetchMonthTxs(nextMonthKey);
        const currentTxs = Array.isArray(options.currentMonthTxs) ? options.currentMonthTxs : fetchMonthTxs(curMonthKey);
        const banks = Array.isArray(options.banks) ? options.banks
            : (typeof window.getEffectiveBanks === 'function' ? window.getEffectiveBanks() : undefined);
        const currentBalance = (options.currentBalance != null && Number.isFinite(Number(options.currentBalance)))
            ? Number(options.currentBalance)
            : (Number.isFinite(window.__lastCurrentRealBalance) ? window.__lastCurrentRealBalance : undefined);

        // F2/N4: acumulado pelo motor único quando há saldo atual + lançamentos.
        let projection = options.projection || null;
        const core = window.FinanCore || window.FinanceCore;
        if (!projection && core && typeof core.computeMonthlyProjection === 'function' &&
            currentBalance !== undefined && (currentTxs.length > 0 || nextTxs.length > 0)) {
            projection = core.computeMonthlyProjection({
                initialBalance: currentBalance,
                startMonth: curMonthKey,
                months: 2,
                basis: 'pending_cash',
                transactions: currentTxs.concat(nextTxs),
                events: options.events || window.scheduledEvents || window.__scheduledEvents || [],
                banks
            });
        }
        const preview = computeNextMonthPreview(nextTxs, nextMonthKey, nextLabel, Object.assign({}, options, {
            banks,
            projection,
            currentBalance,
            currentMonthTxs: currentTxs,
            currentMonthKey: curMonthKey
        }));

        let badgeClass = 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
        let badgeText = `✓ ${preview.monthLabel} sob controle`;
        let barColor = 'from-emerald-500 to-emerald-400';

        if (preview.alertLevel === 'danger') {
            badgeClass = 'bg-rose-500/20 text-rose-300 border-rose-500/40';
            badgeText = preview.accumulatedBalance !== null && preview.accumulatedBalance < 0
                ? `⚠️ Alerta: saldo acumulado previsto de ${formatBRLSafe(preview.accumulatedBalance)}`
                : `⚠️ Alerta: déficit previsto de ${formatBRLSafe(Math.abs(preview.monthResult))}`;
            barColor = 'from-[#D31D38] to-[#FF2E4D]';
        } else if (preview.alertLevel === 'warning') {
            badgeClass = 'bg-amber-500/20 text-amber-300 border-amber-500/40';
            badgeText = `⚠️ Atenção: ${preview.commitmentPct}% da renda já comprometida`;
            barColor = 'from-amber-500 to-orange-400';
        } else if (preview.txCount === 0) {
            badgeClass = 'bg-slate-800 text-slate-300 border-white/10';
            badgeText = `Sem lançamentos previstos em ${preview.monthLabel}`;
        }

        const detailParts = [];
        if (preview.installmentsCount > 0) detailParts.push(`${preview.installmentsCount} parc. (${formatBRLSafe(preview.installmentsTotal)})`);
        if (preview.fixedCount > 0) detailParts.push(`${preview.fixedCount} fixa(s) (${formatBRLSafe(preview.fixedTotal)})`);
        if (preview.cardsBillTotal > 0) detailParts.push(`Cartões ${formatBRLSafe(preview.cardsBillTotal)}`);
        const expenseSub = detailParts.length > 0 ? detailParts.join(' • ') : 'Parcelas, fixas e faturas futuras';

        const barWidth = Math.min(100, Math.max(0, preview.commitmentPct));
        const jumpBtn = nextIdx >= 0
            ? `<button type="button" onclick="changeMonth(1)" class="min-h-[34px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-extrabold text-white border border-white/10 transition flex-shrink-0">Ver ${escapeSafe(preview.monthLabel)} →</button>`
            : '';

        container.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div class="flex items-center gap-2 flex-wrap min-w-0">
                    <span class="w-2.5 h-2.5 rounded-full ${preview.alertLevel === 'danger' ? 'bg-rose-500 shadow-[0_0_8px_#FF2E4D]' : (preview.alertLevel === 'warning' ? 'bg-amber-400 shadow-[0_0_8px_#fbbf24]' : 'bg-emerald-400 shadow-[0_0_8px_#34d399]')}"></span>
                    <h3 class="text-xs font-black uppercase tracking-wider text-slate-200">Prévia do Próximo Mês (${escapeSafe(preview.monthLabel)})</h3>
                    <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${badgeClass}">${escapeSafe(badgeText)}</span>
                </div>
                ${jumpBtn}
            </div>
            <div class="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
                <div class="p-3 rounded-xl bg-slate-900/70 border border-white/5">
                    <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Receitas Previstas</span>
                    <strong class="text-sm font-black text-emerald-400 tabular-nums whitespace-nowrap mt-0.5 block">${formatBRLSafe(preview.totalIncome)}</strong>
                </div>
                <div class="p-3 rounded-xl bg-slate-900/70 border border-white/5 min-w-0">
                    <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Já Comprometido (pendente)</span>
                    <strong class="text-sm font-black text-[#FF5C77] tabular-nums whitespace-nowrap mt-0.5 block">${formatBRLSafe(preview.pendingExpense)}</strong>
                    <span class="text-[10px] text-slate-400 block leading-tight break-words mt-0.5">${escapeSafe(expenseSub)}</span>
                </div>
                <div class="p-3 rounded-xl bg-slate-900/70 border border-white/5 min-w-0">
                    <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Resultado previsto do mês</span>
                    <strong class="text-sm font-black ${preview.monthResult >= 0 ? 'text-emerald-400' : 'text-rose-400'} tabular-nums whitespace-nowrap mt-0.5 block">${formatBRLSafe(preview.monthResult)}</strong>
                    <span class="text-[10px] text-slate-400 block leading-tight mt-0.5">Receitas − despesas do mês, sem saldo anterior</span>
                </div>
                <div class="p-3 rounded-xl bg-slate-900/70 border border-white/5 min-w-0">
                    <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Saldo acumulado previsto</span>
                    <strong class="text-sm font-black ${preview.accumulatedBalance === null ? 'text-slate-400' : (preview.accumulatedBalance >= 0 ? 'text-emerald-400' : 'text-rose-400')} tabular-nums whitespace-nowrap mt-0.5 block">${preview.accumulatedBalance === null ? '—' : formatBRLSafe(preview.accumulatedBalance)}</strong>
                    <span class="text-[10px] text-slate-400 block leading-tight mt-0.5">${preview.accumulatedBalance === null ? 'Sem saldo atual p/ acumular' : 'Saldo atual + pendências até o fim do mês'}</span>
                </div>
                <div class="p-3 rounded-xl bg-slate-900/70 border border-white/5 flex flex-col justify-between min-w-0">
                    <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-2 min-w-0">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Comprometimento</span>
                        <strong class="text-sm sm:text-xs font-black text-white tabular-nums">${preview.commitmentPct}%</strong>
                    </div>
                    <div class="w-full h-2 rounded-full bg-slate-800 overflow-hidden mt-2">
                        <div class="h-full rounded-full bg-gradient-to-r ${barColor} transition-all duration-300" style="width: ${barWidth}%"></div>
                    </div>
                </div>
            </div>
        `;
        if (window.FinanDashboardLayout?.ensureDragHandles) {
            window.FinanDashboardLayout.ensureDragHandles();
        }
        return preview;
    }

    function initNextMonthPreviewHook() {
        if (typeof window === 'undefined') return;
        const origOverview = window.renderHomeCashflowOverview;
        if (typeof origOverview === 'function' && !origOverview.__nextMonthPreviewWrapped) {
            const wrapped = function (txs, monthKey) {
                const res = origOverview.apply(this, arguments);
                renderNextMonthPreviewCard(monthKey);
                return res;
            };
            wrapped.__nextMonthPreviewWrapped = true;
            window.renderHomeCashflowOverview = wrapped;
        }
        renderNextMonthPreviewCard();
    }

    if (typeof window !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => setTimeout(initNextMonthPreviewHook, 190));
        } else {
            setTimeout(initNextMonthPreviewHook, 190);
        }
    }

    return {
        computeNextMonthPreview,
        renderNextMonthPreviewCard
    };
}));

