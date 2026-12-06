/**
 * dashboard-layout.js
 * Dashboard personalizável com numeração individual de cada card no Supabase
 * (tabela public.user_dashboard_widgets), Drag & Drop via SortableJS com handle ⠿ mobile,
 * modal com numeração (#1, #2...), setas ↑/↓ e cache otimista em localStorage.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FinanDashboardLayout = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const DEFAULT_LAYOUT = [
        { id: 'widget-kpi-balance', label: 'Saldo Atual e Previsto', visible: true, order: 1 },
        { id: 'widget-kpi-income', label: 'Receitas do Mês', visible: true, order: 2 },
        { id: 'widget-kpi-expense', label: 'Despesas do Mês', visible: true, order: 3 },
        { id: 'widget-cashflow-donut', label: 'Despesas/Receitas por Categoria', visible: true, order: 4 },
        { id: 'dashboard-budgets-widget', label: 'Limites por Categoria', visible: true, order: 5 },
        { id: 'dashboard-next-month-card', label: 'Prévia e Alertas do Próximo Mês', visible: true, order: 6 },
        { id: 'widget-kpi-paid', label: 'Quitação do Mês', visible: true, order: 7 },
        { id: 'widget-cashflow-comparison', label: 'Fluxo Comparativo', visible: true, order: 8 },
        { id: 'dashboard-balance-projection-card', label: 'Projeção Diária de Saldo', visible: true, order: 9 },
        { id: 'dashboard-bank-accounts-card', label: 'Contas Bancárias & Cartões', visible: true, order: 10 },
        { id: 'dashboard-transactions-section', label: 'Lista de Lançamentos e Parcelas', visible: true, order: 11 }
    ];

    const LOCAL_STORAGE_PREFIX = 'finan_dashboard_widgets_v2';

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

    function cloneDefaultLayout() {
        return DEFAULT_LAYOUT.map(item => ({ ...item }));
    }

    function collectDomWidgetDescriptors() {
        if (typeof document === 'undefined') return [];
        const grid = document.getElementById('main-dashboard-grid');
        if (!grid) return [];
        return Array.from(grid.children)
            .filter(el => el && el.id && el.classList && el.classList.contains('pluggy-card'))
            .map(el => ({
                id: el.id,
                label: el.getAttribute('data-widget-label') || el.id
            }));
    }

    function normalizeDashboardLayout(rawLayout, extraDescriptors = []) {
        const defaultsById = new Map(DEFAULT_LAYOUT.map(item => [item.id, item]));
        const extrasById = new Map(
            (Array.isArray(extraDescriptors) ? extraDescriptors : [])
                .filter(d => d && d.id)
                .map(d => [String(d.id), String(d.label || d.id)])
        );

        let inputList = [];
        if (Array.isArray(rawLayout)) {
            inputList = rawLayout;
        } else if (Array.isArray(rawLayout?.layout) && rawLayout.layout.length > 0) {
            inputList = rawLayout.layout;
        } else if (Array.isArray(rawLayout?.layout_order) && rawLayout.layout_order.length > 0) {
            inputList = rawLayout.layout_order.map((id, idx) => ({
                widget_id: String(id),
                visible: true,
                position: idx + 1
            }));
        }

        const seen = new Set();
        const merged = [];

        inputList.forEach((raw, idx) => {
            if (!raw) return;
            const id = typeof raw === 'string'
                ? raw.trim()
                : String(raw.widget_id || raw.id || '').trim();
            if (!id || seen.has(id)) return;

            const def = defaultsById.get(id);
            const isDynamicCard = id.startsWith('widget-card-');
            if (!def && !isDynamicCard && !extrasById.has(id)) return;

            seen.add(id);
            const posVal = typeof raw === 'object'
                ? Number(raw.position ?? raw.order)
                : NaN;
            merged.push({
                id,
                label: extrasById.get(id) || def?.label || raw.label || id,
                visible: typeof raw === 'string' ? true : (raw.visible !== false),
                order: Number.isFinite(posVal) && posVal > 0 ? posVal : (idx + 1)
            });
        });

        const hasExplicitOrder = merged.length > 0;
        const maxExplicitOrder = merged.reduce((mx, item) => Math.max(mx, item.order), 0);

        // Quando já há ordem salva pelo usuário, widgets novos entram após os explícitos;
        // no layout inicial (sem ordem salva), cartões entram logo após Quitação do Mês (7.1..).
        let dynamicOffset = 0;
        extrasById.forEach((label, id) => {
            if (seen.has(id)) return;
            seen.add(id);
            dynamicOffset += 0.01;
            const isCard = id.startsWith('widget-card-');
            merged.push({
                id,
                label,
                visible: true,
                order: hasExplicitOrder
                    ? (maxExplicitOrder + (isCard ? 7.1 : 100) + dynamicOffset)
                    : (isCard ? (7.1 + dynamicOffset) : (merged.length + 20))
            });
        });

        DEFAULT_LAYOUT.forEach(def => {
            if (!seen.has(def.id)) {
                seen.add(def.id);
                const defaultPos = def.order + (def.order > 7 ? 0.5 : 0);
                merged.push({
                    ...def,
                    order: hasExplicitOrder ? (maxExplicitOrder + defaultPos) : defaultPos
                });
            }
        });

        merged.sort((a, b) => a.order - b.order);
        return merged.map((item, idx) => ({
            id: item.id,
            widget_id: item.id,
            label: extrasById.get(item.id) || item.label,
            visible: item.visible !== false,
            order: idx + 1,
            position: idx + 1
        }));
    }

    function moveLayoutItem(layout, id, direction) {
        const list = normalizeDashboardLayout(layout, collectDomWidgetDescriptors());
        const idx = list.findIndex(item => item.id === String(id));
        if (idx === -1) return list;
        const targetIdx = idx + (Number(direction) < 0 ? -1 : 1);
        if (targetIdx < 0 || targetIdx >= list.length) return list;
        const copy = list.map(x => ({ ...x }));
        const tmp = copy[idx];
        copy[idx] = copy[targetIdx];
        copy[targetIdx] = tmp;
        return copy.map((item, i) => ({
            ...item,
            order: i + 1,
            position: i + 1
        }));
    }

    function getStorageKey(userId) {
        return userId ? `${LOCAL_STORAGE_PREFIX}_${userId}` : LOCAL_STORAGE_PREFIX;
    }

    function readLocalLayout(userId) {
        if (typeof localStorage === 'undefined') return null;
        try {
            const raw = localStorage.getItem(getStorageKey(userId)) || localStorage.getItem(LOCAL_STORAGE_PREFIX);
            if (!raw) return null;
            return normalizeDashboardLayout(JSON.parse(raw), collectDomWidgetDescriptors());
        } catch {
            return null;
        }
    }

    function writeLocalLayout(userId, layout) {
        if (typeof localStorage === 'undefined') return;
        const normalized = normalizeDashboardLayout(layout, collectDomWidgetDescriptors());
        const order = normalized.map(i => i.id);
        try {
            const serialized = JSON.stringify({ layout: normalized, layout_order: order });
            localStorage.setItem(LOCAL_STORAGE_PREFIX, serialized);
            if (userId) localStorage.setItem(getStorageKey(userId), serialized);
        } catch {}
    }

    let _currentLayout = cloneDefaultLayout();
    let _draftLayout = null;
    let _authListenerAttached = false;
    let _loadedUserId = null;
    let _sortableInstance = null;
    let _sortableRetryCount = 0;
    let _isEditMode = false;

    function getGridContainer() {
        if (typeof document === 'undefined') return null;
        return document.getElementById('main-dashboard-grid') || document.getElementById('view-dashboard');
    }

    function cleanupLegacyDragHandles(grid) {
        if (!grid) return;
        grid.querySelectorAll('.dashboard-drag-handle').forEach(el => el.remove());
    }

    function applyEditModeState(active) {
        _isEditMode = Boolean(active);
        if (typeof document === 'undefined') return;
        const grid = document.getElementById('main-dashboard-grid');
        const banner = document.getElementById('dashboard-edit-mode-banner');
        const customizeBar = document.getElementById('dashboard-customize-bar');

        if (grid) {
            grid.classList.toggle('is-layout-editing', _isEditMode);
        }
        if (banner) {
            banner.classList.toggle('hidden', !_isEditMode);
        }
        if (customizeBar) {
            customizeBar.classList.toggle('hidden', _isEditMode);
        }
        if (_sortableInstance && typeof _sortableInstance.option === 'function') {
            _sortableInstance.option('disabled', !_isEditMode);
        }
    }

    function toggleEditMode(forceState) {
        const next = typeof forceState === 'boolean' ? forceState : !_isEditMode;
        if (next) initSortableGrid();
        applyEditModeState(next);
        return _isEditMode;
    }

    function enterEditMode() {
        return toggleEditMode(true);
    }

    function exitEditMode() {
        return toggleEditMode(false);
    }

    function applyUserLayout(layout) {
        const descriptors = collectDomWidgetDescriptors();
        const normalized = normalizeDashboardLayout(layout, descriptors);
        _currentLayout = normalized;
        const container = getGridContainer();
        if (!container) return normalized;

        cleanupLegacyDragHandles(container);

        normalized.forEach(item => {
            const el = document.getElementById(item.id);
            if (!el || el.parentElement !== container) return;
            el.style.display = item.visible ? '' : 'none';
            container.appendChild(el);
        });

        return normalized;
    }

    function syncDynamicWidgets() {
        const descriptors = collectDomWidgetDescriptors();
        const normalized = normalizeDashboardLayout(_currentLayout, descriptors);
        applyUserLayout(normalized);
        initSortableGrid();
        return normalized;
    }

    async function loadAndApplyDashboardLayout(force = false) {
        const localFirst = readLocalLayout(_loadedUserId);
        if (localFirst) {
            applyUserLayout(localFirst);
        } else {
            applyUserLayout(_currentLayout);
        }
        initSortableGrid();

        if (typeof window === 'undefined') return _currentLayout;
        const client = window.__supabaseClient || window.supabaseClient;
        if (!client) return _currentLayout;

        if (!_authListenerAttached && client?.auth?.onAuthStateChange) {
            _authListenerAttached = true;
            try {
                client.auth.onAuthStateChange((event) => {
                    if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'SIGNED_OUT') {
                        _loadedUserId = null;
                        if (event === 'SIGNED_OUT') {
                            applyUserLayout(cloneDefaultLayout());
                        } else {
                            loadAndApplyDashboardLayout(true);
                        }
                    }
                });
            } catch {}
        }

        const { data: sessData } = await client.auth.getSession().catch(() => ({ data: null }));
        const uid = sessData?.session?.user?.id || null;
        if (!uid) return _currentLayout;
        if (!force && _loadedUserId === uid) return _currentLayout;

        const userLocal = readLocalLayout(uid);
        if (userLocal) {
            applyUserLayout(userLocal);
        }

        try {
            // 1. Fonte autoritativa por usuário: tabela relacional public.user_dashboard_widgets
            const { data: widgetRows, error: widgetsErr } = await client
                .from('user_dashboard_widgets')
                .select('widget_id, position, visible')
                .eq('user_id', uid)
                .order('position', { ascending: true });

            if (!widgetsErr && Array.isArray(widgetRows) && widgetRows.length > 0) {
                _loadedUserId = uid;
                const normalized = normalizeDashboardLayout(widgetRows, collectDomWidgetDescriptors());
                writeLocalLayout(uid, normalized);
                applyUserLayout(normalized);
                return _currentLayout;
            }

            // 2. Fallback para dashboard_preferences caso ainda não tenha registros individuais salvos
            const { data: profData, error: profErr } = await client
                .from('profiles')
                .select('dashboard_preferences')
                .eq('id', uid)
                .maybeSingle();

            if (!profErr) {
                _loadedUserId = uid;
                const prefs = profData?.dashboard_preferences;
                const hasPrefs = (Array.isArray(prefs?.layout) && prefs.layout.length > 0) ||
                    (Array.isArray(prefs?.layout_order) && prefs.layout_order.length > 0);
                if (hasPrefs) {
                    const normalized = normalizeDashboardLayout(prefs, collectDomWidgetDescriptors());
                    writeLocalLayout(uid, normalized);
                    applyUserLayout(normalized);
                }
            }
        } catch (err) {
            console.warn('[DashboardLayout] Erro ao carregar widgets individuais:', err);
        }

        return _currentLayout;
    }

    async function saveDashboardLayout(layout, skipDomReorder = false) {
        const descriptors = collectDomWidgetDescriptors();
        const normalized = normalizeDashboardLayout(layout, descriptors);
        if (skipDomReorder) {
            _currentLayout = normalized;
        } else {
            applyUserLayout(normalized);
        }

        if (typeof window === 'undefined') return normalized;
        const client = window.__supabaseClient || window.supabaseClient;
        let uid = _loadedUserId || window.currentUser?.id || null;
        if (!uid && client?.auth?.getSession) {
            const { data: sessData } = await client.auth.getSession().catch(() => ({ data: null }));
            uid = sessData?.session?.user?.id || null;
        }
        writeLocalLayout(uid, normalized);

        if (client && uid) {
            const nowIso = new Date().toISOString();
            const dbRows = normalized.map((item, idx) => ({
                user_id: uid,
                widget_id: item.id,
                position: idx + 1,
                visible: item.visible !== false,
                updated_at: nowIso
            }));

            const { error: relErr } = await client
                .from('user_dashboard_widgets')
                .upsert(dbRows, { onConflict: 'user_id,widget_id' });
            if (relErr) throw relErr;

            // Mantém dashboard_preferences sincronizado como espelho opcional
            await client
                .from('profiles')
                .update({
                    dashboard_preferences: {
                        layout: normalized,
                        layout_order: normalized.map(i => i.id)
                    }
                })
                .eq('id', uid)
                .catch(() => {});
        }

        return normalized;
    }

    function initSortableGrid() {
        if (typeof window === 'undefined' || typeof document === 'undefined') return null;
        const grid = document.getElementById('main-dashboard-grid');
        if (!grid) return null;

        cleanupLegacyDragHandles(grid);

        if (typeof window.Sortable !== 'function') {
            if (_sortableRetryCount < 15) {
                _sortableRetryCount += 1;
                setTimeout(initSortableGrid, 200);
            }
            return null;
        }
        _sortableRetryCount = 0;

        if (_sortableInstance) return _sortableInstance;

        _sortableInstance = new window.Sortable(grid, {
            animation: 150,
            disabled: !_isEditMode,
            draggable: '.pluggy-card',
            ghostClass: 'opacity-50',
            chosenClass: 'sortable-chosen',
            scroll: true,
            forceAutoScrollFallback: true,
            scrollSensitivity: 90,
            scrollSpeed: 18,
            bubbleScroll: true,
            delayOnTouchOnly: true,
            delay: 220,
            touchStartThreshold: 6,
            onEnd: async function () {
                const newOrder = Array.from(grid.children)
                    .filter(el => el && el.id)
                    .map(el => el.id);
                const visibilityById = new Map(_currentLayout.map(it => [it.id, it.visible !== false]));
                const updated = newOrder.map((id, idx) => ({
                    id,
                    widget_id: id,
                    visible: visibilityById.has(id) ? visibilityById.get(id) : true,
                    position: idx + 1,
                    order: idx + 1
                }));
                try {
                    await saveDashboardLayout(updated, true);
                    if (typeof window.showActionToast === 'function') {
                        window.showActionToast('Ordem individual dos cards salva no banco!', 'success');
                    }
                } catch (err) {
                    console.warn('[DashboardLayout] Erro ao persistir drag & drop:', err);
                }
            }
        });

        return _sortableInstance;
    }

    function renderModalList() {
        const listEl = document.getElementById('dashboard-layout-modal-list');
        if (!listEl || !Array.isArray(_draftLayout)) return;

        listEl.innerHTML = _draftLayout.map((item, idx) => {
            const isFirst = idx === 0;
            const isLast = idx === _draftLayout.length - 1;
            const numBadge = `<span class="inline-flex items-center justify-center min-w-[26px] h-6 px-1.5 rounded-lg bg-slate-800 border border-white/10 text-[10px] font-black text-rose-400 tabular-nums flex-shrink-0">#${idx + 1}</span>`;
            return `
                <div class="p-3 rounded-2xl bg-slate-900/70 border border-white/10 flex items-center justify-between gap-2">
                    <label class="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                        ${numBadge}
                        <input type="checkbox" data-layout-toggle="${escapeSafe(item.id)}" ${item.visible ? 'checked' : ''}
                            class="w-4 h-4 rounded accent-[#FF2E4D] flex-shrink-0">
                        <span class="text-xs font-bold ${item.visible ? 'text-white' : 'text-slate-500 line-through'} leading-snug">${escapeSafe(item.label)}</span>
                    </label>
                    <div class="flex items-center gap-1 flex-shrink-0">
                        <button type="button" data-layout-move="up" data-layout-id="${escapeSafe(item.id)}" ${isFirst ? 'disabled' : ''}
                            aria-label="Mover para cima"
                            class="min-w-[34px] min-h-[34px] rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-white text-xs font-black transition">
                            ↑
                        </button>
                        <button type="button" data-layout-move="down" data-layout-id="${escapeSafe(item.id)}" ${isLast ? 'disabled' : ''}
                            aria-label="Mover para baixo"
                            class="min-w-[34px] min-h-[34px] rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-white text-xs font-black transition">
                            ↓
                        </button>
                    </div>
                </div>
            `;
        }).join('');

        listEl.querySelectorAll('[data-layout-toggle]').forEach(chk => {
            chk.addEventListener('change', () => {
                const id = chk.getAttribute('data-layout-toggle');
                _draftLayout = _draftLayout.map(it => it.id === id ? { ...it, visible: chk.checked } : it);
                renderModalList();
            });
        });

        listEl.querySelectorAll('[data-layout-move]').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.getAttribute('data-layout-id');
                const dir = btn.getAttribute('data-layout-move') === 'up' ? -1 : 1;
                _draftLayout = moveLayoutItem(_draftLayout, id, dir);
                renderModalList();
            });
        });
    }

    function openDashboardLayoutModal() {
        if (typeof document === 'undefined') return;
        let modal = document.getElementById('dashboard-layout-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'dashboard-layout-modal';
            modal.className = 'fixed inset-0 bg-slate-950/85 backdrop-blur-sm z-[120] hidden items-end sm:items-center justify-center p-0 sm:p-4';
            document.body.appendChild(modal);
        }

        _draftLayout = normalizeDashboardLayout(_currentLayout, collectDomWidgetDescriptors());

        modal.innerHTML = `
            <div class="bg-slate-900 w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl max-h-[90dvh] flex flex-col border border-slate-800">
                <div class="flex items-center justify-between pb-3 border-b border-slate-800">
                    <div>
                        <h3 class="text-base font-extrabold text-white">Personalizar Cards Individuais</h3>
                        <p class="text-[11px] text-slate-400">Cada card tem seu número salvo na sua conta. Arraste por ⠿ ou use ↑ / ↓.</p>
                    </div>
                    <button type="button" onclick="window.FinanDashboardLayout.closeModal()" class="min-w-[40px] min-h-[40px] rounded-full bg-slate-800 text-slate-300 font-bold">✕</button>
                </div>
                <div id="dashboard-layout-modal-list" class="overflow-y-auto flex-1 py-4 space-y-2 pr-1"></div>
                <div class="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <button type="button" id="btn-reset-dashboard-layout" class="min-h-[40px] px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 transition">Restaurar Padrão</button>
                    <div class="flex items-center gap-2">
                        <button type="button" id="btn-save-dashboard-layout" class="min-h-[40px] px-4 py-2 rounded-xl bg-[#FF2E4D] hover:bg-[#E61937] text-xs font-extrabold text-white transition">Salvar Layout</button>
                        <button type="button" onclick="window.FinanDashboardLayout.closeModal()" class="min-h-[40px] px-3 py-2 rounded-xl bg-slate-800 text-xs font-bold text-slate-200">Fechar</button>
                    </div>
                </div>
            </div>
        `;

        renderModalList();

        const resetBtn = document.getElementById('btn-reset-dashboard-layout');
        if (resetBtn) {
            resetBtn.addEventListener('click', () => {
                _draftLayout = normalizeDashboardLayout(cloneDefaultLayout(), collectDomWidgetDescriptors());
                renderModalList();
            });
        }

        const saveBtn = document.getElementById('btn-save-dashboard-layout');
        if (saveBtn) {
            saveBtn.addEventListener('click', async () => {
                saveBtn.disabled = true;
                saveBtn.textContent = 'Salvando...';
                try {
                    await saveDashboardLayout(_draftLayout);
                    if (typeof window.showActionToast === 'function') {
                        window.showActionToast('Numeração dos cards salva no banco!', 'success');
                    }
                    closeDashboardLayoutModal();
                } catch (err) {
                    if (typeof window.showActionToast === 'function') {
                        window.showActionToast(err?.message || 'Erro ao salvar layout', 'error');
                    }
                } finally {
                    saveBtn.disabled = false;
                    saveBtn.textContent = 'Salvar Layout';
                }
            });
        }

        modal.classList.remove('hidden');
        modal.classList.add('flex');
    }

    function closeDashboardLayoutModal() {
        const modal = document.getElementById('dashboard-layout-modal');
        if (modal) {
            modal.classList.add('hidden');
            modal.classList.remove('flex');
        }
    }

    if (typeof window !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => setTimeout(() => loadAndApplyDashboardLayout(false), 120));
        } else {
            setTimeout(() => loadAndApplyDashboardLayout(false), 120);
        }
    }

    function ensureDragHandles() {
        cleanupLegacyDragHandles(getGridContainer());
    }

    return {
        DEFAULT_LAYOUT,
        normalizeDashboardLayout,
        moveLayoutItem,
        applyUserLayout,
        ensureDragHandles,
        syncDynamicWidgets,
        initSortableGrid,
        toggleEditMode,
        enterEditMode,
        exitEditMode,
        loadAndApplyDashboardLayout,
        saveDashboardLayout,
        openModal: openDashboardLayoutModal,
        closeModal: closeDashboardLayoutModal
    };
}));
