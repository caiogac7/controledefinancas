/**
 * budgets.js
 * Limites por categoria (tabela public.category_budgets), barras de progresso no dashboard
 * e alertas visuais em 80% (aviso) e 100% (estouro).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FinanBudgets = factory();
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

    function normalizeCat(name) {
        const clean = String(name || 'Outros').trim();
        return clean || 'Outros';
    }

    function parseMoneyInputSafe(raw) {
        if (typeof raw === 'number') return Number.isFinite(raw) ? round2(Math.max(0, raw)) : 0;
        let s = String(raw == null ? '' : raw).trim().replace(/[R$\s]/g, '');
        if (!s) return 0;
        if (s.includes(',') && s.includes('.')) {
            if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
                s = s.replace(/\./g, '').replace(',', '.');
            } else {
                s = s.replace(/,/g, '');
            }
        } else if (s.includes(',')) {
            s = s.replace(',', '.');
        }
        const n = Number(s);
        return Number.isFinite(n) ? round2(Math.max(0, n)) : 0;
    }

    function evaluateBudgetRow(budgetRow, spentAmount) {
        const categoryName = normalizeCat(budgetRow?.category_name || budgetRow?.categoryName || budgetRow?.name);
        const monthlyLimit = round2(Math.max(0, Number(budgetRow?.monthly_limit ?? budgetRow?.monthlyLimit ?? 0)));
        const thresholdPct = Math.max(1, Math.min(100, Number(budgetRow?.alert_threshold_pct ?? budgetRow?.alertThresholdPct ?? 80) || 80));
        const spent = round2(Math.max(0, Number(spentAmount || 0)));
        const pct = monthlyLimit > 0 ? round2((spent / monthlyLimit) * 100) : 0;
        const remaining = round2(monthlyLimit - spent);

        let alertLevel = 'ok';
        if (monthlyLimit > 0) {
            if (pct >= 100) alertLevel = 'exceeded';
            else if (pct >= thresholdPct) alertLevel = 'warning';
        }

        return {
            id: budgetRow?.id || null,
            categoryName,
            monthlyLimit,
            alertThresholdPct: thresholdPct,
            spent,
            remaining,
            pct,
            alertLevel
        };
    }

    function computeBudgetAlerts(budgetRows = [], monthTxs = []) {
        const budgets = Array.isArray(budgetRows) ? budgetRows : [];
        const txs = Array.isArray(monthTxs) ? monthTxs : [];
        const spentByCat = new Map();

        for (let i = 0; i < txs.length; i++) {
            const t = txs[i];
            if (!t || t.type === 'income') continue;
            if (t.isInitialBalance || t.isBalanceAdjustment) continue;
            const cat = normalizeCat(t.cat || t.category);
            if (cat === 'Saldo Inicial' || cat === 'Ajuste de Saldo') continue;
            const amt = t.isConsolidatedBill
                ? Number(t.total_amount ?? t.invoiceTotal ?? t.amount ?? 0)
                : Number(t.amount || 0);
            spentByCat.set(cat, round2((spentByCat.get(cat) || 0) + Math.max(0, amt)));
        }

        const items = budgets
            .filter(b => b && Number(b.monthly_limit ?? b.monthlyLimit ?? 0) > 0)
            .map(b => {
                const cat = normalizeCat(b.category_name || b.categoryName || b.name);
                return evaluateBudgetRow(b, spentByCat.get(cat) || 0);
            })
            .sort((a, b) => b.pct - a.pct || b.spent - a.spent);

        const warningCount = items.filter(x => x.alertLevel === 'warning').length;
        const exceededCount = items.filter(x => x.alertLevel === 'exceeded').length;

        return {
            items,
            warningCount,
            exceededCount,
            totalLimit: round2(items.reduce((acc, x) => acc + x.monthlyLimit, 0)),
            totalSpent: round2(items.reduce((acc, x) => acc + x.spent, 0))
        };
    }

    // =========================================================
    // ESTADO E INTEGRAÇÃO UI NO NAVEGADOR
    // =========================================================
    let _cachedBudgets = [];
    let _loadedForUserId = null;
    let _loadingPromise = null;
    let _authListenerAttached = false;

    function ensureAuthListener(client) {
        if (_authListenerAttached || !client?.auth?.onAuthStateChange) return;
        _authListenerAttached = true;
        try {
            client.auth.onAuthStateChange((event) => {
                if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED' || event === 'SIGNED_OUT') {
                    _loadedForUserId = null;
                    if (event === 'SIGNED_OUT') _cachedBudgets = [];
                    renderDashboardBudgetsWidget();
                }
            });
        } catch (_) {}
    }

    async function fetchUserCategoryBudgets(force = false) {
        if (typeof window === 'undefined') return [];
        const client = window.__supabaseClient || window.supabaseClient;
        if (!client) return _cachedBudgets;
        ensureAuthListener(client);

        const { data: sessData } = await client.auth.getSession().catch(() => ({ data: null }));
        const uid = sessData?.session?.user?.id || null;
        if (!uid) return [];

        if (!force && _loadedForUserId === uid && Array.isArray(_cachedBudgets)) {
            return _cachedBudgets;
        }
        if (_loadingPromise) return _loadingPromise;

        _loadingPromise = (async () => {
            try {
                const { data, error } = await client
                    .from('category_budgets')
                    .select('id, user_id, category_name, monthly_limit, alert_threshold_pct, updated_at')
                    .eq('user_id', uid)
                    .order('category_name', { ascending: true });
                if (!error && Array.isArray(data)) {
                    _cachedBudgets = data;
                    _loadedForUserId = uid;
                }
            } catch (err) {
                console.warn('[Budgets] Erro ao carregar category_budgets:', err);
            } finally {
                _loadingPromise = null;
            }
            return _cachedBudgets;
        })();

        return _loadingPromise;
    }

    async function saveCategoryBudgetLimit(categoryName, monthlyLimit, thresholdPct = 80) {
        if (typeof window === 'undefined') return null;
        const client = window.__supabaseClient || window.supabaseClient;
        const cleanCat = normalizeCat(categoryName);
        const cleanLimit = parseMoneyInputSafe(monthlyLimit);
        const cleanThreshold = Math.max(1, Math.min(100, Number(thresholdPct || 80) || 80));

        if (!client) throw new Error('Conexão com o banco ainda não inicializada.');
        const { data: sessData } = await client.auth.getSession().catch(() => ({ data: null }));
        const uid = sessData?.session?.user?.id;
        if (!uid) throw new Error('Faça login para salvar limites por categoria.');

        const payload = {
            user_id: uid,
            category_name: cleanCat,
            monthly_limit: cleanLimit,
            alert_threshold_pct: cleanThreshold,
            updated_at: new Date().toISOString()
        };

        const { data, error } = await client
            .from('category_budgets')
            .upsert(payload, { onConflict: 'user_id,category_name' })
            .select()
            .single();

        if (error) throw error;

        await fetchUserCategoryBudgets(true);
        return data;
    }

    function getCurrentOperationalExpensesAndCategories() {
        if (typeof window === 'undefined') return { txs: [], cats: [] };
        let txs = [];
        try {
            if (typeof window.getHomeVisibleTransactions === 'function' && Array.isArray(window.MONTHS)) {
                const m = window.MONTHS[window.currentMonthIndex || 0];
                if (m?.key) txs = window.getHomeVisibleTransactions(m.key) || [];
            }
        } catch (_) {}

        let cats = ['Alimentação', 'Moradia', 'Transporte', 'Lazer', 'Saúde', 'Educação', 'Outros'];
        try {
            const selectEl = document.getElementById('tx-cat');
            if (selectEl && selectEl.options && selectEl.options.length > 0) {
                cats = Array.from(selectEl.options)
                    .map(o => String(o.value || o.textContent || '').trim())
                    .filter(Boolean);
            }
        } catch (_) {}

        return { txs, cats };
    }

    async function renderDashboardBudgetsWidget(explicitTxs) {
        if (typeof document === 'undefined') return;
        const container = document.getElementById('dashboard-budgets-widget');
        if (!container) return;

        const budgets = await fetchUserCategoryBudgets(false);
        const ctx = getCurrentOperationalExpensesAndCategories();
        const txs = Array.isArray(explicitTxs) ? explicitTxs : ctx.txs;
        const report = computeBudgetAlerts(budgets, txs);

        const alertPill = report.exceededCount > 0
            ? `<span class="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 font-black">🚨 ${report.exceededCount} limite(s) 100%+</span>`
            : (report.warningCount > 0
                ? `<span class="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 font-black">⚠️ ${report.warningCount} alerta(s) 80%+</span>`
                : '');

        const barsHtml = report.items.length === 0
            ? `<p class="text-xs text-slate-400 py-2">Nenhum limite definido ainda. Clique em <strong>Definir Limites</strong> para receber alertas em 80% e 100%.</p>`
            : report.items.map(item => {
                const barWidth = Math.min(100, Math.max(0, item.pct));
                let barColor = 'from-emerald-500 to-emerald-400';
                let badge = `<span class="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 font-bold">${item.pct.toFixed(0)}%</span>`;
                if (item.alertLevel === 'exceeded') {
                    barColor = 'from-[#D31D38] to-[#FF2E4D]';
                    badge = `<span class="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/25 text-rose-300 border border-rose-500/40 font-black">🚨 ${item.pct.toFixed(0)}% • Estourou</span>`;
                } else if (item.alertLevel === 'warning') {
                    barColor = 'from-amber-500 to-orange-400';
                    badge = `<span class="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 font-black">⚠️ ${item.pct.toFixed(0)}% • Atenção</span>`;
                }
                return `
                    <div class="space-y-1.5 p-2.5 rounded-xl bg-slate-900/60 border border-white/5">
                        <div class="flex items-center justify-between gap-2 text-xs">
                            <div class="flex items-center gap-1.5 min-w-0">
                                <strong class="text-white truncate">${escapeSafe(item.categoryName)}</strong>
                                ${badge}
                            </div>
                            <span class="tabular-nums whitespace-nowrap text-slate-300 font-semibold">${formatBRLSafe(item.spent)} <span class="text-slate-500">/ ${formatBRLSafe(item.monthlyLimit)}</span></span>
                        </div>
                        <div class="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                            <div class="h-full rounded-full bg-gradient-to-r ${barColor} transition-all duration-300" style="width: ${barWidth}%"></div>
                        </div>
                    </div>
                `;
            }).join('');

        container.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div class="flex items-center gap-2 flex-wrap">
                    <span class="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_#FF2E4D]"></span>
                    <h3 class="text-xs font-black uppercase tracking-wider text-slate-200">Limites por Categoria</h3>
                    ${alertPill}
                </div>
                <button type="button" onclick="window.FinanBudgets.openModal()"
                    class="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-extrabold text-white border border-white/10 transition">
                    Definir Limites
                </button>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">${barsHtml}</div>
        `;
        if (typeof window !== 'undefined' && window.FinanDashboardLayout?.ensureDragHandles) {
            window.FinanDashboardLayout.ensureDragHandles();
        }
    }

    async function openBudgetsConfigModal() {
        if (typeof document === 'undefined') return;
        let modal = document.getElementById('budgets-config-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'budgets-config-modal';
            modal.className = 'fixed inset-0 bg-slate-950/85 backdrop-blur-sm z-[120] hidden items-end sm:items-center justify-center p-0 sm:p-4';
            document.body.appendChild(modal);
        }

        const budgets = await fetchUserCategoryBudgets(true);
        const byCat = new Map(budgets.map(b => [normalizeCat(b.category_name), b]));
        const { cats } = getCurrentOperationalExpensesAndCategories();
        const allCats = Array.from(new Set([...cats, ...budgets.map(b => normalizeCat(b.category_name))]));

        const rowsHtml = allCats.map((catName, idx) => {
            const existing = byCat.get(catName);
            const val = existing && Number(existing.monthly_limit) > 0 ? Number(existing.monthly_limit).toFixed(2).replace('.', ',') : '';
            const thr = existing ? Number(existing.alert_threshold_pct || 80) : 80;
            return `
                <div class="p-3 rounded-2xl bg-slate-900/70 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <strong class="text-xs sm:text-sm text-white truncate">${escapeSafe(catName)}</strong>
                    <div class="flex items-center gap-2 flex-wrap">
                        <input id="cb-limit-${idx}" type="text" inputmode="decimal" value="${val}" data-initial-val="${val}" placeholder="Limite (R$)"
                            class="cb-limit-input w-28 min-h-[38px] px-2.5 py-1 rounded-xl bg-slate-950 border border-slate-700 text-xs font-extrabold text-white">
                        <div class="inline-flex items-center gap-1">
                            <input id="cb-thr-${idx}" type="number" min="1" max="100" value="${thr}" data-initial-thr="${thr}" title="% de alerta"
                                class="w-16 min-h-[38px] px-2 py-1 rounded-xl bg-slate-950 border border-slate-700 text-xs font-bold text-amber-300 text-center">
                            <span class="text-[11px] font-bold text-slate-400">%</span>
                        </div>
                        <button type="button" data-budget-cat="${escapeSafe(catName)}" data-budget-idx="${idx}"
                            class="btn-save-category-budget min-h-[38px] px-3 py-1 rounded-xl bg-[#FF2E4D] hover:bg-[#E61937] text-white text-xs font-extrabold transition">
                            Salvar
                        </button>
                    </div>
                </div>
            `;
        }).join('');

        modal.innerHTML = `
            <div class="bg-slate-900 w-full max-w-2xl rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl max-h-[90dvh] flex flex-col border border-slate-800">
                <div class="flex items-center justify-between pb-3 border-b border-slate-800">
                    <div>
                        <h3 class="text-base font-extrabold text-white">Definir Limites por Categoria</h3>
                        <p class="text-[11px] text-slate-400">Alertas visuais automáticos no percentual definido (padrão 80%) e ao atingir 100%.</p>
                    </div>
                    <button type="button" onclick="window.FinanBudgets.closeModal()" class="min-w-[40px] min-h-[40px] rounded-full bg-slate-800 text-slate-300 font-bold">✕</button>
                </div>
                <div class="overflow-y-auto flex-1 py-4 space-y-2.5 pr-1">${rowsHtml}</div>
                <div class="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                    <button type="button" id="btn-save-all-category-budgets" class="min-h-[42px] px-4 py-2 rounded-xl bg-[#FF2E4D] hover:bg-[#E61937] text-xs font-extrabold text-white transition">Salvar Todos</button>
                    <button type="button" onclick="window.FinanBudgets.closeModal()" class="min-h-[42px] px-4 py-2 rounded-xl bg-slate-800 text-xs font-bold text-slate-200">Fechar</button>
                </div>
            </div>
        `;

        modal.querySelectorAll('.btn-save-category-budget').forEach(btn => {
            btn.addEventListener('click', async () => {
                const cat = btn.getAttribute('data-budget-cat');
                const idx = btn.getAttribute('data-budget-idx');
                const limitInput = document.getElementById(`cb-limit-${idx}`);
                const thrInput = document.getElementById(`cb-thr-${idx}`);
                const limitVal = limitInput?.value || 0;
                const thrVal = thrInput?.value || 80;
                btn.disabled = true;
                btn.textContent = '...';
                try {
                    await saveCategoryBudgetLimit(cat, limitVal, thrVal);
                    if (limitInput) limitInput.setAttribute('data-initial-val', limitInput.value);
                    if (thrInput) thrInput.setAttribute('data-initial-thr', String(thrVal));
                    if (typeof window.showActionToast === 'function') {
                        window.showActionToast(`Limite de ${cat} salvo!`, 'success');
                    }
                    await renderDashboardBudgetsWidget();
                    btn.textContent = '✓ Salvo';
                } catch (err) {
                    if (typeof window.showActionToast === 'function') {
                        window.showActionToast(err?.message || 'Erro ao salvar limite', 'error');
                    }
                    btn.textContent = 'Erro';
                } finally {
                    btn.disabled = false;
                }
            });
        });

        const saveAllBtn = document.getElementById('btn-save-all-category-budgets');
        if (saveAllBtn) {
            saveAllBtn.addEventListener('click', async () => {
                const btns = Array.from(modal.querySelectorAll('.btn-save-category-budget'));
                const toSave = [];
                for (const b of btns) {
                    const cat = b.getAttribute('data-budget-cat');
                    const idx = b.getAttribute('data-budget-idx');
                    const limitInput = document.getElementById(`cb-limit-${idx}`);
                    const thrInput = document.getElementById(`cb-thr-${idx}`);
                    const curVal = limitInput?.value ?? '';
                    const initVal = limitInput?.getAttribute('data-initial-val') ?? '';
                    const curThr = String(thrInput?.value ?? '80');
                    const initThr = String(thrInput?.getAttribute('data-initial-thr') ?? '80');
                    if (curVal !== initVal || curThr !== initThr || parseMoneyInputSafe(curVal) > 0) {
                        toSave.push({ b, cat, limitInput, thrInput, curVal, curThr });
                    }
                }
                saveAllBtn.disabled = true;
                saveAllBtn.textContent = 'Salvando...';
                let savedCount = 0;
                try {
                    for (const item of toSave) {
                        await saveCategoryBudgetLimit(item.cat, item.curVal, item.curThr);
                        if (item.limitInput) item.limitInput.setAttribute('data-initial-val', item.curVal);
                        if (item.thrInput) item.thrInput.setAttribute('data-initial-thr', item.curThr);
                        item.b.textContent = '✓ Salvo';
                        savedCount += 1;
                    }
                    await renderDashboardBudgetsWidget();
                    if (typeof window.showActionToast === 'function') {
                        window.showActionToast(savedCount > 0 ? `${savedCount} limite(s) salvo(s) no banco!` : 'Nenhuma alteração pendente.', 'success');
                    }
                    closeBudgetsConfigModal();
                } catch (err) {
                    if (typeof window.showActionToast === 'function') {
                        window.showActionToast(err?.message || 'Erro ao salvar limites', 'error');
                    }
                } finally {
                    saveAllBtn.disabled = false;
                    saveAllBtn.textContent = 'Salvar Todos';
                }
            });
        }

        modal.classList.remove('hidden');
        modal.classList.add('flex');
    }

    function closeBudgetsConfigModal() {
        const modal = document.getElementById('budgets-config-modal');
        if (modal) {
            modal.classList.add('hidden');
            modal.classList.remove('flex');
        }
    }

    function initBudgetsHook() {
        if (typeof window === 'undefined') return;
        const origOverview = window.renderHomeCashflowOverview;
        if (typeof origOverview === 'function' && !origOverview.__budgetsWrapped) {
            const wrapped = function (txs, monthKey) {
                const res = origOverview.apply(this, arguments);
                renderDashboardBudgetsWidget(txs);
                return res;
            };
            wrapped.__budgetsWrapped = true;
            window.renderHomeCashflowOverview = wrapped;
        }
        renderDashboardBudgetsWidget();
    }

    if (typeof window !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => setTimeout(initBudgetsHook, 150));
        } else {
            setTimeout(initBudgetsHook, 150);
        }
    }

    return {
        evaluateBudgetRow,
        computeBudgetAlerts,
        fetchUserCategoryBudgets,
        saveCategoryBudgetLimit,
        renderDashboardBudgetsWidget,
        openModal: openBudgetsConfigModal,
        closeModal: closeBudgetsConfigModal
    };
}));
