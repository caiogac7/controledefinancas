/**
 * cashflow-overview.js
 * Módulo visual de Fluxo de Caixa Comparativo, Gráfico de Rosca (Chart.js)
 * e Lista Detalhada por Categoria com Progressive Disclosure (Accordion).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FinanCashflowOverview = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';
    const win = typeof window !== 'undefined' ? window : {};

    let cashflowViewMode = 'expense';
    let expandCardsInCategoryChart = false;
    let cashflowDonutChart = null;
    let lastRenderedMonthTxs = [];
    let lastRenderedMonthKey = '';
    let chartRetryCount = 0;

    const CATEGORY_PALETTE = [
        { hex: '#FF2E4D', bg: 'rgba(255, 46, 77, 0.16)', text: 'text-rose-400' },
        { hex: '#F59E0B', bg: 'rgba(245, 158, 11, 0.16)', text: 'text-amber-400' },
        { hex: '#10B981', bg: 'rgba(16, 185, 129, 0.16)', text: 'text-emerald-400' },
        { hex: '#3B82F6', bg: 'rgba(59, 130, 246, 0.16)', text: 'text-blue-400' },
        { hex: '#8B5CF6', bg: 'rgba(139, 92, 246, 0.16)', text: 'text-violet-400' },
        { hex: '#06B6D4', bg: 'rgba(6, 182, 212, 0.16)', text: 'text-cyan-400' },
        { hex: '#EC4899', bg: 'rgba(236, 72, 153, 0.16)', text: 'text-pink-400' },
        { hex: '#6366F1', bg: 'rgba(99, 102, 241, 0.16)', text: 'text-indigo-400' },
        { hex: '#F97316', bg: 'rgba(249, 115, 22, 0.16)', text: 'text-orange-400' },
        { hex: '#14B8A6', bg: 'rgba(20, 184, 166, 0.16)', text: 'text-teal-400' }
    ];

    function safeEscapeHtml(str) {
        if (typeof win.escapeHtml === 'function') return win.escapeHtml(str);
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function safeFormatBRL(val) {
        if (typeof win.formatBRL === 'function') return win.formatBRL(val);
        return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    function isOperationalCashflowEntry(t) {
        if (!t) return false;
        if (typeof win.isBalanceControlEntry === 'function' && win.isBalanceControlEntry(t)) return false;
        if (t.isInitialBalance || t.isBalanceAdjustment) return false;
        const cat = String(t.cat || t.category || '').trim();
        if (cat === 'Saldo Inicial' || cat === 'Ajuste de Saldo') return false;
        return true;
    }

    function computeTxOperationalAmount(t) {
        if (!t) return 0;
        if (t.isConsolidatedBill && t._analysisSource !== 'consolidated_bill_no_detail' && t._analysisSource !== 'consolidated_bill') {
            return round2Cf(t.total_amount ?? t.invoiceTotal ?? t.amount ?? 0);
        }
        return round2Cf(t.amount);
    }

    function normalizeCatDisplay(rawCat) {
        const clean = String(rawCat || 'Outros').trim();
        const core = win.FinanCore || win.FinanceCore;
        if (core && typeof core.normalizeCategoryLabel === 'function') {
            return core.normalizeCategoryLabel(clean);
        }
        return clean || 'Outros';
    }

    function extractCategoryIcon(label) {
        if (typeof win.getCategoryEmoji === 'function') {
            return win.getCategoryEmoji(label);
        }
        const match = String(label || '').match(/^\p{Emoji_Presentation}/u);
        return match ? match[0] : '🏷️';
    }

    function updateComparisonSummaryCard(monthTxs, currentMonthKey, options = {}) {
        const stmts = Array.isArray(options.bankStatements) ? options.bankStatements
            : (Array.isArray(win.bankStatements) ? win.bankStatements : []);
        const analysis = buildCashflowAnalysisItems(monthTxs, stmts, currentMonthKey,
            Object.assign({}, options, { expandCards: false }));
        const curIncome = analysis.totalIncome;
        const curExpense = analysis.totalExpense;
        const curBalance = round2Cf(curIncome - curExpense);

        const elInc = document.getElementById('cf-sum-income');
        const elExp = document.getElementById('cf-sum-expense');
        const elBal = document.getElementById('cf-sum-balance');
        const barInc = document.getElementById('cf-bar-income');
        const barExp = document.getElementById('cf-bar-expense');
        const pctIncEl = document.getElementById('cf-pct-income');
        const pctExpEl = document.getElementById('cf-pct-expense');
        const balNoteEl = document.getElementById('cf-balance-note');
        const trendBadge = document.getElementById('cf-trend-badge');

        if (elInc) elInc.textContent = safeFormatBRL(curIncome);
        if (elExp) elExp.textContent = safeFormatBRL(curExpense);
        if (elBal) {
            elBal.textContent = safeFormatBRL(curBalance);
            elBal.className = `text-base sm:text-lg font-black tabular-nums whitespace-nowrap ${curBalance >= 0 ? 'text-emerald-400' : 'text-rose-400'}`;
        }

        const maxVal = Math.max(curIncome, curExpense, 1);
        const incPct = curIncome > 0 ? Math.max(6, Math.round((curIncome / maxVal) * 100)) : 2;
        const expPct = curExpense > 0 ? Math.max(6, Math.round((curExpense / maxVal) * 100)) : 2;
        if (barInc) barInc.style.width = `${incPct}%`;
        if (barExp) barExp.style.width = `${expPct}%`;

        const committedPct = curIncome > 0
            ? Math.round((curExpense / curIncome) * 100)
            : (curExpense > 0 ? 100 : 0);
        if (pctIncEl) {
            pctIncEl.textContent = curIncome > 0 ? '100% da base' : 'Sem receitas';
        }
        if (pctExpEl) {
            pctExpEl.textContent = curIncome > 0 ? `${committedPct}% da receita` : (curExpense > 0 ? 'Sem receita base' : '0%');
        }
        if (balNoteEl) {
            balNoteEl.textContent = curBalance >= 0
                ? `Sobra de ${safeFormatBRL(curBalance)} no mês (sem saldo anterior)`
                : `Déficit de ${safeFormatBRL(Math.abs(curBalance))} no mês (sem saldo anterior)`;
        }

        if (trendBadge) {
            const coreShift = (win.FinanCore || win.FinanceCore)?.shiftMonthKey;
            const prevKey = currentMonthKey
                ? ((typeof win.shiftMonthKey === 'function' && win.shiftMonthKey(currentMonthKey, -1)) ||
                   (typeof coreShift === 'function' && coreShift(currentMonthKey, -1)) || '')
                : '';
            let prevTxs = [];
            if (prevKey) {
                if (typeof win.getHomeVisibleTransactions === 'function') {
                    prevTxs = win.getHomeVisibleTransactions(prevKey);
                } else if (typeof win.getIndexedMonthTransactions === 'function') {
                    prevTxs = win.getIndexedMonthTransactions(prevKey);
                }
            }
            const prevAnalysis = buildCashflowAnalysisItems(prevTxs, stmts, prevKey,
                Object.assign({}, options, { expandCards: false }));
            const prevExp = prevAnalysis.totalExpense;
            const prevInc = prevAnalysis.totalIncome;

            if (prevExp > 0.01 && curExpense > 0) {
                const expDeltaPct = Math.round(((curExpense - prevExp) / prevExp) * 100);
                if (expDeltaPct > 0) {
                    trendBadge.textContent = `Despesas +${expDeltaPct}% vs mês anterior`;
                    trendBadge.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-rose-500/15 text-rose-300 border border-rose-500/25';
                } else if (expDeltaPct < 0) {
                    trendBadge.textContent = `Economia de ${Math.abs(expDeltaPct)}% vs mês anterior`;
                    trendBadge.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-emerald-500/15 text-emerald-300 border border-emerald-500/25';
                } else {
                    trendBadge.textContent = 'Despesas estáveis vs mês anterior';
                    trendBadge.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-slate-800 text-slate-300 border border-white/10';
                }
            } else if (prevInc > 0.01 && curBalance > (prevInc - prevExp)) {
                trendBadge.textContent = 'Saldo melhor que o mês anterior';
                trendBadge.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-emerald-500/15 text-emerald-300 border border-emerald-500/25';
            } else {
                trendBadge.textContent = 'Fluxo mensal consolidado';
                trendBadge.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-slate-800 text-slate-300 border border-white/10';
            }
        }
    }

    function updateModeButtonsUI() {
        const btnExp = document.getElementById('cf-mode-expense');
        const btnInc = document.getElementById('cf-mode-income');
        const titleEl = document.getElementById('cf-cat-title');
        const centerLabelEl = document.getElementById('cf-donut-center-label');

        const isExp = cashflowViewMode !== 'income';
        if (btnExp) {
            btnExp.className = isExp
                ? 'min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-extrabold bg-[#D31D38] text-white shadow-sm transition'
                : 'min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white transition';
        }
        if (btnInc) {
            btnInc.className = !isExp
                ? 'min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-extrabold bg-emerald-700 text-white shadow-sm transition'
                : 'min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white transition';
        }
        if (titleEl) {
            titleEl.textContent = isExp ? 'Despesas por categoria' : 'Receitas por categoria';
        }
        if (centerLabelEl) {
            centerLabelEl.textContent = isExp ? 'TOTAL GASTO' : 'TOTAL RECEBIDO';
        }

        const expandBtn = document.getElementById('cf-toggle-expand-cards');
        const subEl = document.getElementById('cf-cat-subtitle');
        if (expandBtn) {
            expandBtn.style.display = isExp ? '' : 'none';
            expandBtn.setAttribute('aria-pressed', expandCardsInCategoryChart ? 'true' : 'false');
            expandBtn.className = expandCardsInCategoryChart
                ? 'min-h-[38px] px-2.5 py-1.5 rounded-xl border border-rose-500/50 bg-rose-500/20 text-[11px] font-extrabold text-rose-200 transition'
                : 'min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-100 dark:bg-slate-800/90 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:border-[#FF2E4D]/50 transition';
        }
        if (subEl) {
            subEl.textContent = (isExp && expandCardsInCategoryChart)
                ? 'Faturas abertas pelas compras reais do cartão (apenas análise)'
                : 'Visão detalhada do seu fluxo de caixa';
        }
    }

    function renderDonutChart(groups, totalAmount) {
        const canvas = document.getElementById('home-cashflow-donut-canvas');
        const centerValEl = document.getElementById('cf-donut-center-value');
        if (centerValEl) centerValEl.textContent = safeFormatBRL(totalAmount);
        if (!canvas) return;

        if (typeof win.Chart !== 'function') {
            if (chartRetryCount < 10) {
                chartRetryCount += 1;
                setTimeout(() => {
                    renderHomeCashflowOverview(lastRenderedMonthTxs, lastRenderedMonthKey);
                }, 200);
            }
            return;
        }
        chartRetryCount = 0;

        const positiveGroups = groups.filter(g => g.total > 0);
        const hasData = positiveGroups.length > 0 && totalAmount > 0;
        const labels = hasData ? positiveGroups.map(g => g.label) : ['Sem movimentações'];
        const data = hasData ? positiveGroups.map(g => g.total) : [1];
        const colors = hasData ? positiveGroups.map(g => g.color.hex) : ['rgba(148, 163, 184, 0.25)'];

        if (cashflowDonutChart) {
            try {
                cashflowDonutChart.destroy();
            } catch (_) {}
            cashflowDonutChart = null;
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        cashflowDonutChart = new win.Chart(ctx, {
            type: 'doughnut',
            data: {
                labels,
                datasets: [{
                    data,
                    backgroundColor: colors,
                    borderWidth: 2,
                    borderColor: '#0f121a',
                    hoverOffset: 6
                }]
            },
            options: {
                cutout: '72%',
                responsive: true,
                maintainAspectRatio: false,
                animation: { duration: 350 },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        enabled: hasData,
                        callbacks: {
                            label(context) {
                                const val = Number(context.parsed || 0);
                                const pct = totalAmount > 0 ? ((val / totalAmount) * 100).toFixed(1).replace('.', ',') : '0,0';
                                return ` ${context.label}: ${safeFormatBRL(val)} (${pct}%)`;
                            }
                        }
                    }
                }
            }
        });
    }

    function renderCategoryAccordion(groups, totalAmount) {
        const listEl = document.getElementById('cf-category-accordion-list');
        if (!listEl) return;

        if (groups.length === 0) {
            const emptyLabel = cashflowViewMode === 'income' ? 'receitas lançadas' : 'despesas lançadas';
            listEl.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Sem ${emptyLabel} neste mês.</p>`;
            return;
        }

        listEl.innerHTML = groups.map((g, idx) => {
            const pctNum = totalAmount > 0 ? (g.total / totalAmount) * 100 : 0;
            const pctLabel = pctNum.toFixed(1).replace('.', ',') + '%';
            const barWidth = Math.max(3, Math.min(100, pctNum)).toFixed(1);

            const itemsHtml = g.items.map(tx => {
                const desc = safeEscapeHtml(typeof win.getBaseDescription === 'function' ? win.getBaseDescription(tx.desc) : (tx.desc || 'Lançamento'));
                const dayStr = `Dia ${String(Number(tx.day) || 1).padStart(2, '0')}`;
                const amt = computeTxOperationalAmount(tx);
                return `
                    <div class="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-900/70 text-[11px]">
                        <div class="min-w-0 flex-1">
                            <p class="font-bold text-slate-700 dark:text-slate-200 truncate">${desc}</p>
                            <span class="text-[10px] text-slate-400">${dayStr}${tx._analysisSource === 'card_refund' ? ' • Estorno' : tx._analysisSource === 'card_purchase' ? ' • Compra cartão' : tx._analysisSource === 'consolidated_bill_no_detail' ? ' • Fatura sem detalhe' : (tx.paid ? ' • ✓ Pago' : ' • ⏳ Pendente')}</span>
                        </div>
                        <span class="font-extrabold tabular-nums whitespace-nowrap ${cashflowViewMode === 'income' ? 'text-emerald-400' : 'text-rose-400'}">
                            ${safeFormatBRL(amt)}
                        </span>
                    </div>
                `;
            }).join('');

            return `
                <details class="group rounded-xl border border-slate-200/70 dark:border-white/5 bg-slate-50/60 dark:bg-slate-900/50 transition"
                    onmouseenter="highlightCashflowSlice(${idx})"
                    onmouseleave="highlightCashflowSlice(-1)">
                    <summary class="min-h-[44px] px-2.5 py-2 flex items-center gap-2.5 cursor-pointer list-none select-none">
                        <div class="w-8 h-8 rounded-xl flex items-center justify-center text-sm flex-shrink-0" style="background-color: ${g.color.bg};">
                            <span>${safeEscapeHtml(g.icon)}</span>
                        </div>
                        <div class="min-w-0 flex-1 space-y-1">
                            <div class="flex items-center justify-between gap-2">
                                <span class="text-xs font-extrabold text-slate-800 dark:text-slate-100 truncate">${safeEscapeHtml(g.label)}</span>
                                <span class="text-xs font-black tabular-nums whitespace-nowrap text-slate-800 dark:text-white">${safeFormatBRL(g.total)}</span>
                            </div>
                            <div class="flex items-center gap-2">
                                <div class="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                    <div class="h-full rounded-full transition-all duration-300" style="width: ${barWidth}%; background-color: ${g.color.hex};"></div>
                                </div>
                                <span class="text-[10px] font-bold tabular-nums text-slate-400 w-10 text-right">${pctLabel}</span>
                            </div>
                        </div>
                        <i data-lucide="chevron-down" class="w-4 h-4 text-slate-400 flex-shrink-0 transition-transform duration-200 group-open:rotate-180"></i>
                    </summary>
                    <div class="px-2.5 pb-2.5 pt-1 space-y-1.5 border-t border-slate-200/60 dark:border-white/5">
                        ${itemsHtml}
                    </div>
                </details>
            `;
        }).join('');

        if (win.lucide && typeof win.lucide.createIcons === 'function') {
            win.lucide.createIcons();
        }
    }

    function highlightCashflowSlice(index) {
        if (!cashflowDonutChart) return;
        try {
            if (index >= 0) {
                cashflowDonutChart.setActiveElements([{ datasetIndex: 0, index }]);
            } else {
                cashflowDonutChart.setActiveElements([]);
            }
            cashflowDonutChart.update('none');
        } catch (_) {}
    }

    function setCashflowOverviewMode(mode) {
        cashflowViewMode = mode === 'income' ? 'income' : 'expense';
        renderHomeCashflowOverview(lastRenderedMonthTxs, lastRenderedMonthKey);
    }

    function toggleCashflowExpandCards() {
        expandCardsInCategoryChart = !expandCardsInCategoryChart;
        renderHomeCashflowOverview(lastRenderedMonthTxs, lastRenderedMonthKey);
    }

    function setCashflowExpandCards(value) {
        expandCardsInCategoryChart = Boolean(value);
        renderHomeCashflowOverview(lastRenderedMonthTxs, lastRenderedMonthKey);
    }

    function isStatementCardBillNoise(s) {
        const d = String(s?.desc || s?.description || '').toLowerCase();
        return /pagamento\s*(de\s*)?fatura|pgto\s*fatura|pagamento\s*recebido|pag\s*efetuado|credit\s*card\s*payment|fatura\s*paga/.test(d);
    }

    const toCentsCf = (n) => {
        const v = Number(n || 0);
        if (!Number.isFinite(v)) return 0;
        const c = Math.round((Math.abs(v) + 1e-9) * 100);
        return v < 0 ? -c : c;
    };
    const fromCentsCf = (c) => (Math.round(Number(c || 0)) || 0) / 100;
    const round2Cf = (n) => fromCentsCf(toCentsCf(n));

    function isSyntheticCf(t) {
        return Boolean(t && (t.isSyntheticGapFill || t.is_synthetic_gap_fill ||
            String(t.id || '').startsWith('syn_') || String(t.fitid || '').startsWith('pluggy_syn_')));
    }
    function isBillCf(t) {
        return Boolean(t && (t.isConsolidatedBill || String(t.fitid || '').startsWith('pluggy_bill_') ||
            String(t.tx_group || t.txGroup || '') === 'CONSOLIDATED_BILL'));
    }
    // Aliases de identidade do cartão: bank_pluggy_abc / card_abc / card_bank_pluggy_abc -> abc
    function cardAliasesCf(t) {
        if (!t) return [];
        const raw = [t.bankId, t.bank_id, t.cardId, t.card_id, t.accountId, t.account_id];
        const out = new Set();
        raw.filter(Boolean).forEach(v => {
            let s = String(v);
            out.add(s);
            s = s.replace(/^card_/, '').replace(/^bank_pluggy_/, '').replace(/^bank_/, '');
            if (s && s !== 'geral') out.add(s);
            if (s.length > 8) out.add(s.slice(0, 8));
        });
        return Array.from(out);
    }
    function aliasesMatchCf(a, b) {
        const setB = new Set(b);
        return a.some(x => setB.has(x));
    }
    function statementMonthCf(s) {
        return String(s.cycleMonth || s.cycle_month ||
            String(s.billForecastDate || s.bill_forecast_date || '').slice(0, 7) ||
            s.month || '').slice(0, 7);
    }
    function parseFitidListCf(raw) {
        if (!raw) return [];
        const list = Array.isArray(raw) ? raw : String(raw).split(',');
        return list.map(x => String(x || '').trim()).filter(Boolean);
    }

    /**
     * N2: fonte única da análise. expandCards=true troca cada fatura consolidada
     * pelas compras reais DAQUELE cartão (estornos abatendo); cartão sem compras
     * detalhadas mantém a fatura (não some). Manuais vinculados a cartão ou
     * conciliados com compra incluída saem; conciliado com Pix/banco fica.
     * Sintéticas fora do total de realizados. Dedup por fitid/id.
     * Retorna também a conferência compras × fatura (diferença por cartão e total).
     */
    function buildCashflowAnalysisItems(monthTxs, bankStatements, monthKey, options = {}) {
        const expandCards = options.expandCards !== false;
        const mk = String(monthKey || '').slice(0, 7);
        const opTxs = (Array.isArray(monthTxs) ? monthTxs : []).filter(isOperationalCashflowEntry);
        const bills = opTxs.filter(isBillCf);
        const excluded = {
            duplicateStatements: 0, syntheticStatements: 0, syntheticTotal: 0,
            duplicateManuals: 0, syntheticManuals: 0, cardLinkedManuals: 0,
            reconciledManuals: 0, billPaymentManuals: 0, scopedOutManuals: 0
        };
        let syntheticC = 0;

        // --- Compras/estornos detalhados do extrato do cartão ---
        const purchases = [];
        const refunds = [];
        const seenStmtFitids = new Set();
        const seenStmtIds = new Set();
        (Array.isArray(bankStatements) ? bankStatements : []).forEach(s => {
            if (!s || isBillCf(s)) return;
            if (mk && statementMonthCf(s) !== mk) return;
            const txGroup = String(s.tx_group || s.txGroup || '');
            const isCredit = s.accountType === 'CREDIT' || s.account_type === 'CREDIT' ||
                Boolean(s.isCreditCardTx || s.is_credit_card_tx) ||
                txGroup === 'CARD_EXPENSE' || txGroup === 'CARD_REFUND';
            if (!isCredit) return;
            if (txGroup && txGroup !== 'CARD_EXPENSE' && txGroup !== 'CARD_REFUND') return;
            if (isStatementCardBillNoise(s)) return;
            const excludedIds = Array.isArray(options.excludedBankIds) ? options.excludedBankIds.map(String) : [];
            if (excludedIds.includes(String(s.bankId || s.bank_id || '')) ||
                excludedIds.includes(String(s.cardId || s.card_id || ''))) return;
            const fit = String(s.fitid || '').trim();
            const sid = s.id != null && String(s.id) !== '' ? String(s.id) : '';
            if ((fit && seenStmtFitids.has(fit)) || (sid && seenStmtIds.has(sid))) {
                excluded.duplicateStatements += 1;
                return;
            }
            if (fit) seenStmtFitids.add(fit);
            if (sid) seenStmtIds.add(sid);
            const isRefund = txGroup === 'CARD_REFUND' || s.type === 'income';
            if (isSyntheticCf(s)) {
                excluded.syntheticStatements += 1;
                if (!isRefund) syntheticC += Math.abs(toCentsCf(s.amount));
                return;
            }
            const item = Object.assign({}, s, {
                cat: s.pluggyCategory || s.cat || s.category || (isRefund ? 'Estornos de cartão' : 'Compras'),
                amount: isRefund ? -Math.abs(round2Cf(s.amount)) : Math.abs(round2Cf(s.amount)),
                paid: true,
                _analysisSource: isRefund ? 'card_refund' : 'card_purchase',
                _aliases: cardAliasesCf(s)
            });
            (isRefund ? refunds : purchases).push(item);
        });
        excluded.syntheticTotal = fromCentsCf(syntheticC);
        const detailItems = purchases.concat(refunds);
        const detailFitids = new Set(detailItems.map(s => String(s.fitid || '').trim()).filter(Boolean));
        const detailIds = new Set(detailItems.map(s => (s.id != null ? String(s.id) : '')).filter(Boolean));

        // --- Conferência por cartão ---
        const cards = [];
        const detailByBill = new Map();
        const unmatchedDetail = [];
        detailItems.forEach(item => {
            const bill = bills.find(b => aliasesMatchCf(item._aliases, cardAliasesCf(b)));
            if (bill) {
                if (!detailByBill.has(bill)) detailByBill.set(bill, []);
                detailByBill.get(bill).push(item);
            } else {
                unmatchedDetail.push(item);
            }
        });
        const sumC = (items) => items.reduce((acc, t) => acc + toCentsCf(t.amount), 0);
        bills.forEach(bill => {
            const detail = detailByBill.get(bill) || [];
            const purchasesC = sumC(detail.filter(t => t._analysisSource === 'card_purchase'));
            const refundsC = -sumC(detail.filter(t => t._analysisSource === 'card_refund'));
            const consolidatedC = Math.abs(toCentsCf(bill.total_amount ?? bill.invoiceTotal ?? bill.amount ?? 0));
            cards.push({
                bankId: String(bill.bankId || bill.bank_id || ''),
                cardId: String(bill.cardId || bill.card_id || ''),
                desc: String(bill.desc || 'Fatura'),
                consolidatedTotal: fromCentsCf(consolidatedC),
                purchasesTotal: fromCentsCf(purchasesC),
                refundsTotal: fromCentsCf(refundsC),
                detailedNetTotal: fromCentsCf(purchasesC - refundsC),
                difference: fromCentsCf((purchasesC - refundsC) - consolidatedC),
                hasDetail: detail.length > 0,
                keptConsolidated: !expandCards || detail.length === 0,
                status: detail.length === 0 ? 'no_detail'
                    : (Math.abs((purchasesC - refundsC) - consolidatedC) <= 1 ? 'matched' : 'divergent')
            });
        });
        if (unmatchedDetail.length > 0) {
            const purchasesC = sumC(unmatchedDetail.filter(t => t._analysisSource === 'card_purchase'));
            const refundsC = -sumC(unmatchedDetail.filter(t => t._analysisSource === 'card_refund'));
            cards.push({
                bankId: String(unmatchedDetail[0].bankId || unmatchedDetail[0].bank_id || ''),
                cardId: String(unmatchedDetail[0].cardId || unmatchedDetail[0].card_id || ''),
                desc: 'Cartão sem fatura consolidada no mês',
                consolidatedTotal: 0,
                purchasesTotal: fromCentsCf(purchasesC),
                refundsTotal: fromCentsCf(refundsC),
                detailedNetTotal: fromCentsCf(purchasesC - refundsC),
                difference: fromCentsCf(purchasesC - refundsC),
                hasDetail: true,
                keptConsolidated: false,
                status: 'no_consolidated'
            });
        }
        const reconciliation = {
            cards,
            consolidatedTotal: fromCentsCf(cards.reduce((a, c) => a + toCentsCf(c.consolidatedTotal), 0)),
            detailedNetTotal: fromCentsCf(cards.reduce((a, c) => a + toCentsCf(c.detailedNetTotal), 0)),
            // Diferença só onde há detalhe p/ conferir (sem detalhe não é divergência, é ausência).
            difference: fromCentsCf(cards.filter(c => c.hasDetail && c.status !== 'no_consolidated')
                .reduce((a, c) => a + toCentsCf(c.difference), 0)),
            cardsWithoutDetail: cards.filter(c => !c.hasDetail).length
        };

        // --- Manuais (não-fatura) ---
        const scopeIds = options.activeBankIds != null
            ? new Set((options.activeBankIds instanceof Set ? Array.from(options.activeBankIds) : options.activeBankIds).map(String))
            : null;
        const representedAliases = [];
        bills.forEach(b => representedAliases.push(...cardAliasesCf(b)));
        detailItems.forEach(s => representedAliases.push(...s._aliases));
        const expenseItems = [];
        const incomeItems = [];
        const seenManualFitids = new Set();
        const seenManualIds = new Set();
        opTxs.filter(t => !isBillCf(t)).forEach(t => {
            const fit = String(t.fitid || '').trim();
            const tid = t.id != null && String(t.id) !== '' ? `${t._ownerId || ''}|${String(t.id)}` : '';
            if ((fit && seenManualFitids.has(fit)) || (!fit && tid && seenManualIds.has(tid))) {
                excluded.duplicateManuals += 1;
                return;
            }
            if (fit) seenManualFitids.add(fit);
            if (tid) seenManualIds.add(tid);
            if (isSyntheticCf(t)) { excluded.syntheticManuals += 1; return; }
            if (scopeIds && !scopeIds.has(String(t.bankId || t.bank_id || 'bank_geral'))) {
                excluded.scopedOutManuals += 1;
                return;
            }
            const txGroup = String(t.tx_group || t.txGroup || '');
            if (txGroup === 'BILL_PAYMENT' || txGroup === 'CARD_REFUND') {
                excluded.billPaymentManuals += 1;
                return;
            }
            const reconciledFitids = parseFitidListCf(t.reconciledFitid || t.reconciled_fitid || t.reconciledFitids);
            const reconciledWithDetail = (fit && detailFitids.has(fit)) ||
                (tid && detailIds.has(tid)) ||
                reconciledFitids.some(f => detailFitids.has(f));
            if (reconciledWithDetail) { excluded.reconciledManuals += 1; return; }
            const isCardLinked = Boolean(t.isCreditCardTx || t.accountType === 'CREDIT' ||
                t.cardId || t.card_id || txGroup === 'CARD_EXPENSE');
            if (isCardLinked && t.type !== 'income') {
                const aliases = cardAliasesCf(t);
                const represented = representedAliases.length > 0 &&
                    (aliases.length === 0 || aliasesMatchCf(aliases, representedAliases));
                if (represented) { excluded.cardLinkedManuals += 1; return; }
            }
            if (isStatementCardBillNoise(t) && (bills.length > 0 || detailItems.length > 0)) {
                excluded.billPaymentManuals += 1;
                return;
            }
            const item = Object.assign({}, t, { amount: round2Cf(t.amount), _analysisSource: 'manual' });
            (t.type === 'income' ? incomeItems : expenseItems).push(item);
        });

        // --- Faturas / detalhe conforme o modo ---
        bills.forEach(bill => {
            const detail = detailByBill.get(bill) || [];
            if (expandCards && detail.length > 0) {
                detail.forEach(item => expenseItems.push(item));
            } else {
                expenseItems.push(Object.assign({}, bill, {
                    amount: Math.abs(round2Cf(bill.total_amount ?? bill.invoiceTotal ?? bill.amount ?? 0)),
                    _analysisSource: detail.length > 0 ? 'consolidated_bill' : 'consolidated_bill_no_detail'
                }));
            }
        });
        if (expandCards) unmatchedDetail.forEach(item => expenseItems.push(item));

        const clean = (items) => items.map(t => {
            const copy = Object.assign({}, t);
            delete copy._aliases;
            return copy;
        });
        const finalExpense = clean(expenseItems);
        const finalIncome = clean(incomeItems);
        return {
            expenseItems: finalExpense,
            incomeItems: finalIncome,
            totalExpense: fromCentsCf(sumC(finalExpense)),
            totalIncome: fromCentsCf(sumC(finalIncome)),
            reconciliation,
            excluded
        };
    }

    function renderHomeCashflowOverview(monthTxs, currentMonthKey, options = {}) {
        lastRenderedMonthTxs = Array.isArray(monthTxs) ? monthTxs : [];
        lastRenderedMonthKey = String(currentMonthKey || '');
        if (typeof document === 'undefined') return null;

        updateComparisonSummaryCard(lastRenderedMonthTxs, lastRenderedMonthKey, options);
        updateModeButtonsUI();

        const stmts = Array.isArray(options.bankStatements) ? options.bankStatements
            : (Array.isArray(win.bankStatements) ? win.bankStatements : []);
        const analysis = buildCashflowAnalysisItems(lastRenderedMonthTxs, stmts, lastRenderedMonthKey,
            Object.assign({}, options, { expandCards: expandCardsInCategoryChart }));
        win.__lastCashflowReconciliation = analysis.reconciliation;

        // Conferência compras x fatura visível no subtítulo (N2).
        if (expandCardsInCategoryChart && cashflowViewMode !== 'income') {
            const subEl = document.getElementById('cf-cat-subtitle');
            if (subEl) {
                const rec = analysis.reconciliation;
                let txt = `Compras detalhadas ${safeFormatBRL(rec.detailedNetTotal)} × faturas ${safeFormatBRL(rec.consolidatedTotal)} • diferença ${safeFormatBRL(rec.difference)}`;
                if (rec.cardsWithoutDetail > 0) txt += ` • ${rec.cardsWithoutDetail} cartão(ões) sem detalhe (fatura mantida)`;
                if (analysis.excluded.syntheticTotal > 0) txt += ` • sintéticas fora do total: ${safeFormatBRL(analysis.excluded.syntheticTotal)}`;
                subEl.textContent = txt;
            }
        }

        const opItems = cashflowViewMode === 'income' ? analysis.incomeItems : analysis.expenseItems;
        const groupedMap = new Map();
        let totalC = 0;
        for (let i = 0; i < opItems.length; i += 1) {
            const tx = opItems[i];
            const amtC = toCentsCf(computeTxOperationalAmount(tx));
            if (amtC === 0) continue;
            totalC += amtC;
            const label = normalizeCatDisplay(tx.pluggyCategory || tx.cat || tx.category);
            if (!groupedMap.has(label)) groupedMap.set(label, { label, totalC: 0, items: [] });
            const entry = groupedMap.get(label);
            entry.totalC += amtC;
            entry.items.push(tx);
        }
        const totalAmount = fromCentsCf(totalC);
        const groups = Array.from(groupedMap.values())
            .sort((a, b) => b.totalC - a.totalC)
            .map((g, idx) => ({
                label: g.label,
                total: fromCentsCf(g.totalC),
                icon: extractCategoryIcon(g.label),
                color: CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length],
                items: g.items.sort((a, b) => Math.abs(computeTxOperationalAmount(b)) - Math.abs(computeTxOperationalAmount(a)))
            }));

        renderDonutChart(groups, totalAmount);
        renderCategoryAccordion(groups, totalAmount);
        return analysis;
    }

    async function runRetroactiveCnpjCategorization() {
        const btn = document.getElementById('btn-recategorize-cnpj');
        const statusEl = document.getElementById('cnpj-recategorize-status');
        const origLabel = btn ? btn.textContent : 'Categorizar Histórico por CNPJ';

        const setStatus = (msg, isErr = false) => {
            if (statusEl) {
                statusEl.textContent = msg;
                statusEl.classList.remove('hidden', 'text-rose-300', 'text-emerald-300', 'text-slate-300');
                statusEl.classList.add(isErr ? 'text-rose-300' : 'text-emerald-300');
            }
            if (typeof win.showActionToast === 'function') {
                win.showActionToast(msg, isErr ? 'error' : 'success');
            }
        };

        try {
            const client = win.__supabaseClient || win.supabaseClient;
            const { data: sessData } = client?.auth?.getSession ? await client.auth.getSession() : { data: null };
            const token = sessData?.session?.access_token;
            if (!token) {
                setStatus('Faça login novamente para executar a categorização por CNPJ.', true);
                return;
            }

            if (btn) {
                btn.disabled = true;
                btn.textContent = 'Analisando CNPJs...';
            }
            if (statusEl) {
                statusEl.textContent = 'Consultando CNPJs salvos e CNAE na Receita/BrasilAPI...';
                statusEl.classList.remove('hidden', 'text-rose-300', 'text-emerald-300');
                statusEl.classList.add('text-slate-300');
            }

            const resp = await fetch('/api/recategorize-cnpj', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                }
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok || !data?.ok) {
                throw new Error(data?.error || 'Falha ao categorizar histórico por CNPJ.');
            }

            let msg = `Concluído: ${data.scanned || 0} extrato(s) analisado(s), ${data.cnpjsFound || 0} CNPJ(s) encontrado(s) e ${data.updatedCount || 0} atualizado(s).`;
            if (Number(data.remainingUnresolved || 0) > 0) {
                msg += ` Ainda restam ${data.remainingUnresolved} CNPJ(s) inédito(s) — clique novamente para continuar o próximo lote.`;
            } else if (Number(data.unresolvableCnpjs || 0) > 0) {
                msg += ` ${data.unresolvableCnpjs} CNPJ(s) sem categoria definida (intermediário ou CNAE genérico) — concluído, não precisa clicar de novo.`;
            }
            if (data.truncated || data.partial) {
                msg += ' Atenção: resultado parcial/truncado — clique novamente para continuar.';
            }
            setStatus(msg, Boolean(data.truncated || data.partial));

            if (Number(data.updatedCount || 0) > 0 && typeof win.loadProfileData === 'function') {
                await win.loadProfileData();
            } else if (Number(data.updatedCount || 0) > 0 && typeof win.renderAll === 'function') {
                win.renderAll({ isMonthSwitch: false });
            }
        } catch (err) {
            setStatus(err?.message || 'Erro ao categorizar por CNPJ.', true);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = origLabel;
            }
        }
    }

    win.setCashflowOverviewMode = setCashflowOverviewMode;
    win.toggleCashflowExpandCards = toggleCashflowExpandCards;
    win.setCashflowExpandCards = setCashflowExpandCards;
    win.runRetroactiveCnpjCategorization = runRetroactiveCnpjCategorization;
    win.highlightCashflowSlice = highlightCashflowSlice;
    win.renderHomeCashflowOverview = renderHomeCashflowOverview;

    return {
        buildCashflowAnalysisItems,
        renderHomeCashflowOverview,
        setCashflowOverviewMode,
        toggleCashflowExpandCards,
        setCashflowExpandCards,
        highlightCashflowSlice,
        runRetroactiveCnpjCategorization
    };
}));
