/**
 * balance-projection.js
 * Gráfico de linha de projeção diária de saldo no Dashboard
 * (linha contínua para o realizado até hoje e tracejada para o projetado até o fim do mês).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.FinanBalanceProjection = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    let _projectionChart = null;
    let _chartRetryCount = 0;

    function formatBRLSafe(val) {
        if (typeof window !== 'undefined' && typeof window.formatBRL === 'function') {
            return window.formatBRL(val);
        }
        return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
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

    function buildChartDatasets(projection) {
        const pts = Array.isArray(projection?.points) ? projection.points : [];
        return {
            labels: pts.map(p => String(p.day).padStart(2, '0')),
            realized: pts.map(p => p.realizedBalance),
            projected: pts.map(p => p.projectedBalance)
        };
    }

    function renderDashboardBalanceProjection(explicitTxs, explicitMonthKey, options = {}) {
        if (typeof document === 'undefined' || typeof window === 'undefined') return;
        const card = document.getElementById('dashboard-balance-projection-card');
        if (!card || !(window.FinanCore || window.FinanceCore)?.projectDailyBalance) return;

        const curMonth = (Array.isArray(window.MONTHS) && window.MONTHS[window.currentMonthIndex || 0]) || { key: '2026-12', label: 'Dez 2026' };
        const monthKey = explicitMonthKey || curMonth.key;
        const effBanks = Array.isArray(options.banks) ? options.banks
            : (typeof window.getEffectiveBanks === 'function' ? window.getEffectiveBanks() : []);

        let txSource = [];
        try {
            const allRaw = Array.isArray(options.transactions) ? options.transactions
                : (typeof window.getEffectiveTransactions === 'function' ? window.getEffectiveTransactions() : []);
            const monthVisible = Array.isArray(explicitTxs)
                ? explicitTxs
                : (typeof window.getHomeVisibleTransactions === 'function' ? window.getHomeVisibleTransactions(monthKey) : []);
            // Histórico anterior + mês atual; compra individual de cartão fora (fatura representa),
            // fatura consolidada de meses anteriores dentro (pendente dela afeta o saldo).
            const priorTxs = allRaw.filter(t => {
                if (!t || !t.month || String(t.month).slice(0, 7) >= String(monthKey)) return false;
                const isBill = Boolean(t.isConsolidatedBill || String(t.fitid || '').startsWith('pluggy_bill_'));
                return isBill || !t.isCreditCardTx;
            });
            txSource = [...priorTxs, ...monthVisible];
        } catch (_) {
            txSource = Array.isArray(explicitTxs) ? explicitTxs : [];
        }

        const todaySp = typeof window.getSaoPauloDateYYYYMMDD === 'function'
            ? window.getSaoPauloDateYYYYMMDD()
            : '2026-12-05';

        // F3: mesmo escopo de contas incluídas do saldo/forecast (FinanCore.resolveIncludedBankIds).
        const core = window.FinanCore || window.FinanceCore;
        const activeBankIds = options.activeBankIds != null ? options.activeBankIds
            : (core && typeof core.resolveIncludedBankIds === 'function' && effBanks.length > 0
                ? core.resolveIncludedBankIds(effBanks, options) : undefined);
        const proj = core.projectDailyBalance(txSource, effBanks, monthKey, {
            referenceDate: options.referenceDate || todaySp,
            anchorCurrentBalance: (options.anchorCurrentBalance != null && Number.isFinite(Number(options.anchorCurrentBalance)))
                ? Number(options.anchorCurrentBalance)
                : (Number.isFinite(window.__lastCurrentRealBalance) ? window.__lastCurrentRealBalance : undefined),
            activeBankIds,
            excludedBankIds: options.excludedBankIds
        });

        const badgeEl = document.getElementById('projection-status-badge');
        const endEl = document.getElementById('projection-ending-balance');
        const minEl = document.getElementById('projection-min-balance');

        if (endEl) {
            endEl.textContent = formatBRLSafe(proj.endingBalance);
            endEl.className = `text-xs sm:text-sm font-black tabular-nums whitespace-nowrap ${proj.endingBalance >= 0 ? 'text-emerald-400' : 'text-rose-400'}`;
        }
        if (minEl) {
            minEl.textContent = `Menor saldo: ${formatBRLSafe(proj.minBalance)} (Dia ${String(proj.minDay).padStart(2, '0')})`;
        }
        if (badgeEl) {
            if (proj.hasNegativeProjection) {
                badgeEl.textContent = `⚠️ Risco de saldo negativo no dia ${String(proj.minDay).padStart(2, '0')}`;
                badgeEl.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-rose-500/20 text-rose-300 border border-rose-500/40';
            } else {
                badgeEl.textContent = escapeSafe(`Projeção saudável em ${curMonth.label || monthKey}`);
                badgeEl.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
            }
        }

        const canvas = document.getElementById('dashboard-balance-projection-canvas');
        if (!canvas) return proj;
        if (typeof window.Chart !== 'function') {
            if (_chartRetryCount < 10) {
                _chartRetryCount += 1;
                setTimeout(() => renderDashboardBalanceProjection(explicitTxs, explicitMonthKey, options), 200);
            }
            return proj;
        }
        _chartRetryCount = 0;

        const { labels, realized, projected } = buildChartDatasets(proj);

        if (_projectionChart) {
            _projectionChart.data.labels = labels;
            _projectionChart.data.datasets[0].data = realized;
            _projectionChart.data.datasets[1].data = projected;
            _projectionChart.update('none');
            return;
        }

        _projectionChart = new window.Chart(canvas.getContext('2d'), {
            type: 'line',
            data: {
                labels,
                datasets: [
                    {
                        label: 'Realizado',
                        data: realized,
                        borderColor: '#10B981',
                        backgroundColor: 'rgba(16, 185, 129, 0.12)',
                        borderWidth: 2.5,
                        pointRadius: 0,
                        pointHoverRadius: 4,
                        tension: 0.25,
                        spanGaps: false
                    },
                    {
                        label: 'Projetado',
                        data: projected,
                        borderColor: '#FF2E4D',
                        backgroundColor: 'rgba(255, 46, 77, 0.10)',
                        borderWidth: 2,
                        borderDash: [5, 5],
                        pointRadius: 0,
                        pointHoverRadius: 4,
                        tension: 0.25,
                        spanGaps: false
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: {
                    legend: {
                        display: true,
                        labels: { color: '#94a3b8', boxWidth: 14, font: { size: 11, weight: 'bold' } }
                    },
                    tooltip: {
                        callbacks: {
                            label: (ctx) => `${ctx.dataset.label}: ${formatBRLSafe(ctx.parsed.y)}`
                        }
                    }
                },
                scales: {
                    x: {
                        grid: { display: false },
                        ticks: { color: '#94a3b8', maxTicksLimit: 8, font: { size: 10 } }
                    },
                    y: {
                        grid: { color: 'rgba(148, 163, 184, 0.12)' },
                        ticks: {
                            color: '#94a3b8',
                            font: { size: 10 },
                            callback: (v) => formatBRLSafe(v)
                        }
                    }
                }
            }
        });
        return proj;
    }

    function initProjectionHook() {
        if (typeof window === 'undefined') return;
        const origOverview = window.renderHomeCashflowOverview;
        if (typeof origOverview === 'function' && !origOverview.__projectionWrapped) {
            const wrapped = function (txs, monthKey) {
                const res = origOverview.apply(this, arguments);
                renderDashboardBalanceProjection(txs, monthKey);
                return res;
            };
            wrapped.__projectionWrapped = true;
            window.renderHomeCashflowOverview = wrapped;
        }
        renderDashboardBalanceProjection();
    }

    if (typeof window !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => setTimeout(initProjectionHook, 180));
        } else {
            setTimeout(initProjectionHook, 180);
        }
    }

    return {
        buildChartDatasets,
        renderDashboardBalanceProjection
    };
}));
