/**
 * quick-capture.js
 * Captura rápida de gasto por foto (cupom/comprovante) ou áudio via POST /api/parse-expense,
 * com prévia editável e confirmação explícita antes de gravar no banco.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FinanQuickCapture = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const MAX_FILE_BYTES = 4 * 1024 * 1024;
    let _selectedFile = null;
    let _previewExpense = null;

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

    function readFileAsBase64(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Falha ao ler o arquivo selecionado.'));
            reader.readAsDataURL(file);
        });
    }

    function ensureModalElement() {
        let modal = document.getElementById('quick-capture-modal');
        if (modal) return modal;

        modal = document.createElement('div');
        modal.id = 'quick-capture-modal';
        modal.className = 'fixed inset-0 bg-slate-950/85 backdrop-blur-sm z-[130] hidden items-end sm:items-center justify-center p-0 sm:p-4';
        modal.innerHTML = `
            <div class="bg-slate-900 w-full max-w-lg rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl max-h-[92dvh] flex flex-col border border-slate-800 space-y-4">
                <div class="flex items-center justify-between border-b border-slate-800 pb-3">
                    <div>
                        <h3 class="text-base font-extrabold text-white">📸 Lançar por Foto ou Áudio</h3>
                        <p class="text-[11px] text-slate-400">Envie cupom fiscal, comprovante Pix ou arquivo de áudio (máx. 4 MB).</p>
                    </div>
                    <button type="button" onclick="window.FinanQuickCapture.closeModal()" class="min-w-[40px] min-h-[40px] rounded-full bg-slate-800 text-slate-300 font-bold">✕</button>
                </div>

                <div class="space-y-3 overflow-y-auto pr-1">
                    <div>
                        <label class="text-[11px] font-bold uppercase text-slate-400 block mb-1">Foto ou Áudio</label>
                        <input id="qc-file-input" type="file" accept="image/*,audio/*"
                            class="w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:bg-[#FF2E4D] file:text-white file:font-extrabold file:cursor-pointer bg-slate-950 border border-slate-700 rounded-xl p-1.5">
                        <span id="qc-file-info" class="text-[11px] text-slate-400 block mt-1">Nenhum arquivo selecionado.</span>
                    </div>

                    <div>
                        <label for="qc-note-input" class="text-[11px] font-bold uppercase text-slate-400 block mb-1">Ou digite/complemente o gasto</label>
                        <input id="qc-note-input" type="text" placeholder="Ex: Almoço no restaurante hoje 48,90"
                            class="w-full min-h-[42px] px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:ring-2 focus:ring-[#FF2E4D]">
                    </div>

                    <button type="button" id="qc-analyze-btn" onclick="window.FinanQuickCapture.analyzeInput()"
                        class="w-full min-h-[44px] py-2.5 rounded-xl bg-gradient-to-r from-[#FF2E4D] to-[#E61937] text-white text-xs font-extrabold shadow-lg transition">
                        ✨ Analisar com IA
                    </button>

                    <div id="qc-preview-box" class="hidden p-3.5 rounded-2xl bg-slate-950 border border-emerald-500/30 space-y-2.5">
                        <span class="text-[10px] font-black uppercase tracking-wider text-emerald-400 block">Prévia extraída — confira antes de salvar</span>
                        <div class="grid grid-cols-2 gap-2.5">
                            <div>
                                <label class="text-[10px] font-bold text-slate-400 block mb-1">Valor (R$)</label>
                                <input id="qc-prev-valor" type="number" step="0.01" min="0.01" class="w-full min-h-[38px] px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700 text-xs font-extrabold text-white">
                            </div>
                            <div>
                                <label class="text-[10px] font-bold text-slate-400 block mb-1">Data</label>
                                <input id="qc-prev-data" type="date" class="w-full min-h-[38px] px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-white">
                            </div>
                        </div>
                        <div>
                            <label class="text-[10px] font-bold text-slate-400 block mb-1">Descrição</label>
                            <input id="qc-prev-desc" type="text" maxlength="120" class="w-full min-h-[38px] px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-white">
                        </div>
                        <div>
                            <label class="text-[10px] font-bold text-slate-400 block mb-1">Categoria</label>
                            <input id="qc-prev-cat" type="text" maxlength="40" class="w-full min-h-[38px] px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-white">
                        </div>
                        <button type="button" id="qc-confirm-btn" onclick="window.FinanQuickCapture.confirmAndSave()"
                            class="w-full min-h-[44px] py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold transition">
                            ✓ Confirmar e Salvar Gasto
                        </button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        const fileInput = modal.querySelector('#qc-file-input');
        fileInput?.addEventListener('change', (e) => {
            const file = e.target.files?.[0] || null;
            const infoEl = document.getElementById('qc-file-info');
            if (!file) {
                _selectedFile = null;
                if (infoEl) infoEl.textContent = 'Nenhum arquivo selecionado.';
                return;
            }
            if (file.size > MAX_FILE_BYTES) {
                _selectedFile = null;
                e.target.value = '';
                if (infoEl) infoEl.textContent = 'Arquivo maior que 4 MB. Reduza o tamanho e tente novamente.';
                return;
            }
            _selectedFile = file;
            if (infoEl) infoEl.textContent = `Selecionado: ${escapeSafe(file.name)} (${Math.round(file.size / 1024)} KB)`;
        });

        return modal;
    }

    function openModal() {
        const modal = ensureModalElement();
        _previewExpense = null;
        document.getElementById('qc-preview-box')?.classList.add('hidden');
        modal.classList.remove('hidden');
        modal.classList.add('flex');
    }

    function closeModal() {
        const modal = document.getElementById('quick-capture-modal');
        if (modal) {
            modal.classList.add('hidden');
            modal.classList.remove('flex');
        }
    }

    async function analyzeInput() {
        const note = String(document.getElementById('qc-note-input')?.value || '').trim();
        if (!_selectedFile && !note) {
            if (typeof window.showActionToast === 'function') {
                window.showActionToast('Selecione uma foto/áudio ou descreva o gasto.', 'error');
            }
            return;
        }

        const btn = document.getElementById('qc-analyze-btn');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Analisando...';
        }

        try {
            const client = window.__supabaseClient || window.supabaseClient;
            const { data: sess } = client ? await client.auth.getSession() : { data: null };
            const token = sess?.session?.access_token;
            if (!token) throw new Error('Faça login para usar a captura com IA.');

            let geminiKey = '';
            try {
                if (typeof window.fetchUserGeminiApiKey === 'function') {
                    geminiKey = String(await window.fetchUserGeminiApiKey() || '').trim();
                }
                if (!geminiKey && sess?.session?.user?.id) {
                    geminiKey = String(localStorage.getItem(`gemini_api_key_${sess.session.user.id}`) || '').trim();
                }
                if (!geminiKey) {
                    geminiKey = String(localStorage.getItem('finan_gemini_api_key') || '').trim();
                }
            } catch (_) {}

            let mediaBase64 = '';
            let mimeType = '';
            if (_selectedFile) {
                mediaBase64 = await readFileAsBase64(_selectedFile);
                mimeType = _selectedFile.type || 'image/jpeg';
            }

            const resp = await fetch('/api/parse-expense', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`,
                    ...(geminiKey ? { 'x-gemini-key': geminiKey } : {})
                },
                body: JSON.stringify({ mediaBase64, mimeType, textNote: note })
            });

            const json = await resp.json();
            if (!resp.ok || !json?.ok || !json?.expense) {
                throw new Error(json?.error || 'Falha ao analisar gasto.');
            }

            _previewExpense = json.expense;
            document.getElementById('qc-prev-valor').value = Number(json.expense.valor || 0).toFixed(2);
            document.getElementById('qc-prev-data').value = String(json.expense.data || '');
            document.getElementById('qc-prev-desc').value = String(json.expense.descricao || '');
            document.getElementById('qc-prev-cat').value = String(json.expense.categoria || 'Outros');
            document.getElementById('qc-preview-box')?.classList.remove('hidden');
        } catch (err) {
            if (typeof window.showActionToast === 'function') {
                window.showActionToast(err?.message || 'Erro ao analisar gasto.', 'error');
            }
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = '✨ Analisar com IA';
            }
        }
    }

    async function confirmAndSave() {
        const valor = Number(document.getElementById('qc-prev-valor')?.value || 0);
        const dataStr = String(document.getElementById('qc-prev-data')?.value || '').trim();
        const descricao = String(document.getElementById('qc-prev-desc')?.value || '').trim();
        const categoria = String(document.getElementById('qc-prev-cat')?.value || 'Outros').trim();

        if (!Number.isFinite(valor) || valor <= 0 || !descricao || !/^\d{4}-\d{2}-\d{2}$/.test(dataStr)) {
            if (typeof window.showActionToast === 'function') {
                window.showActionToast('Preencha valor, descrição e data válidos.', 'error');
            }
            return;
        }

        const btn = document.getElementById('qc-confirm-btn');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Salvando...';
        }

        try {
            const client = window.__supabaseClient || window.supabaseClient;
            const { data: sess } = client ? await client.auth.getSession() : { data: null };
            const uid = sess?.session?.user?.id;
            if (!uid) throw new Error('Sessão expirada.');

            const monthKey = dataStr.slice(0, 7);
            const dayNum = parseInt(dataStr.slice(8, 10), 10) || 1;
            const newId = Date.now();
            const row = {
                id: newId,
                user_id: uid,
                month: monthKey,
                day: dayNum,
                type: 'expense',
                description: descricao,
                amount: Number(valor.toFixed(2)),
                category: categoria,
                installment: '',
                paid: true,
                paid_at: dataStr,
                transaction_date: dataStr,
                entry_kind: 'SINGLE',
                show_on_home: true
            };

            const { error } = await client.from('transactions').insert(row);
            if (error) throw error;

            closeModal();
            if (typeof window.showActionToast === 'function') {
                window.showActionToast('Gasto salvo com sucesso!', 'success');
            }
            if (typeof window.syncDataFromSupabase === 'function') {
                await window.syncDataFromSupabase();
            }
            if (typeof window.renderAll === 'function') {
                window.renderAll({ isMonthSwitch: false });
            }
        } catch (err) {
            if (typeof window.showActionToast === 'function') {
                window.showActionToast(err?.message || 'Erro ao gravar gasto.', 'error');
            }
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = '✓ Confirmar e Salvar Gasto';
            }
        }
    }

    return {
        openModal,
        closeModal,
        analyzeInput,
        confirmAndSave
    };
}));
