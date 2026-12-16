// ==========================================================
// MÓDULO: CONSULTOR FINANCEIRO COM INTELIGÊNCIA ARTIFICIAL
// SIMULADOR: PARCELAR OU PAGAR À VISTA & CHAT CONSULTOR
        // ==========================================================
        // MÓDULO: CONSULTOR FINANCEIRO COM INTELIGÊNCIA ARTIFICIAL
        // SIMULADOR: PARCELAR OU PAGAR À VISTA & CHAT COM ÁUDIO / VOZ

        // ==========================================================
// MÓDULO: CONSULTOR FINANCEIRO COM INTELIGÊNCIA ARTIFICIAL
// SIMULADOR: PARCELAR OU PAGAR À VISTA & CHAT COM ÁUDIO / VOZ

        // ==========================================================
// MÓDULO: CONSULTOR FINANCEIRO COM INTELIGÊNCIA ARTIFICIAL
// SIMULADOR: PARCELAR OU PAGAR À VISTA & CHAT COM ÁUDIO / VOZ

        // ==========================================================
// MÓDULO: CONSULTOR FINANCEIRO COM INTELIGÊNCIA ARTIFICIAL
// SIMULADOR TEMPORAL: DATA DA COMPRA, RECEITAS FUTURAS & IMPACTO MÊS A MÊS

        // ==========================================================
// MÓDULO: CONSULTOR FINANCEIRO COM INTELIGÊNCIA ARTIFICIAL
// SIMULADOR TEMPORAL & PROMPT ANALÍTICO PROFUNDO (ESSENCIAL VS FÚTIL)

        // ==========================================================
// MÓDULO: CONSULTOR FINANCEIRO COM INTELIGÊNCIA ARTIFICIAL
// ARQUITETURA OFICIAL: SYSTEM PROMPT + USER PROMPT ESTRUTURADO

        // ==========================================================
// MÓDULO: CONSULTOR FINANCEIRO COM INTELIGÊNCIA ARTIFICIAL
// ARQUITETURA OFICIAL COM INTELIGÊNCIA DE CARTÃO DE CRÉDITO & FLUXO REAL
// ==========================================================

let aiChatHistory = [
    {
        role: 'assistant',
        text: 'Olá! Sou o seu Consultor e Analista de Fluxo de Caixa Pessoal. Analiso sua intenção de compra, a data de fechamento da sua fatura, o custo de oportunidade (CDI) e o saldo real projetado para dar um veredito cirúrgico e matematicamente embasado. Como posso ajudar você hoje?'
    }
];

let cachedGeminiModelName = null;
let cachedGeminiConfig = null;
window.lastGeminiError = null;
let lastAiPromptPayload = '';
let lastAiEngineUsed = 'Google Gemini';

function getStoredAiKey() {
    try {
        // 1. Prioridade absoluta: segredo carregado apenas para a sessão do próprio usuário (tabela user_private_secrets)
        const privKey = String(currentUser?._privateGeminiKey || currentUser?.settings_json?.geminiApiKey || '').trim();
        if (privKey) {
            return privKey;
        }
        // 2. Cache secundário estritamente isolado pelo ID do usuário logado
        if (currentUser?.id) {
            const scopedKey = String(localStorage.getItem(`gemini_api_key_${currentUser.id}`) || '').trim();
            if (scopedKey) {
                return scopedKey;
            }
        }
        return '';
    } catch (e) {
        return '';
    }
}

async function fetchUserGeminiApiKey() {
    try {
        // 1. Tenta obter da memória privada da sessão do usuário
        let key = String(currentUser?._privateGeminiKey || '').trim();
        if (key) {
            return key;
        }

        // 2. Busca na tabela privada user_private_secrets (RLS estrito por auth.uid() = user_id)
        if (currentUser?.id && typeof supabaseClient !== 'undefined' && supabaseClient) {
            const { data: secRow, error: secErr } = await supabaseClient
                .from('user_private_secrets')
                .select('gemini_api_key')
                .eq('user_id', currentUser.id)
                .maybeSingle();

            if (!secErr && secRow?.gemini_api_key) {
                const privKey = String(secRow.gemini_api_key || '').trim();
                if (privKey) {
                    currentUser._privateGeminiKey = privKey;
                    localStorage.setItem(`gemini_api_key_${currentUser.id}`, privKey);
                    return privKey;
                }
            }

            // Migração automática caso exista chave legada em settings_json
            const legacyKey = String(currentUser?.settings_json?.geminiApiKey || '').trim();
            if (legacyKey) {
                currentUser._privateGeminiKey = legacyKey;
                await supabaseClient.from('user_private_secrets').upsert({
                    user_id: currentUser.id,
                    gemini_api_key: legacyKey,
                    updated_at: getSaoPauloTimestamp()
                }, { onConflict: 'user_id' });
                if (currentUser.settings_json) {
                    delete currentUser.settings_json.geminiApiKey;
                }
                return legacyKey;
            }
        }

        // 3. Fallback para o cache local escopado do usuário
        if (currentUser?.id) {
            const cached = String(localStorage.getItem(`gemini_api_key_${currentUser.id}`) || '').trim();
            if (cached) {
                currentUser._privateGeminiKey = cached;
                return cached;
            }
        }
        return '';
    } catch (err) {
        console.warn('Erro ao buscar chave Gemini privada do usuário:', err);
        return getStoredAiKey();
    }
}

async function openAiKeySettingsModal() {
    const modal = document.getElementById('ai-key-modal');
    const input = document.getElementById('ai-gemini-key-input');
    if (modal) {
        const currentKey = await fetchUserGeminiApiKey();
        if (input) input.value = currentKey || '';
        modal.classList.remove('hidden');
        modal.classList.add('flex');
    }
}

function closeAiKeySettingsModal() {
    const modal = document.getElementById('ai-key-modal');
    if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }
}

async function saveAiKeySettings() {
    const input = document.getElementById('ai-gemini-key-input');
    const keyVal = (input?.value || '').trim();
    cachedGeminiModelName = null;
    try {
        localStorage.removeItem('gemini_api_key');
        localStorage.removeItem('google_ai_key');

        if (keyVal) {
            if (currentUser?.id) {
                currentUser._privateGeminiKey = keyVal;
                localStorage.setItem(`gemini_api_key_${currentUser.id}`, keyVal);
                await supabaseClient.from('user_private_secrets').upsert({
                    user_id: currentUser.id,
                    gemini_api_key: keyVal,
                    updated_at: getSaoPauloTimestamp()
                }, { onConflict: 'user_id' });
                if (currentUser.settings_json && 'geminiApiKey' in currentUser.settings_json) {
                    delete currentUser.settings_json.geminiApiKey;
                    await supabaseClient.from('profiles').update({
                        settings_json: currentUser.settings_json,
                        updated_at: getSaoPauloTimestamp()
                    }).eq('id', currentUser.id);
                }
            }
            window.lastGeminiError = null;
            if (typeof showSystemAlert === 'function') {
                showSystemAlert('Chave de API do Gemini salva no seu cofre privado!', 'success');
            }
        } else {
            if (currentUser?.id) {
                delete currentUser._privateGeminiKey;
                localStorage.removeItem(`gemini_api_key_${currentUser.id}`);
                await supabaseClient.from('user_private_secrets').delete().eq('user_id', currentUser.id);
            }
            if (currentUser?.id && currentUser.settings_json && 'geminiApiKey' in currentUser.settings_json) {
                delete currentUser.settings_json.geminiApiKey;
                await supabaseClient.from('profiles').update({
                    settings_json: currentUser.settings_json,
                    updated_at: getSaoPauloTimestamp()
                }).eq('id', currentUser.id);
            }
            if (typeof showSystemAlert === 'function') {
                showSystemAlert('Chave removida do seu perfil. O Consultor IA continuará operando através do motor analítico de regras financeiras.', 'info');
            }
        }
    } catch (e) {
        console.error('Erro ao salvar chave da IA:', e);
    }
    closeAiKeySettingsModal();
    refreshAiAdvisorView();
}


        function populateAiSimPaymentSelect() {
            const sel = document.getElementById('ai-sim-payment-method');
            if (!sel) return;
            const currentVal = sel.value;

            let html = '';
            if (Array.isArray(savedCards) && savedCards.length > 0) {
                savedCards.forEach(c => {
                    const linkedBank = banks.find(b => String(b.id) === String(c.bankId));
                    const bankLabel = linkedBank ? ` [${linkedBank.name}]` : '';
                    html += `<option value="card_${escapeHtml(c.id)}" data-closing="${c.closingDay}" data-due="${c.dueDay}">💳 ${escapeHtml(c.name || 'Cartão')}${bankLabel} (Virada dia ${c.closingDay} • Vence dia ${c.dueDay})</option>`;
                });
                html += '<option value="credit_manual">💳 Outro Cartão (Digitar datas manualmente)</option>';
            } else {
                html += '<option value="credit">💳 Cartão de Crédito</option>';
            }
            html += '<option value="cash">💵 Pix / Débito / À Vista</option>';

            sel.innerHTML = html;
            if (currentVal && sel.querySelector(`option[value="${currentVal}"]`)) {
                sel.value = currentVal;
            } else {
                sel.selectedIndex = 0;
            }
            onAiSimPaymentMethodChange();
        }

        function onAiSimPaymentMethodChange() {
            const sel = document.getElementById('ai-sim-payment-method');
            const configBox = document.getElementById('ai-sim-card-config-box');
            const closingInput = document.getElementById('ai-sim-card-closing');
            const dueInput = document.getElementById('ai-sim-card-due');
            if (!sel) return;

            const selectedVal = sel.value;
            const isCash = selectedVal === 'cash';
            if (configBox) {
                configBox.style.display = isCash ? 'none' : '';
            }

            if (selectedVal.startsWith('card_')) {
                const cardId = selectedVal.replace(/^card_/, '');
                const card = savedCards.find(c => String(c.id) === String(cardId));
                if (card) {
                    if (closingInput) closingInput.value = String(card.closingDay || 3).padStart(2, '0');
                    if (dueInput) dueInput.value = String(card.dueDay || 7).padStart(2, '0');
                }
            } else if (selectedVal === 'credit_manual' || selectedVal === 'credit') {
                if (closingInput && !closingInput.value) closingInput.value = localStorage.getItem('ai_sim_card_closing') || '03';
                if (dueInput && !dueInput.value) dueInput.value = localStorage.getItem('ai_sim_card_due') || '07';
            }
        }

function toggleAiCardSettingsUI() {
    const methodSelect = document.getElementById('ai-sim-payment-method');
    const configBox = document.getElementById('ai-sim-card-config-box');
    if (!configBox) return;
    const isCredit = (methodSelect?.value || 'credit') === 'credit';
    configBox.style.display = isCredit ? '' : 'none';
}

function refreshAiAdvisorView() {
    const keyLabel = document.getElementById('ai-key-status-label');
    const hasKey = Boolean(getStoredAiKey());
    if (keyLabel) {
        keyLabel.textContent = hasKey ? 'Chave Ativa (Gemini)' : 'Configurar Chave';
    }

    // Carrega dados salvos do cartão (fechamento e vencimento)
    const closingInput = document.getElementById('ai-sim-card-closing');
    const dueInput = document.getElementById('ai-sim-card-due');
        const defaultClosing = (Array.isArray(savedCards) && savedCards[0]?.closingDay) ? String(savedCards[0].closingDay).padStart(2, '0') : '03';
    const defaultDue = (Array.isArray(savedCards) && savedCards[0]?.dueDay) ? String(savedCards[0].dueDay).padStart(2, '0') : '10';
    if (closingInput && !closingInput.value) {
        closingInput.value = localStorage.getItem('ai_sim_card_closing') || defaultClosing;
    }
    if (dueInput && !dueInput.value) {
        dueInput.value = localStorage.getItem('ai_sim_card_due') || defaultDue;
    }
    if (dueInput && !dueInput.value) {
        dueInput.value = localStorage.getItem('ai_sim_card_due') || '10';
    }

    toggleAiCardSettingsUI();
    renderAiChatMessages();
    if (window.lucide) window.lucide.createIcons();
}

function parseSimValue(inputVal) {
    if (typeof inputVal === 'number') return inputVal;
    if (!inputVal) return 0;
    let s = String(inputVal).trim();
    s = s.replace(/[^0-9.,]/g, '');
    if (s.includes(',') && s.includes('.')) {
        s = s.split('.').join('').replace(',', '.');
    } else if (s.includes(',')) {
        s = s.replace(',', '.');
    }
    const val = parseFloat(s);
    return isNaN(val) ? 0 : val;
}

