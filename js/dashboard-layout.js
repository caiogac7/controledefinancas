/**
 * dashboard-layout.js
 * Dashboard personalizável na Visão Geral (Home):
 * ordenação com setas ↑/↓, visibilidade por bloco, cache otimista em localStorage
 * e persistência em public.profiles.dashboard_preferences (JSONB).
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
        { id: 'dashboard-kpis-section', label: 'Resumo do Mês (Saldo, Receitas, Despesas, Quitação)', visible: true, order: 1 },
        { id: 'dashboard-payables-strip', label: 'Cartões de Crédito do Mês', visible: true, order: 2 },
        { id: 'dashboard-next-month-card', label: 'Prévia e Alertas do Próximo Mês', visible: true, order: 3 },
        { id: 'dashboard-budgets-widget', label: 'Limites por Categoria', visible: true, order: 4 },
        { id: 'dashboard-balance-projection-card', label: 'Projeção Diária de Saldo', visible: true, order: 5 },
        { id: 'home-cashflow-visual-section', label: 'Fluxo Comparativo e Gráfico por Categoria', visible: true, order: 6 },
        { id: 'dashboard-transactions-section', label: 'Lista de Lançamentos e Parcelas', visible: true, order: 7 }
    ];

    const LOCAL_STORAGE_PREFIX = 'finan_dashboard_layout_v1';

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

    function normalizeDashboardLayout(rawLayout) {
        const defaultsById = new Map(DEFAULT_LAYOUT.map(item => [item.id, item]));
        const inputList = Array.isArray(rawLayout)
            ? rawLayout
            : (Array.isArray(rawLayout?.layout) ? rawLayout.layout : []);

        const seen = new Set();
        const merged = [];

        inputList.forEach((raw, idx) => {
            if (!raw || !raw.id) return;
            const id = String(raw.id).trim();
            const def = defaultsById.get(id);
            if (!def || seen.has(id)) return;
            seen.add(id);
            merged.push({
                id: def.id,
                label: def.label,
                visible: raw.visible !== false,
                order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : (idx + 1)
            });
        });

        DEFAULT_LAYOUT.forEach(def => {
            if (!seen.has(def.id)) {
                merged.push({ ...def, order: merged.length + def.order + 10 });
            }
        });

        merged.sort((a, b) => a.order - b.order);
        return merged.map((item, idx) => ({
            id: item.id,
            label: item.label,
            visible: item.visible !== false,
            order: idx + 1
        }));
    }

    function moveLayoutItem(layout, id, direction) {
        const list = normalizeDashboardLayout(layout);
        const idx = list.findIndex(item => item.id === String(id));
        if (idx === -1) return list;
        const targetIdx = idx + (Number(direction) < 0 ? -1 : 1);
        if (targetIdx < 0 || targetIdx >= list.length) return list;
        const copy = list.map(x => ({ ...x }));
        const tmp = copy[idx];
        copy[idx] = copy[targetIdx];
        copy[targetIdx] = tmp;
        return copy.map((item, i) => ({ ...item, order: i + 1 }));
    }

    function getStorageKey(userId) {
        return userId ? `${LOCAL_STORAGE_PREFIX}_${userId}` : LOCAL_STORAGE_PREFIX;
    }

    function readLocalLayout(userId) {
        if (typeof localStorage === 'undefined') return null;
        try {
            const raw = localStorage.getItem(getStorageKey(userId)) || localStorage.getItem(LOCAL_STORAGE_PREFIX);
            if (!raw) return null;
            return normalizeDashboardLayout(JSON.parse(raw));
        } catch {
            return null;
        }
    }

    function writeLocalLayout(userId, layout) {
        if (typeof localStorage === 'undefined') return;
        const normalized = normalizeDashboardLayout(layout);
        try {
            const serialized = JSON.stringify({ layout: normalized });
            localStorage.setItem(LOCAL_STORAGE_PREFIX, serialized);
            if (userId) localStorage.setItem(getStorageKey(userId), serialized);
        } catch {}
    }

    let _currentLayout = cloneDefaultLayout();
    let _draftLayout = null;
    let _authListenerAttached = false;
    let _loadedUserId = null;

    function applyUserLayout(layout) {
        const normalized = normalizeDashboardLayout(layout);
        _currentLayout = normalized;
        if (typeof document === 'undefined') return normalized;
        const container = document.getElementById('view-dashboard');
        if (!container) return normalized;

        normalized.forEach(item => {
            const el = document.getElementById(item.id);
            if (!el) return;
            el.style.display = item.visible ? '' : 'none';
            container.appendChild(el);
        });

        return normalized;
    }

    async function loadAndApplyDashboardLayout(force = false) {
        const localFirst = readLocalLayout(_loadedUserId);
        if (localFirst) {
            applyUserLayout(localFirst);
        }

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
            const { data, error } = await client
                .from('profiles')
                .select('dashboard_preferences')
                .eq('id', uid)
                .maybeSingle();
            if (!error) {
                _loadedUserId = uid;
                const remoteRaw = data?.dashboard_preferences?.layout;
                if (Array.isArray(remoteRaw) && remoteRaw.length > 0) {
                    const normalized = normalizeDashboardLayout(remoteRaw);
                    writeLocalLayout(uid, normalized);
                    applyUserLayout(normalized);
                }
            }
        } catch (err) {
            console.warn('[DashboardLayout] Erro ao carregar dashboard_preferences:', err);
        }

        return _currentLayout;
    }

    async function saveDashboardLayout(layout) {
        const normalized = normalizeDashboardLayout(layout);
        applyUserLayout(normalized);

        if (typeof window === 'undefined') return normalized;
        const client = window.__supabaseClient || window.supabaseClient;
        let uid = _loadedUserId;
        if (client?.auth?.getSession) {
            const { data: sessData } = await client.auth.getSession().catch(() => ({ data: null }));
            uid = sessData?.session?.user?.id || uid;
        }
        writeLocalLayout(uid, normalized);

        if (client && uid) {
            const { error } = await client
                .from('profiles')
                .update({ dashboard_preferences: { layout: normalized } })
                .eq('id', uid);
            if (error) throw error;
        }

        return normalized;
    }

    function renderModalList() {
        const listEl = document.getElementById('dashboard-layout-modal-list');
        if (!listEl || !Array.isArray(_draftLayout)) return;

        listEl.innerHTML = _draftLayout.map((item, idx) => {
            const isFirst = idx === 0;
            const isLast = idx === _draftLayout.length - 1;
            return `
                <div class="p-3 rounded-2xl bg-slate-900/70 border border-white/10 flex items-center justify-between gap-2">
                    <label class="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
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

        _draftLayout = normalizeDashboardLayout(_currentLayout);

        modal.innerHTML = `
            <div class="bg-slate-900 w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl max-h-[90dvh] flex flex-col border border-slate-800">
                <div class="flex items-center justify-between pb-3 border-b border-slate-800">
                    <div>
                        <h3 class="text-base font-extrabold text-white">Personalizar Início</h3>
                        <p class="text-[11px] text-slate-400">Reordene os blocos com ↑ / ↓ ou oculte o que não quiser ver na Home.</p>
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
                _draftLayout = cloneDefaultLayout();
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
                        window.showActionToast('Layout da Home salvo!', 'success');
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

    return {
        DEFAULT_LAYOUT,
        normalizeDashboardLayout,
        moveLayoutItem,
        applyUserLayout,
        loadAndApplyDashboardLayout,
        saveDashboardLayout,
        openModal: openDashboardLayoutModal,
        closeModal: closeDashboardLayoutModal
    };
}));
