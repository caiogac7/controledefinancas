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

    // Dinheiro em centavos inteiros (P2): arredondamento simétrico p/ negativos
    // (round2(-1.005) === -1.01; a fórmula antiga com +EPSILON era assimétrica).
    const toCents = (n) => {
        const v = Number(n || 0);
        if (!Number.isFinite(v)) return 0;
        const cents = Math.round((Math.abs(v) + 1e-9) * 100);
        return v < 0 ? -cents : cents;
    };
    const fromCents = (c) => (Math.round(Number(c || 0)) || 0) / 100;
    const round2 = (n) => fromCents(toCents(n));

    // Ciclo aberto: total oficial parcial pode vir menor que compras+parcelas do
    // extrato (jan/2027: oficial 2254.35, bruto 2821.35); vale o maior.
    // Ciclo fechado/pago: total oficial manda, nunca reabre.
    function resolveOpenCycleBillTotal({ officialTotal = 0, advanceTotal = 0, statementGrossTotal = 0, isCycleOpen = false, isPaid = false } = {}) {
        // total_amount e bruto da fatura; adiantamento entra em paid_amount,
        // nunca somado ao total (jan/2027: 4011.06 total, 1427 pago).
        const official = round2(Number(officialTotal || 0));
        if (!isCycleOpen || isPaid) return official;
        return Math.max(official, round2(statementGrossTotal));
    }

    function shiftMonthKey(monthKey, deltaMonths) {
        const m = String(monthKey || '').match(/^(\d{4})-(\d{2})/);
        if (!m) return '';
        const total = Number(m[1]) * 12 + (Number(m[2]) - 1) + Math.trunc(Number(deltaMonths || 0));
        const y = Math.floor(total / 12);
        const mm = String((total % 12) + 1).padStart(2, '0');
        return `${y}-${mm}`;
    }

    function isCreditBankObject(b) {
        if (!b) return false;
        const type = String(b.type || '').toUpperCase();
        return type === 'CREDIT' || b.type === 'Cartão de Crédito' || b.isCreditCard === true ||
            b.accountType === 'CREDIT' || String(b.id || '').startsWith('card_');
    }

    // F3: escopo único de contas incluídas (mesma regra de isBankIncludedInTotal do app.js).
    // Retorna Set de ids de contas de caixa incluídas; cartão nunca entra (fatura é obrigação
    // de caixa e é tratada à parte em isTxInAccountScope).
    function resolveIncludedBankIds(banks = [], options = {}) {
        if (options.activeBankIds != null) {
            const raw = options.activeBankIds instanceof Set ? Array.from(options.activeBankIds) : options.activeBankIds;
            return new Set((Array.isArray(raw) ? raw : []).map(id => String(id)));
        }
        const list = Array.isArray(banks) ? banks : (Array.isArray(options.banks) ? options.banks : []);
        const ids = new Set();
        let sawGeral = false;
        list.forEach(b => {
            if (!b || b.id == null) return;
            const id = String(b.id);
            if (id === 'bank_geral') sawGeral = true;
            if (isCreditBankObject(b)) return;
            let included;
            if (typeof b.includeInTotal === 'boolean') included = b.includeInTotal;
            else if (typeof b.include_in_total === 'boolean') included = b.include_in_total;
            else included = b.type !== 'Poupança / Reserva';
            if (included) ids.add(id);
        });
        // Carteira manual padrão: se não está na lista, continua incluída (compat.);
        // se está na lista com includeInTotal=false, o flag manda (F3).
        if (list.length > 0 && !sawGeral && options.includeGeralWhenAbsent !== false) ids.add('bank_geral');
        (Array.isArray(options.excludedBankIds) ? options.excludedBankIds : []).forEach(id => ids.delete(String(id)));
        return ids;
    }

    // scope: { activeIds: Set|null, excludedIds: Set } — activeIds null = sem filtro.
    function resolveAccountScope(options = {}) {
        const excludedIds = new Set((Array.isArray(options.excludedBankIds) ? options.excludedBankIds : []).map(String));
        if (options.activeBankIds != null) {
            return { activeIds: resolveIncludedBankIds([], options), excludedIds, explicit: true };
        }
        if (Array.isArray(options.banks) && options.banks.length > 0) {
            return { activeIds: resolveIncludedBankIds(options.banks, options), excludedIds, explicit: false };
        }
        return { activeIds: null, excludedIds, explicit: false };
    }

    function isConsolidatedBillTx(t) {
        return Boolean(t && (t.isConsolidatedBill || String(t.fitid || '').startsWith('pluggy_bill_') ||
            String(t.tx_group || t.txGroup || '') === 'CONSOLIDATED_BILL'));
    }

    // Fatura consolidada conta mesmo com bankId de cartão (é paga pela conta de caixa);
    // só sai do escopo se o cartão/fatura estiver explicitamente em excludedBankIds.
    function isTxInAccountScope(t, scope) {
        if (!t) return false;
        const s = scope && (scope.activeIds !== undefined || scope.excludedIds) ? scope : resolveAccountScope(scope || {});
        const bankStr = String(t.bankId || t.bank_id || 'bank_geral');
        const cardStr = String(t.cardId || t.card_id || '');
        if (s.excludedIds.has(bankStr) || (cardStr && s.excludedIds.has(cardStr))) return false;
        if (!s.activeIds) return true;
        if (isConsolidatedBillTx(t)) return true;
        return s.activeIds.has(bankStr);
    }

    // Total/pago/pendente de fatura em centavos, com a tolerância histórica de R$ 0,05
    // de resíduo após pagamento. pending_amount inválido (negativo/NaN) é recalculado.
    function getConsolidatedBillAmounts(t) {
        const totalC = Math.max(0, toCents(t?.total_amount ?? t?.invoiceTotal ?? t?.amount ?? 0));
        let paidC = toCents(t?.paid_amount ?? t?.paidAmount ?? (t?.paid ? fromCents(totalC) : 0));
        paidC = Math.min(totalC, Math.max(0, paidC));
        const rawPending = t?.pending_amount ?? t?.pendingAmount;
        let pendingC = (rawPending != null && Number.isFinite(Number(rawPending)) && Number(rawPending) >= 0)
            ? toCents(rawPending)
            : totalC - paidC;
        pendingC = Math.max(0, Math.min(totalC, pendingC));
        if (paidC > 0 && pendingC <= 5) { pendingC = 0; paidC = totalC; }
        return { total: fromCents(totalC), paid: fromCents(paidC), pending: fromCents(pendingC) };
    }

    function isSyntheticTx(t) {
        return Boolean(t && (t.isSyntheticGapFill || t.is_synthetic_gap_fill ||
            String(t.id || '').startsWith('syn_') || String(t.fitid || '').startsWith('pluggy_syn_')));
    }

    // Sintética de gap-fill duplica a parcela real já gravada quando o sync
    // parcial só traz uma parcela futura da série e o preenchimento gera as
    // anteriores. Identidade: banco + ciclo + valor (±1 centavo; 2 centavos
    // só com identidade forte completa) + nº/total da parcela + data da
    // compra; descrição pode vir truncada num dos lados.
    function installmentIdentityParts(t) {
        const meta = t?.creditCardMetadata || t?.raw_data?.creditCardMetadata || {};
        const instMatch = String(t?.inst || t?.installment || '').match(/^(\d+)\s*\/\s*(\d+)$/);
        const cur = Number(t?.installment_number ?? t?.installmentNumber ?? meta.installmentNumber ?? (instMatch ? instMatch[1] : 0)) || 0;
        const tot = Number(t?.total_installments ?? t?.totalInstallments ?? meta.totalInstallments ?? (instMatch ? instMatch[2] : 0)) || 0;
        const purchase = String(meta.purchaseDate || t?.purchase_date || t?.rawPurchaseDate || '').slice(0, 10);
        const desc = String(t?.desc || t?.description || t?.raw_description || '')
            .toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/\(••••\s*\d+\)/g, '').replace(/[^A-Z0-9]/g, '');
        return {
            bank: String(t?.bankId || t?.bank_id || t?.accountId || ''),
            month: String(t?.cycleMonth || t?.cycle_month || t?.month || '').slice(0, 7),
            cents: Math.abs(toCents(t?.amount || 0)),
            cur, tot, purchase, desc
        };
    }

    function isSyntheticDuplicateOfReal(synthetic, real) {
        if (!synthetic || !real || isSyntheticTx(real)) return false;
        const a = installmentIdentityParts(synthetic);
        const b = installmentIdentityParts(real);
        if (!a.month || a.month !== b.month) return false;
        if (a.bank && b.bank && a.bank !== b.bank &&
            !a.bank.includes(b.bank.slice(-8)) && !b.bank.includes(a.bank.slice(-8))) return false;
        const centsDiff = Math.abs(a.cents - b.cents);
        if (centsDiff > 2) return false;
        if (a.cur && b.cur && a.cur !== b.cur) return false;
        if (a.tot && b.tot && a.tot !== b.tot) return false;
        if (a.purchase && b.purchase && a.purchase !== b.purchase) return false;
        const descMatch = a.desc && b.desc &&
            (a.desc === b.desc || a.desc.startsWith(b.desc) || b.desc.startsWith(a.desc));
        // Arredondamento de parcela pode gerar 2 centavos (ex.: sintética
        // R$ 19,98 contra real R$ 20,00). Só descarta com identidade forte
        // completa: banco, compra, parcela e descrição compatível.
        if (centsDiff === 2) {
            return Boolean(a.bank && b.bank && a.purchase && b.purchase &&
                a.purchase === b.purchase && a.cur && b.cur && a.cur === b.cur &&
                (!a.tot || !b.tot || a.tot === b.tot) && descMatch);
        }
        // Com compra + parcela dos dois lados, a identidade já fecha;
        // sem eles, exige descrição compatível e valor exato.
        if (a.purchase && b.purchase && a.cur && b.cur) return descMatch || a.cents === b.cents;
        return Boolean(descMatch && a.cents === b.cents && a.cur && b.cur);
    }

    // Série partida por descrição truncada pode gerar duas previsões da
    // mesma parcela futura. Só colapsa com identidade forte e descrições
    // diferentes por prefixo; compras gêmeas idênticas continuam duas.
    function isSyntheticDuplicateOfSynthetic(aTx, bTx) {
        if (!isSyntheticTx(aTx) || !isSyntheticTx(bTx)) return false;
        const a = installmentIdentityParts(aTx);
        const b = installmentIdentityParts(bTx);
        const bankMatch = a.bank && b.bank && (a.bank === b.bank ||
            a.bank.includes(b.bank.slice(-8)) || b.bank.includes(a.bank.slice(-8)));
        const descTruncatedMatch = a.desc && b.desc && a.desc !== b.desc &&
            (a.desc.startsWith(b.desc) || b.desc.startsWith(a.desc));
        return Boolean(bankMatch && a.month && a.month === b.month &&
            Math.abs(a.cents - b.cents) <= 2 &&
            a.cur && a.cur === b.cur && a.tot && a.tot === b.tot &&
            a.purchase && a.purchase === b.purchase && descTruncatedMatch);
    }

    function dedupeSyntheticInstallments(list) {
        const items = Array.isArray(list) ? list : [];
        const reals = items.filter(t => t && !isSyntheticTx(t));
        const keptSynthetics = [];
        return items.filter(t => {
            if (!t || !isSyntheticTx(t)) return true;
            if (reals.some(real => isSyntheticDuplicateOfReal(t, real))) return false;
            if (keptSynthetics.some(kept => isSyntheticDuplicateOfSynthetic(t, kept))) return false;
            keptSynthetics.push(t);
            return true;
        });
    }

    function isBalanceControlTx(t) {
        return Boolean(t && (t.isInitialBalance || t.isBalanceAdjustment ||
            t.cat === 'Saldo Inicial' || t.cat === 'Ajuste de Saldo' ||
            t.category === 'Saldo Inicial' || t.category === 'Ajuste de Saldo'));
    }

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
        // F3: escopo único. Passar activeBankIds (Set/array) ou banks já filtra a projeção;
        // excludeIsolatedBanksFromForecast:false é o opt-out explícito (compat. com o opt-in antigo).
        const scope = resolveAccountScope(options);
        const onlyActiveForForecast = Boolean(scope.activeIds && options.excludeIsolatedBanksFromForecast !== false);

        const incomes = [];
        const expenses = [];
        let totalIncomeC = 0, receivedIncomeC = 0, totalExpenseC = 0, paidExpenseC = 0;
        let activeTotalIncomeC = 0, activeReceivedIncomeC = 0, activeTotalExpenseC = 0, activePaidExpenseC = 0;
        let activePendingIncomeC = 0, activePendingExpenseC = 0;
        let duplicatesIgnored = 0;
        const seenFitids = new Set();

        for (let i = 0; i < list.length; i++) {
            const t = list[i];
            if (!t) continue;
            const fit = String(t.fitid || '').trim();
            if (fit) {
                if (seenFitids.has(fit)) { duplicatesIgnored += 1; continue; }
                seenFitids.add(fit);
            }
            const countsInForecast = !onlyActiveForForecast || isTxInAccountScope(t, scope);

            if (t.type === 'income') {
                incomes.push(t);
                const amtC = toCents(t.amount);
                totalIncomeC += amtC;
                if (countsInForecast) activeTotalIncomeC += amtC;
                if (t.paid) {
                    receivedIncomeC += amtC;
                    if (countsInForecast) activeReceivedIncomeC += amtC;
                } else if (countsInForecast) {
                    activePendingIncomeC += amtC;
                }
            } else {
                expenses.push(t);
                let totC, paidC, pendC;
                if (isConsolidatedBillTx(t)) {
                    const bill = getConsolidatedBillAmounts(t);
                    totC = toCents(bill.total); paidC = toCents(bill.paid); pendC = toCents(bill.pending);
                } else {
                    totC = toCents(t.amount);
                    paidC = t.paid ? totC : 0;
                    pendC = t.paid ? 0 : totC;
                }
                totalExpenseC += totC;
                paidExpenseC += paidC;
                if (countsInForecast) {
                    activeTotalExpenseC += totC;
                    activePaidExpenseC += paidC;
                    activePendingExpenseC += pendC;
                }
            }
        }

        const totalIncomeFixed = fromCents(totalIncomeC);
        const receivedIncomeFixed = fromCents(receivedIncomeC);
        const pendingIncome = fromCents(Math.max(0, totalIncomeC - receivedIncomeC));
        const totalExpenseFixed = fromCents(totalExpenseC);
        const paidExpenseFixed = fromCents(paidExpenseC);
        const pendingExpense = fromCents(Math.max(0, totalExpenseC - paidExpenseC));
        const paidPct = totalExpenseFixed > 0
            ? Math.round((paidExpenseFixed / totalExpenseFixed) * 100)
            : (paidExpenseFixed === 0 && receivedIncomeFixed > 0 ? 100 : 0);

        const realActiveBal = round2(currentRealActiveBalance);
        const forecastPendingNet = fromCents(activePendingIncomeC - activePendingExpenseC);
        const projectedEndOfMonthBalance = fromCents(toCents(realActiveBal) + activePendingIncomeC - activePendingExpenseC);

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
            projectedEndOfMonthBalance,
            // F3: mesmos totais restritos ao escopo de contas incluídas (== totais gerais sem escopo).
            // A UI deve exibir estes quando passar activeBankIds/banks, p/ fechar com o saldo.
            activeTotalIncome: fromCents(activeTotalIncomeC),
            activeReceivedIncome: fromCents(activeReceivedIncomeC),
            activePendingIncome: fromCents(activePendingIncomeC),
            activeTotalExpense: fromCents(activeTotalExpenseC),
            activePaidExpense: fromCents(activePaidExpenseC),
            activePendingExpense: fromCents(activePendingExpenseC),
            forecastPendingNet,
            duplicatesIgnored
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
        bankList.forEach(b => { if (b && isCreditBankObject(b)) creditIds.add(String(b.id)); });
        // F3: mesmo escopo do saldo/forecast. bank_geral só passa se incluído
        // (ou ausente da lista, compat.); lista só com excluídos filtra tudo.
        const scope = resolveAccountScope(Object.assign({}, options, {
            banks: Array.isArray(options.banks) && options.banks.length > 0 ? options.banks : bankList
        }));
        const activeCashIds = scope.activeIds || new Set();
        const hasCashFilter = Boolean(scope.activeIds);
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

        const seenFitids = new Set();
        for (let i = 0; i < list.length; i++) {
            const t = list[i];
            if (!t || !t.month) continue;
            const fit = String(t.fitid || '').trim();
            if (fit) {
                if (seenFitids.has(fit)) continue;
                seenFitids.add(fit);
            }
            const txMonth = String(t.month).slice(0, 7);
            const isBill = isConsolidatedBillTx(t);
            const bankStr = String(t.bankId || t.bank_id || 'bank_geral');
            const txGroup = String(t.tx_group || t.txGroup || '');
            if (txGroup === 'BILL_PAYMENT') continue;
            // Ignora compras individuais em cartão de crédito (não duplicar com a fatura consolidada)
            if (!isBill && (creditIds.has(bankStr) || bankStr.startsWith('card_') || t.isCreditCardTx ||
                t.accountType === 'CREDIT' || txGroup === 'CARD_EXPENSE' || txGroup === 'CARD_REFUND')) continue;
            // F3: fatura conta (obrigação de caixa), salvo excludedBankIds; resto pelo escopo.
            if (hasCashFilter && !isTxInAccountScope(t, scope)) continue;
            if (!hasCashFilter && scope.excludedIds.size > 0 && !isTxInAccountScope(t, scope)) continue;

            const isIncome = t.type === 'income';
            const sign = isIncome ? 1 : -1;

            if (isBill) {
                const bill = getConsolidatedBillAmounts(t);
                const paid = bill.paid;
                const pend = bill.pending;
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

            const amt = round2(t.amount); // sinal preservado: despesa negativa = estorno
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

    // ---------------------------------------------------------------------
    // N4/N5/F1: motor único de acumulado mensal + eventos programados.
    // ---------------------------------------------------------------------
    const SCHEDULED_EVENT_TYPES = {
        vacation: { direction: 'income', keywords: ['ferias', 'férias', 'terco de ferias', '1/3'] },
        ferias: { direction: 'income', keywords: ['ferias', 'férias'] },
        thirteenth: { direction: 'income', keywords: ['13º', '13o salario', '13 salario', 'decimo terceiro', 'décimo terceiro'] },
        decimo_terceiro: { direction: 'income', keywords: ['13º', '13o salario', '13 salario', 'decimo terceiro', 'décimo terceiro'] },
        pis: { direction: 'income', keywords: ['pis', 'pasep', 'abono salarial'] },
        fgts: { direction: 'income', keywords: ['fgts', 'saque aniversario', 'saque-aniversário'] },
        // Salário reduzido = redução de receita (amount positivo = quanto cai a receita).
        reduced_salary: { direction: 'income_reduction', keywords: ['salario reduzido', 'salário reduzido'] },
        salario_reduzido: { direction: 'income_reduction', keywords: ['salario reduzido', 'salário reduzido'] },
        bonus: { direction: 'income', keywords: ['bonus', 'bônus', 'bonificacao', 'bonificação'] },
        custom: { direction: 'income', keywords: [] }
    };

    function normalizeEventType(raw) {
        return String(raw || 'custom').trim().toLowerCase().replace(/[\s-]+/g, '_');
    }

    function normalizeScheduledEvent(ev) {
        if (!ev || typeof ev !== 'object') return null;
        const type = normalizeEventType(ev.type || ev.kind);
        const monthKey = String(ev.monthKey || ev.month || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(monthKey)) return null;
        const spec = SCHEDULED_EVENT_TYPES[type] || SCHEDULED_EVENT_TYPES.custom;
        let direction = String(ev.direction || '').toLowerCase();
        if (!['income', 'expense', 'income_reduction'].includes(direction)) direction = spec.direction;
        const rawAmount = ev.estimatedAmount ?? ev.amount ?? ev.value ?? 0;
        const recurrenceRaw = ev.recurrence ?? (ev.annual || ev.recurringAnnual ? 'annual' : null);
        const recurrence = (recurrenceRaw === 'annual' || recurrenceRaw === 'yearly' ||
            (recurrenceRaw && typeof recurrenceRaw === 'object' && /annual|yearly/.test(String(recurrenceRaw.freq || recurrenceRaw.frequency || ''))))
            ? 'annual' : null;
        const untilMonth = String((recurrenceRaw && typeof recurrenceRaw === 'object' ? (recurrenceRaw.untilMonth || recurrenceRaw.until) : ev.untilMonth) || '').slice(0, 7);
        return {
            id: ev.id != null ? String(ev.id) : null,
            type,
            monthKey,
            // amount sempre magnitude positiva; o sinal vem de direction.
            amount: fromCents(Math.abs(toCents(rawAmount))),
            direction,
            day: Math.max(1, Math.min(31, Math.trunc(Number(ev.day) || 0) || 0)) || null,
            label: String(ev.label || ev.desc || ev.description || type),
            estimated: ev.estimated !== false,
            recurrence,
            untilMonth: /^\d{4}-\d{2}$/.test(untilMonth) ? untilMonth : null,
            match: (ev.match && typeof ev.match === 'object') ? ev.match : null,
            keywords: spec.keywords
        };
    }

    // Expande eventos (com recorrência anual) nas ocorrências dentro da janela.
    // Idempotente: mesmo id+mês (ou mesmo tipo+mês+valor+rótulo sem id) entra uma vez.
    function expandScheduledEvents(events = [], startMonth = '', monthCount = 13) {
        const start = String(startMonth || '').slice(0, 7);
        const count = Math.max(1, Math.min(60, Math.trunc(Number(monthCount) || 13)));
        const end = shiftMonthKey(start, count - 1);
        const out = [];
        const seen = new Set();
        (Array.isArray(events) ? events : []).forEach(raw => {
            const ev = normalizeScheduledEvent(raw);
            if (!ev || ev.amount <= 0) return;
            const occurrences = [];
            if (ev.recurrence === 'annual') {
                let mk = ev.monthKey;
                while (mk < start) mk = shiftMonthKey(mk, 12);
                while (mk <= end && (!ev.untilMonth || mk <= ev.untilMonth)) {
                    occurrences.push(mk);
                    mk = shiftMonthKey(mk, 12);
                }
            } else if (ev.monthKey >= start && ev.monthKey <= end) {
                occurrences.push(ev.monthKey);
            }
            occurrences.forEach(mk => {
                const key = ev.id ? `id:${ev.id}|${mk}` : `${ev.type}|${mk}|${toCents(ev.amount)}|${ev.label.toLowerCase()}`;
                if (seen.has(key)) return;
                seen.add(key);
                out.push(Object.assign({}, ev, { monthKey: mk, occurrenceKey: key }));
            });
        });
        return out.sort((a, b) => a.monthKey.localeCompare(b.monthKey));
    }

    function eventMatchesRealTx(ev, t) {
        if (!t || isBalanceControlTx(t) || isSyntheticTx(t)) return false;
        if (String(t.month || t.cycleMonth || '').slice(0, 7) !== ev.monthKey) return false;
        if (ev.id && (String(t.scheduledEventId || t.eventId || '') === ev.id)) return true;
        if (normalizeEventType(t.eventType || t.scheduledEventType) === ev.type && (t.eventType || t.scheduledEventType)) return true;
        const match = ev.match || {};
        const desc = String(t.desc || t.description || '').toLowerCase();
        const cat = String(t.cat || t.category || '').toLowerCase();
        if (match.descriptionIncludes && desc.includes(String(match.descriptionIncludes).toLowerCase())) return true;
        if (match.category && cat === String(match.category).toLowerCase()) return true;
        if (match.fitid && String(t.fitid || '') === String(match.fitid)) return true;
        // Palavra-chave do tipo só vale em receita (férias/13º/PIS/FGTS são entradas);
        // salário reduzido não é detectável por palavra-chave sem marcação explícita.
        if (ev.direction === 'income' && t.type === 'income' && ev.keywords.length > 0) {
            const hay = `${desc} ${cat}`;
            return ev.keywords.some(k => hay.includes(k));
        }
        return false;
    }

    /**
     * Motor único de acumulado (N4). Entrada:
     * { initialBalance, startMonth, months=13, basis='month_result'|'pending_cash',
     *   transactions=[], monthly={ 'YYYY-MM':{income,expense} }|[{monthKey,income,expense}],
     *   events=[] (N5), banks|activeBankIds|excludedBankIds (F3),
     *   variableExpenseEstimate (F1: número ou {monthKey:valor}, despesa estimada/mês) }
     * basis month_result: resultado = receita total - despesa total do mês (fatura pelo total);
     *   initialBalance = saldo no início de startMonth.
     * basis pending_cash: resultado = pendências (fatura pelo pendente, pagos fora);
     *   initialBalance = saldo atual; serve p/ mês corrente -> próximos sem pular meses.
     * Invariância: accumulated[i] = initialBalance + soma(result[0..i]) em centavos.
     */
    function computeMonthlyProjection(input = {}) {
        const opts = (input && typeof input === 'object') ? input : {};
        const startMonth = String(opts.startMonth || opts.monthKey || opts.fromMonth || '').slice(0, 7);
        const monthCount = Math.max(1, Math.min(60, Math.trunc(Number(opts.months ?? opts.monthCount ?? 13)) || 13));
        const basis = opts.basis === 'pending_cash' ? 'pending_cash' : 'month_result';
        const initialC = toCents(opts.initialBalance ?? opts.startingBalance ?? opts.currentBalance ?? 0);
        const scope = resolveAccountScope(opts);
        const txs = Array.isArray(opts.transactions) ? opts.transactions : [];

        const buckets = new Map();
        for (let i = 0; i < monthCount; i++) {
            const mk = shiftMonthKey(startMonth, i);
            buckets.set(mk, {
                monthKey: mk, incomeC: 0, expenseC: 0, paidIncomeC: 0, paidExpenseC: 0,
                pendingIncomeC: 0, pendingExpenseC: 0, eventIncomeC: 0, eventExpenseC: 0,
                estimatedIncomeC: 0, estimatedExpenseC: 0, daily: [], eventsApplied: [], eventsSkipped: []
            });
        }
        const bucketOf = (mk) => buckets.get(String(mk || '').slice(0, 7)) || null;

        // Faturas por cartão+mês: compra individual/manual de cartão não duplica com a fatura.
        const billCardMonths = new Set();
        const cardAliases = (t) => [t.bankId, t.bank_id, t.cardId, t.card_id]
            .filter(Boolean).map(v => String(v).replace(/^card_/, '').replace(/^bank_pluggy_/, '').replace(/^bank_/, ''));
        txs.forEach(t => {
            if (t && isConsolidatedBillTx(t)) {
                const mk = String(t.month || '').slice(0, 7);
                cardAliases(t).forEach(a => billCardMonths.add(`${mk}|${a}`));
            }
        });
        const hasBillFor = (t, mk) => cardAliases(t).some(a => billCardMonths.has(`${mk}|${a}`));

        const seenFitids = new Set();
        const seenIds = new Set();
        let duplicatesIgnored = 0;
        const realTxsByMonth = new Map();

        txs.forEach(t => {
            if (!t || isBalanceControlTx(t)) return;
            const mk = String(t.month || t.cycleMonth || '').slice(0, 7);
            const bucket = bucketOf(mk);
            if (!bucket) return;
            if (!isTxInAccountScope(t, scope)) return;
            const fit = String(t.fitid || '').trim();
            if (fit) {
                if (seenFitids.has(fit)) { duplicatesIgnored += 1; return; }
                seenFitids.add(fit);
            } else if (t.id != null && String(t.id) !== '') {
                const idKey = `${t._ownerId || ''}|${String(t.id)}`;
                if (seenIds.has(idKey)) { duplicatesIgnored += 1; return; }
                seenIds.add(idKey);
            }
            if (!realTxsByMonth.has(mk)) realTxsByMonth.set(mk, []);
            realTxsByMonth.get(mk).push(t);

            const txGroup = String(t.tx_group || t.txGroup || '');
            const isBill = isConsolidatedBillTx(t);
            const isCardItem = !isBill && (t.isCreditCardTx || t.accountType === 'CREDIT' ||
                txGroup === 'CARD_EXPENSE' || txGroup === 'CARD_REFUND' ||
                (t.cardId || t.card_id));
            if (isCardItem && hasBillFor(t, mk)) return; // fatura já representa
            if (txGroup === 'BILL_PAYMENT') return; // pagamento de fatura não é despesa nova

            const day = Math.max(1, Math.min(31, Math.trunc(Number(t.day) || 1)));
            const synthetic = isSyntheticTx(t);
            let incomeC = 0, expenseC = 0, paidIncomeC = 0, paidExpenseC = 0, pendIncomeC = 0, pendExpenseC = 0;
            if (isBill) {
                const bill = getConsolidatedBillAmounts(t);
                expenseC = toCents(bill.total); paidExpenseC = toCents(bill.paid); pendExpenseC = toCents(bill.pending);
            } else if (txGroup === 'CARD_REFUND' || (isCardItem && t.type === 'income')) {
                expenseC = -Math.abs(toCents(t.amount)); // estorno abate despesa
                paidExpenseC = expenseC;
            } else if (t.type === 'income') {
                incomeC = toCents(t.amount);
                if (t.paid) paidIncomeC = incomeC; else pendIncomeC = incomeC;
            } else {
                expenseC = toCents(t.amount);
                if (t.paid) paidExpenseC = expenseC; else pendExpenseC = expenseC;
            }
            bucket.incomeC += incomeC; bucket.expenseC += expenseC;
            bucket.paidIncomeC += paidIncomeC; bucket.paidExpenseC += paidExpenseC;
            bucket.pendingIncomeC += pendIncomeC; bucket.pendingExpenseC += pendExpenseC;
            if (synthetic) {
                if (incomeC > 0) bucket.estimatedIncomeC += incomeC;
                if (expenseC > 0) bucket.estimatedExpenseC += expenseC;
            }
            const resultC = basis === 'pending_cash' ? (pendIncomeC - pendExpenseC) : (incomeC - expenseC);
            if (resultC !== 0) bucket.daily.push({ day, deltaC: resultC });
        });

        // Agregados mensais diretos (sem lançamentos individuais).
        const monthlyInput = opts.monthly || opts.monthlyTotals || null;
        const monthlyEntries = Array.isArray(monthlyInput)
            ? monthlyInput.map(m => [String(m.monthKey || m.month || '').slice(0, 7), m])
            : (monthlyInput && typeof monthlyInput === 'object' ? Object.entries(monthlyInput) : []);
        monthlyEntries.forEach(([mk, m]) => {
            const bucket = bucketOf(mk);
            if (!bucket || !m) return;
            const incC = toCents(m.income ?? m.totalIncome ?? 0);
            const expC = toCents(m.expense ?? m.totalExpense ?? 0);
            bucket.incomeC += incC; bucket.expenseC += expC;
            bucket.pendingIncomeC += incC; bucket.pendingExpenseC += expC;
            if (incC - expC !== 0) bucket.daily.push({ day: 31, deltaC: incC - expC });
        });

        // F1: despesa variável estimada (cenário "lançado + variável").
        const varEst = opts.variableExpenseEstimate ?? opts.estimatedMonthlyExpense ?? null;
        if (varEst != null) {
            buckets.forEach(bucket => {
                const raw = (typeof varEst === 'object') ? (varEst[bucket.monthKey] ?? 0) : varEst;
                const estC = Math.abs(toCents(raw));
                if (!estC) return;
                bucket.expenseC += estC; bucket.pendingExpenseC += estC; bucket.estimatedExpenseC += estC;
                bucket.daily.push({ day: 31, deltaC: -estC });
            });
        }

        // N5: eventos programados, sem duplicar lançamento real equivalente.
        expandScheduledEvents(opts.events || opts.scheduledEvents || [], startMonth, monthCount).forEach(ev => {
            const bucket = bucketOf(ev.monthKey);
            if (!bucket) return;
            const real = (realTxsByMonth.get(ev.monthKey) || []).find(t => eventMatchesRealTx(ev, t));
            if (real) {
                bucket.eventsSkipped.push({ id: ev.id, type: ev.type, monthKey: ev.monthKey, amount: ev.amount, reason: 'real_equivalent', matchedTxId: real.id ?? null });
                return;
            }
            const amtC = toCents(ev.amount);
            let incomeC = 0, expenseC = 0;
            if (ev.direction === 'expense') expenseC = amtC;
            else if (ev.direction === 'income_reduction') incomeC = -amtC;
            else incomeC = amtC;
            bucket.incomeC += incomeC; bucket.expenseC += expenseC;
            bucket.pendingIncomeC += incomeC; bucket.pendingExpenseC += expenseC;
            bucket.eventIncomeC += incomeC; bucket.eventExpenseC += expenseC;
            if (ev.estimated) {
                if (incomeC !== 0) bucket.estimatedIncomeC += incomeC;
                if (expenseC !== 0) bucket.estimatedExpenseC += expenseC;
            }
            bucket.daily.push({ day: ev.day || 31, deltaC: incomeC - expenseC });
            bucket.eventsApplied.push({
                id: ev.id, type: ev.type, monthKey: ev.monthKey, amount: ev.amount,
                direction: ev.direction, label: ev.label, estimated: ev.estimated, recurrence: ev.recurrence
            });
        });

        let accumulatedC = initialC;
        let totalIncomeC = 0, totalExpenseC = 0, totalResultC = 0;
        let overallMinC = null, overallMinMonthKey = null;
        const months = [];
        buckets.forEach(bucket => {
            const startingC = accumulatedC;
            const resultC = basis === 'pending_cash'
                ? (bucket.pendingIncomeC - bucket.pendingExpenseC)
                : (bucket.incomeC - bucket.expenseC);
            accumulatedC += resultC;
            totalIncomeC += bucket.incomeC; totalExpenseC += bucket.expenseC; totalResultC += resultC;
            // Menor saldo intra-mês: por dia; no mesmo dia despesa antes de receita (conservador).
            let runningC = startingC, minC = startingC, minDay = 1;
            const dailySorted = bucket.daily.slice().sort((a, b) => (a.day - b.day) || (a.deltaC - b.deltaC));
            dailySorted.forEach(d => {
                runningC += d.deltaC;
                if (runningC < minC) { minC = runningC; minDay = d.day; }
            });
            if (accumulatedC < minC) { minC = accumulatedC; minDay = 31; }
            if (overallMinC === null || minC < overallMinC) { overallMinC = minC; overallMinMonthKey = bucket.monthKey; }
            months.push({
                monthKey: bucket.monthKey,
                income: fromCents(bucket.incomeC),
                expense: fromCents(bucket.expenseC),
                result: fromCents(resultC),
                startingBalance: fromCents(startingC),
                accumulatedBalance: fromCents(accumulatedC),
                accumulated: fromCents(accumulatedC),
                endingBalance: fromCents(accumulatedC),
                minBalance: fromCents(minC),
                minDay,
                paidIncome: fromCents(bucket.paidIncomeC),
                paidExpense: fromCents(bucket.paidExpenseC),
                pendingIncome: fromCents(bucket.pendingIncomeC),
                pendingExpense: fromCents(bucket.pendingExpenseC),
                eventIncome: fromCents(bucket.eventIncomeC),
                eventExpense: fromCents(bucket.eventExpenseC),
                estimatedIncome: fromCents(bucket.estimatedIncomeC),
                estimatedExpense: fromCents(bucket.estimatedExpenseC),
                hasEstimate: bucket.estimatedIncomeC !== 0 || bucket.estimatedExpenseC !== 0,
                eventsApplied: bucket.eventsApplied,
                eventsSkipped: bucket.eventsSkipped
            });
        });

        return {
            startMonth,
            monthCount,
            basis,
            initialBalance: fromCents(initialC),
            finalBalance: fromCents(accumulatedC),
            totalIncome: fromCents(totalIncomeC),
            totalExpense: fromCents(totalExpenseC),
            totalResult: fromCents(totalResultC),
            minBalance: fromCents(overallMinC == null ? initialC : overallMinC),
            minMonthKey: overallMinMonthKey,
            duplicatesIgnored,
            months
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

    // Edição de lançamento: o mês gravado pode vir em formatos legados
    // ('2027-2', '02/2027', 'Fev 2027', data ISO). Normaliza para YYYY-MM ou ''.
    const MONTH_NAMES_SHORT_CORE = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    function normalizeTxMonthKey(rawMonth) {
        const s = String(rawMonth ?? '').trim();
        if (!s) return '';
        let m = s.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?/);
        if (m) {
            const mm = Number(m[2]);
            if (mm >= 1 && mm <= 12) return `${m[1]}-${String(mm).padStart(2, '0')}`;
            return '';
        }
        m = s.match(/^(\d{1,2})\/(\d{4})$/);
        if (m) {
            const mm = Number(m[1]);
            if (mm >= 1 && mm <= 12) return `${m[2]}-${String(mm).padStart(2, '0')}`;
            return '';
        }
        m = s.match(/^([A-Za-zçÇ]{3})\s+(\d{4})$/);
        if (m) {
            const idx = MONTH_NAMES_SHORT_CORE.findIndex(n => n.toLowerCase() === m[1].toLowerCase());
            if (idx !== -1) return `${m[2]}-${String(idx + 1).padStart(2, '0')}`;
        }
        return '';
    }

    function formatTxMonthLabel(monthKey) {
        const key = normalizeTxMonthKey(monthKey);
        if (!key) return String(monthKey || '');
        const [y, mm] = key.split('-').map(Number);
        return `${MONTH_NAMES_SHORT_CORE[mm - 1]} ${y}`;
    }

    // Garante que o mês do lançamento exista nas opções do select, ordenado.
    // Nunca deixa o formulário cair na primeira opção por falta do mês real.
    function ensureMonthOption(months, monthKey) {
        const key = normalizeTxMonthKey(monthKey);
        const list = (Array.isArray(months) ? months : [])
            .filter(m => m && normalizeTxMonthKey(m.key))
            .map(m => ({ key: normalizeTxMonthKey(m.key), label: m.label || formatTxMonthLabel(m.key) }));
        if (key && !list.some(m => m.key === key)) {
            list.push({ key, label: formatTxMonthLabel(key) });
            list.sort((a, b) => a.key.localeCompare(b.key));
        }
        return list;
    }

    // Localiza a ocorrência clicada: id pode repetir entre meses (séries
    // legadas/geradas); prefere a do mês ativo e, no salvar, a do mês original.
    function resolveTransactionForEdit(transactions, id, preferredMonth) {
        const list = Array.isArray(transactions) ? transactions : [];
        const matches = list.filter(t => t && Number(t.id) === Number(id));
        if (matches.length === 0) return null;
        const pref = normalizeTxMonthKey(preferredMonth);
        if (pref) {
            const exact = matches.find(t => normalizeTxMonthKey(t.month) === pref);
            if (exact) return exact;
        }
        return matches[0];
    }

    // Mês ao salvar: vale o escolhido no formulário se válido; se o campo
    // vier vazio/inválido, mantém o mês original (nunca move nem some).
    function resolveSaveMonth(formMonth, originalMonth) {
        return normalizeTxMonthKey(formMonth) || normalizeTxMonthKey(originalMonth) || '';
    }

    return {
        round2,
        normalizeTxMonthKey,
        formatTxMonthLabel,
        ensureMonthOption,
        resolveTransactionForEdit,
        resolveSaveMonth,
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
        toCents,
        fromCents,
        shiftMonthKey,
        resolveIncludedBankIds,
        resolveAccountScope,
        isTxInAccountScope,
        isConsolidatedBillTx,
        getConsolidatedBillAmounts,
        isSyntheticTx,
        isSyntheticDuplicateOfReal,
        dedupeSyntheticInstallments,
        normalizeScheduledEvent,
        expandScheduledEvents,
        computeMonthlyProjection,
        generateUniqueSeriesId,
        isLegacySharedSeriesId,
        resolveInstallmentSeriesKey,
        resolveOpenCycleBillTotal
    };
}));