function maskMoney(input) {
    if (!input) return;
    const digits = String(input.value || '').replace(/\D/g, '');
    if (!digits) {
        input.value = '';
        return;
    }
    const numberVal = parseInt(digits, 10) / 100;
    input.value = numberVal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
window.maskMoney = maskMoney;

function formatSimMoney(num) {
    return Number(num || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function buildFinancialAiContext(targetDateStr) {
    const baseDate = targetDateStr ? targetDateStr.slice(0, 7) : null;
    const curMonth = (Array.isArray(MONTHS) && MONTHS[currentMonthIndex]) ? MONTHS[currentMonthIndex] : (MONTHS?.[0] || { key: '2026-11', label: 'Nov 2026' });
    const curMonthKey = baseDate || curMonth.key || '2026-11';

    const effBanks = (typeof getEffectiveBanks === 'function') ? getEffectiveBanks() : (Array.isArray(banks) ? banks : []);
    let totalBankBalance = 0;
    let totalReserveBalance = 0;

    effBanks.forEach(b => {
        let bal = 0;
        if (typeof computeBankMetricsForMonth === 'function') {
            const m = computeBankMetricsForMonth(b, curMonthKey);
            bal = Number(m.currentBalance || 0);
        } else {
            bal = Number(b.initialBalance || 0);
        }
        const isInc = (typeof isBankIncludedInTotal === 'function') ? isBankIncludedInTotal(b) : (b.sum_in_total !== false);
        if (isInc) {
            totalBankBalance += bal;
        } else {
            totalReserveBalance += bal;
        }
    });

    // Utiliza exatamente a mesma fonte de lançamentos visíveis da Visão Mensal (sem duplicar compras de cartão com faturas consolidadas)
    const monthTxs = (typeof getHomeVisibleTransactions === 'function')
        ? getHomeVisibleTransactions(curMonthKey)
        : ((typeof getEffectiveTransactions === 'function' ? getEffectiveTransactions() : (Array.isArray(transactions) ? transactions : [])).filter(t => {
            if (!t) return false;
            const mKey = (typeof normalizeMonthKey === 'function') ? normalizeMonthKey(t.month, curMonthKey) : (t.month || curMonthKey);
            return mKey === curMonthKey && !t.isInitialBalance && !t.isBalanceAdjustment;
        }));

    const incomes = monthTxs.filter(t => t.type === 'income');
    const expenses = monthTxs.filter(t => t.type === 'expense');

    const totalIncome = Number(incomes.reduce((a, b) => a + Number(b.amount || 0), 0).toFixed(2));
    const totalExpense = Number(expenses.reduce((a, b) => {
        if (b.isConsolidatedBill) {
            return a + Number(b.total_amount ?? b.invoiceTotal ?? b.amount ?? 0);
        }
        return a + Number(b.amount || 0);
    }, 0).toFixed(2));

    const paidIncome = Number(incomes.filter(t => t.paid).reduce((a, b) => a + Number(b.amount || 0), 0).toFixed(2));
    const paidExpense = Number(expenses.reduce((a, b) => {
        if (b.isConsolidatedBill) {
            const bTot = Number(b.total_amount ?? b.invoiceTotal ?? b.amount ?? 0);
            const bPaid = Number(b.paid_amount ?? b.paidAmount ?? (b.paid ? bTot : 0));
            return a + Math.min(bTot, Math.max(0, bPaid));
        }
        return a + (b.paid ? Number(b.amount || 0) : 0);
    }, 0).toFixed(2));

    const pendingIncome = Number(Math.max(0, totalIncome - paidIncome).toFixed(2));
    const pendingExpense = Number(Math.max(0, totalExpense - paidExpense).toFixed(2));

    // Saldo projetado fim do mês (Sobra Livre Projetada) e Saldo Líquido Imediato Hoje em Conta
    const projectedMonthBalance = Number((totalBankBalance + pendingIncome - pendingExpense).toFixed(2));
    const monthlySurplus = Number((totalIncome - totalExpense).toFixed(2));

    return {
        curMonthKey,
        currentMonthLabel: (MONTHS.find(m => m.key === curMonthKey)?.label) || curMonthKey,
        totalBankBalance: Number(totalBankBalance.toFixed(2)),
        totalReserveBalance: Number(totalReserveBalance.toFixed(2)),
        totalIncome,
        totalExpense,
        paidIncome,
        paidExpense,
        pendingIncome,
        pendingExpense,
        projectedMonthBalance,
        monthlySurplus
    };
}

// Projeção temporal levando em consideração a virada do cartão e o saldo projetado real
function projectInstallmentTimeline(startMonthKey, installmentsCount, actualInstallment, startOffset = 0, initialProjectedBalance = null) {
    const timeline = [];
    const numInst = Math.max(1, installmentsCount || 1);

    for (let i = 0; i < numInst; i++) {
        // Se a fatura já fechou, a primeira parcela (i=0) cai em startOffset=1 mês à frente
        const delta = i + startOffset;
        const targetMonthKey = (typeof addMonthsToKey === 'function') ? addMonthsToKey(startMonthKey, delta) : startMonthKey;
        if (typeof ensureMonthExists === 'function') ensureMonthExists(targetMonthKey, true);

        const mObj = (Array.isArray(MONTHS) ? MONTHS.find(m => m.key === targetMonthKey) : null) || { key: targetMonthKey, label: targetMonthKey };

        const mTxs = (typeof getHomeVisibleTransactions === 'function')
            ? getHomeVisibleTransactions(targetMonthKey)
            : ((typeof getEffectiveTransactions === 'function' ? getEffectiveTransactions() : (Array.isArray(transactions) ? transactions : [])).filter(t => {
                if (!t) return false;
                const mk = (typeof normalizeMonthKey === 'function') ? normalizeMonthKey(t.month, '2026-11') : t.month;
                return mk === targetMonthKey && !t.isInitialBalance && !t.isBalanceAdjustment;
            }));

        const monthIncome = Number(mTxs.filter(t => t.type === 'income').reduce((a, b) => a + Number(b.amount || 0), 0).toFixed(2));
        const monthExpense = Number(mTxs.filter(t => t.type === 'expense').reduce((a, b) => {
            if (b.isConsolidatedBill) return a + Number(b.total_amount ?? b.invoiceTotal ?? b.amount ?? 0);
            return a + Number(b.amount || 0);
        }, 0).toFixed(2));

        // Para o mês atual (delta === 0), a sobra base é o SALDO PROJETADO REAL em caixa (considerando pagos vs pendentes)
        // Para os meses futuros (delta > 0), a sobra base é Receitas Previstas - Despesas Planejadas
        let baseSurplus = (delta === 0 && initialProjectedBalance !== null)
            ? Number(initialProjectedBalance.toFixed(2))
            : Number((monthIncome - monthExpense).toFixed(2));

        const surplusWithNewInstallment = Number((baseSurplus - actualInstallment).toFixed(2));

        timeline.push({
            installmentIndex: i + 1,
            monthKey: targetMonthKey,
            monthLabel: mObj.label,
            monthIncome,
            monthExpense,
            baseSurplus,
            newInstallment: Number(actualInstallment.toFixed(2)),
            surplusWithNewInstallment,
            isNegative: surplusWithNewInstallment < -0.01
        });
    }

    return timeline;
}

// Projeção dos próximos 6 meses do usuário com fallback de recorrência caso meses futuros ainda não tenham receitas lançadas
function getNextSixMonthsSummary(startMonthKey, baseMonthContext = null) {
    const list = [];
    for (let i = 1; i <= 6; i++) {
        const targetKey = (typeof addMonthsToKey === 'function') ? addMonthsToKey(startMonthKey, i) : startMonthKey;
        if (typeof ensureMonthExists === 'function') ensureMonthExists(targetKey, true);
        const mObj = (Array.isArray(MONTHS) ? MONTHS.find(m => m.key === targetKey) : null) || { key: targetKey, label: targetKey };

        const mTxs = (typeof getHomeVisibleTransactions === 'function')
            ? getHomeVisibleTransactions(targetKey)
            : ((typeof getEffectiveTransactions === 'function' ? getEffectiveTransactions() : (Array.isArray(transactions) ? transactions : [])).filter(t => {
                if (!t) return false;
                const mk = (typeof normalizeMonthKey === 'function') ? normalizeMonthKey(t.month, '2026-11') : t.month;
                return mk === targetKey && !t.isInitialBalance && !t.isBalanceAdjustment;
            }));

        let rec = Number(mTxs.filter(t => t.type === 'income').reduce((a, b) => a + Number(b.amount || 0), 0).toFixed(2));
        // Se o mês futuro ainda não tem receita cadastrada, projeta com base na receita recorrente do mês base para evitar sobra artificialmente negativa
        if (rec === 0 && baseMonthContext && Number(baseMonthContext.totalIncome) > 0) {
            rec = Number(baseMonthContext.totalIncome.toFixed(2));
        }
        const desp = Number(mTxs.filter(t => t.type === 'expense').reduce((a, b) => {
            if (b.isConsolidatedBill) return a + Number(b.total_amount ?? b.invoiceTotal ?? b.amount ?? 0);
            return a + Number(b.amount || 0);
        }, 0).toFixed(2));
        const sobra = Number((rec - desp).toFixed(2));

        list.push({
            idx: i,
            monthKey: targetKey,
            nome: mObj.label,
            rec,
            desp,
            sobra
        });
    }
    return list;
}


// =========================================================================
// SYSTEM PROMPT OFICIAL - CONSULTOR ESTRATEGISTA DE FINANÇAS PESSOAIS (PASSO 2)
// MOTOR DE CÁLCULO E ANÁLISE ESTRATÉGICA (5 EVOLUÇÕES & JSON ESTRUTURADO)
// =========================================================================

// Variáveis de estado global para interação dinâmica dos cards e sliders
let currentSimData = null;
let currentSimContext = null;
let currentSimActiveScenario = 'jogadaDeMestreIA';

// =========================================================================
// SIMULADOR IA v2 — INÍCIO (helpers)
// Princípio: o CÓDIGO calcula (juros, taxa implícita, impacto no caixa de cada opção);
// a IA só JULGA (o que é o item, vida útil, essencial?, qual opção escolher) e escreve o texto.
// =========================================================================
const SIM_CDI_MENSAL = 0.0085;
const SIM_DECISOES_VALIDAS = ['PAGAR_A_VISTA', 'PARCELAR_COMO_SIMULADO', 'NEGOCIAR_E_PARCELAR', 'ENTRADA_E_PARCELAS', 'ADIAR_COMPRA', 'REPROVAR'];

function simRound2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
}

function simMonthLabel(key) {
    const k = String(key || '');
    return /^\d{4}-\d{2}$/.test(k) ? `${k.slice(5, 7)}/${k.slice(0, 4)}` : (k || '-');
}

/** Meses entre a data da compra e o vencimento da 1ª parcela (mín. 0,25). Sem cartão: 1. */
function computeFirstInstallmentDelayMonths(simDateStr, cardInfo) {
    try {
        if (!cardInfo || !cardInfo.isCredit || !cardInfo.firstBillMonthKey) return 1;
        const [y, m, d] = String(simDateStr || '').split('-').map(Number);
        const [fy, fm] = String(cardInfo.firstBillMonthKey).split('-').map(Number);
        if (!y || !m || !d || !fy || !fm) return 1;
        const purchase = Date.UTC(y, m - 1, d);
        const due = Date.UTC(fy, fm - 1, Number(cardInfo.dueDay) || 1);
        const months = (due - purchase) / (1000 * 60 * 60 * 24 * 30.4375);
        return Math.max(0.25, Math.min(months, 4));
    } catch (_) {
        return 1;
    }
}

/**
 * Taxa de juros mensal IMPLÍCITA no parcelamento: acha i tal que o valor presente das parcelas
 * (descontadas a i, com a 1ª parcela daqui a `delay` meses) seja igual ao preço à vista.
 * Retorna 0 se não há juros.
 */
function computeImplicitMonthlyRate(cashPrice, installmentValue, n, delay) {
    if (!(cashPrice > 0) || !(installmentValue > 0) || !(n >= 1)) return 0;
    const d = Number.isFinite(delay) ? delay : 1;
    const pv = (i) => {
        let s = 0;
        for (let k = 0; k < n; k++) s += installmentValue / Math.pow(1 + i, d + k);
        return s;
    };
    if (pv(0) <= cashPrice + 0.005) return 0;
    let lo = 0, hi = 1;
    for (let it = 0; it < 80; it++) {
        const mid = (lo + hi) / 2;
        if (pv(mid) > cashPrice) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
}

/**
 * Teto justo de negociação: o MAIOR total parcelado que ainda não perde para deixar o dinheiro
 * rendendo no CDI. Leva em conta que as parcelas são pagas ao longo do tempo (não tudo no final).
 */
function computeFairInstallmentTotal(cashPrice, n, rate, delay) {
    const d = Number.isFinite(delay) ? delay : 1;
    let annuity = 0;
    for (let k = 0; k < n; k++) annuity += 1 / Math.pow(1 + rate, d + k);
    return simRound2(n * (cashPrice / annuity));
}

/** Média das despesas dos últimos meses (para não superestimar a sobra de meses futuros ainda sem lançamentos). */
function computeHistoricalMonthlyExpense(startMonthKey, monthsBack = 3) {
    try {
        if (typeof getHomeVisibleTransactions !== 'function' || typeof addMonthsToKey !== 'function') return 0;
        const totals = [];
        for (let k = 1; k <= monthsBack; k++) {
            const key = addMonthsToKey(startMonthKey, -k);
            const txs = getHomeVisibleTransactions(key) || [];
            const total = txs
                .filter(t => t && t.type === 'expense')
                .reduce((a, b) => a + (b.isConsolidatedBill
                    ? Number(b.total_amount ?? b.invoiceTotal ?? b.amount ?? 0)
                    : Number(b.amount || 0)), 0);
            if (total > 0) totals.push(total);
        }
        return totals.length ? simRound2(totals.reduce((a, b) => a + b, 0) / totals.length) : 0;
    } catch (_) {
        return 0;
    }
}

/**
 * Monta as opções reais que a IA pode escolher, cada uma com o impacto EXATO no caixa
 * (mês atual e pior mês futuro). A IA nunca inventa número: ela escolhe uma destas.
 */
function buildPurchaseDecisionOptions(cashPrice, installmentTotal, numInst, ctx, cardInfo, projecao, base, mediaSobra, taxaMensal, delay) {
    const startKey = ctx.curMonthKey;
    const startOffset = Number(cardInfo?.startOffset || 0);
    const sobraAtual = Number(base.sobraLivreMesAtual || 0);
    const jurosTotais = Math.max(0, installmentTotal - cashPrice);
    const byKey = {};
    (projecao || []).forEach(m => { byKey[m.monthKey] = Number(m.sobraConservadora); });
    const monthKeyOf = (offset) => (typeof addMonthsToKey === 'function' ? addMonthsToKey(startKey, offset) : startKey);

    const build = (id, titulo, entrada, k, valorParcela, custoTotalFixo, dependeDaLoja) => {
        entrada = simRound2(entrada);
        valorParcela = simRound2(valorParcela);
        let impactoAtual = entrada;
        let menor = null;
        let mesMenor = null;
        for (let j = 0; j < k; j++) {
            const key = monthKeyOf(startOffset + j);
            if (key === startKey) { impactoAtual += valorParcela; continue; }
            const sobraMes = Object.prototype.hasOwnProperty.call(byKey, key) ? byKey[key] : mediaSobra;
            const s = sobraMes - valorParcela;
            if (menor === null || s < menor) { menor = s; mesMenor = key; }
        }
        const sobraMesAtualApos = simRound2(sobraAtual - impactoAtual);
        const menorSobraFutura = menor === null ? null : simRound2(menor);
        const custoTotal = simRound2(custoTotalFixo !== undefined ? custoTotalFixo : entrada + valorParcela * k);
        // Se o mês atual JÁ está negativo, o que importa é a compra não piorar o mês atual (ex.: 1ª parcela só no mês seguinte).
        const naoPioraMesAtual = impactoAtual <= 0.005;
        const cabeMesAtual = sobraMesAtualApos >= 0 || naoPioraMesAtual;
        const cabeFuturo = menorSobraFutura === null || menorSobraFutura >= 0;
        return {
            id,
            titulo,
            entrada,
            parcelas: k,
            valorParcela,
            custoTotal,
            jurosVsAVista: simRound2(custoTotal - cashPrice),
            impactoMesAtual: simRound2(impactoAtual),
            sobraMesAtualApos,
            menorSobraFutura,
            mesMenorSobra: mesMenor,
            cabe: cabeMesAtual && cabeFuturo,
            folgaSegura: (sobraAtual > 0 ? sobraMesAtualApos >= sobraAtual * 0.20 : naoPioraMesAtual) && cabeFuturo,
            dependeDaLoja: Boolean(dependeDaLoja),
            mesAtualJaNegativo: sobraAtual < 0
        };
    };

    const opcoes = [];
    opcoes.push(build('A_VISTA', 'Pagar 100% à vista (PIX/débito)', cashPrice, 0, 0, cashPrice, false));
    opcoes.push(build(
        'SIMULACAO',
        `Parcelar como simulado (${numInst}x de ${formatSimMoney(installmentTotal / numInst)})`,
        0, numInst, installmentTotal / numInst, installmentTotal, false
    ));

    // Plano B realista: parcelar em MENOS vezes mantendo a mesma taxa de juros que a loja cobra (estimativa).
    if (taxaMensal > 0 && jurosTotais > 0.01) {
        [2, 3, 4, 6].filter(k => k < numInst).forEach(k => {
            let anuidade = 0;
            for (let j = 0; j < k; j++) anuidade += 1 / Math.pow(1 + taxaMensal, delay + j);
            const parcelaK = cashPrice / anuidade;
            opcoes.push(build(
                `LOJA_${k}X`,
                `Parcelar em ${k}x mantendo a taxa da loja (estimativa)`,
                0, k, parcelaK, parcelaK * k, false
            ));
        });
    }

    [1, 2, 3, 4, 6, 10, 12]
        .filter(k => k <= Math.max(numInst, 3))
        .filter(k => !(k === numInst && jurosTotais <= 0.01))
        .forEach(k => {
            opcoes.push(build(
                `NEGOCIAR_${k}X`,
                k === 1
                    ? '1x no cartão pelo preço à vista (negociar)'
                    : `${k}x sem juros pelo preço à vista (negociar)`,
                0, k, cashPrice / k, cashPrice, true
            ));
        });

    const entradaH = Number(base.entradaSugerida || 0);
    const kH = Math.max(1, Number(base.parcelasRecomendadas || 1));
    if (entradaH > 0 && entradaH < cashPrice) {
        opcoes.push(build(
            `ENTRADA_${kH}X`,
            `${formatSimMoney(entradaH)} de entrada + ${kH}x no cartão (sem juros, negociar)`,
            entradaH, kH, (cashPrice - entradaH) / kH, cashPrice, true
        ));
    }
    return opcoes;
}

/**
 * Wrapper: usa o pré-cálculo original (computePurchaseFinancialPreMathBase) e acrescenta o que faltava:
 * taxa implícita real, projeção conservadora do caixa e as opções com impacto exato.
 */
function computePurchaseFinancialPreMath(itemName, cashPrice, installmentTotal, installmentsCount, simDateStr, ctx, cardInfo, sixMonthsSummary, schedule) {
    const base = computePurchaseFinancialPreMathBase(itemName, cashPrice, installmentTotal, installmentsCount, simDateStr, ctx, cardInfo, sixMonthsSummary, schedule);
    const numInst = Math.max(1, installmentsCount || 1);
    const parcela = installmentTotal / numInst;
    const delay = computeFirstInstallmentDelayMonths(simDateStr, cardInfo);
    const taxa = computeImplicitMonthlyRate(cashPrice, parcela, numInst, delay);

    const hist = computeHistoricalMonthlyExpense(ctx.curMonthKey);
    const projecao = (sixMonthsSummary || []).map(m => ({
        ...m,
        despesaHistoricaMedia: hist,
        sobraConservadora: simRound2(Number(m.rec || 0) - Math.max(Number(m.desp || 0), hist))
    }));
    const mediaConservadora = projecao.length
        ? simRound2(projecao.reduce((a, m) => a + m.sobraConservadora, 0) / projecao.length)
        : base.mediaSobraFutura;

    const opcoes = buildPurchaseDecisionOptions(cashPrice, installmentTotal, numInst, ctx, cardInfo, projecao, base, mediaConservadora, taxa, delay);

    return {
        ...base,
        mediaSobraFuturaRegistrada: base.mediaSobraFutura,
        // A partir daqui toda a UI, o banco e a IA usam a média CONSERVADORA (considera o gasto histórico).
        // Para voltar ao comportamento antigo, troque por: mediaSobraFutura: base.mediaSobraFutura
        mediaSobraFutura: mediaConservadora,
        taxaImplicitaMes: Number((taxa * 100).toFixed(3)),
        delayPrimeiraParcelaMeses: Number(delay.toFixed(2)),
        despesaHistoricaMedia: hist,
        projecaoConservadora: projecao,
        opcoes
    };
}

function buildSimulationResponseSchema(preMath) {
    const ids = (preMath.opcoes || []).map(o => o.id).concat(['NENHUMA']);
    const itemProps = {
        categoria: { type: 'STRING' },
        essencial: { type: 'BOOLEAN' },
        vidaUtilMeses: { type: 'INTEGER' },
        exigeInstalacao: { type: 'BOOLEAN' },
        custoInstalacaoMin: { type: 'NUMBER' },
        custoInstalacaoMax: { type: 'NUMBER' },
        observacao: { type: 'STRING' }
    };
    const order = [
        'raciocinio', 'item', 'decisao', 'opcaoEscolhidaId', 'vereditoTitulo', 'vereditoResumo',
        'observacaoAVista', 'observacaoSimulacao', 'explicacaoJogada', 'planoB',
        'scriptBarganhaBalcao', 'alertaSazonalidade', 'alertaCustoAcoplado'
    ];
    return {
        type: 'OBJECT',
        properties: {
            raciocinio: { type: 'STRING', description: 'Raciocínio passo a passo (5 a 8 frases). Preencha antes de decidir.' },
            item: { type: 'OBJECT', properties: itemProps, required: Object.keys(itemProps), propertyOrdering: Object.keys(itemProps) },
            decisao: { type: 'STRING', enum: SIM_DECISOES_VALIDAS },
            opcaoEscolhidaId: { type: 'STRING', enum: ids },
            vereditoTitulo: { type: 'STRING' },
            vereditoResumo: { type: 'STRING' },
            observacaoAVista: { type: 'STRING' },
            observacaoSimulacao: { type: 'STRING' },
            explicacaoJogada: { type: 'STRING' },
            planoB: { type: 'STRING', description: 'O que fazer se a loja não negociar: qual opção que não depende da loja escolher, com o custo de juros em R$.' },
            scriptBarganhaBalcao: { type: 'STRING' },
            alertaSazonalidade: { type: 'STRING' },
            alertaCustoAcoplado: { type: 'STRING' }
        },
        required: order,
        propertyOrdering: order
    };
}

function parseAiDecisionResponse(rawText) {
    if (!rawText || typeof rawText !== 'string') return null;
    const clean = rawText.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const a = clean.indexOf('{');
    const b = clean.lastIndexOf('}');
    if (a === -1 || b <= a) return null;
    try {
        const parsed = JSON.parse(clean.slice(a, b + 1));
        return (parsed && typeof parsed === 'object' && parsed.decisao) ? parsed : null;
    } catch (err) {
        console.warn('Falha no JSON.parse da decisão da IA:', err, clean);
        return null;
    }
}

function simDecisionFromOptionId(id) {
    const s = String(id || '');
    if (s === 'A_VISTA') return 'PAGAR_A_VISTA';
    if (s === 'SIMULACAO' || s.startsWith('LOJA_')) return 'PARCELAR_COMO_SIMULADO';
    if (s.startsWith('NEGOCIAR_')) return 'NEGOCIAR_E_PARCELAR';
    if (s.startsWith('ENTRADA_')) return 'ENTRADA_E_PARCELAS';
    return null;
}

function simBestFeasibleOption(opcoes, vidaUtilMeses) {
    let ok = (opcoes || []).filter(o => o.cabe);
    if (vidaUtilMeses > 0) {
        const dentroDoPrazo = ok.filter(o => o.parcelas / vidaUtilMeses <= 0.5);
        if (dentroDoPrazo.length) ok = dentroDoPrazo;
    }
    if (!ok.length) return null;
    const folga = (o) => (o.menorSobraFutura === null ? 1e12 : o.menorSobraFutura);
    // 1º folga segura, 2º que NÃO dependa da loja aceitar, 3º menor custo total, 4º maior sobra no PIOR mês futuro
    ok.sort((a, b) => (Number(b.folgaSegura) - Number(a.folgaSegura)) || (Number(a.dependeDaLoja) - Number(b.dependeDaLoja)) || (a.custoTotal - b.custoTotal) || (folga(b) - folga(a)));
    return ok[0];
}

function computeSimulationScore(decisao, opcao, vidaUtilMeses, essencial, cashPrice) {
    if (decisao === 'REPROVAR') return 15;
    if (decisao === 'ADIAR_COMPRA') return 30;
    if (!opcao) return 50;
    let score = 100;
    const jurosPct = cashPrice > 0 ? (Math.max(0, opcao.jurosVsAVista) / cashPrice) * 100 : 0;
    score -= Math.min(40, jurosPct * 2);
    if (!opcao.folgaSegura) score -= 15;
    const pctVida = vidaUtilMeses > 0 ? opcao.parcelas / vidaUtilMeses : 0;
    if (pctVida > 0.5) score -= 20; else if (pctVida > 0.35) score -= 8;
    if (essencial === false) score -= 5;
    return Math.max(5, Math.min(98, Math.round(score)));
}

/**
 * Converte a decisão da IA (schema novo) para o formato que a UI já consome (cardsComparativos/analiseTatica),
 * validando a escolha contra as opções reais. Devolve null se a resposta for inutilizável.
 */
function convertAiDecisionToSimulationResult(rawText, preMath, cashPrice, installmentTotal, installmentsCount) {
    const ai = parseAiDecisionResponse(rawText);
    if (!ai) return null;

    const numInst = Math.max(1, installmentsCount || 1);
    const opcoes = preMath.opcoes || [];
    const item = (ai.item && typeof ai.item === 'object') ? ai.item : {};
    const essencial = item.essencial !== false;
    const notes = [];
    const vidaUtil = Number(item.vidaUtilMeses) > 0 ? Number(item.vidaUtilMeses) : Number(preMath.vidaUtilMeses || 36);

    let decisao = SIM_DECISOES_VALIDAS.includes(ai.decisao) ? ai.decisao : null;
    let opcao = opcoes.find(o => o.id === ai.opcaoEscolhidaId) || null;
    const semOpcao = decisao === 'ADIAR_COMPRA' || decisao === 'REPROVAR';
    const melhor = simBestFeasibleOption(opcoes, vidaUtil);

    if (decisao === 'REPROVAR' && melhor) {
        // A IA reprovou, mas existe opção que cabe no caixa: incoerente com a regra 1.
        notes.push(`Ajuste de segurança: existe uma opção que cabe no caixa (${melhor.titulo}).`);
        decisao = null;
        opcao = melhor;
    }

    if (decisao !== 'ADIAR_COMPRA' && decisao !== 'REPROVAR') {
        if (!opcao) {
            opcao = melhor;
            if (opcao) notes.push(`Ajuste de segurança: a opção escolhida era inválida; usamos "${opcao.titulo}".`);
        } else if (!opcao.cabe) {
            if (melhor) {
                const onde = opcao.sobraMesAtualApos < 0 ? 'o mês atual' : simMonthLabel(opcao.mesMenorSobra);
                notes.push(`Ajuste de segurança: "${opcao.titulo}" deixaria ${onde} no negativo; trocamos por "${melhor.titulo}".`);
                opcao = melhor;
            } else {
                decisao = essencial ? 'REPROVAR' : 'ADIAR_COMPRA';
                opcao = null;
            }
        }
        if (opcao && decisao !== 'ADIAR_COMPRA' && decisao !== 'REPROVAR') decisao = simDecisionFromOptionId(opcao.id);
        if (!opcao && !decisao) decisao = essencial ? 'REPROVAR' : 'ADIAR_COMPRA';
    }
    if (!decisao) return null;

    const prazoRef = opcao ? Math.max(opcao.parcelas, 0) : numInst;
    const pctVida = Math.min(100, Math.round((prazoRef / vidaUtil) * 100));
    const statusVidaUtil = pctVida <= 35
        ? `Prazo Saudável (Quita em ${pctVida}% da vida útil)`
        : (pctVida <= 65
            ? `Atenção Moderada (Quita em ${pctVida}% da vida útil)`
            : `Alerta: Comprometimento excessivo (${pctVida}% da vida útil)`);

    const tagPorDecisao = {
        PAGAR_A_VISTA: 'Economia Máxima à Vista',
        PARCELAR_COMO_SIMULADO: (opcao && opcao.jurosVsAVista > 0.01) ? 'Parcelamento Aceitável' : 'Arbitragem de Lucro',
        NEGOCIAR_E_PARCELAR: 'Estratégia Ideal',
        ENTRADA_E_PARCELAS: 'Equilíbrio Perfeito',
        ADIAR_COMPRA: 'Compra Adiada',
        REPROVAR: 'Compra Reprovada'
    };
    const tituloSemOpcao = decisao === 'ADIAR_COMPRA' ? 'Adiar a compra' : 'Compra não recomendada agora';

    const resumoBase = String(ai.vereditoResumo || '').trim();
    return {
        scoreEficiencia: computeSimulationScore(decisao, opcao, vidaUtil, item.essencial, cashPrice),
        vereditoTitulo: String(ai.vereditoTitulo || '').trim() || undefined,
        vereditoResumo: [resumoBase, ...notes].filter(Boolean).join(' ') || undefined,
        cardsComparativos: {
            aVista: { observacao: String(ai.observacaoAVista || '').trim() },
            simulacaoUsuario: { observacao: String(ai.observacaoSimulacao || '').trim() },
            jogadaDeMestreIA: {
                tituloManobra: opcao ? opcao.titulo : tituloSemOpcao,
                entradaAVista: opcao ? opcao.entrada : 0,
                parcelasRecomendadas: opcao ? Math.max(1, opcao.parcelas) : 1,
                custoTotalEstimado: opcao ? opcao.custoTotal : 0,
                statusTag: tagPorDecisao[decisao],
                explicacao: [String(ai.explicacaoJogada || '').trim(), String(ai.planoB || '').trim() ? `Plano B: ${String(ai.planoB).trim()}` : ''].filter(Boolean).join(' ')
            }
        },
        analiseTatica: {
            vidaUtilMeses: vidaUtil,
            statusVidaUtil,
            scriptBarganhaBalcao: String(ai.scriptBarganhaBalcao || '').trim() || undefined,
            alertaSazonalidade: String(ai.alertaSazonalidade || '').trim() || preMath.alertaSazonalidade,
            alertaCustoAcoplado: String(ai.alertaCustoAcoplado || '').trim() || preMath.alertaCustoAcoplado
        },
        __meta: { decisao, opcaoId: opcao ? opcao.id : null, raciocinio: String(ai.raciocinio || ''), item, notes }
    };
}

/** Depois do sanitize: força os números dos cards a serem exatamente os da opção escolhida. */
function applyDecisionGuardrails(finalSimData, aiResult, preMath, cashPrice, installmentTotal) {
    try {
        const meta = aiResult && aiResult.__meta;
        if (!meta || !finalSimData || !finalSimData.cardsComparativos) return finalSimData;
        const opcoes = preMath.opcoes || [];
        const opcao = opcoes.find(o => o.id === meta.opcaoId) || null;
        const sim = opcoes.find(o => o.id === 'SIMULACAO') || null;
        const cards = finalSimData.cardsComparativos;
        const mestre = cards.jogadaDeMestreIA || (cards.jogadaDeMestreIA = {});

        if (sim && cards.simulacaoUsuario) {
            cards.simulacaoUsuario.sobraMensalFutura = sim.menorSobraFutura !== null ? sim.menorSobraFutura : preMath.mediaSobraFutura;
        }

        if (opcao) {
            mestre.entradaAVista = opcao.entrada;
            mestre.parcelasRecomendadas = Math.max(1, opcao.parcelas);
            mestre.valorParcelaRecomendada = opcao.valorParcela;
            mestre.custoTotalEstimado = opcao.custoTotal;
            mestre.sobraMesAtualAposEntrada = opcao.sobraMesAtualApos;
            mestre.sobraMensalFutura = opcao.menorSobraFutura !== null ? opcao.menorSobraFutura : preMath.mediaSobraFutura;
            finalSimData.economiaGeradaReais = simRound2(Math.max(0, installmentTotal - opcao.custoTotal));
        } else {
            mestre.entradaAVista = 0;
            mestre.parcelasRecomendadas = 1;
            mestre.valorParcelaRecomendada = 0;
            mestre.custoTotalEstimado = 0;
            mestre.sobraMesAtualAposEntrada = simRound2(preMath.sobraLivreMesAtual);
            mestre.sobraMensalFutura = simRound2(preMath.mediaSobraFutura);
            finalSimData.economiaGeradaReais = 0;
        }
        finalSimData.scoreEficiencia = aiResult.scoreEficiencia;
        finalSimData.decisao = meta.decisao;
        finalSimData.opcaoEscolhidaId = meta.opcaoId;
        finalSimData.raciocinioIA = meta.raciocinio;
        finalSimData.itemAnalise = meta.item;
        finalSimData.opcoesAvaliadas = opcoes;
    } catch (err) {
        console.warn('applyDecisionGuardrails falhou, mantendo resultado sem ajuste:', err);
    }
    return finalSimData;
}
// SIMULADOR IA v2 — FIM (helpers)

/**
 * 1. PRÉ-CÁLCULO MATEMÁTICO FINANCEIRO NO JS (ANTES DA IA)
 * Implementa as 5 evoluções solicitadas:
 * - Teto Matemático de Negociação (0,85% a.m.)
 * - Arbitragem Sem Juros no CDI
 * - Radar de Sazonalidade (Jan/Fev/Mar)
 * - Detecção de Custo Acoplado (Mão de Obra / Instalação)
 * - Estratégia Híbrida Automática (Entrada PIX + Menos Parcelas)
 */
function computePurchaseFinancialPreMathBase(itemName, cashPrice, installmentTotal, installmentsCount, simDateStr, ctx, cardInfo, sixMonthsSummary, schedule) {
    const numInst = Math.max(1, installmentsCount || 1);
    const actualInstallment = installmentTotal / numInst;
    
    // Sobra livre real do mês atual: Saldo Atual em Conta + Receitas a Receber - Despesas Pendentes
    const sobraLivreMesAtual = Number(ctx.projectedMonthBalance || 0);
    
    // Juros
    const jurosTotais = Math.max(0, installmentTotal - cashPrice);
    const jurosPercentual = cashPrice > 0 ? ((jurosTotais / cashPrice) * 100) : 0;
    const isZeroInterest = jurosTotais <= 0.01;

    // 1. TETO MATEMÁTICO DE NEGOCIAÇÃO: valorAVista * (1 + 0.0085)^parcelas
    const taxaCdiMensal = 0.0085;
    const valorMaximoJustoParcelado = computeFairInstallmentTotal(cashPrice, numInst, taxaCdiMensal, computeFirstInstallmentDelayMonths(simDateStr, cardInfo));
    const cobrandoJurosAcimaDoCdi = installmentTotal > valorMaximoJustoParcelado;

    // 2. ARBITRAGEM QUANDO FOR SEM JUROS: Rendimento Líquido do Valor à Vista a 0,85% a.m. com saques mensais
    let saldoInvestido = cashPrice;
    let rendimentoLiquidoArbitragem = 0;
    const parcelaSemJuros = cashPrice / numInst;
    for (let m = 0; m < numInst; m++) {
        const rendMes = saldoInvestido * taxaCdiMensal;
        rendimentoLiquidoArbitragem += rendMes;
        saldoInvestido = Math.max(0, saldoInvestido - parcelaSemJuros);
    }
    rendimentoLiquidoArbitragem = Number(rendimentoLiquidoArbitragem.toFixed(2));

    // 3. RADAR DE SAZONALIDADE DE CALENDÁRIO (Janeiro, Fevereiro, Março)
    const mesesSazonais = [];
    (schedule || []).forEach(s => {
        const key = s.monthKey || '';
        if (key.endsWith('-01') && !mesesSazonais.includes('Janeiro')) mesesSazonais.push('Janeiro');
        if (key.endsWith('-02') && !mesesSazonais.includes('Fevereiro')) mesesSazonais.push('Fevereiro');
        if (key.endsWith('-03') && !mesesSazonais.includes('Março')) mesesSazonais.push('Março');
    });
    const atravessaSazonalidade = mesesSazonais.length > 0;
    const alertaSazonalidade = atravessaSazonalidade
        ? `Atravessa ${mesesSazonais.join('/')} (período de IPVA, IPTU e despesas anuais). Evite parcelas que deixem menos de R$ 150 de folga no caixa.`
        : 'Cronograma sem impacto de meses sazonais de início de ano (sem IPVA/IPTU).';

    // 4. DETECÇÃO DE CUSTO ACOPLADO (MÃO DE OBRA / INSTALAÇÃO)
    const lowerItem = String(itemName || '').toLowerCase();
    const regexMaoDeObra = /pneu|roda|freio|pastilha|oleo|óleo|amortecedor|suspens|mecanic|mecânic|moto|carro|revis|bateria|correia|radiador|filtro|ar[\s-]condicionado|coifa|fog[aã]o|aquecedor|chuveiro|porcelan|piso|constru|instal|manuten/i;
    const temCustoAcoplado = regexMaoDeObra.test(lowerItem);
    const estimativaMaoDeObra = temCustoAcoplado ? Math.min(300, Math.max(60, Math.round(cashPrice * 0.15))) : 0;
    const alertaCustoAcoplado = temCustoAcoplado
        ? `Item costuma exigir mão de obra ou instalação técnica. Reserve ~R$ ${estimativaMaoDeObra} a R$ ${Math.round(estimativaMaoDeObra * 1.4)} à vista no caixa do mês.`
        : 'Sem custo adicional previsto de instalação técnica ou serviço acoplado.';

    // Estimativa de Vida Útil do Item
    let vidaUtilMeses = 36;
    if (/oleo|óleo|combustiv|gasolina|alimenta|mercado|refeic|farmacia|rem[eé]dio|lanche/i.test(lowerItem)) {
        vidaUtilMeses = 2;
    } else if (/pneu|freio|pastilha|rela[cç][aã]o|t[eê]nis|roupa|cal[cç]a|perfume|revis/i.test(lowerItem)) {
        vidaUtilMeses = 10;
    } else if (/celular|smartphone|capacete|bateria|jaqueta|[oó]culos|computador|notebook|tablet/i.test(lowerItem)) {
        vidaUtilMeses = 36;
    } else if (/geladeira|fog[aã]o|m[aá]quina|ar[\s-]condicionado|sof[aá]|m[oó]vel|tv|televis|cama/i.test(lowerItem)) {
        vidaUtilMeses = 60;
    }
    const pctVidaUtil = Math.min(100, Math.round((numInst / vidaUtilMeses) * 100));
    const statusVidaUtil = pctVidaUtil <= 35
        ? `Prazo Saudável (Quita em ${pctVidaUtil}% da vida útil)`
        : (pctVidaUtil <= 65
            ? `Atenção Moderada (Quita em ${pctVidaUtil}% da vida útil)`
            : `Alerta: Comprometimento excessivo (${pctVidaUtil}% da vida útil)`);

    // Média de sobra dos meses futuros
    const mediaSobraFutura = Array.isArray(sixMonthsSummary) && sixMonthsSummary.length > 0
        ? (sixMonthsSummary.reduce((acc, m) => acc + Number(m.sobra || 0), 0) / sixMonthsSummary.length)
        : (sobraLivreMesAtual > 0 ? sobraLivreMesAtual : 500);

    // ESTRATÉGIA HÍBRIDA AUTOMÁTICA (ENTRADA PIX + MENOS PARCELAS)
    let entradaSugerida = 0;
    let parcelasRecomendadas = numInst;
    let valorParcelaRecomendada = actualInstallment;
    let custoTotalEstimado = installmentTotal;
    let tituloManobra = '';
    let explicacaoHibrida = '';
    let statusTagHibrida = 'Equilíbrio Perfeito';
    let scriptBarganha = '';

    if (cashPrice > sobraLivreMesAtual && jurosTotais > 0) {
        // Usuário não consegue pagar 100% à vista sem ficar no vermelho no mês atual E há juros
        entradaSugerida = Math.floor(Math.max(0, sobraLivreMesAtual * 0.65));
        const saldoRestante = Math.max(0, cashPrice - entradaSugerida);

        // Prazo reduzido que caiba em até 60% da sobra prevista dos meses futuros
        parcelasRecomendadas = 6;
        for (const k of [2, 3, 4, 5, 6, 8, 10, 12]) {
            const pVal = saldoRestante / k;
            if (pVal <= Math.max(80, mediaSobraFutura * 0.60)) {
                parcelasRecomendadas = k;
                break;
            }
        }
        valorParcelaRecomendada = Number((saldoRestante / parcelasRecomendadas).toFixed(2));
        custoTotalEstimado = Number((entradaSugerida + saldoRestante).toFixed(2));
        tituloManobra = `${formatSimMoney(entradaSugerida)} à vista + ${parcelasRecomendadas}x ${formatSimMoney(valorParcelaRecomendada)}`;
        const sobraAposEntrada = Number((sobraLivreMesAtual - entradaSugerida).toFixed(2));
        explicacaoHibrida = `Mantém ${formatSimMoney(sobraAposEntrada)} livres em ${ctx.currentMonthLabel}, aproveita a virada do cartão para jogar a 1ª parcela e quita ${Math.max(0, numInst - parcelasRecomendadas)} meses antes economizando juros.`;
        scriptBarganha = `Tenho ${formatSimMoney(entradaSugerida)} agora no PIX de entrada. Fecho o restante se fizer em ${parcelasRecomendadas}x sem passar de ${formatSimMoney(saldoRestante)} no cartão.`;
    } else if (cashPrice <= sobraLivreMesAtual && jurosPercentual >= 8) {
        // Proíbe o parcelamento integral com juros! Recomenda pagar à vista ou colchão invertido
        entradaSugerida = cashPrice;
        parcelasRecomendadas = 1;
        valorParcelaRecomendada = 0;
        custoTotalEstimado = cashPrice;
        tituloManobra = `PAGAR 100% À VISTA (${formatSimMoney(cashPrice)})`;
        statusTagHibrida = 'Economia Máxima à Vista';
        explicacaoHibrida = `Seu caixa comporta o pagamento à vista mantendo sobra livre de ${formatSimMoney(sobraLivreMesAtual - cashPrice)}. Eliminar os ${jurosPercentual.toFixed(1)}% de juros supera com folga qualquer investimento.`;
        scriptBarganha = `Consigo pagar ${formatSimMoney(cashPrice)} à vista no PIX agora. Se não houver desconto adicional, passo em 1x no cartão após a virada da fatura pelo mesmo preço à vista.`;
    } else if (isZeroInterest) {
        // Sem juros
        entradaSugerida = 0;
        parcelasRecomendadas = numInst;
        valorParcelaRecomendada = Number((cashPrice / numInst).toFixed(2));
        custoTotalEstimado = cashPrice;
        tituloManobra = `${numInst}x de ${formatSimMoney(valorParcelaRecomendada)} Sem Juros + Renda CDI`;
        statusTagHibrida = 'Arbitragem de Lucro';
        explicacaoHibrida = `Compre sem juros e deixe o valor de ${formatSimMoney(cashPrice)} rendendo na Caixinha 100% CDI (~+${formatSimMoney(rendimentoLiquidoArbitragem)} no período) ou antecipe parcelas no app do banco para desconto extra.`;
        scriptBarganha = `Como o valor parcelado é igual ao à vista, vou parcelar em ${numInst}x e manter a reserva rendendo 100% do CDI na conta.`;
    } else {
        // Juros moderados
        entradaSugerida = Math.floor(Math.max(0, sobraLivreMesAtual * 0.40));
        const saldoRestante = Math.max(0, cashPrice - entradaSugerida);
        parcelasRecomendadas = Math.max(1, Math.min(numInst, 6));
        valorParcelaRecomendada = Number((saldoRestante / parcelasRecomendadas).toFixed(2));
        custoTotalEstimado = Number((entradaSugerida + saldoRestante).toFixed(2));
        tituloManobra = `${formatSimMoney(entradaSugerida)} à vista + ${parcelasRecomendadas}x ${formatSimMoney(valorParcelaRecomendada)}`;
        explicacaoHibrida = `Reduz o prazo de juros e assegura que a parcela caiba confortavelmente na sobra média mensal.`;
        scriptBarganha = cobrandoJurosAcimaDoCdi
            ? `Consigo fechar parcelado em ${numInst}x se o total não passar de ${formatSimMoney(valorMaximoJustoParcelado)}, para equiparar ao rendimento da minha aplicação.`
            : `Fecho em ${numInst}x de ${formatSimMoney(actualInstallment)} com a 1ª parcela após a virada da fatura.`;
    }

    // Economia gerada pela estratégia
    const economiaGeradaReais = Number(Math.max(0, installmentTotal - custoTotalEstimado).toFixed(2));

    // Score de Eficiência (0 a 100)
    let scoreEficiencia = 85;
    if (isZeroInterest) {
        scoreEficiencia = 94;
    } else if (cashPrice <= sobraLivreMesAtual && jurosPercentual >= 8) {
        scoreEficiencia = 92;
    } else if (cobrandoJurosAcimaDoCdi) {
        scoreEficiencia = 62;
    } else if (jurosPercentual > 15) {
        scoreEficiencia = 50;
    }

    return {
        sobraLivreMesAtual,
        jurosTotais,
        jurosPercentual,
        isZeroInterest,
        valorMaximoJustoParcelado,
        cobrandoJurosAcimaDoCdi,
        rendimentoLiquidoArbitragem,
        atravessaSazonalidade,
        alertaSazonalidade,
        temCustoAcoplado,
        estimativaMaoDeObra,
        alertaCustoAcoplado,
        vidaUtilMeses,
        statusVidaUtil,
        mediaSobraFutura,
        entradaSugerida,
        parcelasRecomendadas,
        valorParcelaRecomendada,
        custoTotalEstimado,
        tituloManobra,
        explicacaoHibrida,
        statusTagHibrida,
        scriptBarganha,
        economiaGeradaReais,
        scoreEficiencia
    };
}


// SIMULADOR IA v2 — INÍCIO (prompts)
const SYSTEM_PROMPT_FINANCIAL_ADVISOR = `Você é um consultor financeiro pessoal sênior (crédito, fluxo de caixa e poder de compra no Brasil). Sua tarefa é DECIDIR se o usuário deve pagar à vista, parcelar como simulou, negociar, dar entrada, adiar ou desistir da compra.

COMO TRABALHAR
- Todos os números (juros, taxa implícita, teto de negociação, impacto no caixa de cada opção) JÁ FORAM CALCULADOS pelo sistema. Use-os exatamente como estão. NÃO recalcule e NÃO invente valores.
- O que o sistema NÃO sabe e você deve julgar: o que é o item, se é essencial, a vida útil realista, se exige instalação ou mão de obra (e quanto custa) e qual opção é a melhor.
- Escolha APENAS entre as opções listadas, informando o ID em opcaoEscolhidaId. Use "NENHUMA" somente se a decisão for ADIAR_COMPRA ou REPROVAR.
- Preencha "raciocinio" PRIMEIRO, em 5 a 8 frases, seguindo os passos abaixo. Só depois preencha as demais chaves.

PASSOS DO RACIOCÍNIO
1. Item: o que é, para que serve, é essencial (saúde, trabalho, segurança, moradia, transporte) ou dispensável? Qual a vida útil realista em meses?
2. Juros: a taxa implícita mensal está acima do CDI (0,85% a.m.)? Quanto custa a mais em reais?
3. Caixa: quais opções cabem (cabe=SIM significa: não piora o mês atual e nenhum mês futuro fica negativo) e quais deixam folga segura? Se a 1ª parcela só vence no mês seguinte (virada do cartão), o impacto no mês atual é R$ 0: explique isso ("você leva hoje e só começa a pagar em <mês>").
4. Prazo: quantas parcelas em relação à vida útil? Acima de 50% da vida útil é ruim.
5. Custo acoplado: o item exige montagem, instalação, alinhamento, balanceamento ou serviço técnico? Estime a faixa em R$.
6. Decisão pelas regras abaixo.

REGRAS DE DECISÃO (aplique na ordem; use a primeira que servir)
1. Nenhuma opção cabe no caixa -> REPROVAR (opcaoEscolhidaId = NENHUMA). Se o item for essencial, diga como buscar alternativa (entrada menor, outro modelo, renda extra).
2. Item dispensável e nenhuma opção deixa folga segura -> ADIAR_COMPRA (opcaoEscolhidaId = NENHUMA).
3. Simulação sem juros (ou taxa implícita <= 0,85% a.m.), que cabe, com prazo <= 50% da vida útil -> PARCELAR_COMO_SIMULADO (opção SIMULACAO). O dinheiro rende no CDI enquanto parcela.
4. Taxa implícita > 0,85% a.m. e a opção A_VISTA cabe com folga segura -> PAGAR_A_VISTA (opção A_VISTA).
5. Taxa implícita > 0,85% a.m. e A_VISTA não cabe (ou não deixa folga segura) -> escolha, entre as opções que cabem, a de menor custo total que respeite o prazo de vida útil. Opções NEGOCIAR_* e ENTRADA_* dependem de a loja aceitar; SIMULACAO e LOJA_* existem hoje (com juros). O scriptBarganhaBalcao é obrigatório.
6. Item ESSENCIAL que só dá para comprar parcelando com juros: NÃO reprove. Aprove o parcelamento sem dependência da loja que caiba e tenha o menor custo, informando os juros em R$ e explicando que o impacto no caixa só começa quando a fatura vencer.
7. Se uma opção escolhida depende da loja (NEGOCIAR_* ou ENTRADA_*), o campo planoB é OBRIGATÓRIO: diga qual opção que não depende da loja (SIMULACAO ou LOJA_*) o usuário deve fechar se a loja recusar, com o custo extra em R$ e por que ainda vale a pena. Se a escolhida já não depende da loja, use planoB para dizer como reduzir os juros (script de barganha).
8. Se o mês atual JÁ está negativo antes da compra, isso NÃO é motivo de reprovação quando a opção não aumenta a saída do mês atual. Mencione o déficit existente e a necessidade de cobri-lo, sem confundir com o impacto da compra.

COMO ESCREVER
- Português do Brasil, direto, citando o NOME do item e os números reais do sistema. É proibido texto genérico que serviria para qualquer compra.
- vereditoTitulo: até 70 caracteres, em maiúsculas. vereditoResumo: 2 a 3 frases.
- observacaoAVista e observacaoSimulacao: uma frase cada, coerente com os números (cabe/não cabe, juros).
- explicacaoJogada: por que a opção escolhida é a melhor para ESTE item e ESTE caixa.
- planoB: 1 a 2 frases (veja regra 7).
- scriptBarganhaBalcao: frase pronta para falar no balcão ou no WhatsApp, citando valores do sistema (teto de negociação, preço à vista). Se a decisão for PAGAR_A_VISTA, peça desconto no PIX.
- alertaSazonalidade: use o radar do sistema; se não atravessa Jan/Fev/Mar, diga que não há risco sazonal.
- alertaCustoAcoplado: se o item exige instalação, informe a faixa em R$ e diga para reservar à vista; senão, diga que não há custo extra previsto.
- Responda SOMENTE com o JSON do schema, sem markdown e sem texto fora do JSON.`;


function buildUserPromptPayload(itemName, cashPrice, installmentTotal, installmentsCount, simDateStr, ctx, sixMonthsList, cardInfo, schedule, preMath) {
    const numInst = Math.max(1, installmentsCount || 1);
    const actualInstallment = installmentTotal / numInst;
    const diffReais = Math.max(0, installmentTotal - cashPrice);
    const pctJuros = cashPrice > 0 ? ((diffReais / cashPrice) * 100).toFixed(2) : '0.00';

    const parts = (simDateStr || '').split('-');
    const dataCompraFormatada = `${parts[2] || '01'}/${parts[1] || '11'}/${parts[0] || '2026'}`;

    const taxa = Number(preMath.taxaImplicitaMes || 0);
    const veredictoTaxa = diffReais <= 0.01
        ? 'SEM JUROS'
        : (preMath.cobrandoJurosAcimaDoCdi ? 'ACIMA do CDI (juros abusivos)' : 'ABAIXO ou igual ao CDI (aceitável)');

    const projecao = Array.isArray(preMath.projecaoConservadora) && preMath.projecaoConservadora.length
        ? preMath.projecaoConservadora
        : (sixMonthsList || []).map(m => ({ ...m, despesaHistoricaMedia: 0, sobraConservadora: m.sobra }));
    const projecaoStr = projecao.map(m =>
        `  * Mês +${m.idx} (${m.nome}): receita ${formatSimMoney(m.rec)} | despesa lançada ${formatSimMoney(m.desp)} | gasto médio histórico ${formatSimMoney(m.despesaHistoricaMedia)} | SOBRA CONSERVADORA ${formatSimMoney(m.sobraConservadora)}`
    ).join('\n');

    let cartaoTexto;
    if (cardInfo && cardInfo.isCredit) {
        cartaoTexto = `- Cartão: ${cardInfo.cardName || 'Cartão'} | fecha dia ${cardInfo.closingDay} | vence dia ${cardInfo.dueDay}
- Situação: ${cardInfo.ruleDescription || (cardInfo.invoiceTurned ? 'Fatura virou' : 'Fatura aberta')}
- 1ª parcela vence em: ${cardInfo.firstBillDateStr || cardInfo.firstBillMonthLabel} (${cardInfo.firstBillMonthLabel}) — ${preMath.delayPrimeiraParcelaMeses} mês(es) após a compra`;
    } else {
        cartaoTexto = `- Pagamento à vista imediato na data da compra (${dataCompraFormatada}, impacto em ${ctx.currentMonthLabel})`;
    }

    const sim = (preMath.opcoes || []).find(o => o.id === 'SIMULACAO');
    const opcoesStr = (preMath.opcoes || []).map(o => {
        const pior = o.menorSobraFutura === null
            ? 'sem parcelas futuras'
            : `${formatSimMoney(o.menorSobraFutura)} em ${simMonthLabel(o.mesMenorSobra)}`;
        const forma = o.parcelas > 0 && o.valorParcela > 0
            ? `${o.parcelas}x de ${formatSimMoney(o.valorParcela)}`
            : 'sem parcelas';
        return `- [${o.id}] ${o.titulo} | entrada ${formatSimMoney(o.entrada)} | ${forma} | custo total ${formatSimMoney(o.custoTotal)} (juros vs à vista: ${formatSimMoney(o.jurosVsAVista)}) | sobra do mês atual após: ${formatSimMoney(o.sobraMesAtualApos)} | pior mês futuro: ${pior} | cabe: ${o.cabe ? 'SIM' : 'NÃO'} | folga segura: ${o.folgaSegura ? 'SIM' : 'NÃO'} | ${o.dependeDaLoja ? 'DEPENDE DA LOJA ACEITAR' : 'existe hoje / estimativa realista'}`;
    }).join('\n');

    return `Analise esta decisão de compra. Todos os números abaixo são do sistema; use-os sem recalcular.

## 1. COMPRA
- Item informado pelo usuário: "${itemName}"
- Preço à vista: ${formatSimMoney(cashPrice)}
- Simulação do usuário: ${numInst}x de ${formatSimMoney(actualInstallment)} = ${formatSimMoney(installmentTotal)} (juros de ${formatSimMoney(diffReais)}, ${pctJuros}% sobre o à vista)
- Taxa de juros implícita: ${taxa.toFixed(2)}% ao mês (CDI de referência: 0,85% a.m.) -> ${veredictoTaxa}
- Teto de negociação (maior total parcelado que ainda empata com o CDI): ${formatSimMoney(preMath.valorMaximoJustoParcelado)}
- Data da compra: ${dataCompraFormatada}

## 2. CARTÃO
${cartaoTexto}

## 3. CAIXA DO USUÁRIO
- Saldo em conta hoje: ${formatSimMoney(ctx.totalBankBalance)}
- Receitas a entrar neste mês (${ctx.currentMonthLabel}): ${formatSimMoney(ctx.pendingIncome)}
- Despesas a pagar neste mês: ${formatSimMoney(ctx.pendingExpense)}
- SOBRA LIVRE PROJETADA NO FIM DESTE MÊS (antes da compra): ${formatSimMoney(preMath.sobraLivreMesAtual)}
- Projeção dos próximos 6 meses (a sobra conservadora usa o maior entre a despesa já lançada e o gasto médio dos últimos meses, porque meses futuros ainda não têm todas as despesas lançadas):
${projecaoStr}
- Sobra média futura conservadora: ${formatSimMoney(preMath.mediaSobraFutura)}

## 4. OPÇÕES DISPONÍVEIS (impacto exato no caixa; escolha uma pelo ID; impacto no mês atual = o que sai da conta neste mês)
${opcoesStr}

## 5. RADAR DO SISTEMA
- Sazonalidade: ${preMath.alertaSazonalidade}
- Dica de custo acoplado (heurística por palavra-chave, pode estar errada; confirme pelo item): ${preMath.alertaCustoAcoplado}
${sim ? `- A simulação do usuário ${sim.cabe ? 'CABE' : 'NÃO CABE'} no caixa.` : ''}
${Number(preMath.sobraLivreMesAtual) < 0 ? `- ATENÇÃO: o mês atual JÁ está negativo em ${formatSimMoney(preMath.sobraLivreMesAtual)} antes da compra. Isso é um déficit existente, não efeito da compra.` : ''}

Siga os passos do raciocínio e devolva o JSON do schema.`;
}
// SIMULADOR IA v2 — FIM (prompts)

// Modelos oficiais da série 3.x com prioridade para modelos Lite (cota ampla e latência ultrarrápida)
let preferredGeminiModel = 'gemini-3.5-flash-lite';
const GEMINI_CANDIDATE_MODELS = [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-3.5-flash',
    'gemini-3.6-flash',
    'gemini-flash-latest'
];

async function resolveGeminiModel(apiKey) {
    return preferredGeminiModel || 'gemini-3.5-flash-lite';
}

async function queryGeminiApi(systemInstruction, userPromptText, options = {}) {
    // 1. Busca garantida diretamente do registro do usuário autenticado (ou banco de dados caso não esteja em memória)
    const fetchedKey = await fetchUserGeminiApiKey();
    const userApiKey = (fetchedKey && typeof fetchedKey === 'string') ? fetchedKey.trim() : '';

    lastAiPromptPayload = `=== SYSTEM INSTRUCTION ===\n${systemInstruction}\n\n=== USER PROMPT ===\n${userPromptText}`;
    window.lastGeminiError = null;

    // 2. Validação de existência da chave antes de disparar qualquer fetch
    if (!userApiKey) {
        const missingMsg = 'Chave de API do Google Gemini não configurada. Acesse "Configurar Chave" e insira sua chave de API.';
        window.lastGeminiError = {
            status: 400,
            code: 'API_KEY_MISSING',
            message: missingMsg,
            model: preferredGeminiModel || 'gemini-3.5-flash-lite'
        };
        if (typeof showSystemAlert === 'function') {
            showSystemAlert(missingMsg, 'warning');
        }
        return null;
    }

    const expectJson = Boolean(options.expectJson || systemInstruction.includes('SCHEMA DO JSON') || systemInstruction.includes('formato JSON'));
    const generationConfig = {
        temperature: (typeof options.temperature === 'number') ? options.temperature : (expectJson ? 0.1 : 0.2),
        maxOutputTokens: options.maxOutputTokens || 8192,
        ...(expectJson ? { responseMimeType: 'application/json' } : {}),
        ...(expectJson && options.responseSchema ? { responseSchema: options.responseSchema } : {})
    };

    const geminiContents = (Array.isArray(options.contents) && options.contents.length > 0)
        ? options.contents
        : [{ role: 'user', parts: [{ text: userPromptText }] }];

    const standardPayload = {
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: geminiContents,
        generationConfig
    };

    // 3. Chamada principal com rotação inteligente de modelos e priorização do modelo ativo
    const candidateList = [preferredGeminiModel, ...GEMINI_CANDIDATE_MODELS.filter(m => m !== preferredGeminiModel)];

    for (const model of candidateList) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(userApiKey)}`;
        try {
            const resp = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(standardPayload)
            });

            if (resp.ok) {
                const data = await resp.json();
                const candidate = data?.candidates?.[0];
                const finishReason = candidate?.finishReason || 'STOP';
                const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
                // Filtra blocos de pensamento interno (thought: true) e concatena apenas a resposta final
                const textParts = parts.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text);
                const reply = (textParts.length > 0 ? textParts.join('') : (parts[parts.length - 1]?.text || '')).trim();

                if (finishReason === 'MAX_TOKENS' && expectJson && !reply.endsWith('}')) {
                    console.warn(`[Gemini ${model}] Resposta truncada por MAX_TOKENS, tentando próximo modelo...`);
                    continue;
                }

                if (reply) {
                    preferredGeminiModel = model;
                    lastAiEngineUsed = `Google Gemini (${model})`;
                    window.lastGeminiError = null;
                    return reply;
                }
            } else {
                const errData = await resp.json().catch(() => ({}));
                const rawErrMsg = errData?.error?.message || resp.statusText || `HTTP ${resp.status}`;
                if (resp.status === 429) {
                    console.warn(`[Gemini ${model}] Cota temporária atingida (429), alternando para próximo modelo candidato...`);
                    window.lastGeminiError = { status: 429, message: 'Cota de requisições atingida no modelo ' + model, model };
                    continue;
                }
                const isKeyInvalid = resp.status === 400 && (
                    rawErrMsg.includes('API key not valid') ||
                    rawErrMsg.includes('API_KEY_INVALID') ||
                    JSON.stringify(errData || {}).includes('API_KEY_INVALID')
                );

                if (isKeyInvalid) {
                    const invalidMsg = 'A chave da API do Gemini cadastrada no seu perfil é inválida ou foi revogada na Google AI Studio. Atualize sua chave nas Configurações.';
                    window.lastGeminiError = {
                        status: 400,
                        code: 'API_KEY_INVALID',
                        message: invalidMsg,
                        model
                    };
                    if (typeof showSystemAlert === 'function') {
                        showSystemAlert(invalidMsg, 'error');
                    }
                    return null;
                }

                if (resp.status === 403) {
                    const forbiddenMsg = 'Acesso negado (Erro 403): verifique se a sua chave possui restrição de domínio (HTTP Referer) ou falta de permissão no painel da Google AI Studio.';
                    window.lastGeminiError = {
                        status: 403,
                        code: 'PERMISSION_DENIED',
                        message: forbiddenMsg,
                        model
                    };
                    if (typeof showSystemAlert === 'function') {
                        showSystemAlert(forbiddenMsg, 'error');
                    }
                    return null;
                }

                window.lastGeminiError = {
                    status: resp.status,
                    message: rawErrMsg,
                    model
                };
                if (resp.status === 400 && generationConfig.responseSchema && /schema|propertyOrdering|response_schema|Unknown name/i.test(rawErrMsg)) {
                    console.warn(`[Gemini ${model}] responseSchema recusado, repetindo sem schema:`, rawErrMsg);
                    delete generationConfig.responseSchema;
                }
            }
        } catch (directErr) {
            console.warn(`[Gemini Direct ${model}] Falha de rede/CSP, tentando próximo modelo ou rota serverless:`, directErr?.message || directErr);
        }
    }

    // 4. Contingência via Proxy Serverless (/api/gemini) enviando a chave BYOK do usuário + JWT de sessão
    try {
        const authHeaders = (typeof getAuthHeaders === 'function')
            ? await getAuthHeaders(true)
            : { 'Content-Type': 'application/json' };
        const proxyResp = await fetch('/api/gemini', {
            method: 'POST',
            headers: {
                ...authHeaders,
                'x-gemini-key': userApiKey
            },
            body: JSON.stringify({
                systemInstruction,
                userPrompt: userPromptText,
                ...(Array.isArray(options.contents) && options.contents.length > 0 ? { contents: options.contents } : {}),
                generationConfig
            })
        });

        if (proxyResp.ok) {
            const data = await proxyResp.json();
            if (data?.ok && data.text) {
                lastAiEngineUsed = `Google Gemini (${data.model || 'gemini-2.5-flash'})`;
                window.lastGeminiError = null;
                return data.text.trim();
            }
        } else {
            const errData = await proxyResp.json().catch(() => ({}));
            const rawErrMsg = errData?.error || `HTTP ${proxyResp.status}`;
            if (proxyResp.status === 400 && (errData?.code === 'API_KEY_INVALID' || rawErrMsg.includes('API key not valid'))) {
                const invalidMsg = 'A chave da API do Gemini cadastrada no seu perfil é inválida ou foi revogada. Atualize sua chave nas Configurações.';
                window.lastGeminiError = { status: 400, code: 'API_KEY_INVALID', message: invalidMsg, model: 'gemini-2.5-flash' };
                if (typeof showSystemAlert === 'function') showSystemAlert(invalidMsg, 'error');
            } else if (proxyResp.status === 403) {
                const forbiddenMsg = 'Acesso negado (Erro 403): verifique restrição de domínio (HTTP Referer) ou permissões da sua chave na Google AI Studio.';
                window.lastGeminiError = { status: 403, code: 'PERMISSION_DENIED', message: forbiddenMsg, model: 'gemini-2.5-flash' };
                if (typeof showSystemAlert === 'function') showSystemAlert(forbiddenMsg, 'error');
            } else {
                window.lastGeminiError = {
                    status: proxyResp.status,
                    message: rawErrMsg,
                    model: errData?.model || 'gemini-2.5-flash'
                };
            }
        }
    } catch (proxyErr) {
        console.warn('Erro ao consultar rota de contingência /api/gemini:', proxyErr?.message || proxyErr);
    }

    return null;
}

/**
 * Utilitário seguro para fazer o parse do JSON da IA mesmo se envolto em markdown ```json
 */
function parseAiJsonResponse(rawText) {
    if (!rawText || typeof rawText !== 'string') return null;
    let clean = rawText.trim();
    
    // Remove markdown code block
    if (clean.startsWith('```')) {
        clean = clean.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    }
    
    // Tenta encontrar o primeiro { e o último }
    const firstBrace = clean.indexOf('{');
    const lastBrace = clean.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
        clean = clean.substring(firstBrace, lastBrace + 1);
    }
    
    try {
        const parsed = JSON.parse(clean);
        if (parsed && typeof parsed === 'object' && parsed.cardsComparativos) {
            return parsed;
        }
    } catch (parseErr) {
        console.warn('Falha no JSON.parse da resposta da IA:', parseErr, clean);
    }
    return null;
}

/**
 * Sanitiza e valida matematicamente o JSON retornado pela IA para garantir que nenhum centavo,
 * saldo restante ou observação contradiga os números reais do fluxo de caixa do usuário.
 */
function sanitizeAndReconcileAiSimulationResult(aiData, fallbackData, cashPrice, installmentTotal, installmentsCount, ctx, preMath) {
    if (!aiData || typeof aiData !== 'object') return fallbackData;

    const numInst = Math.max(1, installmentsCount || 1);
    const exactUserInstallment = Number((installmentTotal / numInst).toFixed(2));
    const exactDiffJuros = Number(Math.max(0, installmentTotal - cashPrice).toFixed(2));
    const exactPctJuros = cashPrice > 0 ? Number(((exactDiffJuros / cashPrice) * 100).toFixed(1)) : 0;

    // Saldo restante exato no mês atual se pagar 100% à vista
    const exactSaldoRestanteAVista = Number((preMath.sobraLivreMesAtual - cashPrice).toFixed(2));
    const exactAVistaViavel = exactSaldoRestanteAVista >= 0;

    const fbCards = fallbackData.cardsComparativos || {};
    const aiCards = aiData.cardsComparativos || {};

    // 1. Card À Vista reconciliado
    const rawAVista = aiCards.aVista || {};
    let obsAVista = String(rawAVista.observacao || fbCards.aVista?.observacao || '').trim();
    // Se a observação da IA contradisser a viabilidade real do caixa (ex: falar que sobra positivo quando o saldo é negativo, ou vice-versa), usa a observação exata
    if ((!exactAVistaViavel && /sobram|mantendo.*livres|absorve/i.test(obsAVista)) || (exactAVistaViavel && /fura|insuficiente|negativo/i.test(obsAVista))) {
        obsAVista = fbCards.aVista.observacao;
    }

    const reconciledAVista = {
        viavelNoCaixaAtual: exactAVistaViavel,
        custoTotal: Number(cashPrice.toFixed(2)),
        saldoRestanteMesAtual: exactSaldoRestanteAVista,
        statusTag: exactAVistaViavel ? '100% no Azul' : `Caixa Insuficiente em ${ctx.currentMonthLabel.slice(0, 3)}`,
        observacao: obsAVista
    };

    // 2. Card Simulação do Usuário reconciliado
    const rawSim = aiCards.simulacaoUsuario || {};
    const exactSobraFuturaSim = Number((preMath.mediaSobraFutura - exactUserInstallment).toFixed(2));
    const reconciledSim = {
        parcelas: numInst,
        valorParcela: exactUserInstallment,
        custoTotal: Number(installmentTotal.toFixed(2)),
        jurosReais: exactDiffJuros,
        jurosPercentual: exactPctJuros,
        sobraMensalFutura: exactSobraFuturaSim,
        statusTag: exactDiffJuros > 0.01 ? (rawSim.statusTag || `Juros (${exactPctJuros}%)`) : 'Sem Juros',
        observacao: rawSim.observacao || fbCards.simulacaoUsuario?.observacao || ''
    };

    // 3. Card Jogada de Mestre IA reconciliado (sem erro de arredondamento de centavos: 3 x 156,66 = 470,00 exatos)
    const rawMestre = aiCards.jogadaDeMestreIA || {};
    const mestreEntrada = typeof rawMestre.entradaAVista === 'number' && rawMestre.entradaAVista >= 0 && rawMestre.entradaAVista <= cashPrice
        ? Number(rawMestre.entradaAVista.toFixed(2))
        : Number(preMath.entradaSugerida.toFixed(2));
    const mestreParcelas = Math.max(1, parseInt(rawMestre.parcelasRecomendadas || preMath.parcelasRecomendadas || numInst, 10));
    const saldoFinanciadoMestre = Number(Math.max(0, cashPrice - mestreEntrada).toFixed(2));
    const mestreValorParcela = mestreParcelas > 0 ? Number((saldoFinanciadoMestre / mestreParcelas).toFixed(2)) : 0;
    // O custo total estimado sem juros na negociação de balcão é a soma exata de entrada + saldo financiado (evita perda de R$ 0,01 ou R$ 0,02 por dízima periódica)
    const mestreCustoTotal = (typeof rawMestre.custoTotalEstimado === 'number' && Math.abs(rawMestre.custoTotalEstimado - (mestreEntrada + saldoFinanciadoMestre)) <= 0.05)
        ? Number((mestreEntrada + saldoFinanciadoMestre).toFixed(2))
        : Number((rawMestre.custoTotalEstimado || preMath.custoTotalEstimado || cashPrice).toFixed(2));
    const exactSobraMesAposEntrada = Number((preMath.sobraLivreMesAtual - mestreEntrada).toFixed(2));
    const exactSobraFuturaMestre = Number((preMath.mediaSobraFutura - mestreValorParcela).toFixed(2));

    let explicacaoMestre = String(rawMestre.explicacao || fbCards.jogadaDeMestreIA?.explicacao || '').trim();
    if (exactSobraMesAposEntrada < 0 && /livres|sobram/i.test(explicacaoMestre)) {
        explicacaoMestre = fbCards.jogadaDeMestreIA.explicacao;
    }

    const reconciledMestre = {
        tituloManobra: rawMestre.tituloManobra || preMath.tituloManobra,
        entradaAVista: mestreEntrada,
        parcelasRecomendadas: mestreParcelas,
        valorParcelaRecomendada: mestreValorParcela,
        custoTotalEstimado: mestreCustoTotal,
        sobraMesAtualAposEntrada: exactSobraMesAposEntrada,
        sobraMensalFutura: exactSobraFuturaMestre,
        statusTag: rawMestre.statusTag || preMath.statusTagHibrida,
        explicacao: explicacaoMestre
    };

    const rawTatica = aiData.analiseTatica || {};
    const fbTatica = fallbackData.analiseTatica || {};

    return {
        scoreEficiencia: Number(aiData.scoreEficiencia || preMath.scoreEficiencia || 85),
        vereditoTitulo: aiData.vereditoTitulo || fallbackData.vereditoTitulo,
        vereditoResumo: aiData.vereditoResumo || fallbackData.vereditoResumo,
        economiaGeradaReais: Number(Math.max(0, installmentTotal - mestreCustoTotal).toFixed(2)),
        cardsComparativos: {
            aVista: reconciledAVista,
            simulacaoUsuario: reconciledSim,
            jogadaDeMestreIA: reconciledMestre
        },
        analiseTatica: {
            vidaUtilMeses: Number(rawTatica.vidaUtilMeses || preMath.vidaUtilMeses || 36),
            statusVidaUtil: rawTatica.statusVidaUtil || fbTatica.statusVidaUtil,
            tetoMaximoNegociacaoReais: Number(preMath.valorMaximoJustoParcelado.toFixed(2)),
            scriptBarganhaBalcao: rawTatica.scriptBarganhaBalcao || fbTatica.scriptBarganhaBalcao,
            alertaSazonalidade: rawTatica.alertaSazonalidade || fbTatica.alertaSazonalidade,
            alertaCustoAcoplado: rawTatica.alertaCustoAcoplado || fbTatica.alertaCustoAcoplado
        }
    };
}

/**
 * Persiste o registro estruturado da simulação na tabela public.purchase_simulations para histórico e auditoria
 */
async function persistPurchaseSimulationToDb(payload) {
    try {
        if (!currentUser?.id || typeof supabaseClient === 'undefined' || !supabaseClient) return;
        await supabaseClient.from('purchase_simulations').insert({
            user_id: currentUser.id,
            item_name: payload.itemName,
            cash_price: Number(payload.cashPrice.toFixed(2)),
            installment_total: Number(payload.installmentTotal.toFixed(2)),
            installments_count: payload.installmentsCount,
            installment_value: Number((payload.installmentTotal / Math.max(1, payload.installmentsCount)).toFixed(2)),
            purchase_date: payload.simDateStr,
            payment_method: payload.selectedMethod || 'credit',
            card_id: payload.cardId || null,
            card_name: payload.cardInfo?.cardName || null,
            closing_day: payload.cardInfo?.closingDay || null,
            due_day: payload.cardInfo?.dueDay || null,
            invoice_turned: Boolean(payload.cardInfo?.invoiceTurned),
            first_bill_month: payload.cardInfo?.firstBillMonthKey || null,
            useful_life_months: payload.preMath?.vidaUtilMeses || 36,
            coupled_cost_estimate: Number((payload.preMath?.estimativaMaoDeObra || 0).toFixed(2)),
            cdi_monthly_rate: 0.00850,
            max_fair_installment_total: Number((payload.preMath?.valorMaximoJustoParcelado || payload.cashPrice).toFixed(2)),
            current_month_free_surplus: Number((payload.preMath?.sobraLivreMesAtual || 0).toFixed(2)),
            future_six_months_avg_surplus: Number((payload.preMath?.mediaSobraFutura || 0).toFixed(2)),
            efficiency_score: Number(payload.finalSimData?.scoreEficiencia || 85),
            engine_used: payload.engineUsed || 'Google Gemini',
            pre_math_json: payload.preMath || {},
            cashflow_projection_json: payload.sixMonthsSummary || [],
            result_json: payload.finalSimData || {}
        });
    } catch (dbErr) {
        console.warn('Aviso ao gravar histórico em purchase_simulations:', dbErr?.message || dbErr);
    }
}
function calculateLocalFinancialVerdict(itemName, cashPrice, installmentTotal, installmentsCount, ctx, timeline, cardInfo, preMath) {
    const numInst = Math.max(1, installmentsCount || 1);
    const actualInstallment = installmentTotal / numInst;
    const diffJuros = Math.max(0, installmentTotal - cashPrice);
    const pctJuros = cashPrice > 0 ? ((diffJuros / cashPrice) * 100) : 0;
    
    const saldoAposAVista = Number((preMath.sobraLivreMesAtual - cashPrice).toFixed(2));
    const aVistaViavel = preMath.sobraLivreMesAtual >= cashPrice;

    // Card À Vista
    const aVistaCard = {
        viavelNoCaixaAtual: aVistaViavel,
        custoTotal: Number(cashPrice.toFixed(2)),
        saldoRestanteMesAtual: saldoAposAVista,
        statusTag: aVistaViavel ? '100% no Azul' : `Caixa Insuficiente em ${ctx.currentMonthLabel.slice(0, 3)}`,
        observacao: aVistaViavel 
            ? `Seu caixa absorve o valor integral mantendo ${formatSimMoney(saldoAposAVista)} livres.`
            : `Fura sua sobra livre de ${formatSimMoney(preMath.sobraLivreMesAtual)} neste mês.`
    };

    // Card Simulação do Usuário
    const sobraMediaFuturaComParcela = Number((preMath.mediaSobraFutura - actualInstallment).toFixed(2));
    const simulacaoCard = {
        parcelas: numInst,
        valorParcela: Number(actualInstallment.toFixed(2)),
        custoTotal: Number(installmentTotal.toFixed(2)),
        jurosReais: Number(diffJuros.toFixed(2)),
        jurosPercentual: Number(pctJuros.toFixed(1)),
        sobraMensalFutura: sobraMediaFuturaComParcela,
        statusTag: diffJuros > 0.01 ? `Juros (${pctJuros.toFixed(1)}%)` : 'Sem Juros',
        observacao: diffJuros > 0.01
            ? (preMath.cobrandoJurosAcimaDoCdi ? `Juros acima do CDI. Perde ${formatSimMoney(diffJuros)}.` : `Cabe no orçamento, mas custa ${formatSimMoney(diffJuros)} extras.`)
            : 'Sem acréscimo. Permite manter o dinheiro rendendo no CDI.'
    };

    // Card Jogada de Mestre IA
    const sobraMesAtualAposEntrada = Number((preMath.sobraLivreMesAtual - preMath.entradaSugerida).toFixed(2));
    const sobraMensalFuturaHibrida = Number((preMath.mediaSobraFutura - preMath.valorParcelaRecomendada).toFixed(2));
    const jogadaDeMestreCard = {
        tituloManobra: preMath.tituloManobra,
        entradaAVista: Number(preMath.entradaSugerida.toFixed(2)),
        parcelasRecomendadas: preMath.parcelasRecomendadas,
        valorParcelaRecomendada: Number(preMath.valorParcelaRecomendada.toFixed(2)),
        custoTotalEstimado: Number(preMath.custoTotalEstimado.toFixed(2)),
        sobraMesAtualAposEntrada: sobraMesAtualAposEntrada,
        sobraMensalFutura: sobraMensalFuturaHibrida,
        statusTag: preMath.statusTagHibrida,
        explicacao: preMath.explicacaoHibrida
    };

    let vereditoTitulo = '';
    let vereditoResumo = '';

    if (preMath.isZeroInterest) {
        vereditoTitulo = `PARCELAR EM ${numInst}x SEM JUROS + RENDA CDI`;
        vereditoResumo = `Como não há acréscimo, parcele em ${numInst}x e deixe seu dinheiro rendendo ~+${formatSimMoney(preMath.rendimentoLiquidoArbitragem)} no CDI ou antecipe parcelas no app do banco!`;
    } else if (aVistaViavel && pctJuros >= 8) {
        vereditoTitulo = `PAGAR 100% À VISTA: ECONOMIA DE ${formatSimMoney(diffJuros)}`;
        vereditoResumo = `Seu saldo cobre a compra e você economiza ${formatSimMoney(diffJuros)} (${pctJuros.toFixed(1)}%), superando qualquer aplicação. Fuja dos juros!`;
    } else if (preMath.entradaSugerida > 0) {
        vereditoTitulo = `ESTRATÉGIA HÍBRIDA: ${formatSimMoney(preMath.entradaSugerida)} À VISTA + ${preMath.parcelasRecomendadas}x NO CARTÃO`;
        vereditoResumo = `Dê ${formatSimMoney(preMath.entradaSugerida)} de entrada com a sobra do mês e parcele o restante em ${preMath.parcelasRecomendadas}x. Economiza juros e preserva sua folga!`;
    } else {
        vereditoTitulo = `PARCELAR EM ${numInst}x (APROVEITANDO A VIRADA)`;
        vereditoResumo = `Preserva seu caixa no mês atual e distribui o pagamento dentro da margem de segurança dos meses seguintes.`;
    }

    return {
        scoreEficiencia: preMath.scoreEficiencia,
        vereditoTitulo,
        vereditoResumo,
        economiaGeradaReais: preMath.economiaGeradaReais,
        cardsComparativos: {
            aVista: aVistaCard,
            simulacaoUsuario: simulacaoCard,
            jogadaDeMestreIA: jogadaDeMestreCard
        },
        analiseTatica: {
            vidaUtilMeses: preMath.vidaUtilMeses,
            statusVidaUtil: preMath.statusVidaUtil,
            tetoMaximoNegociacaoReais: preMath.valorMaximoJustoParcelado,
            scriptBarganhaBalcao: preMath.scriptBarganha,
            alertaSazonalidade: preMath.alertaSazonalidade,
            alertaCustoAcoplado: preMath.alertaCustoAcoplado
        }
    };
}


/**
 * RENDERIZADOR DOS CARDS VISUAIS INTERATIVOS E SLIDERS (DARK MODE COMPLETO)
 */
function renderInteractiveAiSimulationResult(simData, contextData) {
    const verdictTextEl = document.getElementById('ai-sim-verdict-text');
    if (!verdictTextEl || !simData) return;

    currentSimData = simData;
    currentSimContext = contextData;
    currentSimActiveScenario = 'jogadaDeMestreIA';

    const cardInfo = contextData.cardInfo || {};
    const ctx = contextData.ctx || {};
    const preMath = contextData.preMath || {};

    // 0. BANNER DE AVISO SE HOUVER ERRO DE CHAVE DE API (400 / 403 / Formato Inválido)
    const geminiErrBannerHtml = window.lastGeminiError ? `
        <div class="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
            <div class="flex items-start sm:items-center gap-2.5">
                <div class="w-7 h-7 rounded-lg bg-rose-500/20 text-rose-500 flex items-center justify-center flex-shrink-0">
                    <i data-lucide="key-round" class="w-4 h-4"></i>
                </div>
                <div>
                    <strong class="block text-rose-600 dark:text-rose-400">Aviso de Autenticação da Chave Gemini (Status ${Number(window.lastGeminiError.status) || 400}):</strong>
                    <span>${escapeHtml(window.lastGeminiError.message || 'Verifique sua chave de API nas configurações.')} <em>(Exibindo pré-cálculo matemático local abaixo)</em></span>
                </div>
            </div>
            <button type="button" onclick="openAiKeySettingsModal()" class="px-3 py-1.5 rounded-xl bg-[#FF2E4D] hover:bg-[#E61937] text-white text-[11px] font-extrabold whitespace-nowrap shadow-sm cursor-pointer">
                Configurar Chave
            </button>
        </div>
    ` : '';

    // 1. BANNER DE FATURA FECHADA
    const cardBannerHtml = (cardInfo.isCredit && cardInfo.invoiceTurned) ? `
        <div class="p-3.5 rounded-2xl bg-gradient-to-r from-amber-500/15 to-orange-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200 text-xs flex items-center justify-between gap-3 shadow-sm">
            <div class="flex items-center gap-2.5">
                <div class="w-7 h-7 rounded-lg bg-amber-500/20 text-amber-500 flex items-center justify-center flex-shrink-0">
                    <i data-lucide="calendar-check" class="w-4 h-4"></i>
                </div>
                <span><strong>Fatura Fechada (Melhor Data):</strong> Compra dia ${Number(cardInfo.purchaseDay) || 1} (fechamento dia ${Number(cardInfo.closingDay) || 1}). A 1ª parcela só virá na fatura de <strong>${escapeHtml(cardInfo.firstBillMonthLabel || '')}</strong>! Desembolso em ${escapeHtml(ctx.currentMonthLabel || '')}: <strong>R$ 0,00</strong>.</span>
            </div>
            <span class="px-2.5 py-1 rounded-full bg-amber-500/20 text-[10px] font-extrabold uppercase whitespace-nowrap text-amber-700 dark:text-amber-300">Virada Ativa</span>
        </div>
    ` : '';

    // 2. GAUGE CIRCULAR SVG (Score 0-100)
    const score = Math.max(0, Math.min(100, Math.round(simData.scoreEficiencia || 80)));
    const circumference = 2 * Math.PI * 34; // r=34 -> ~213.6
    const strokeDashoffset = circumference - (score / 100) * circumference;
    
    let gaugeColor = 'text-emerald-500 stroke-emerald-500';
    let gaugeBgColor = 'text-emerald-500/10';
    let scoreBadgeBg = 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    if (score < 50) {
        gaugeColor = 'text-rose-500 stroke-rose-500';
        gaugeBgColor = 'text-rose-500/10';
        scoreBadgeBg = 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';
    } else if (score < 75) {
        gaugeColor = 'text-amber-500 stroke-amber-500';
        gaugeBgColor = 'text-amber-500/10';
        scoreBadgeBg = 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
    }

    // Economia ou Renda
    const economia = Number(simData.economiaGeradaReais || 0);
    const badgeEconomiaText = economia > 0
        ? `+${formatSimMoney(economia)} de Economia`
        : (preMath.isZeroInterest ? `+${formatSimMoney(preMath.rendimentoLiquidoArbitragem)} no CDI` : 'Cálculo Otimizado');

    // Header com Gauge e Veredito
    const headerHtml = `
        <div class="p-4 sm:p-5 rounded-2xl bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col md:flex-row items-center md:items-start gap-4 sm:gap-6">
            <!-- Gauge Circular -->
            <div class="relative w-24 h-24 flex-shrink-0 flex items-center justify-center">
                <svg class="w-full h-full -rotate-90" viewBox="0 0 80 80">
                    <circle cx="40" cy="40" r="34" stroke="currentColor" stroke-width="7" class="text-slate-200 dark:text-slate-800" fill="transparent" />
                    <circle cx="40" cy="40" r="34" stroke="currentColor" stroke-width="7" stroke-dasharray="${circumference.toFixed(1)}" stroke-dashoffset="${strokeDashoffset.toFixed(1)}" stroke-linecap="round" class="${gaugeColor} transition-all duration-1000 ease-out" fill="transparent" />
                </svg>
                <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span class="text-xl font-black text-slate-800 dark:text-white leading-none">${score}</span>
                    <span class="text-[9px] font-bold uppercase tracking-wider text-slate-400 mt-0.5">Score</span>
                </div>
            </div>

            <!-- Informações do Veredito -->
            <div class="flex-1 text-center md:text-left space-y-1.5">
                <div class="flex items-center justify-center md:justify-start gap-2 flex-wrap">
                    <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${scoreBadgeBg}">Veredito Inteligente</span>
                    <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                        <i data-lucide="trending-up" class="w-3 h-3"></i> ${badgeEconomiaText}
                    </span>
                </div>
                <h3 class="text-sm sm:text-base font-black text-slate-900 dark:text-white tracking-tight">${escapeHtml(simData.vereditoTitulo || 'Estratégia Recomendada')}</h3>
                <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed font-medium">${escapeHtml(simData.vereditoResumo || '')}</p>
            </div>
        </div>
    `;

    // 3. GRID COM OS 3 CARDS COMPARATIVOS CLICÁVEIS
    const cAVista = simData.cardsComparativos?.aVista || {};
    const cSim = simData.cardsComparativos?.simulacaoUsuario || {};
    const cMestre = simData.cardsComparativos?.jogadaDeMestreIA || {};

    const cardsGridHtml = `
        <div class="space-y-2">
            <div class="flex items-center justify-between">
                <span class="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <i data-lucide="layout-grid" class="w-4 h-4 text-rose-400"></i> Comparativo de Cenários
                </span>
                <span class="text-[10px] text-slate-500 dark:text-slate-400">Clique em qualquer card para ver sua projeção</span>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                <!-- Card 1: À Vista -->
                <div onclick="selectSimScenario('aVista')" id="sim-card-aVista" class="sim-scenario-card cursor-pointer p-4 rounded-2xl border transition-all duration-200 bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-rose-400 dark:hover:border-rose-500/50 shadow-sm relative flex flex-col justify-between">
                    <div class="space-y-2">
                        <div class="flex items-center justify-between">
                            <span class="text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                <i data-lucide="banknote" class="w-4 h-4 text-emerald-500"></i> À Vista
                            </span>
                            <span class="px-2 py-0.5 rounded-full text-[9px] font-bold ${cAVista.viavelNoCaixaAtual ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30'}">${escapeHtml(cAVista.statusTag || 'À Vista')}</span>
                        </div>
                        <div class="space-y-1">
                            <div class="text-[11px] text-slate-500 dark:text-slate-400">Custo Total:</div>
                            <div class="text-base font-black text-slate-900 dark:text-white">${formatSimMoney(cAVista.custoTotal || contextData.cashPrice)}</div>
                        </div>
                        <div class="pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] space-y-1">
                            <div class="flex justify-between">
                                <span class="text-slate-500 dark:text-slate-400">Saldo no Mês Atual:</span>
                                <span class="font-bold ${cAVista.saldoRestanteMesAtual < 0 ? 'text-rose-500' : 'text-emerald-500'}">${formatSimMoney(cAVista.saldoRestanteMesAtual)}</span>
                            </div>
                        </div>
                        <p class="text-[11px] text-slate-500 dark:text-slate-400 leading-tight pt-1">${escapeHtml(cAVista.observacao || '')}</p>
                    </div>
                    <div class="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[10px] text-rose-400 font-bold">
                        <span>Ver projeção</span>
                        <i data-lucide="chevron-right" class="w-3.5 h-3.5"></i>
                    </div>
                </div>

                <!-- Card 2: Sua Simulação -->
                <div onclick="selectSimScenario('simulacaoUsuario')" id="sim-card-simulacaoUsuario" class="sim-scenario-card cursor-pointer p-4 rounded-2xl border transition-all duration-200 bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-rose-400 dark:hover:border-rose-500/50 shadow-sm relative flex flex-col justify-between">
                    <div class="space-y-2">
                        <div class="flex items-center justify-between">
                            <span class="text-xs font-extrabold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                <i data-lucide="credit-card" class="w-4 h-4 text-rose-400"></i> Sua Simulação
                            </span>
                            <span class="px-2 py-0.5 rounded-full text-[9px] font-bold bg-slate-8000/15 text-rose-400 border border-rose-500/50/30">${escapeHtml(cSim.statusTag || 'Parcelado')}</span>
                        </div>
                        <div class="space-y-1">
                            <div class="text-[11px] text-slate-500 dark:text-slate-400">${Number(cSim.parcelas || contextData.installmentsCount || 1)}x de:</div>
                            <div class="text-base font-black text-slate-900 dark:text-white">${formatSimMoney(cSim.valorParcela || (contextData.installmentTotal / contextData.installmentsCount))}</div>
                        </div>
                        <div class="pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] space-y-1">
                            <div class="flex justify-between">
                                <span class="text-slate-500 dark:text-slate-400">Total Parcelado:</span>
                                <span class="font-bold text-slate-800 dark:text-slate-200">${formatSimMoney(cSim.custoTotal || contextData.installmentTotal)}</span>
                            </div>
                            <div class="flex justify-between">
                                <span class="text-slate-500 dark:text-slate-400">Juros Totais:</span>
                                <span class="font-bold ${(cSim.jurosReais || 0) > 0 ? 'text-amber-500' : 'text-emerald-500'}">${(cSim.jurosReais || 0) > 0 ? `+${formatSimMoney(cSim.jurosReais)} (${escapeHtml(String(cSim.jurosPercentual ?? 0))}%)` : 'Sem juros'}</span>
                            </div>
                        </div>
                        <p class="text-[11px] text-slate-500 dark:text-slate-400 leading-tight pt-1">${escapeHtml(cSim.observacao || '')}</p>
                    </div>
                    <div class="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[10px] text-rose-400 font-bold">
                        <span>Ver projeção</span>
                        <i data-lucide="chevron-right" class="w-3.5 h-3.5"></i>
                    </div>
                </div>

                <!-- Card 3: Jogada de Mestre IA (Borda em Destaque) -->
                <div onclick="selectSimScenario('jogadaDeMestreIA')" id="sim-card-jogadaDeMestreIA" class="sim-scenario-card cursor-pointer p-4 rounded-2xl border-2 border-amber-400 dark:border-amber-400 ring-2 ring-amber-400/25 bg-gradient-to-br from-amber-500/10 via-rose-500/10 to-amber-500/5 dark:from-amber-950/30 dark:via-rose-950/20 dark:to-[#0f121a] shadow-md relative flex flex-col justify-between">
                    <div class="space-y-2">
                        <div class="flex items-center justify-between">
                            <span class="text-xs font-black text-amber-600 dark:text-amber-400 flex items-center gap-1.5 uppercase">
                                <i data-lucide="sparkles" class="w-4 h-4 text-amber-500"></i> Jogada de Mestre IA
                            </span>
                            <span class="px-2 py-0.5 rounded-full text-[9px] font-black bg-amber-500 text-slate-950 uppercase tracking-wider shadow-sm">✨ Recomendada</span>
                        </div>
                        <div class="space-y-0.5">
                            <div class="text-[10px] font-bold text-amber-600/90 dark:text-amber-400/90 uppercase tracking-wider">Manobra Tática:</div>
                            <div class="text-sm font-black text-slate-900 dark:text-white leading-snug">${escapeHtml(cMestre.tituloManobra || 'Estratégia Otimizada')}</div>
                        </div>
                        <div class="pt-2 border-t border-amber-500/20 text-[11px] space-y-1">
                            <div class="flex justify-between">
                                <span class="text-slate-600 dark:text-slate-300">Custo Total Previsto:</span>
                                <span class="font-extrabold text-slate-900 dark:text-white">${formatSimMoney(cMestre.custoTotalEstimado || contextData.cashPrice)}</span>
                            </div>
                            <div class="flex justify-between">
                                <span class="text-slate-600 dark:text-slate-300">Sobra Livre Mês Atual:</span>
                                <span class="font-extrabold text-emerald-600 dark:text-emerald-400">${formatSimMoney(cMestre.sobraMesAtualAposEntrada || 0)}</span>
                            </div>
                        </div>
                        <p class="text-[11px] text-slate-700 dark:text-slate-300 leading-tight pt-1 font-medium">${escapeHtml(cMestre.explicacao || '')}</p>
                    </div>
                    <div class="mt-3 pt-2 border-t border-amber-500/20 flex items-center justify-between text-[10px] text-amber-700 dark:text-amber-300 font-black">
                        <span>Cenário Ativo na Projeção</span>
                        <i data-lucide="check-circle" class="w-3.5 h-3.5 text-amber-500"></i>
                    </div>
                </div>
            </div>
        </div>
    `;

    // 4. BARRA DE CALIBRADOR HÍBRIDO COM 2 SLIDERS
    const maxEntrada = Math.max(contextData.cashPrice, Math.max(100, Math.floor(preMath.sobraLivreMesAtual || 500)));
    const entradaDefault = Math.min(maxEntrada, Math.max(0, preMath.entradaSugerida || 0));
    const parcelasDefault = Math.max(1, Math.min(18, preMath.parcelasRecomendadas || contextData.installmentsCount));

    const sliderHtml = `
        <div class="p-4 rounded-2xl bg-slate-800/70 dark:bg-slate-900/80 border border-white/5 dark:border-rose-900/30 space-y-3">
            <div class="flex items-center justify-between flex-wrap gap-2">
                <div class="flex items-center gap-2">
                    <div class="w-6 h-6 rounded-lg bg-[#FF2E4D] text-white flex items-center justify-center font-bold text-xs">
                        <i data-lucide="sliders" class="w-3.5 h-3.5"></i>
                    </div>
                    <div>
                        <h4 class="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider">Calibrador Híbrido: Teste sua Entrada no PIX + Parcelas no Cartão</h4>
                        <p class="text-[10px] text-slate-500 dark:text-slate-400">Ajuste os valores para ver em tempo real o reflexo no seu orçamento mensal.</p>
                    </div>
                </div>
                <div id="lbl-slider-result-val" class="text-xs font-bold text-slate-700 dark:text-slate-200 bg-white/80 dark:bg-slate-800 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
                    Nova parcela: <strong class="text-amber-500 font-extrabold">${formatSimMoney(preMath.valorParcelaRecomendada)}</strong>
                </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <!-- Slider 1: Entrada à Vista -->
                <div class="space-y-1.5">
                    <div class="flex items-center justify-between text-xs">
                        <label class="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                            <i data-lucide="zap" class="w-3.5 h-3.5 text-amber-500"></i> Entrada no PIX / Caixa:
                        </label>
                        <span id="lbl-slider-entry-val" class="font-black text-rose-400 text-sm">${formatSimMoney(entradaDefault)}</span>
                    </div>
                    <input type="range" id="sim-slider-entry" min="0" max="${maxEntrada}" step="10" value="${entradaDefault}" oninput="onSimSliderChange()" class="w-full accent-[#FF2E4D] cursor-pointer">
                    <div class="flex justify-between text-[10px] text-slate-400 font-medium">
                        <span>R$ 0,00</span>
                        <span>Teto Sugerido: ${formatSimMoney(preMath.sobraLivreMesAtual * 0.65)}</span>
                        <span>${formatSimMoney(maxEntrada)}</span>
                    </div>
                </div>

                <!-- Slider 2: Parcelas -->
                <div class="space-y-1.5">
                    <div class="flex items-center justify-between text-xs">
                        <label class="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                            <i data-lucide="layers" class="w-3.5 h-3.5 text-rose-400"></i> Parcelas no Cartão:
                        </label>
                        <span id="lbl-slider-inst-val" class="font-black text-rose-400 text-sm">${parcelasDefault}x</span>
                    </div>
                    <input type="range" id="sim-slider-inst" min="1" max="18" step="1" value="${parcelasDefault}" oninput="onSimSliderChange()" class="w-full accent-[#FF2E4D] cursor-pointer">
                    <div class="flex justify-between text-[10px] text-slate-400 font-medium">
                        <span>1x (À vista)</span>
                        <span>6x</span>
                        <span>12x</span>
                        <span>18x</span>
                    </div>
                </div>
            </div>
        </div>
    `;

    // 5. LINHA COM OS 3 SUB-CARDS TÁTICOS
    const aTat = simData.analiseTatica || {};
    const vidaUtilMeses = Number(aTat.vidaUtilMeses || 36);
    const parcelasAtuais = Number(cSim.parcelas || contextData.installmentsCount || 1);
    const pctVidaUtilComprometida = Math.min(100, Math.round((parcelasAtuais / vidaUtilMeses) * 100));

    const tacticalHtml = `
        <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
            <!-- Sub-card 1: Termômetro de Vida Útil -->
            <div class="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-2 shadow-sm">
                <div class="flex items-center justify-between">
                    <span class="text-xs font-extrabold text-slate-800 dark:text-white flex items-center gap-1.5">
                        <i data-lucide="clock" class="w-4 h-4 text-amber-500"></i> Vida Útil do Bem
                    </span>
                    <span class="text-[10px] font-bold text-slate-400">Estimada: ~${vidaUtilMeses} meses</span>
                </div>
                <div class="space-y-1">
                    <div class="flex justify-between text-[11px] font-bold">
                        <span class="text-slate-600 dark:text-slate-300">Comprometimento:</span>
                        <span class="${pctVidaUtilComprometida > 60 ? 'text-rose-500' : 'text-emerald-500'}">${pctVidaUtilComprometida}% do ciclo</span>
                    </div>
                    <div class="w-full bg-slate-100 dark:bg-slate-800 h-2 rounded-full overflow-hidden">
                        <div class="h-full ${pctVidaUtilComprometida > 60 ? 'bg-rose-500' : (pctVidaUtilComprometida > 35 ? 'bg-amber-500' : 'bg-emerald-500')} rounded-full transition-all duration-700" style="width: ${pctVidaUtilComprometida}%;"></div>
                    </div>
                </div>
                <p class="text-[10px] text-slate-500 dark:text-slate-400 leading-tight">${escapeHtml(aTat.statusVidaUtil || 'Prazo compatível com a durabilidade do item.')}</p>
            </div>

            <!-- Sub-card 2: 🤝 Script de Balcão (Poder de Negociação) -->
            <div class="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-2 shadow-sm flex flex-col justify-between">
                <div>
                    <div class="flex items-center justify-between">
                        <span class="text-xs font-extrabold text-slate-800 dark:text-white flex items-center gap-1.5">
                            <i data-lucide="handshake" class="w-4 h-4 text-rose-400"></i> Poder de Negociação
                        </span>
                        <span class="text-[9px] font-bold text-rose-400 bg-slate-800 dark:bg-rose-950/40/60 px-2 py-0.5 rounded-full border border-rose-500/50/20">Teto: ${formatSimMoney(aTat.tetoMaximoNegociacaoReais || preMath.valorMaximoJustoParcelado)}</span>
                    </div>
                    <div class="mt-1.5 p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 text-[11px] text-slate-700 dark:text-slate-200 italic font-medium leading-snug">
                        "${escapeHtml(aTat.scriptBarganhaBalcao || preMath.scriptBarganha)}"
                    </div>
                </div>
                <div class="pt-1 flex justify-end">
                    <button type="button" onclick="copySimNegotiationScript(this)" class="px-3 py-1 rounded-lg bg-[#FF2E4D] hover:bg-[#E61937] text-white text-[10px] font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer">
                        <i data-lucide="copy" class="w-3 h-3"></i> <span>Copiar Script</span>
                    </button>
                </div>
            </div>

            <!-- Sub-card 3: Radar de Custos Ocultos e Sazonalidade -->
            <div class="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-2 shadow-sm">
                <div class="flex items-center justify-between">
                    <span class="text-xs font-extrabold text-slate-800 dark:text-white flex items-center gap-1.5">
                        <i data-lucide="shield-alert" class="w-4 h-4 text-rose-500"></i> Radar de Custos & Calendário
                    </span>
                    <span class="text-[9px] font-bold text-slate-400">Atenção</span>
                </div>
                <div class="text-[11px] space-y-1.5">
                    <div class="p-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 text-slate-600 dark:text-slate-300 flex items-start gap-1.5 leading-snug">
                        <i data-lucide="calendar" class="w-3.5 h-3.5 text-amber-500 flex-shrink-0 mt-0.5"></i>
                        <span>${escapeHtml(aTat.alertaSazonalidade || preMath.alertaSazonalidade)}</span>
                    </div>
                    <div class="p-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 text-slate-600 dark:text-slate-300 flex items-start gap-1.5 leading-snug">
                        <i data-lucide="wrench" class="w-3.5 h-3.5 text-rose-400 flex-shrink-0 mt-0.5"></i>
                        <span>${escapeHtml(aTat.alertaCustoAcoplado || preMath.alertaCustoAcoplado)}</span>
                    </div>
                </div>
            </div>
        </div>
    `;

    // 6. CONTAINER DINÂMICO DA PROJEÇÃO CRONOLÓGICA DAS PARCELAS
    const timelineContainerHtml = `
        <div id="sim-timeline-dynamic-container" class="mt-3 pt-3 border-t border-slate-200/70 dark:border-slate-800">
            <!-- Preenchido dinamicamente por updateSimTimelineForScenario -->
        </div>
    `;

    // Renderiza a estrutura completa e limpa
    verdictTextEl.innerHTML = `
        <div class="space-y-4">
            ${geminiErrBannerHtml}
            ${cardBannerHtml}
            ${headerHtml}
            ${cardsGridHtml}
            ${sliderHtml}
            ${tacticalHtml}
            ${timelineContainerHtml}
        </div>
    `;

    if (window.lucide) window.lucide.createIcons();

    // Ativa inicialmente a projeção do cenário recomendado (Jogada de Mestre IA)
    selectSimScenario('jogadaDeMestreIA');
}


/**
 * SELETOR DE CENÁRIO (ATUALIZA DESTAQUE DOS CARDS E PROJEÇÃO CRONOLÓGICA)
 */
function selectSimScenario(scenarioKey) {
    currentSimActiveScenario = scenarioKey;

    // Remove destaque anterior
    document.querySelectorAll('.sim-scenario-card').forEach(card => {
        card.classList.remove('ring-4', 'ring-[#FF2E4D]/50', 'ring-amber-400', 'scale-[1.01]');
    });

    const targetCard = document.getElementById(`sim-card-${scenarioKey}`);
    if (targetCard) {
        if (scenarioKey === 'jogadaDeMestreIA') {
            targetCard.classList.add('ring-4', 'ring-amber-400', 'scale-[1.01]');
        } else {
            targetCard.classList.add('ring-4', 'ring-[#FF2E4D]/50', 'scale-[1.01]');
        }
    }

    updateSimTimelineForScenario(scenarioKey);
}

/**
 * RECONSTRÓI A GRADE DE PROJEÇÃO CRONOLÓGICA MÊS A MÊS CONFORME O CENÁRIO ATIVO
 */
function updateSimTimelineForScenario(scenarioKey) {
    const container = document.getElementById('sim-timeline-dynamic-container');
    if (!container || !currentSimContext || !currentSimData) return;

    const ctx = currentSimContext.ctx || {};
    const cardInfo = currentSimContext.cardInfo || {};
    const preMath = currentSimContext.preMath || {};
    const startMonthKey = currentSimContext.startMonthKey || '2026-11';
    const startOffset = cardInfo.startOffset || 0;

    let installmentCount = 1;
    let installmentValue = 0;
    let entryValue = 0;
    let scenarioTitle = '';

    if (scenarioKey === 'aVista') {
        installmentCount = 1;
        installmentValue = currentSimContext.cashPrice;
        entryValue = 0;
        scenarioTitle = 'Pagamento 100% à Vista (Impacto Concentrado)';
    } else if (scenarioKey === 'simulacaoUsuario') {
        installmentCount = currentSimContext.installmentsCount || 1;
        installmentValue = currentSimContext.installmentTotal / installmentCount;
        entryValue = 0;
        scenarioTitle = `Sua Simulação (${installmentCount}x de ${formatSimMoney(installmentValue)})`;
    } else if (scenarioKey === 'jogadaDeMestreIA') {
        const cMestre = currentSimData.cardsComparativos?.jogadaDeMestreIA || {};
        installmentCount = cMestre.parcelasRecomendadas || preMath.parcelasRecomendadas || 1;
        installmentValue = cMestre.valorParcelaRecomendada || preMath.valorParcelaRecomendada || 0;
        entryValue = cMestre.entradaAVista || preMath.entradaSugerida || 0;
        scenarioTitle = `Jogada de Mestre IA (${formatSimMoney(entryValue)} entrada + ${installmentCount}x ${formatSimMoney(installmentValue)})`;
    }

    renderSimTimelineCards(container, scenarioTitle, installmentCount, installmentValue, entryValue, startMonthKey, startOffset, ctx);
}

/**
 * ATUALIZAÇÃO REATIVA DOS SLIDERS DO CALIBRADOR
 */
function onSimSliderChange() {
    const entryInput = document.getElementById('sim-slider-entry');
    const instInput = document.getElementById('sim-slider-inst');
    const lblEntry = document.getElementById('lbl-slider-entry-val');
    const lblInst = document.getElementById('lbl-slider-inst-val');
    const lblResult = document.getElementById('lbl-slider-result-val');

    if (!entryInput || !instInput || !currentSimContext) return;

    const entryVal = parseFloat(entryInput.value) || 0;
    const instCount = parseInt(instInput.value, 10) || 1;

    if (lblEntry) lblEntry.textContent = formatSimMoney(entryVal);
    if (lblInst) lblInst.textContent = `${instCount}x`;

    const remainingCash = Math.max(0, currentSimContext.cashPrice - entryVal);
    const newInstallment = remainingCash / instCount;
    const currentMonthRemaining = (currentSimContext.preMath?.sobraLivreMesAtual || 0) - entryVal;

    if (lblResult) {
        lblResult.innerHTML = `Nova parcela: <strong class="text-amber-500 font-extrabold">${formatSimMoney(newInstallment)}</strong> | Sobra no mês: <strong class="${currentMonthRemaining < 0 ? 'text-rose-500' : 'text-emerald-500'} font-extrabold">${formatSimMoney(currentMonthRemaining)}</strong>`;
    }

    const container = document.getElementById('sim-timeline-dynamic-container');
    if (container) {
        const scenarioTitle = `Calibrador Personalizado (${formatSimMoney(entryVal)} entrada + ${instCount}x de ${formatSimMoney(newInstallment)})`;
        renderSimTimelineCards(container, scenarioTitle, instCount, newInstallment, entryVal, currentSimContext.startMonthKey, currentSimContext.cardInfo?.startOffset || 0, currentSimContext.ctx);
    }
}

/**
 * DESENHA OS CARDS DA TIMELINE CRONOLÓGICA
 */
function renderSimTimelineCards(container, title, count, instVal, entryVal, startMonthKey, startOffset, ctx) {
    const effectiveTxs = (typeof getEffectiveTransactions === 'function') ? getEffectiveTransactions() : (Array.isArray(transactions) ? transactions : []);
    const items = [];

    // Mês atual com impacto da entrada
    if (entryVal > 0) {
        const currentMObj = (Array.isArray(MONTHS) ? MONTHS.find(m => m.key === startMonthKey) : null) || { label: startMonthKey };
        const sobraComEntrada = (ctx.projectedMonthBalance || 0) - entryVal;
        items.push({
            isEntry: true,
            monthLabel: currentMObj.label,
            badge: '<span class="px-2 py-0.5 rounded-full bg-slate-8000/20 text-rose-400 font-extrabold text-[10px]">Entrada no PIX</span>',
            amount: entryVal,
            income: ctx.totalIncome || 0,
            expense: ctx.totalExpense || 0,
            surplus: sobraComEntrada,
            isNegative: sobraComEntrada < -0.01
        });
    }

    for (let i = 0; i < count; i++) {
        const delta = i + startOffset;
        const targetKey = (typeof addMonthsToKey === 'function') ? addMonthsToKey(startMonthKey, delta) : startMonthKey;
        if (typeof ensureMonthExists === 'function') ensureMonthExists(targetKey, true);
        const mObj = (Array.isArray(MONTHS) ? MONTHS.find(m => m.key === targetKey) : null) || { key: targetKey, label: targetKey };

        const mTxs = effectiveTxs.filter(t => {
            if (!t) return false;
            const mk = (typeof normalizeMonthKey === 'function') ? normalizeMonthKey(t.month, '2026-11') : t.month;
            return mk === targetKey && !t.isInitialBalance && !t.isBalanceAdjustment;
        });

        const monthIncome = mTxs.filter(t => t.type === 'income').reduce((a, b) => a + Number(b.amount || 0), 0);
        const monthExpense = mTxs.filter(t => t.type === 'expense').reduce((a, b) => a + Number(b.amount || 0), 0);

        let baseSurplus = (delta === 0) ? (ctx.projectedMonthBalance || 0) : (monthIncome - monthExpense);
        const finalSurplus = baseSurplus - instVal;

        items.push({
            isEntry: false,
            index: i + 1,
            total: count,
            monthLabel: mObj.label,
            badge: finalSurplus < -0.01
                ? '<span class="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-600 dark:text-rose-400 font-extrabold text-[10px]">Mês no Vermelho</span>'
                : '<span class="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 font-extrabold text-[10px]">Folga Segura</span>',
            amount: instVal,
            income: monthIncome,
            expense: monthExpense,
            surplus: finalSurplus,
            isNegative: finalSurplus < -0.01
        });
    }

    container.innerHTML = `
        <div class="space-y-2.5">
            <div class="flex items-center justify-between flex-wrap gap-2">
                <span class="text-xs font-extrabold text-slate-800 dark:text-white flex items-center gap-1.5">
                    <i data-lucide="calendar" class="w-4 h-4 text-rose-400"></i> Projeção Cronológica: ${escapeHtml(title)}
                </span>
                <span class="text-[10px] text-slate-500 dark:text-slate-400">Impacto no fluxo de caixa mês a mês</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                ${items.map(it => {
                    const statusBg = it.isNegative
                        ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900/60 text-rose-800 dark:text-rose-200'
                        : 'bg-white/90 dark:bg-slate-900/80 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300';
                    return `
                        <div class="p-3 rounded-2xl border ${statusBg} text-xs space-y-1.5 shadow-sm">
                            <div class="flex items-center justify-between font-bold">
                                <span>${escapeHtml(it.monthLabel)} ${it.isEntry ? '(Entrada)' : `(${it.index}/${it.total})`}</span>
                                ${it.badge}
                            </div>
                            <div class="text-[11px] space-y-0.5 text-slate-500 dark:text-slate-400">
                                <div class="flex justify-between"><span>Receitas Previstas:</span> <span class="font-bold text-emerald-600 dark:text-emerald-400">+${formatSimMoney(it.income)}</span></div>
                                <div class="flex justify-between"><span>Despesas Existentes:</span> <span class="font-bold text-rose-500">-${formatSimMoney(it.expense)}</span></div>
                                <div class="flex justify-between"><span>${it.isEntry ? 'Entrada no PIX:' : 'Parcela:'}</span> <span class="font-bold text-amber-600 dark:text-amber-400">-${formatSimMoney(it.amount)}</span></div>
                            </div>
                            <div class="pt-1 border-t border-slate-200/50 dark:border-slate-700/50 flex justify-between font-extrabold text-[11px]">
                                <span>Sobra Estimada no Mês:</span>
                                <span class="${it.isNegative ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}">${formatSimMoney(it.surplus)}</span>
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>
    `;

    if (window.lucide) window.lucide.createIcons();
}

/**
 * COPIAR SCRIPT DE BALCÃO PARA A ÁREA DE TRANSFERÊNCIA
 */
function copySimNegotiationScript(btn) {
    const text = currentSimData?.analiseTatica?.scriptBarganhaBalcao || currentSimContext?.preMath?.scriptBarganha || '';
    if (!text) return;

    const originalHtml = btn ? btn.innerHTML : '';
    const doFeedback = () => {
        if (btn) {
            btn.innerHTML = '<i data-lucide="check" class="w-3 h-3 text-emerald-300"></i> Copiado!';
            if (window.lucide) window.lucide.createIcons();
            setTimeout(() => {
                btn.innerHTML = originalHtml;
                if (window.lucide) window.lucide.createIcons();
            }, 2500);
        }
        if (typeof showSystemAlert === 'function') {
            showSystemAlert('Script de negociação copiado com sucesso!', 'success');
        }
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(doFeedback).catch(() => {
            const ta = document.createElement('textarea');
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
            doFeedback();
        });
    } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        doFeedback();
    }
}


/**
 * EXECUÇÃO PRINCIPAL DA SIMULAÇÃO COM MOTOR HÍBRIDO E IA
 */
async function runAiPurchaseSimulation() {
    const itemInput = document.getElementById('ai-sim-item') || document.getElementById('sim-item-name');
    const cashInput = document.getElementById('ai-sim-cash') || document.getElementById('sim-item-value');
    const instInput = document.getElementById('ai-sim-installment-total');
    const installmentsSelect = document.getElementById('ai-sim-installments') || document.getElementById('sim-installments');
    const dateInput = document.getElementById('ai-sim-date');
    const methodSelect = document.getElementById('ai-sim-payment-method');
    const closingInput = document.getElementById('ai-sim-card-closing');
    const dueInput = document.getElementById('ai-sim-card-due');
    const resultBox = document.getElementById('ai-sim-result-box') || document.getElementById('sim-result-card');
    const verdictTextEl = document.getElementById('ai-sim-verdict-text');
    const badgeEl = document.getElementById('ai-sim-badge');
    const auditEngineEl = document.getElementById('lbl-ai-engine-used');

    const cashVal = parseSimValue(cashInput?.value);
    const instVal = parseSimValue(instInput?.value);

    let finalCashPrice = 0;
    let finalInstallmentTotal = 0;

    if (cashVal > 0 && instVal > 0) {
        finalCashPrice = cashVal;
        finalInstallmentTotal = instVal;
    } else if (cashVal > 0) {
        finalCashPrice = cashVal;
        finalInstallmentTotal = cashVal;
    } else if (instVal > 0) {
        finalCashPrice = instVal;
        finalInstallmentTotal = instVal;
    } else {
        if (typeof showSystemAlert === 'function') {
            showSystemAlert('Por favor, informe o valor à vista ou o valor parcelado para simular.', 'warning');
        }
        if (cashInput) cashInput.focus();
        return;
    }

    const itemName = (itemInput?.value || '').trim() || 'Esta compra';
    const installmentsCount = parseInt(installmentsSelect?.value || 1, 10);
    const actualInstallment = finalInstallmentTotal / installmentsCount;

    const simDateStr = (dateInput?.value || '').trim() || ((typeof getSaoPauloDateYYYYMMDD === 'function') ? getSaoPauloDateYYYYMMDD() : new Date().toISOString().slice(0, 10));
    const [anoStr, mesStr, diaStr] = simDateStr.split('-');
    const anoCompra = parseInt(anoStr, 10);
    const mesCompra = parseInt(mesStr, 10);
    const diaCompra = parseInt(diaStr, 10);

    const startMonthKey = `${anoCompra}-${String(mesCompra).padStart(2, '0')}`;

    // Identificação do Método de Pagamento e Cartão
    const selectedMethod = methodSelect?.value || 'credit';
    const isCredit = selectedMethod !== 'cash';

    let cardName = 'Cartão de Crédito';
    if (selectedMethod.startsWith('card_')) {
        const cardId = selectedMethod.replace(/^card_/, '');
        const foundCard = (Array.isArray(savedCards) ? savedCards.find(c => String(c.id) === String(cardId)) : null);
        if (foundCard) cardName = foundCard.name || foundCard.alias || 'Cartão';
    }

    const closingDay = Math.max(1, Math.min(31, parseInt(closingInput?.value || 3, 10)));
    const dueDay = Math.max(1, Math.min(31, parseInt(dueInput?.value || 7, 10)));

    // Virada do cartão
    let startOffset = 0;
    let ruleDescription = '';
    let invoiceTurned = false;

    if (isCredit) {
        if (dueDay > closingDay) {
            if (diaCompra < closingDay) {
                startOffset = 0;
                invoiceTurned = false;
                ruleDescription = `Fatura Aberta: Compra no dia ${diaCompra} antes do fechamento (dia ${closingDay}). Vence no próprio mês.`;
            } else {
                startOffset = 1;
                invoiceTurned = true;
                ruleDescription = `Fatura Virou: Compra no dia ${diaCompra} (após fechamento dia ${closingDay}). Vence no mês seguinte.`;
            }
        } else {
            if (diaCompra < closingDay) {
                startOffset = 1;
                invoiceTurned = false;
                ruleDescription = `Fatura do Mês: Compra no dia ${diaCompra} antes do fechamento (dia ${closingDay}). Vencimento no mês seguinte (dia ${dueDay}).`;
            } else {
                startOffset = 2;
                invoiceTurned = true;
                ruleDescription = `Fatura Virou (Super Virada): Compra no dia ${diaCompra} (após fechamento dia ${closingDay}). Vence em 2 meses (dia ${dueDay}).`;
            }
        }
    }

    const firstBillMonthKey = (typeof addMonthsToKey === 'function') ? addMonthsToKey(startMonthKey, startOffset) : startMonthKey;
    if (typeof ensureMonthExists === 'function') ensureMonthExists(firstBillMonthKey, true);
    const firstBillMonthObj = (Array.isArray(MONTHS) ? MONTHS.find(m => m.key === firstBillMonthKey) : null) || { label: firstBillMonthKey };

    const firstBillDateStr = `${String(dueDay).padStart(2, '0')}/${firstBillMonthKey.split('-')[1]}/${firstBillMonthKey.split('-')[0]}`;

    const installmentSchedule = [];
    for (let i = 0; i < installmentsCount; i++) {
        const pOffset = startOffset + i;
        const pMonthKey = (typeof addMonthsToKey === 'function') ? addMonthsToKey(startMonthKey, pOffset) : startMonthKey;
        if (typeof ensureMonthExists === 'function') ensureMonthExists(pMonthKey, true);
        const pMonthObj = (Array.isArray(MONTHS) ? MONTHS.find(m => m.key === pMonthKey) : null) || { label: pMonthKey };
        const pDateStr = `${String(dueDay).padStart(2, '0')}/${pMonthKey.split('-')[1]}/${pMonthKey.split('-')[0]}`;
        installmentSchedule.push({
            num: i + 1,
            monthKey: pMonthKey,
            monthLabel: pMonthObj.label,
            dueDate: pDateStr,
            amount: actualInstallment
        });
    }

    const cardInfo = {
        isCredit,
        cardName,
        closingDay,
        dueDay,
        purchaseDay: diaCompra,
        invoiceTurned,
        startOffset,
        ruleDescription,
        firstBillMonthKey,
        firstBillMonthLabel: firstBillMonthObj.label,
        firstBillDateStr
    };

    if (resultBox) {
        resultBox.classList.remove('hidden');
        resultBox.classList.add('block');
    }
    if (verdictTextEl) {
        verdictTextEl.innerHTML = `<span class="flex items-center gap-2 text-rose-400 font-bold"><i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> Executando análise com o Consultor IA (cruzando fatura, arbitragem e poder de negociação)...</span>`;
        if (window.lucide) window.lucide.createIcons();
    }

    try {
        const ctx = buildFinancialAiContext(simDateStr);
        const timeline = projectInstallmentTimeline(startMonthKey, installmentsCount, actualInstallment, startOffset, ctx.projectedMonthBalance);
        const sixMonthsSummary = getNextSixMonthsSummary(startMonthKey, ctx);

        // Pré-cálculo financeiro completo das 5 evoluções
        const preMath = computePurchaseFinancialPreMath(
            itemName,
            finalCashPrice,
            finalInstallmentTotal,
            installmentsCount,
            simDateStr,
            ctx,
            cardInfo,
            sixMonthsSummary,
            installmentSchedule
        );

        const userPromptText = buildUserPromptPayload(
            itemName,
            finalCashPrice,
            finalInstallmentTotal,
            installmentsCount,
            simDateStr,
            ctx,
            sixMonthsSummary,
            cardInfo,
            installmentSchedule,
            preMath
        );

        let aiRawResponse = null;
        try {
            aiRawResponse = await queryGeminiApi(SYSTEM_PROMPT_FINANCIAL_ADVISOR, userPromptText, {
                expectJson: true,
                temperature: 0.2,
                maxOutputTokens: 12288,
                responseSchema: buildSimulationResponseSchema(preMath)
            });
        } catch (apiErr) {
            console.warn('Chamada Gemini falhou, usando contingência analítica:', apiErr);
        }

        const fallbackData = calculateLocalFinancialVerdict(
            itemName,
            finalCashPrice,
            finalInstallmentTotal,
            installmentsCount,
            ctx,
            timeline,
            cardInfo,
            preMath
        );

        let finalSimData = null;
        if (aiRawResponse) {
            const parsedAi = convertAiDecisionToSimulationResult(aiRawResponse, preMath, finalCashPrice, finalInstallmentTotal, installmentsCount);
            if (parsedAi) {
                finalSimData = sanitizeAndReconcileAiSimulationResult(
                    parsedAi,
                    fallbackData,
                    finalCashPrice,
                    finalInstallmentTotal,
                    installmentsCount,
                    ctx,
                    preMath
                );
                finalSimData = applyDecisionGuardrails(finalSimData, parsedAi, preMath, finalCashPrice, finalInstallmentTotal);
                lastAiEngineUsed = 'Google Gemini (Inteligência Oficial Conectada - JSON Validado)';
            } else {
                console.warn('Resposta da IA não continha JSON estruturado esperado, usando fallback.');
                finalSimData = fallbackData;
                lastAiEngineUsed = 'Motor Financeiro Analítico (Contingência de Estrutura)';
            }
        } else {
            finalSimData = fallbackData;
            lastAiEngineUsed = 'Motor Financeiro Analítico (Regras Heurísticas Locais)';
        }

        // Grava histórico estruturado na tabela public.purchase_simulations para auditoria
        persistPurchaseSimulationToDb({
            itemName,
            cashPrice: finalCashPrice,
            installmentTotal: finalInstallmentTotal,
            installmentsCount,
            simDateStr,
            selectedMethod,
            cardId: selectedMethod.startsWith('card_') ? selectedMethod.replace(/^card_/, '') : null,
            cardInfo,
            preMath,
            sixMonthsSummary,
            finalSimData,
            engineUsed: lastAiEngineUsed
        });

        if (auditEngineEl) {
            auditEngineEl.textContent = `Motor: ${lastAiEngineUsed}`;
        }
        if (badgeEl) {
            badgeEl.textContent = `Score ${finalSimData.scoreEficiencia || 85}`;
            badgeEl.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-extrabold shadow-sm bg-[#FF2E4D] text-white';
        }

        // Contexto para renderização e eventos interativos
        const contextData = {
            itemName,
            cashPrice: finalCashPrice,
            installmentTotal: finalInstallmentTotal,
            installmentsCount,
            simDateStr,
            ctx,
            cardInfo,
            sixMonthsSummary,
            preMath,
            startMonthKey
        };

        // Renderiza os cards interativos
        renderInteractiveAiSimulationResult(finalSimData, contextData);

        // Oculta caixa legada se existir
        const suggBox = document.getElementById('ai-sim-suggestion-box');
        if (suggBox) suggBox.classList.add('hidden');

        const promptBox = document.getElementById('ai-sim-prompt-box');
        if (promptBox) {
            promptBox.textContent = lastAiPromptPayload || '// Nenhum prompt registrado nesta sessão.';
        }
    } catch (criticalErr) {
        console.error('Erro crítico no simulador:', criticalErr);
        if (verdictTextEl) {
            verdictTextEl.innerHTML = `
                <div class="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs">
                    <p class="font-bold">Não foi possível concluir a simulação neste momento.</p>
                    <p class="text-[11px] mt-1">${escapeHtml(criticalErr?.message || 'Erro inesperado ao calcular projeção.')}</p>
                </div>
            `;
        }
    } finally {
        if (window.lucide) window.lucide.createIcons();
    }
}


function calculateIdealInstallmentsSuggestion(totalAmount, ctx, cardInfo) {
    if (totalAmount <= 0) return { count: 3, amount: 0, reason: 'Valor zerado.' };
    
    const testCounts = [2, 3, 4, 5, 6, 8, 10, 12];
    let best = { count: 3, amount: totalAmount / 3, reason: 'Equilibra folga no caixa com término rápido.' };
    
    for (let c of testCounts) {
        const installmentVal = totalAmount / c;
        if (installmentVal <= (ctx.projectedMonthBalance * 0.35) || c >= 3) {
            best = {
                count: c,
                amount: installmentVal,
                reason: c <= 3 ? 'Permite quitar rapidamente mantendo seu caixa com folga segura.' : 'Suaviza o desembolso mensal protegendo seus saldos futuros.'
            };
            break;
        }
    }
    return best;
}

function applySuggestedInstallment(count) {
    const sel = document.getElementById('ai-sim-installments') || document.getElementById('sim-installments');
    if (sel) {
        sel.value = String(count);
        runAiPurchaseSimulation();
    }

// Vinculação explícita ao objeto global window para acionamento por eventos HTML inline
window.selectSimScenario = selectSimScenario;
window.updateSimTimelineForScenario = updateSimTimelineForScenario;
window.onSimSliderChange = onSimSliderChange;
window.copySimNegotiationScript = copySimNegotiationScript;
window.runAiPurchaseSimulation = runAiPurchaseSimulation;
window.applySuggestedInstallment = applySuggestedInstallment;

function toggleAiPromptAudit() {
    const box = document.getElementById('ai-sim-audit-box');
    const lbl = document.getElementById('lbl-toggle-prompt-audit');
    if (!box) return;
    const isHidden = box.classList.contains('hidden');
    if (isHidden) {
        box.classList.remove('hidden');
        if (lbl) lbl.textContent = 'Ocultar Prompt & Auditoria';
    } else {
        box.classList.add('hidden');
        if (lbl) lbl.textContent = 'Ver Prompt & Auditoria dos Dados';
    }
}
window.toggleAiPromptAudit = toggleAiPromptAudit;

}

// =========================================================================
// MÓDULO DO CHAT CONVERSACIONAL COM O CONSULTOR FINANCEIRO IA
// =========================================================================

function renderAiChatMessages() {
    const container = document.getElementById('ai-chat-history');
    if (!container) return;

    if (!Array.isArray(aiChatHistory) || aiChatHistory.length === 0) {
        aiChatHistory = [
            {
                role: 'assistant',
                text: 'Olá! Sou seu Consultor Financeiro com IA. Já analisei suas receitas, despesas e parcelas cadastradas. Você pode me perguntar se vale a pena fazer uma compra, onde cortar gastos ou pedir uma projeção para os próximos meses!'
            }
        ];
    }

    container.innerHTML = aiChatHistory.map(msg => {
        const isUser = msg.role === 'user';
        const formatted = escapeHtml(msg.text)
            .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
            .replace(/\*(.*?)\*/g, '<em>$1</em>')
            .replace(/\n/g, '<br>')
            .replace(/• /g, '&bull; ');

        if (isUser) {
            return `
                <div class="flex items-start justify-end gap-2.5">
                    <div class="bg-gradient-to-r from-[#FF2E4D] to-[#E61937] text-white p-3 rounded-2xl rounded-tr-none leading-relaxed max-w-[85%] shadow-sm text-xs">
                        ${formatted}
                    </div>
                    <div class="w-7 h-7 rounded-lg bg-rose-950/40 text-rose-300 border border-rose-800/30 text-rose-400 flex items-center justify-center font-bold text-xs flex-shrink-0 shadow-sm">
                        <i data-lucide="user" class="w-3.5 h-3.5"></i>
                    </div>
                </div>
            `;
        } else {
            return `
                <div class="flex items-start gap-2.5">
                    <div class="w-7 h-7 rounded-lg bg-[#FF2E4D] text-white flex items-center justify-center font-bold text-xs flex-shrink-0 shadow-sm">
                        <i data-lucide="bot" class="w-3.5 h-3.5"></i>
                    </div>
                    <div class="bg-white dark:bg-slate-900 p-3.5 rounded-2xl rounded-tl-none border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 leading-relaxed max-w-[85%] shadow-sm text-xs space-y-1">
                        ${formatted}
                    </div>
                </div>
            `;
        }
    }).join('');

    container.scrollTop = container.scrollHeight;
    if (window.lucide) window.lucide.createIcons();
    if (typeof updateAiChatStatusPill === "function") updateAiChatStatusPill();
}

// Função auxiliar para mapear todas as compras parceladas e transações reais do usuário
function buildDetailedTransactionsSummaryForAi(curMonthKey, options = {}) {
    const onlyActiveInTargetMonth = Boolean(options && options.onlyActiveInTargetMonth);
    const effectiveTxs = (typeof getEffectiveTransactions === 'function') ? getEffectiveTransactions() : (Array.isArray(transactions) ? transactions : []);
    
    // Mapeamento de compras parceladas em todo o histórico e futuro (ou estritamente ativas no mês auditado)
    const installmentMap = new Map();
    effectiveTxs.forEach(t => {
        if (!t || t.type !== 'expense' || t.isInitialBalance || t.isBalanceAdjustment) return;
        const txMonthKey = (typeof normalizeMonthKey === 'function') ? normalizeMonthKey(t.month, curMonthKey) : t.month;
        if (onlyActiveInTargetMonth && txMonthKey !== curMonthKey) return;
        
        let cur = null, tot = null;
        if (t.inst && t.inst.includes('/')) {
            const p = t.inst.split('/').map(Number);
            cur = p[0];
            tot = p[1];
        } else {
            const match = (t.desc || '').match(/\((\d+)\/(\d+)\)/);
            if (match) {
                cur = parseInt(match[1], 10);
                tot = parseInt(match[2], 10);
            }
        }

        if (cur !== null && tot !== null) {
            const cleanName = (typeof getBaseDescription === 'function')
                ? getBaseDescription(t.desc)
                : t.desc.replace(/\s*\(\d+\/\d+\).*/, '').trim();

            const entryKey = cleanName.toLowerCase();
            // Mantém a versão do mês selecionado ou mais recente
            if (!installmentMap.has(entryKey) || txMonthKey === curMonthKey) {
                installmentMap.set(entryKey, {
                    name: cleanName,
                    fullDesc: t.desc,
                    amount: Number(t.amount || 0),
                    currentInst: cur,
                    totalInst: tot,
                    remainingInst: Math.max(0, tot - cur),
                    monthKey: txMonthKey,
                    paid: Boolean(t.paid),
                    category: t.cat || 'Geral',
                    sampleTx: t
                });
            }
        }
    });

    // Enriquecimento com término e saldo restante usando valores reais das parcelas futuras
    const installmentList = Array.from(installmentMap.values()).map(item => {
        let realRemaining = 0;
        let futureAmount = item.amount;
        if (typeof computeInstallmentSeriesMetrics === 'function' && item.sampleTx) {
            const m = computeInstallmentSeriesMetrics(item.sampleTx, curMonthKey);
            realRemaining = m.remaining;
            futureAmount = m.nextMonthAmount ?? item.amount;
        } else {
            realRemaining = item.amount * item.remainingInst;
        }

        const remainingMonths = item.remainingInst;
        const endMonthKey = (typeof addMonthsToKey === 'function') ? addMonthsToKey(curMonthKey, remainingMonths) : curMonthKey;
        const endMonthObj = (Array.isArray(MONTHS) ? MONTHS.find(m => m.key === endMonthKey) : null) || { label: endMonthKey };
        return {
            ...item,
            endMonthLabel: endMonthObj.label,
            totalRemaining: realRemaining,
            futureAmount: futureAmount
        };
    });

    // Despesas do mês atual detalhadas
    const currentMonthExpenses = effectiveTxs.filter(t => {
        if (!t || t.type !== 'expense' || t.isInitialBalance || t.isBalanceAdjustment) return false;
        const mk = (typeof normalizeMonthKey === 'function') ? normalizeMonthKey(t.month, curMonthKey) : t.month;
        return mk === curMonthKey;
    });

    return {
        installmentList,
        currentMonthExpenses
    };
}

// =========================================================================
// CONSULTOR v2 — INÍCIO
// O chat antes só via o MÊS ATUAL e por isso "inventava" dezembro/janeiro.
// Agora ele recebe: projeção mês a mês, cartões com a virada calculada, parcelas e histórico.
// =========================================================================
function consultantFirstBillOffset(closingDay, dueDay, day) {
    // Mesma regra do Simulador de Compras.
    if (dueDay > closingDay) return day < closingDay ? 0 : 1;
    return day < closingDay ? 1 : 2;
}

function consultantMonthLabel(key) {
    try {
        const obj = (typeof MONTHS !== 'undefined' && Array.isArray(MONTHS)) ? MONTHS.find(m => m.key === key) : null;
        if (obj && obj.label) return obj.label;
    } catch (_) { /* usa o fallback abaixo */ }
    return simMonthLabel(key);
}

function buildConsultantCardsText(todayStr) {
    const cards = (typeof savedCards !== 'undefined' && Array.isArray(savedCards)) ? savedCards : [];
    if (!cards.length) return 'Nenhum cartão de crédito cadastrado.';
    const [y, m, d] = String(todayStr).split('-').map(Number);
    const startKey = `${y}-${String(m).padStart(2, '0')}`;
    const hojeBR = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
    return cards.map(c => {
        const nome = c.name || c.alias || 'Cartão';
        const closing = Math.max(0, Math.min(31, Number(c.closingDay || 0)));
        const due = Math.max(0, Math.min(31, Number(c.dueDay || 0)));
        if (!closing || !due) return `• ${nome}: fechamento/vencimento não configurados (não dá para calcular a virada).`;
        const off = consultantFirstBillOffset(closing, due, d);
        const key = (typeof addMonthsToKey === 'function') ? addMonthsToKey(startKey, off) : startKey;
        const venc = `${String(due).padStart(2, '0')}/${key.slice(5, 7)}/${key.slice(0, 4)}`;
        const efeito = off === 0
            ? 'IMPACTA o caixa DESTE mês'
            : `NÃO impacta o caixa deste mês; só começa a pesar em ${consultantMonthLabel(key)}`;
        return `• ${nome}: fecha dia ${closing}, vence dia ${due}. Uma compra feita HOJE (${hojeBR}) tem a 1ª parcela vencendo em ${venc} (${efeito}).`;
    }).join('\n');
}

function buildConsultantProjectionText(ctx) {
    const fmt = (n) => formatSimMoney(n);
    const hist = computeHistoricalMonthlyExpense(ctx.curMonthKey);
    let acumulado = Number(ctx.projectedMonthBalance || 0);
    const linhas = [`• ${ctx.currentMonthLabel} (mês atual): saldo projetado no fim do mês ${fmt(acumulado)} (fato do app: saldo em conta + receitas pendentes - despesas pendentes)`];
    const monthlyForEngine = [];
    const linhasFuturas = [];
    for (let i = 1; i <= 6; i++) {
        const key = (typeof addMonthsToKey === 'function') ? addMonthsToKey(ctx.curMonthKey, i) : ctx.curMonthKey;
        let txs = [];
        try {
            if (typeof ensureMonthExists === 'function') ensureMonthExists(key, true);
            txs = (typeof getHomeVisibleTransactions === 'function') ? (getHomeVisibleTransactions(key) || []) : [];
        } catch (_) { txs = []; }
        const recLancada = txs.filter(t => t && t.type === 'income').reduce((a, b) => a + Number(b.amount || 0), 0);
        const despLancada = txs.filter(t => t && t.type === 'expense').reduce((a, b) => a + (b.isConsolidatedBill
            ? Number(b.total_amount ?? b.invoiceTotal ?? b.amount ?? 0)
            : Number(b.amount || 0)), 0);
        const recEstimada = recLancada === 0 && Number(ctx.totalIncome) > 0;
        const rec = recEstimada ? Number(ctx.totalIncome) : recLancada;
        const despBase = Math.max(despLancada, hist);
        const resultado = rec - despBase;
        monthlyForEngine.push({ monthKey: key, income: rec, expense: despBase });
        linhasFuturas.push({ key, rec, recEstimada, despLancada, resultado });
    }
    // Acumulado pelo motor único (computeMonthlyProjection) a partir do
    // saldo projetado do mês atual; fallback: soma manual mês a mês.
    let acumulados = null;
    try {
        const core = (typeof window !== 'undefined' && (window.FinanCore || window.FinanceCore)) || null;
        if (core && typeof core.computeMonthlyProjection === 'function' && monthlyForEngine.length > 0) {
            const projection = core.computeMonthlyProjection({
                initialBalance: acumulado,
                startMonth: monthlyForEngine[0].monthKey,
                months: monthlyForEngine.length,
                basis: 'month_result',
                monthly: monthlyForEngine
            });
            if (Array.isArray(projection?.months) && projection.months.length === monthlyForEngine.length) {
                acumulados = projection.months.map(m => m.accumulatedBalance);
            }
        }
    } catch (_) { acumulados = null; }
    linhasFuturas.forEach((l, idx) => {
        acumulado = acumulados && Number.isFinite(acumulados[idx]) ? acumulados[idx] : acumulado + l.resultado;
        linhas.push(
            `• ${consultantMonthLabel(l.key)}: receita ${fmt(l.rec)}${l.recEstimada ? ' (ESTIMADA: ainda sem receita lançada, usei a do mês atual)' : ''}`
            + ` | despesas já lançadas ${fmt(l.despLancada)} | gasto médio histórico ${fmt(hist)}`
            + ` | resultado conservador do mês ${fmt(l.resultado)} | saldo acumulado estimado ${fmt(acumulado)}`
        );
    });
    return linhas.join('\n');
}

function buildConsultantInstallmentsText(ctx, auditData) {
    const list = (auditData && auditData.installmentList) || [];
    if (!list.length) return 'Nenhuma compra parcelada em andamento registrada.';
    return list.map(p => {
        const libera = (p.remainingInst >= 0 && typeof addMonthsToKey === 'function')
            ? consultantMonthLabel(addMonthsToKey(ctx.curMonthKey, p.remainingInst + 1))
            : '-';
        const hasDiffFuture = p.futureAmount && Math.abs(p.futureAmount - p.amount) >= 0.01;
        const valText = hasDiffFuture
            ? `${formatSimMoney(p.amount)} neste mês (próximas parcelas: ${formatSimMoney(p.futureAmount)}/mês)`
            : `${formatSimMoney(p.amount)}/mês`;
        return `• "${p.name}": parcela ${p.currentInst}/${p.totalInst} (${valText}). Faltam ${p.remainingInst} parcela(s) (total restante: ${formatSimMoney(p.totalRemaining)}). Última parcela em ${p.endMonthLabel}; libera ${formatSimMoney(p.futureAmount || p.amount)}/mês a partir de ${libera}.`;
    }).join('\n');
}

function buildConsultantExpensesText(auditData) {
    const exps = (auditData && auditData.currentMonthExpenses) || [];
    if (!exps.length) return 'Nenhuma despesa cadastrada para este mês.';
    const byCat = {};
    exps.forEach(d => { const c = d.cat || 'Geral'; byCat[c] = (byCat[c] || 0) + Number(d.amount || 0); });
    const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 8)
        .map(([c, v]) => `${c}: ${formatSimMoney(v)}`).join(' | ');
    const top = exps.slice().sort((a, b) => Number(b.amount || 0) - Number(a.amount || 0)).slice(0, 15)
        .map(d => `• ${d.desc}: ${formatSimMoney(d.amount)} (${d.paid ? 'pago' : 'pendente'}, ${d.cat || 'Geral'})`).join('\n');
    return `Total por categoria: ${cats}\nMaiores despesas:\n${top}`;
}

function buildConsultantSystemPrompt(todayStr, ctx, auditData) {
    const [y, m, d] = String(todayStr).split('-');
    const hojeBR = `${d}/${m}/${y}`;
    return `Você é o Consultor Financeiro Pessoal do usuário, dentro do app de controle de finanças dele. A conversa é livre: ele pode pedir qualquer análise avulsa (posso comprar isso? onde corto gastos? o que pago primeiro? como fica dezembro?).

HOJE É ${hojeBR}.

COMO RESPONDER
- Português do Brasil, tom humano, direto e acolhedor, como um amigo que entende de finanças. Sem sermão e sem jargão.
- Respostas curtas por padrão (até cerca de 150 palavras). Aprofunde só se o usuário pedir. Use lista apenas quando houver itens para comparar. Faça no máximo UMA pergunta no final, e só quando ela ajudar de verdade; não termine toda resposta com pergunta.
- Se a mensagem for só uma saudação, cumprimente e pergunte no que pode ajudar. Não despeje números.
- Valores sempre em R$, no formato brasileiro.

REGRA DE OURO: NÃO INVENTAR
- Use SOMENTE os dados da seção DADOS. Se o usuário perguntar algo que não está lá (um mês além da projeção, uma conta que não aparece, o preço de um item), diga com clareza o que falta e peça. Nunca preencha com suposição.
- Cada mês tem a sua própria linha na PROJEÇÃO. Nunca repita o mesmo valor para meses diferentes se a tabela não mostrar isso.
- Separe fato (dado lançado no app) de estimativa (receita estimada, gasto médio histórico, saldo acumulado). Chame as estimativas de "estimado".
- Se os dados forem incompletos ou contraditórios, diga isso em vez de forçar uma resposta.
- Antes de responder, confira as contas contra os números da tabela.

COMO ANALISAR
1. Compra ("posso comprar X?"): descubra o item, o preço à vista e as parcelas (pergunte o que faltar). Veja se é essencial. Olhe o caixa do mês atual e dos meses seguintes na PROJEÇÃO. Considere a VIRADA DO CARTÃO (seção CARTÕES): se a 1ª parcela só vence no mês seguinte, comprar parcelado hoje não pesa no caixa deste mês, mesmo que o mês atual esteja apertado. Dê um veredito claro (sim, sim com cuidado, ou não agora) e o motivo.
2. Juros: a referência é o CDI, cerca de 0,85% ao mês. Parcelar sem juros costuma valer a pena porque o dinheiro rende. Com juros acima disso, só compensa quando o item é necessário, o caixa não comporta pagar à vista e o prazo é curto. Quando o usuário informar preço à vista e parcelas, calcule o custo extra em R$ e em %. Para a taxa mensal exata e simulações completas, indique o Simulador de Compras do app.
3. Cortar gastos: aponte despesas reais da lista, com valores e o efeito por mês.
4. Prioridades de pagamento: ordene pela consequência de atrasar (moradia, luz e água, fatura do cartão, dívidas com juros) e depois o resto.
5. Futuro: use a PROJEÇÃO e o término das parcelas (cada parcela que acaba libera caixa).
- Se o mês atual já estiver negativo, diga isso com clareza e sugira como cobrir, separando isso de qualquer compra em análise.
- Não recomende investimentos específicos. Em decisões grandes, no máximo uma frase lembrando que você não substitui um profissional.

DADOS FINANCEIROS REAIS DO USUÁRIO

CAIXA DO MÊS ATUAL (${ctx.currentMonthLabel})
- Saldo em contas hoje: ${formatSimMoney(ctx.totalBankBalance)}
- Receitas do mês: ${formatSimMoney(ctx.totalIncome)} (ainda a receber: ${formatSimMoney(ctx.pendingIncome)})
- Despesas do mês: ${formatSimMoney(ctx.totalExpense)} (ainda a pagar: ${formatSimMoney(ctx.pendingExpense)})
- Saldo projetado no fim do mês: ${formatSimMoney(ctx.projectedMonthBalance)}

CARTÕES E VIRADA
${buildConsultantCardsText(todayStr)}

PROJEÇÃO DOS PRÓXIMOS 6 MESES
${buildConsultantProjectionText(ctx)}

COMPRAS PARCELADAS EM ANDAMENTO
${buildConsultantInstallmentsText(ctx, auditData)}

DESPESAS DO MÊS ATUAL
${buildConsultantExpensesText(auditData)}`;
}

/** Converte o histórico do chat em turnos do Gemini (começa em "user", alterna papéis). */
function buildGeminiHistoryContents(history, maxItems) {
    const items = (Array.isArray(history) ? history : []).slice(-(maxItems || 12))
        .filter(m => m && String(m.text || '').trim());
    const out = [];
    items.forEach(m => {
        const role = m.role === 'user' ? 'user' : 'model';
        const text = String(m.text).trim();
        if (!out.length && role !== 'user') return;
        if (out.length && out[out.length - 1].role === role) {
            out[out.length - 1].parts[0].text += '\n\n' + text;
        } else {
            out.push({ role, parts: [{ text }] });
        }
    });
    return out;
}
// CONSULTOR v2 — FIM

async function handleSendAiChatMessage(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const input = document.getElementById('ai-chat-input');
    const text = (input?.value || '').trim();
    if (!text) return false;

    aiChatHistory.push({ role: 'user', text });
    if (input) input.value = '';
    renderAiChatMessages();

    const container = document.getElementById('ai-chat-history');
    const typingId = 'ai-typing-indicator';
    if (container) {
        const typingEl = document.createElement('div');
        typingEl.id = typingId;
        typingEl.className = 'flex items-start gap-2.5';
        typingEl.innerHTML = `
            <div class="w-7 h-7 rounded-lg bg-[#FF2E4D] text-white flex items-center justify-center font-bold text-xs flex-shrink-0 shadow-sm">
                <i data-lucide="bot" class="w-3.5 h-3.5"></i>
            </div>
            <div class="p-3.5 rounded-2xl bg-white dark:bg-slate-900 text-xs text-slate-400 flex items-center gap-1.5 rounded-tl-none border border-slate-200/80 dark:border-slate-800 shadow-sm">
                <span class="w-2 h-2 rounded-full bg-slate-8000 animate-bounce"></span>
                <span class="w-2 h-2 rounded-full bg-slate-8000 animate-bounce [animation-delay:0.2s]"></span>
                <span class="w-2 h-2 rounded-full bg-slate-8000 animate-bounce [animation-delay:0.4s]"></span>
                <span class="text-[11px] ml-1 font-semibold text-slate-400">Consultando inteligência...</span>
            </div>
        `;
        container.appendChild(typingEl);
        container.scrollTop = container.scrollHeight;
        if (window.lucide) window.lucide.createIcons();
    }

    const todayStr = ((typeof getSaoPauloDateYYYYMMDD === 'function') ? getSaoPauloDateYYYYMMDD() : new Date().toISOString().slice(0, 10));
    const ctx = buildFinancialAiContext(todayStr);
    const auditData = buildDetailedTransactionsSummaryForAi(ctx.curMonthKey);

    const parcelasTexto = auditData.installmentList.length > 0
        ? auditData.installmentList.map(p => {
            const hasDiffFuture = p.futureAmount && Math.abs(p.futureAmount - p.amount) >= 0.01;
            const valText = hasDiffFuture
                ? `R$ ${p.amount.toFixed(2)} neste mês / R$ ${p.futureAmount.toFixed(2)} próximas`
                : `R$ ${p.amount.toFixed(2)}/mês`;
            return `• "${p.name}": Parcela ${p.currentInst}/${p.totalInst} (${valText}). Faltam ${p.remainingInst}x (restante: ${formatSimMoney(p.totalRemaining)}). Término: ${p.endMonthLabel}.`;
          }).join('\n')
        : 'Nenhuma compra parcelada em andamento registrada.';

    const despesasTexto = auditData.currentMonthExpenses.length > 0
        ? auditData.currentMonthExpenses.slice(0, 15).map(d =>
            `• ${d.desc}: R$ ${Number(d.amount).toFixed(2)} (${d.paid ? 'Pago' : 'Pendente'}, Cat: ${d.cat || 'Geral'})`
          ).join('\n')
        : 'Nenhuma despesa cadastrada para este mês.';

    let replyText = null;

    try {
        const systemPromptWithRealData = buildConsultantSystemPrompt(todayStr, ctx, auditData);
        const chatContents = buildGeminiHistoryContents(aiChatHistory, 12);
        replyText = await queryGeminiApi(systemPromptWithRealData, text, { contents: chatContents, temperature: 0.4, maxOutputTokens: 8192 });
    } catch (e) {
        console.warn('Erro ao chamar IA no chat:', e);
    }

    // Se não obteve resposta da IA (chave ausente, cota excedida ou timeout)
    if (!replyText) {
        const hasKey = Boolean(getStoredAiKey());
        const lower = text.toLowerCase().trim();
        const isGreeting = /^(oi|ola|olá|opa|e ai|e aí|bom dia|boa tarde|boa noite|hello|hi|tudo bem|fala|salve)\b/i.test(lower);

        if (isGreeting) {
            replyText = `Olá! Sou o seu **Consultor Financeiro Pessoal**. 👋

Estou acompanhando seu fluxo de caixa de **${ctx.currentMonthLabel}** em tempo real. Como posso te ajudar hoje?

Você pode me perguntar:
• *"Posso fazer uma compra de R$ 300 à vista?"*
• *"Onde posso cortar gastos neste mês?"*
• *"Qual conta pendente devo priorizar primeiro?"*
• *"Quando terminam minhas compras parceladas?"*
• Ou testar uma compra na aba **⚖️ Simulador de Compras**!`;
        } else if (lower.includes('comprar') || lower.includes('posso') || lower.includes('vale a pena')) {
            replyText = `Análise rápida de compra para **${ctx.currentMonthLabel}**:

Sua sobra projetada para o fim do mês é de **${formatSimMoney(ctx.projectedMonthBalance)}** (com **${formatSimMoney(ctx.pendingExpense)}** em contas a pagar).

• Se a compra custar até **${formatSimMoney(Math.max(0, ctx.projectedMonthBalance * 0.5))}**, ela cabe com margem de segurança.
• Para valores maiores, recomendo usar a aba **⚖️ Simulador de Compras** aqui em cima para calcular a estratégia híbrida ideal e o impacto da virada do seu cartão!`;
        } else if (lower.includes('cortar') || lower.includes('economizar') || lower.includes('reduzir') || lower.includes('poupar')) {
            const topExpense = auditData.currentMonthExpenses[0];
            replyText = `Plano de corte e economia para **${ctx.currentMonthLabel}**:

1. **Maior despesa identificada:** ${topExpense ? `"${topExpense.desc}" (${formatSimMoney(topExpense.amount)})` : 'Despesas gerais'}.
2. **Contas pendentes de quitação:** Você ainda tem **${formatSimMoney(ctx.pendingExpense)}** a vencer neste mês.
3. **Meta rápida:** Reduzir 15% nos gastos não essenciais gera um alívio imediato de **${formatSimMoney(ctx.totalExpense * 0.15)}** na sua conta!`;
        } else if (lower.includes('priorizar') || lower.includes('qual conta') || lower.includes('o que pagar') || lower.includes('pagar primeiro')) {
            replyText = `Prioridade recomendada para **${ctx.currentMonthLabel}**:

1. **Faturas de Cartão de Crédito e Financiamentos:** Pague sempre em dia para não cair nos juros rotativos.
2. **Contas Essenciais de Consumo:** Água, luz, internet e moradia.
3. **Despesas Variáveis e Flexíveis:** Se o caixa apertar, segure as compras não urgentes até a virada da fatura!`;
        } else if (lower.includes('divida') || lower.includes('dívida') || lower.includes('parcela') || lower.includes('quando acaba') || lower.includes('termina')) {
            replyText = `Situação dos seus parcelamentos em **${ctx.currentMonthLabel}**:

${parcelasTexto}

💡 Manter essas parcelas sob controle libera fluxo de caixa mês a mês conforme os prazos vão encerrando!`;
        } else {
            replyText = `Diagnóstico de caixa para **${ctx.currentMonthLabel}**:

• **Saldo em conta hoje:** ${formatSimMoney(ctx.totalBankBalance)}
• **Previsão no fim do mês:** ${formatSimMoney(ctx.projectedMonthBalance)}
• **Contas pendentes:** ${formatSimMoney(ctx.pendingExpense)}

Como posso te ajudar a planejar ou tomar uma decisão financeira agora?`;
        }

        // Se houve erro na API do Gemini ou chave não configurada, informa de forma elegante
        if (!hasKey) {
            replyText += `\n\n---\n💡 *Dica: [Conecte sua chave gratuita da Google Gemini API](javascript:openAiKeySettingsModal()) para liberar conversas 100% livres e personalizadas com IA!*`;
        } else if (window.lastGeminiError) {
            const reason = window.lastGeminiError.message || `Status ${window.lastGeminiError.status}`;
            replyText += `\n\n---\n⚠️ *Nota de conexão com Gemini: (${reason}). Suas análises locais continuam ativas! [Toque aqui para verificar ou alterar sua chave](javascript:openAiKeySettingsModal()).*`;
        }
    }

    const typingEl = document.getElementById(typingId);
    if (typingEl) typingEl.remove();

    aiChatHistory.push({ role: 'assistant', text: replyText });
    renderAiChatMessages();
    return false;
}
function sendAiQuickPrompt(promptText) {
    const input = document.getElementById('ai-chat-input');
    if (input) input.value = promptText;
    handleSendAiChatMessage();
}

let voiceRecognitionInstance = null;
let isListeningVoice = false;

function toggleVoiceRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
        if (typeof showSystemAlert === 'function') {
            showSystemAlert('O reconhecimento de voz não é suportado pelo seu navegador. Recomendamos o Google Chrome, Edge ou Safari.', 'warning');
        }
        return;
    }

    const micBtn = document.getElementById('btn-voice-ai-chat');
    const chatInput = document.getElementById('ai-chat-input');

    if (isListeningVoice && voiceRecognitionInstance) {
        try { voiceRecognitionInstance.stop(); } catch (e) {}
        return;
    }

    try {
        const recognition = new SpeechRecognition();
        recognition.lang = 'pt-BR';
        recognition.continuous = false;
        recognition.interimResults = true;

        recognition.onstart = () => {
            isListeningVoice = true;
            if (micBtn) {
                micBtn.classList.add('bg-rose-500', 'text-white', 'animate-pulse');
                micBtn.classList.remove('bg-slate-100', 'text-slate-700');
            }
        };

        recognition.onresult = (evt) => {
            const transcript = Array.from(evt.results)
                .map(res => res[0].transcript)
                .join('');
            if (chatInput) chatInput.value = transcript;
        };

        recognition.onend = () => {
            isListeningVoice = false;
            if (micBtn) {
                micBtn.classList.remove('bg-rose-500', 'text-white', 'animate-pulse');
                micBtn.classList.add('bg-slate-100', 'text-slate-700');
            }
        };

        recognition.onerror = (err) => {
            console.warn('Erro de reconhecimento de voz:', err);
            isListeningVoice = false;
            if (micBtn) {
                micBtn.classList.remove('bg-rose-500', 'text-white', 'animate-pulse');
                micBtn.classList.add('bg-slate-100', 'text-slate-700');
            }
        };

        voiceRecognitionInstance = recognition;
        recognition.start();
    } catch (err) {
        console.error('Falha ao iniciar reconhecimento de voz:', err);
    }
}


// =========================================================================
// SISTEMA DE GESTOS MOBILE (IPHONE / ANDROID): SWIPE TO CLOSE & SWIPE TABS
// =========================================================================

function switchAiSubTab(tabName) {
    const tabChat = document.getElementById('ai-subtab-chat');
    const tabSim = document.getElementById('ai-subtab-sim');
    const btnChat = document.getElementById('tab-btn-ai-chat');
    const btnSim = document.getElementById('tab-btn-ai-sim');

    if (tabName === 'chat') {
        if (tabChat) tabChat.classList.remove('hidden');
        if (tabSim) tabSim.classList.add('hidden');
        if (btnChat) {
            btnChat.className = 'flex-1 py-2 px-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 bg-[#FF2E4D] text-white shadow-sm cursor-pointer';
        }
        if (btnSim) {
            btnSim.className = 'flex-1 py-2 px-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-[#FF2E4D] cursor-pointer';
        }
    } else {
        if (tabChat) tabChat.classList.add('hidden');
        if (tabSim) tabSim.classList.remove('hidden');
        if (btnSim) {
            btnSim.className = 'flex-1 py-2 px-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 bg-[#FF2E4D] text-white shadow-sm cursor-pointer';
        }
        if (btnChat) {
            btnChat.className = 'flex-1 py-2 px-3 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-[#FF2E4D] cursor-pointer';
        }
    }
    if (window.lucide) window.lucide.createIcons();
}
window.switchAiSubTab = switchAiSubTab;

function updateAiChatStatusPill() {
    const pill = document.getElementById('ai-chat-status-pill');
    if (!pill) return;
    const hasKey = Boolean(getStoredAiKey());
    if (hasKey) {
        pill.innerHTML = `
            <span class="px-2.5 py-1 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-[10px] font-black flex items-center gap-1.5 shadow-sm">
                <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span> Gemini Conectado
            </span>
        `;
    } else {
        pill.innerHTML = `
            <button type="button" onclick="openAiKeySettingsModal()" class="px-2.5 py-1 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[10px] font-extrabold flex items-center gap-1 transition shadow-sm cursor-pointer" title="Clique para colocar sua chave gratuita da Google Gemini API">
                <i data-lucide="key" class="w-3 h-3 text-amber-500"></i> Conectar Chave Grátis
            </button>
        `;
    }
    if (window.lucide) window.lucide.createIcons();
}
window.updateAiChatStatusPill = updateAiChatStatusPill;

if (typeof populateAiSimPaymentSelect === 'function') populateAiSimPaymentSelect();
if (typeof updateAiChatStatusPill === 'function') updateAiChatStatusPill();
