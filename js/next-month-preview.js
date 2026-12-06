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
        return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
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

    function computeNextMonthPreview(nextMonthTxs = [], nextMonthKey = '', nextMonthLabel = '') {
        const list = (Array.isArray(nextMonthTxs) ? nextMonthTxs : []).filter(isOperationalPreviewEntry);
        let totalIncome = 0;
        let totalExpense = 0;
        let installmentsCount = 0;
        let installmentsTotal = 0;
        let fixedCount = 0;
        let fixedTotal = 0;
        let cardsBillTotal = 0;

        for (let i = 0; i < list.length; i += 1) {
            const t = list[i];
            const amt = t.isConsolidatedBill
                ? Number(t.total_amount ?? t.invoiceTotal ?? t.amount ?? 0)
                : Number(t.amount || 0);
            const cleanAmt = round2(Math.max(0, amt));

            if (t.type === 'income') {
                totalIncome = round2(totalIncome + cleanAmt);
                continue;
            }

            totalExpense = round2(totalExpense + cleanAmt);

            if (t.isConsolidatedBill || String(t.fitid || '').startsWith('pluggy_bill_')) {
                cardsBillTotal = round2(cardsBillTotal + cleanAmt);
            } else {
                const instStr = String(t.inst || '').trim();
                const isInstallment = /^\d+\/\d+$/.test(instStr) || t.entry_kind === 'INSTALLMENT';
                const isFixed = Boolean(t.isFixed || t.entry_kind === 'FIXED' || /^fixa$/i.test(instStr));
                if (isInstallment) {
                    installmentsCount += 1;
                    installmentsTotal = round2(installmentsTotal + cleanAmt);
                } else if (isFixed) {
                    fixedCount += 1;
                    fixedTotal = round2(fixedTotal + cleanAmt);
                }
            }
        }

        const netBalance = round2(totalIncome - totalExpense);
        const commitmentPct = totalIncome > 0
            ? Math.round((totalExpense / totalIncome) * 100)
            : (totalExpense > 0 ? 100 : 0);

        let alertLevel = 'ok';
        if (netBalance < 0) alertLevel = 'danger';
        else if (commitmentPct >= 80) alertLevel = 'warning';

        return {
            monthKey: String(nextMonthKey || ''),
            monthLabel: String(nextMonthLabel || formatMonthLabelFallback(nextMonthKey)),
            totalIncome,
            totalExpense,
            netBalance,
            commitmentPct,
            installmentsCount,
            installmentsTotal,
            fixedCount,
            fixedTotal,
            cardsBillTotal,
            txCount: list.length,
            alertLevel
        };
    }

    function renderNextMonthPreviewCard(explicitCurrentMonthKey) {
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

        let nextTxs = [];
        try {
            if (typeof window.getHomeVisibleTransactions === 'function') {
                nextTxs = window.getHomeVisibleTransactions(nextMonthKey) || [];
            }
        } catch (_) {
            nextTxs = [];
        }

        const preview = computeNextMonthPreview(nextTxs, nextMonthKey, nextLabel);

        let badgeClass = 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
        let badgeText = `✓ ${preview.monthLabel} sob controle`;
        let barColor = 'from-emerald-500 to-emerald-400';

        if (preview.alertLevel === 'danger') {
            badgeClass = 'bg-rose-500/20 text-rose-300 border-rose-500/40';
            badgeText = `⚠️ Alerta: déficit previsto de ${formatBRLSafe(Math.abs(preview.netBalance))}`;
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
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div class="p-3 rounded-xl bg-slate-900/70 border border-white/5">
                    <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Receitas Previstas</span>
                    <strong class="text-sm font-black text-emerald-400 tabular-nums whitespace-nowrap mt-0.5 block">${formatBRLSafe(preview.totalIncome)}</strong>
                </div>
                <div class="p-3 rounded-xl bg-slate-900/70 border border-white/5 min-w-0">
                    <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Já Comprometido</span>
                    <strong class="text-sm font-black text-[#FF5C77] tabular-nums whitespace-nowrap mt-0.5 block">${formatBRLSafe(preview.totalExpense)}</strong>
                    <span class="text-[10px] text-slate-400 block leading-tight break-words mt-0.5">${escapeSafe(expenseSub)}</span>
                </div>
                <div class="p-3 rounded-xl bg-slate-900/70 border border-white/5 min-w-0">
                    <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Saldo Previsto</span>
                    <strong class="text-sm font-black ${preview.netBalance >= 0 ? 'text-emerald-400' : 'text-rose-400'} tabular-nums whitespace-nowrap mt-0.5 block">${formatBRLSafe(preview.netBalance)}</strong>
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

