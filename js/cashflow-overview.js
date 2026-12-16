/**
 * cashflow-overview.js
 * Módulo visual de Fluxo de Caixa Comparativo, Gráfico de Rosca (Chart.js)
 * e Lista Detalhada por Categoria com Progressive Disclosure (Accordion).
 */
(function () {
    'use strict';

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
        if (typeof window.escapeHtml === 'function') return window.escapeHtml(str);
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function safeFormatBRL(val) {
        if (typeof window.formatBRL === 'function') return window.formatBRL(val);
        return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    function isOperationalCashflowEntry(t) {
        if (!t) return false;
        if (typeof window.isBalanceControlEntry === 'function' && window.isBalanceControlEntry(t)) return false;
        if (t.isInitialBalance || t.isBalanceAdjustment) return false;
        const cat = String(t.cat || t.category || '').trim();
        if (cat === 'Saldo Inicial' || cat === 'Ajuste de Saldo') return false;
        return true;
    }

    function computeTxOperationalAmount(t) {
        if (!t) return 0;
        if (t.isConsolidatedBill) {
            return Number(t.total_amount ?? t.invoiceTotal ?? t.amount ?? 0) || 0;
        }
        return Number(t.amount || 0) || 0;
    }

    function normalizeCatDisplay(rawCat) {
        const clean = String(rawCat || 'Outros').trim();
        if (window.FinanCore && typeof window.FinanCore.normalizeCategoryLabel === 'function') {
            return window.FinanCore.normalizeCategoryLabel(clean);
        }
        return clean || 'Outros';
    }

    function extractCategoryIcon(label) {
        if (typeof window.getCategoryEmoji === 'function') {
            return window.getCategoryEmoji(label);
        }
        const match = String(label || '').match(/^\p{Emoji_Presentation}/u);
        return match ? match[0] : '🏷️';
    }

    function updateComparisonSummaryCard(monthTxs, currentMonthKey) {
        const opTxs = (Array.isArray(monthTxs) ? monthTxs : []).filter(isOperationalCashflowEntry);
        let curIncome = 0;
        let curExpense = 0;

        for (let i = 0; i < opTxs.length; i += 1) {
            const t = opTxs[i];
            const amt = computeTxOperationalAmount(t);
            if (t.type === 'income') curIncome += amt;
            else curExpense += amt;
        }

        curIncome = Number(curIncome.toFixed(2));
        curExpense = Number(curExpense.toFixed(2));
        const curBalance = Number((curIncome - curExpense).toFixed(2));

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
            const prevKey = (typeof window.shiftMonthKey === 'function' && currentMonthKey)
                ? window.shiftMonthKey(currentMonthKey, -1)
                : '';
            let prevTxs = [];
            if (prevKey) {
                if (typeof window.getHomeVisibleTransactions === 'function') {
                    prevTxs = window.getHomeVisibleTransactions(prevKey);
                } else if (typeof window.getIndexedMonthTransactions === 'function') {
                    prevTxs = window.getIndexedMonthTransactions(prevKey);
                }
            }
            const prevOp = (Array.isArray(prevTxs) ? prevTxs : []).filter(isOperationalCashflowEntry);
            let prevExp = 0;
            let prevInc = 0;
            for (let i = 0; i < prevOp.length; i += 1) {
                const amt = computeTxOperationalAmount(prevOp[i]);
                if (prevOp[i].type === 'income') prevInc += amt;
                else prevExp += amt;
            }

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

        if (typeof window.Chart !== 'function') {
            if (chartRetryCount < 10) {
                chartRetryCount += 1;
                setTimeout(() => {
                    renderHomeCashflowOverview(lastRenderedMonthTxs, lastRenderedMonthKey);
                }, 200);
            }
            return;
        }
        chartRetryCount = 0;

        const hasData = groups.length > 0 && totalAmount > 0;
        const labels = hasData ? groups.map(g => g.label) : ['Sem movimentações'];
        const data = hasData ? groups.map(g => g.total) : [1];
        const colors = hasData ? groups.map(g => g.color.hex) : ['rgba(148, 163, 184, 0.25)'];

        if (cashflowDonutChart) {
            try {
                cashflowDonutChart.destroy();
            } catch (_) {}
            cashflowDonutChart = null;
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        cashflowDonutChart = new window.Chart(ctx, {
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

        if (groups.length === 0 || totalAmount <= 0) {
            const emptyLabel = cashflowViewMode === 'income' ? 'receitas lançadas' : 'despesas lançadas';
            listEl.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Sem ${emptyLabel} neste mês.</p>`;
            return;
        }

        listEl.innerHTML = groups.map((g, idx) => {
            const pctNum = totalAmount > 0 ? (g.total / totalAmount) * 100 : 0;
            const pctLabel = pctNum.toFixed(1).replace('.', ',') + '%';
            const barWidth = Math.max(3, Math.min(100, pctNum)).toFixed(1);

            const itemsHtml = g.items.map(tx => {
                const desc = safeEscapeHtml(typeof window.getBaseDescription === 'function' ? window.getBaseDescription(tx.desc) : (tx.desc || 'Lançamento'));
                const dayStr = `Dia ${String(Number(tx.day) || 1).padStart(2, '0')}`;
                const amt = computeTxOperationalAmount(tx);
                return `
                    <div class="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg bg-slate-100/70 dark:bg-slate-900/70 text-[11px]">
                        <div class="min-w-0 flex-1">
                            <p class="font-bold text-slate-700 dark:text-slate-200 truncate">${desc}</p>
                            <span class="text-[10px] text-slate-400">${dayStr}${tx.paid ? ' • ✓ Pago' : ' • ⏳ Pendente'}</span>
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

        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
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

    function isStatementCardBillNoise(s) {
        const d = String(s?.desc || s?.description || '').toLowerCase();
        return /pagamento\s*(de\s*)?fatura|pgto\s*fatura|pagamento\s*recebido|pag\s*efetuado|credit\s*card\s*payment|fatura\s*paga/.test(d);
    }

    function renderHomeCashflowOverview(monthTxs, currentMonthKey) {
        lastRenderedMonthTxs = Array.isArray(monthTxs) ? monthTxs : [];
        lastRenderedMonthKey = String(currentMonthKey || '');

        updateComparisonSummaryCard(lastRenderedMonthTxs, lastRenderedMonthKey);
        updateModeButtonsUI();

        const targetType = cashflowViewMode === 'income' ? 'income' : 'expense';
        let opItems = lastRenderedMonthTxs.filter(t => isOperationalCashflowEntry(t) && t.type === targetType);

        if (expandCardsInCategoryChart && targetType === 'expense') {
            const stmts = Array.isArray(window.bankStatements) ? window.bankStatements : [];
            const cardPurchases = stmts.filter(s =>
                s &&
                String(s.month || '') === lastRenderedMonthKey &&
                s.type === 'expense' &&
                (s.accountType === 'CREDIT' || Boolean(s.isCreditCardTx)) &&
                !s.isConsolidatedBill &&
                !isStatementCardBillNoise(s)
            ).map(s => ({
                ...s,
                cat: s.pluggyCategory || s.cat || s.category || 'Compras',
                paid: true
            }));

            if (cardPurchases.length > 0) {
                opItems = [
                    ...opItems.filter(t => !t.isConsolidatedBill && !String(t.fitid || '').startsWith('pluggy_bill_')),
                    ...cardPurchases
                ];
            }
        }

        const groupedMap = new Map();
        let totalAmount = 0;

        for (let i = 0; i < opItems.length; i += 1) {
            const tx = opItems[i];
            const amt = computeTxOperationalAmount(tx);
            if (amt <= 0) continue;
            totalAmount += amt;
            const label = normalizeCatDisplay(tx.pluggyCategory || tx.cat || tx.category);
            if (!groupedMap.has(label)) {
                groupedMap.set(label, { label, total: 0, items: [] });
            }
            const entry = groupedMap.get(label);
            entry.total += amt;
            entry.items.push(tx);
        }

        totalAmount = Number(totalAmount.toFixed(2));
        const groups = Array.from(groupedMap.values())
            .sort((a, b) => b.total - a.total)
            .map((g, idx) => ({
                label: g.label,
                total: Number(g.total.toFixed(2)),
                icon: extractCategoryIcon(g.label),
                color: CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length],
                items: g.items.sort((a, b) => computeTxOperationalAmount(b) - computeTxOperationalAmount(a))
            }));

        renderDonutChart(groups, totalAmount);
        renderCategoryAccordion(groups, totalAmount);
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
            if (typeof window.showActionToast === 'function') {
                window.showActionToast(msg, isErr ? 'error' : 'success');
            }
        };

        try {
            const client = window.__supabaseClient || window.supabaseClient;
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
            setStatus(msg, false);

            if (Number(data.updatedCount || 0) > 0 && typeof window.loadProfileData === 'function') {
                await window.loadProfileData();
            } else if (Number(data.updatedCount || 0) > 0 && typeof window.renderAll === 'function') {
                window.renderAll({ isMonthSwitch: false });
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

    window.setCashflowOverviewMode = setCashflowOverviewMode;
    window.toggleCashflowExpandCards = toggleCashflowExpandCards;
    window.runRetroactiveCnpjCategorization = runRetroactiveCnpjCategorization;
    window.highlightCashflowSlice = highlightCashflowSlice;
    window.renderHomeCashflowOverview = renderHomeCashflowOverview;
})();
