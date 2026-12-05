/**
 * reports-export.js
 * Exportação sob demanda do relatório do período em Excel (.xlsx) e PDF (.pdf).
 * Bibliotecas externas (SheetJS / jsPDF) são carregadas apenas ao clicar.
 * Nomes de arquivos não contêm dados pessoais nem informações bancárias sensíveis.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FinanReportsExport = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const XLSX_CDN_URL = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
    const JSPDF_CDN_URL = 'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js';
    const _loadedScripts = new Map();

    function round2(n) {
        return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
    }

    function sanitizeFilenameMonth(monthKey) {
        const clean = String(monthKey || '').trim();
        return /^\d{4}-\d{2}$/.test(clean) ? clean : 'periodo';
    }

    function buildSafeExportFilename(monthKey, ext) {
        const safeMonth = sanitizeFilenameMonth(monthKey);
        const safeExt = String(ext || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '') || 'pdf';
        return `relatorio-financeiro-${safeMonth}.${safeExt}`;
    }

    function formatBRLSafe(val) {
        if (typeof window !== 'undefined' && typeof window.formatBRL === 'function') {
            return window.formatBRL(val);
        }
        return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    function buildPeriodReportData({ monthKey = '', monthLabel = '', transactions = [], banks = [], currentBalance = 0 } = {}) {
        const list = Array.isArray(transactions) ? transactions : [];
        const bankMap = new Map((Array.isArray(banks) ? banks : []).map(b => [String(b.id), b]));

        let totalIncome = 0;
        let receivedIncome = 0;
        let totalExpense = 0;
        let paidExpense = 0;
        const catMap = new Map();
        const incomes = [];
        const invoices = [];

        for (let i = 0; i < list.length; i++) {
            const t = list[i];
            if (!t) continue;
            if (t.isInitialBalance || t.isBalanceAdjustment) continue;
            const cat = String(t.cat || t.category || 'Outros').trim() || 'Outros';
            if (cat === 'Saldo Inicial' || cat === 'Ajuste de Saldo') continue;

            if (t.type === 'income') {
                const amt = round2(Math.max(0, Number(t.amount || 0)));
                totalIncome += amt;
                if (t.paid) receivedIncome += amt;
                incomes.push({
                    day: Number(t.day || 1),
                    desc: String(t.desc || t.description || 'Receita'),
                    cat,
                    amount: amt,
                    paid: Boolean(t.paid)
                });
                continue;
            }

            if (t.isConsolidatedBill) {
                const tot = round2(Math.max(0, Number(t.total_amount ?? t.invoiceTotal ?? t.amount ?? 0)));
                let paid = round2(Math.min(tot, Math.max(0, Number(t.paid_amount ?? t.paidAmount ?? (t.paid ? tot : 0)))));
                let pend = round2(Math.max(0, Number(t.pending_amount ?? t.pendingAmount ?? (tot - paid))));
                if (paid > 0 && pend <= 0.05) {
                    pend = 0;
                    paid = tot;
                }
                totalExpense += tot;
                paidExpense += paid;
                const b = bankMap.get(String(t.bankId));
                invoices.push({
                    cardName: String(b?.name || t.desc || 'Cartão de Crédito'),
                    total: tot,
                    paid,
                    pending: pend,
                    status: pend <= 0.05 && (paid > 0 || tot <= 0.009) ? 'PAID' : 'OPEN'
                });
                catMap.set(cat, round2((catMap.get(cat) || 0) + tot));
            } else {
                const amt = round2(Math.max(0, Number(t.amount || 0)));
                totalExpense += amt;
                if (t.paid) paidExpense += amt;
                catMap.set(cat, round2((catMap.get(cat) || 0) + amt));
            }
        }

        const totalIncomeR = round2(totalIncome);
        const receivedIncomeR = round2(receivedIncome);
        const totalExpenseR = round2(totalExpense);
        const paidExpenseR = round2(paidExpense);
        const pendingExpenseR = round2(Math.max(0, totalExpenseR - paidExpenseR));
        const pendingIncomeR = round2(Math.max(0, totalIncomeR - receivedIncomeR));
        const currentBalR = round2(Number(currentBalance || 0));
        const projectedBalR = round2(currentBalR + pendingIncomeR - pendingExpenseR);
        const netFlowR = round2(totalIncomeR - totalExpenseR);

        const expensesByCategory = Array.from(catMap.entries())
            .map(([category, total]) => ({
                category,
                total: round2(total),
                pct: totalExpenseR > 0 ? round2((total / totalExpenseR) * 100) : 0
            }))
            .sort((a, b) => b.total - a.total);

        return {
            monthKey: sanitizeFilenameMonth(monthKey),
            monthLabel: String(monthLabel || monthKey || 'Período'),
            currentBalance: currentBalR,
            projectedBalance: projectedBalR,
            netFlow: netFlowR,
            totalIncome: totalIncomeR,
            receivedIncome: receivedIncomeR,
            pendingIncome: pendingIncomeR,
            totalExpense: totalExpenseR,
            paidExpense: paidExpenseR,
            pendingExpense: pendingExpenseR,
            expensesByCategory,
            incomes,
            invoices
        };
    }

    function loadScriptOnDemand(src, isReadyFn) {
        if (typeof window === 'undefined' || typeof document === 'undefined') {
            return Promise.reject(new Error('Ambiente sem DOM'));
        }
        if (isReadyFn()) return Promise.resolve();
        if (_loadedScripts.has(src)) return _loadedScripts.get(src);

        const p = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = src;
            s.async = true;
            s.crossOrigin = 'anonymous';
            s.onload = () => (isReadyFn() ? resolve() : reject(new Error('Biblioteca não inicializou após carga.')));
            s.onerror = () => reject(new Error('Falha ao baixar biblioteca sob demanda.'));
            document.head.appendChild(s);
        });
        _loadedScripts.set(src, p);
        return p;
    }

    function collectCurrentReportData() {
        const curMonth = (Array.isArray(window.MONTHS) && window.MONTHS[window.currentMonthIndex || 0]) || { key: 'periodo', label: 'Período' };
        const txs = typeof window.getHomeVisibleTransactions === 'function' ? window.getHomeVisibleTransactions(curMonth.key) : [];
        const effBanks = typeof window.getEffectiveBanks === 'function' ? window.getEffectiveBanks() : [];
        let curBal = 0;
        if (typeof window.computeBankMetricsForMonth === 'function' && typeof window.isBankIncludedInTotal === 'function') {
            effBanks.filter(b => window.isBankIncludedInTotal(b)).forEach(b => {
                curBal += Number(window.computeBankMetricsForMonth(b, curMonth.key)?.currentBalance || 0);
            });
        }
        return buildPeriodReportData({
            monthKey: curMonth.key,
            monthLabel: curMonth.label,
            transactions: txs,
            banks: effBanks,
            currentBalance: curBal
        });
    }

    async function downloadExcel() {
        const report = collectCurrentReportData();
        const filename = buildSafeExportFilename(report.monthKey, 'xlsx');

        if (typeof window.showActionToast === 'function') {
            window.showActionToast('Preparando planilha Excel...', 'info');
        }

        try {
            await loadScriptOnDemand(XLSX_CDN_URL, () => Boolean(window.XLSX && window.XLSX.utils));
            const XLSX = window.XLSX;
            const wb = XLSX.utils.book_new();

            const resumoRows = [
                ['Indicador', 'Valor (R$)'],
                ['Período', report.monthLabel],
                ['Saldo Atual', report.currentBalance],
                ['Saldo Previsto no Fim do Mês', report.projectedBalance],
                ['Receitas Totais', report.totalIncome],
                ['Receitas Recebidas', report.receivedIncome],
                ['Despesas Totais', report.totalExpense],
                ['Despesas Pagas', report.paidExpense],
                ['Despesas Pendentes', report.pendingExpense],
                ['Balanço do Mês (Receitas - Despesas)', report.netFlow]
            ];
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(resumoRows), 'Resumo');

            const catRows = [['Categoria', 'Total (R$)', '% das Despesas']].concat(
                report.expensesByCategory.map(c => [c.category, c.total, `${c.pct}%`])
            );
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(catRows), 'Despesas_Categoria');

            const incRows = [['Dia', 'Descrição', 'Categoria', 'Valor (R$)', 'Status']].concat(
                report.incomes.map(r => [r.day, r.desc, r.cat, r.amount, r.paid ? 'Recebido' : 'Pendente'])
            );
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(incRows), 'Receitas');

            const invRows = [['Cartão', 'Total Fatura (R$)', 'Pago (R$)', 'Pendente (R$)', 'Status']].concat(
                report.invoices.map(v => [v.cardName, v.total, v.paid, v.pending, v.status === 'PAID' ? 'Quitada' : 'Aberta'])
            );
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(invRows), 'Faturas');

            XLSX.writeFile(wb, filename);
            if (typeof window.showActionToast === 'function') {
                window.showActionToast(`Planilha ${filename} baixada!`, 'success');
            }
        } catch (err) {
            console.warn('[ReportsExport] Fallback CSV para Excel:', err);
            const lines = [
                'Secao;Item;Valor;Detalhe',
                `Resumo;Saldo Atual;${report.currentBalance};${report.monthLabel}`,
                `Resumo;Saldo Previsto;${report.projectedBalance};`,
                `Resumo;Receitas;${report.totalIncome};Recebido: ${report.receivedIncome}`,
                `Resumo;Despesas;${report.totalExpense};Pendente: ${report.pendingExpense}`,
                ...report.expensesByCategory.map(c => `Despesas Categoria;${c.category.replace(/;/g, ',')};${c.total};${c.pct}%`),
                ...report.invoices.map(v => `Faturas;${v.cardName.replace(/;/g, ',')};${v.total};${v.status}`)
            ];
            const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = buildSafeExportFilename(report.monthKey, 'csv');
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
    }

    async function downloadPDF() {
        const report = collectCurrentReportData();
        const filename = buildSafeExportFilename(report.monthKey, 'pdf');

        if (typeof window.showActionToast === 'function') {
            window.showActionToast('Gerando relatório PDF...', 'info');
        }

        try {
            await loadScriptOnDemand(JSPDF_CDN_URL, () => Boolean(window.jspdf && window.jspdf.jsPDF));
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF({ unit: 'pt', format: 'a4' });

            let y = 44;
            const addLine = (text, opts = {}) => {
                if (y > 780) {
                    doc.addPage();
                    y = 44;
                }
                doc.setFont('helvetica', opts.bold ? 'bold' : 'normal');
                doc.setFontSize(opts.size || 10);
                doc.text(String(text || ''), opts.x || 40, y);
                y += opts.gap || 16;
            };

            addLine(`Relatório Financeiro — ${report.monthLabel}`, { bold: true, size: 16, gap: 24 });
            addLine(`Saldo Atual: ${formatBRLSafe(report.currentBalance)} | Previsto: ${formatBRLSafe(report.projectedBalance)}`, { bold: true, size: 11 });
            addLine(`Receitas: ${formatBRLSafe(report.totalIncome)} (Recebido: ${formatBRLSafe(report.receivedIncome)})`);
            addLine(`Despesas: ${formatBRLSafe(report.totalExpense)} (Pago: ${formatBRLSafe(report.paidExpense)} | Pendente: ${formatBRLSafe(report.pendingExpense)})`);
            addLine(`Balanço do Mês: ${formatBRLSafe(report.netFlow)}`, { gap: 22 });

            addLine('Despesas por Categoria', { bold: true, size: 12, gap: 18 });
            if (report.expensesByCategory.length === 0) {
                addLine('Sem despesas no período.');
            } else {
                report.expensesByCategory.forEach(c => {
                    addLine(`• ${c.category}: ${formatBRLSafe(c.total)} (${c.pct}%)`);
                });
            }

            y += 8;
            addLine('Faturas de Cartão', { bold: true, size: 12, gap: 18 });
            if (report.invoices.length === 0) {
                addLine('Nenhuma fatura consolidada no período.');
            } else {
                report.invoices.forEach(v => {
                    addLine(`• ${v.cardName}: Total ${formatBRLSafe(v.total)} | Pago ${formatBRLSafe(v.paid)} | Pend. ${formatBRLSafe(v.pending)} (${v.status})`);
                });
            }

            y += 8;
            addLine('Receitas do Período', { bold: true, size: 12, gap: 18 });
            if (report.incomes.length === 0) {
                addLine('Nenhuma receita registrada no período.');
            } else {
                report.incomes.forEach(r => {
                    addLine(`• Dia ${String(r.day).padStart(2, '0')} - ${r.desc} (${r.cat}): ${formatBRLSafe(r.amount)} [${r.paid ? 'Recebido' : 'Pendente'}]`);
                });
            }

            doc.save(filename);
            if (typeof window.showActionToast === 'function') {
                window.showActionToast(`PDF ${filename} gerado!`, 'success');
            }
        } catch (err) {
            console.warn('[ReportsExport] Fallback para window.print():', err);
            window.print();
        }
    }

    return {
        buildSafeExportFilename,
        buildPeriodReportData,
        downloadExcel,
        downloadPDF
    };
}));
