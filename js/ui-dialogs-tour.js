// ==========================================================
        // SISTEMA MODERNO DE DIÁLOGOS E MODAIS (DESIGN DO SISTEMA)
        // ==========================================================
        let currentDialogResolve = null;

function showAppAlert(message, title = 'Controle de Finanças', type = 'info', confirmText = 'Entendido') {
            return new Promise(resolve => {
                const modal = document.getElementById('app-dialog-modal');
                const titleEl = document.getElementById('app-dialog-title');
                const bodyEl = document.getElementById('app-dialog-body');
                const iconContainer = document.getElementById('app-dialog-icon-container');
                const cancelBtn = document.getElementById('app-dialog-btn-cancel');
                const confirmBtn = document.getElementById('app-dialog-btn-confirm');

                if (!modal) {
                    resolve(true);
                    return;
                }

                currentDialogResolve = resolve;

                if (titleEl) titleEl.textContent = title;
                if (bodyEl) bodyEl.textContent = String(message || '');

                const iconConfig = {
                    success: { bg: 'bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400', icon: 'check-circle-2', btn: 'bg-emerald-600 hover:bg-emerald-700' },
                    warning: { bg: 'bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-400', icon: 'alert-triangle', btn: 'bg-amber-600 hover:bg-amber-700' },
                    error: { bg: 'bg-rose-100 dark:bg-rose-950 text-rose-600 dark:text-rose-400', icon: 'x-circle', btn: 'bg-rose-600 hover:bg-rose-700' },
                    info: { bg: 'bg-rose-950/40 text-rose-300 border border-rose-800/30 text-rose-400', icon: 'info', btn: 'bg-[#FF2E4D] hover:bg-[#E61937]' }
                };
                const cfg = iconConfig[type] || iconConfig.info;

                if (iconContainer) {
                    iconContainer.className = `w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 text-xl shadow-sm ${cfg.bg}`;
                    iconContainer.innerHTML = `<i data-lucide="${cfg.icon}" class="w-5 h-5"></i>`;
                }

                if (cancelBtn) cancelBtn.classList.add('hidden');
                if (confirmBtn) {
                    confirmBtn.textContent = confirmText;
                    confirmBtn.className = `px-5 py-2.5 rounded-xl text-white text-xs font-extrabold shadow transition ${cfg.btn}`;
                    confirmBtn.onclick = () => {
                        modal.classList.add('hidden');
                        modal.classList.remove('flex');
                        if (currentDialogResolve) {
                            currentDialogResolve(true);
                            currentDialogResolve = null;
                        }
                    };
                }

                modal.classList.remove('hidden');
                modal.classList.add('flex');
                if (window.lucide && typeof lucide.createIcons === 'function') {
                    lucide.createIcons();
                }
            });
        }

function showAppConfirm(message, title = 'Confirmação', type = 'warning', confirmText = 'Confirmar', cancelText = 'Cancelar') {
            return new Promise(resolve => {
                const modal = document.getElementById('app-dialog-modal');
                const titleEl = document.getElementById('app-dialog-title');
                const bodyEl = document.getElementById('app-dialog-body');
                const iconContainer = document.getElementById('app-dialog-icon-container');
                const cancelBtn = document.getElementById('app-dialog-btn-cancel');
                const confirmBtn = document.getElementById('app-dialog-btn-confirm');

                if (!modal) {
                    resolve(false);
                    return;
                }

                currentDialogResolve = resolve;

                if (titleEl) titleEl.textContent = title;
                if (bodyEl) bodyEl.textContent = String(message || '');

                const iconConfig = {
                    warning: { bg: 'bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-400', icon: 'alert-triangle', btn: 'bg-amber-600 hover:bg-amber-700' },
                    danger: { bg: 'bg-rose-100 dark:bg-rose-950 text-rose-600 dark:text-rose-400', icon: 'trash-2', btn: 'bg-rose-600 hover:bg-rose-700' },
                    info: { bg: 'bg-rose-950/40 text-rose-300 border border-rose-800/30 text-rose-400', icon: 'help-circle', btn: 'bg-[#FF2E4D] hover:bg-[#E61937]' }
                };
                const cfg = iconConfig[type] || iconConfig.warning;

                if (iconContainer) {
                    iconContainer.className = `w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 text-xl shadow-sm ${cfg.bg}`;
                    iconContainer.innerHTML = `<i data-lucide="${cfg.icon}" class="w-5 h-5"></i>`;
                }

                if (cancelBtn) {
                    cancelBtn.textContent = cancelText;
                    cancelBtn.classList.remove('hidden');
                    cancelBtn.onclick = () => {
                        modal.classList.add('hidden');
                        modal.classList.remove('flex');
                        if (currentDialogResolve) {
                            currentDialogResolve(false);
                            currentDialogResolve = null;
                        }
                    };
                }

                if (confirmBtn) {
                    confirmBtn.textContent = confirmText;
                    confirmBtn.className = `px-5 py-2.5 rounded-xl text-white text-xs font-extrabold shadow transition ${cfg.btn}`;
                    confirmBtn.onclick = () => {
                        modal.classList.add('hidden');
                        modal.classList.remove('flex');
                        if (currentDialogResolve) {
                            currentDialogResolve(true);
                            currentDialogResolve = null;
                        }
                    };
                }

                modal.classList.remove('hidden');
                modal.classList.add('flex');
                if (window.lucide && typeof lucide.createIcons === 'function') {
                    lucide.createIcons();
                }
            });
        }

// Sobrescreve o alert nativo do navegador para usar exclusivamente o design moderno do sistema!
        window.alert = function(msg) {
            showAppAlert(String(msg), 'Controle de Finanças', 'info');
        };

function openFamilyInviteHelpModal() {
            const m = document.getElementById('family-help-modal');
            if (m) {
                m.classList.remove('hidden');
                m.classList.add('flex');
                if (window.lucide && typeof lucide.createIcons === 'function') {
                    lucide.createIcons();
                }
            }
        }

function closeFamilyInviteHelpModal() {
            const m = document.getElementById('family-help-modal');
            if (m) {
                m.classList.add('hidden');
                m.classList.remove('flex');
            }
        }

// ==========================================
        // INICIALIZAÇÃO (COMPATÍVEL COM BOOTSTRAP DINÂMICO)
        // ==========================================
        const FEEDBACK_DESTINATION_EMAIL = 'controledefinan@gmail.com';

/**
         * Constrói links seguros para envio de sugestão de melhoria ao Gmail (app nativo no celular ou Gmail no navegador).
         */
        function buildFeedbackEmailUrls(tabLabel) {
            const safeTab = String(tabLabel || 'Geral').replace(/[\r\n<>]/g, '').trim() || 'Geral';
            const subject = `#melhoria — Sugestão de Melhoria (${safeTab})`;
            const body = `Olá equipe Controle de Finanças!\n\nAba: ${safeTab}\n\nMinha sugestão de melhoria:\n- `;
            const mailtoUrl = `mailto:${FEEDBACK_DESTINATION_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
            const gmailWebUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(FEEDBACK_DESTINATION_EMAIL)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
            return { safeTab, mailtoUrl, gmailWebUrl };
        }

window.buildFeedbackEmailUrls = buildFeedbackEmailUrls;

/**
         * Renderiza o card de "Sugestão de Melhoria" em todas as abas do site sem uso de handlers inline (CSP estrito).
         */
        function initImprovementSuggestionSlots() {
            const slots = document.querySelectorAll('.tab-feedback-slot[data-feedback-tab]');
            if (!slots || slots.length === 0) return;

            const isMobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');

            slots.forEach(slot => {
                const tabName = slot.getAttribute('data-feedback-tab') || 'Geral';
                const { safeTab, mailtoUrl, gmailWebUrl } = buildFeedbackEmailUrls(tabName);
                const primaryHref = isMobileDevice ? mailtoUrl : gmailWebUrl;
                const primaryTarget = isMobileDevice ? '' : ' target="_blank" rel="noopener noreferrer"';
                const primaryLabel = isMobileDevice ? 'Abrir no Gmail / App' : 'Enviar no Gmail';
                const secondaryHref = isMobileDevice ? gmailWebUrl : mailtoUrl;
                const secondaryTarget = isMobileDevice ? ' target="_blank" rel="noopener noreferrer"' : '';
                const secondaryLabel = isMobileDevice ? 'ou abrir no navegador' : 'ou app de e-mail';

                slot.innerHTML = `
                    <div class="bg-white dark:bg-[#0f121a] p-3.5 sm:p-4 rounded-2xl border border-slate-200/80 dark:border-white/[0.08] shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div class="flex items-start sm:items-center gap-3 min-w-0">
                            <div class="w-9 h-9 rounded-xl bg-rose-500/10 text-[#FF2E4D] border border-rose-500/20 flex items-center justify-center flex-shrink-0">
                                <i data-lucide="message-square-plus" class="w-4 h-4"></i>
                            </div>
                            <div class="min-w-0">
                                <div class="flex items-center gap-2 flex-wrap">
                                    <span class="text-xs sm:text-sm font-extrabold text-slate-800 dark:text-white">Sugestão de Melhoria</span>
                                    <span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/15 text-[#FF2E4D] border border-rose-500/30">#melhoria</span>
                                </div>
                                <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate sm:whitespace-normal">
                                    Tem alguma ideia para a aba <strong class="text-slate-700 dark:text-slate-200">${escapeHtml(safeTab)}</strong>? Fale direto com nossa equipe.
                                </p>
                            </div>
                        </div>
                        <div class="flex items-center gap-2.5 flex-wrap sm:flex-nowrap flex-shrink-0">
                            <a href="${escapeHtml(primaryHref)}"${primaryTarget} class="w-full sm:w-auto px-4 py-2 rounded-xl bg-gradient-to-r from-[#FF2E4D] to-[#E61937] hover:opacity-95 text-white text-xs font-extrabold shadow-md shadow-rose-950/30 transition inline-flex items-center justify-center gap-1.5 whitespace-nowrap">
                                <i data-lucide="mail" class="w-3.5 h-3.5"></i> ${escapeHtml(primaryLabel)}
                            </a>
                            <a href="${escapeHtml(secondaryHref)}"${secondaryTarget} class="w-full sm:w-auto text-center text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:text-[#FF2E4D] dark:hover:text-rose-400 underline underline-offset-2 transition whitespace-nowrap">
                                ${escapeHtml(secondaryLabel)}
                            </a>
                        </div>
                    </div>
                `;
            });
        }

window.initImprovementSuggestionSlots = initImprovementSuggestionSlots;

// =========================================================================
        // SISTEMA GLOBAL DE AJUDA CONTEXTUAL (?) E GUIA INTUITIVO DE RELATÓRIOS
        // =========================================================================
        const APP_HELP_TOPICS = {
            header_month_picker: {
                badge: 'Navegação • Mês Selecionado',
                title: 'Seletor de Mês e Ano',
                whatIs: 'Define qual mês você está analisando em todo o aplicativo: Visão Mensal, Bancos, Parcelas, Relatórios e Parecer com IA.',
                howToRead: 'Clique nas setas (< >) para avançar ou voltar rapidamente, ou toque no nome do mês (ex: Nov 2026) para pular direto para qualquer ano ou mês.',
                actionTip: 'Os pontinhos verdes no calendário mostram meses que já têm lançamentos ou extratos importados.'
            },
            dash_balance_card: {
                badge: 'Visão Mensal • Saldo',
                title: 'Saldo Atual (Hoje) vs. Previsto no Mês',
                whatIs: 'Mostra dois retratos diferentes do seu dinheiro: o que já existe nas contas hoje e quanto deve sobrar quando o mês terminar.',
                howToRead: 'Saldo Atual (Hoje) soma o saldo real das suas contas ativas até este momento. Previsto no Mês soma o Saldo Atual + receitas que ainda vão cair − contas pendentes do mês. Verde ("Mês no Azul") significa fechamento positivo; Vermelho indica risco de faltar caixa.',
                actionTip: 'Se o Saldo Atual está positivo mas o Previsto está negativo, reduza gastos pendentes antes do fim do mês.'
            },
            dash_income: {
                badge: 'Visão Mensal • Entradas',
                title: 'Receitas do Mês',
                whatIs: 'Soma de tudo que está previsto para entrar no mês (salário, vendas, pix recebidos, bonificações).',
                howToRead: 'O valor grande é o total planejado para o mês. Logo abaixo em "Recebido", você vê quanto desse valor já foi marcado como pago/recebido.',
                actionTip: 'Confira no início do mês se todas as suas entradas esperadas foram cadastradas.'
            },
            dash_expense: {
                badge: 'Visão Mensal • Saídas',
                title: 'Despesas do Mês',
                whatIs: 'Soma todas as despesas do mês selecionado: contas fixas, gastos variáveis, parcelas e faturas de cartão de crédito.',
                howToRead: 'O total mostra o peso completo do mês. Em "Pago • Pendente", você acompanha quanto já saiu do caixa e quanto ainda falta vencer.',
                actionTip: 'Use o valor "Pendente" junto com o seu "Saldo Atual" para saber se o dinheiro em conta cobre o restante do mês.'
            },
            dash_paid_pct: {
                badge: 'Visão Mensal • Progresso',
                title: 'Quitação do Mês (%)',
                whatIs: 'Percentual do valor total das despesas do mês que já foi pago.',
                howToRead: 'Quanto mais perto de 100%, menos boletos e contas ainda faltam sair da sua conta neste mês.',
                actionTip: 'Sempre dê baixa ou concilie com o extrato para manter esse indicador fiel à realidade.'
            },
            dash_bank_balances: {
                badge: 'Visão Mensal • Contas',
                title: 'Saldo nas Contas & Alinhar Saldos',
                whatIs: 'Exibe quanto cada conta bancária ou reserva tem no mês selecionado.',
                howToRead: 'Contas com Open Finance mostram o saldo sincronizado do banco. Contas marcadas como "Reserva" ficam guardadas e não entram no dinheiro livre do dia a dia.',
                actionTip: 'Toque no card de qualquer banco para editar saldo, ativar "Conta Reserva" ou clique em "Alinhar Saldos" se notar diferença.'
            },
            dash_card_invoice: {
                badge: 'Visão Mensal • Cartões',
                title: 'Fatura Consolidada do Cartão',
                whatIs: 'Reúne em uma única linha o valor total da fatura do cartão no mês, evitando que pequenas compras duplicadas poluam seu orçamento.',
                howToRead: 'Compare "Total" com "Pendente". Quando a fatura vence e é quitada no extrato ou marcada como paga, o selo "Quitada" aparece.',
                actionTip: 'Para ajustar o dia de fechamento/virada e vencimento de cada cartão, acesse Bancos ou Configurações.'
            },
            dash_categories_panel: {
                badge: 'Visão Mensal • Categorias',
                title: 'Despesas por Categoria',
                whatIs: 'Ranking do quanto cada tipo de gasto (Alimentação, Casa, Compras, Transporte, etc.) consome do total de despesas do mês.',
                howToRead: 'As barras no topo mostram os maiores vilões do seu orçamento neste mês.',
                actionTip: 'Se alguma categoria passar do esperado, crie metas na aba Relatórios para segurar nos próximos dias.'
            },
            dash_tx_list: {
                badge: 'Visão Mensal • Lançamentos',
                title: 'Lista de Contas, Filtros e Ações em Lote',
                whatIs: 'Relação completa das receitas, contas fixas, parcelas e faturas do mês selecionado.',
                howToRead: 'Use "Todos / Despesas / Receitas" para filtrar, "Pagos no Final" para separar o que já foi quitado do que falta pagar, ou "Selecionar Vários" para dar baixa, mudar banco ou excluir várias contas de uma só vez.',
                actionTip: 'A busca ao lado filtra instantaneamente por nome ou categoria dentro do mês atual.'
            },
            banks_pluggy_panel: {
                badge: 'Bancos • Open Finance',
                title: 'Conexões Automáticas Open Finance (Pluggy)',
                whatIs: 'Conecta seu aplicativo diretamente aos bancos via Open Finance regulamentado pelo Banco Central (somente leitura: ninguém movimenta seu dinheiro).',
                howToRead: '"7 Dias" busca novidades recentes mantendo tudo leve; "Geral" puxa o histórico mais amplo disponível. Na 1ª abertura do dia, o app sincroniza todas as contas automaticamente de forma silenciosa.',
                actionTip: 'Se conectar pela primeira vez ou trocar a senha do banco, use "Conectar" ou "Atualizar Credenciais" no card da instituição.'
            },
            banks_ofx_statements: {
                badge: 'Bancos • Extratos',
                title: 'Extrato Bancário Importado (OFX / CSV)',
                whatIs: 'Histórico bruto de entradas e saídas importadas de arquivos OFX/CSV ou do Open Finance.',
                howToRead: 'Esses itens servem para compor o saldo bancário e conciliar suas contas planejadas, sem misturar dezenas de Pix pequenos na tela principal.',
                actionTip: 'Se importar um extrato de mês errado por engano, escolha a conta no filtro e clique em "Limpar Mês".'
            },
            inst_kpis: {
                badge: 'Parcelas • Comprometimento',
                title: 'Resumo de Parcelas e Saldo Devedor',
                whatIs: 'Mostra o quanto das suas compras parceladas pesa hoje e nos próximos meses.',
                howToRead: '• Parcelas no Mês: valor que vence neste mês.\n• Saldo Devedor Futuro: soma de todas as parcelas restantes após este mês.\n• Custo Fixo Mensal: contas recorrentes que não acabam.\n• Próximo Alívio: valor mensal que vai se liberar porque termina neste mês.',
                actionTip: 'Foque no "Próximo Alívio" e evite preencher esse espaço com novos parcelamentos.'
            },
            inst_contracts: {
                badge: 'Parcelas • Contratos',
                title: 'Contratos & Compras Parceladas Ativas',
                whatIs: 'Lista cada compra parcelada do mês com barra de progresso mostrando em qual parcela você está (ex: 4/10).',
                howToRead: 'A barra cheia indica quanto do contrato já foi pago e quanto falta quitar.',
                actionTip: 'Clique no parcelamento para editar ou marque múltiplos contratos com "Mudar Carteira em Massa" se trocou de cartão ou conta.'
            },
            inst_future_map: {
                badge: 'Parcelas • Linha do Tempo',
                title: 'Mapa de Fluxo Futuro (Projeção Mês a Mês)',
                whatIs: 'Simula seus próximos meses somando faturas de cartão, outras parcelas, contas fixas e receitas já cadastradas.',
                howToRead: 'Verde (+) são receitas; Vermelho (-) são despesas totais previstas; o último número (= Saldo Previsto) mostra se o mês tende a fechar no azul ou no vermelho.',
                actionTip: 'Toque em qualquer linha do mês para abrir direto os lançamentos daquele mês na Visão Mensal.'
            },
            advisor_chat: {
                badge: 'Consultor IA • Chat',
                title: 'Conversar com o Consultor Financeiro IA',
                whatIs: 'Assistente com Inteligência Artificial que lê os números reais do mês selecionado para responder suas perguntas financeiras.',
                howToRead: 'Use os atalhos de perguntas prontas ou digite/fale pelo microfone dúvidas como "Posso viajar?" ou "Qual dívida quitar primeiro?".',
                actionTip: 'Troque o mês lá em cima caso queira que a IA analise um mês futuro ou anterior.'
            },
            advisor_simulator: {
                badge: 'Consultor IA • Simulador',
                title: 'Simulador Inteligente: Parcelar ou À Vista?',
                whatIs: 'Testa o impacto real de uma compra nova no seu orçamento antes de você passar o cartão ou fazer o Pix.',
                howToRead: 'Informe o valor à vista, valor parcelado, número de parcelas e fechamento/vencimento do cartão. A IA mostra exatamente em quais meses as parcelas vão cair e se compromete seu saldo.',
                actionTip: 'Use sempre antes de compras acima de R$ 200 para evitar surpresas na virada da fatura.'
            },
            rep_header: {
                badge: 'Relatórios • Painel Geral',
                title: 'Como usar a aba Relatórios & Análise',
                whatIs: 'Central para transformar seus números em economia real e construir sua reserva de emergência.',
                howToRead: 'Todos os gráficos e textos desta tela seguem exatamente o mês selecionado no topo. No celular, use os botões rápidos ("Resumo", "Economizar", "12 Meses", "Gastos", "Ver Tudo") logo abaixo para ir direto ao ponto. Os botões acima geram PDF ou planilhas CSV.',
                actionTip: 'Comece olhando o Diagnóstico Executivo e a Barra Azul (quanto guardar) para decidir sua meta do mês.'
            },
            rep_executive: {
                badge: 'Relatórios • Diagnóstico',
                title: 'Diagnóstico Executivo do Mês & Parecer com IA',
                whatIs: 'Resume a saúde financeira do mês selecionado em um único parecer claro e objetivo.',
                howToRead: '• Selo "Saúde Excelente / Atenção / Crítica": nível de folga do seu orçamento.\n• Botão "Parecer com IA": gera análise estratégica profunda respeitando exatamente o mês selecionado no topo.',
                actionTip: 'Leia primeiro a recomendação em destaque logo abaixo do título para saber o próximo passo imediato.'
            },
            rep_daily_allowance: {
                badge: 'Relatórios • Limite Diário',
                title: 'Teto Seguro Diário',
                whatIs: 'Valor máximo médio que você pode gastar por dia até o final do mês para fechar sem entrar no vermelho.',
                howToRead: 'Ele divide sua margem livre disponível (descontando contas fixas/faturas) pelos dias restantes do mês.',
                actionTip: 'Se o valor aparecer zerado ou muito baixo, evite gastos variáveis não essenciais até o próximo salário.'
            },
            rep_reserve_goal: {
                badge: 'Relatórios • Meta Realista',
                title: 'Quanto Guardar na Reserva (Barra Azul)',
                whatIs: 'Meta realista calculada automaticamente para você guardar neste mês sem passar aperto no dia a dia.',
                howToRead: 'A conta já considera: 1) todas as contas do mês pagas, 2) um valor de giro reservado para você passar o mês com tranquilidade, e 3) a média dos últimos 3 meses da sua fatura de cartão de crédito para o próximo ciclo não te pegar de surpresa.',
                actionTip: 'Se estiver positiva, separe esse valor no início do mês ou assim que o salário cair, antes de gastar com extras.'
            },
            rep_reserve_thermometer: {
                badge: 'Relatórios • Segurança',
                title: 'Termômetro da Reserva de Emergência',
                whatIs: 'Mede quanto você já juntou nas suas Contas Reserva em comparação à meta recomendada de 3 meses do seu custo mensal.',
                howToRead: 'O valor à esquerda é quanto você já tem guardado nas contas marcadas como Reserva; o valor à direita é a meta ideal de 3 meses; a porcentagem mostra o quanto falta e em qual mês você completará mantendo o ritmo.',
                actionTip: 'Clique em "Separar R$ ..." para registrar direto a transferência do mês para sua conta Reserva.'
            },
            rep_kpi_commit: {
                badge: 'Relatórios • Indicador 1',
                title: 'Comprometimento da Renda (%)',
                whatIs: 'Mostra quantos por cento de tudo que você ganha no mês estão indo para pagar despesas.',
                howToRead: '• Até 70%: Zona saudável (sobra fôlego para guardar).\n• 71% a 85%: Sinal amarelo (pouca folga para imprevistos).\n• Acima de 85%: Alerta vermelho (risco de atrasar contas ou depender do cartão).',
                actionTip: 'Compare este número com os últimos meses: o objetivo é mantê-lo abaixo de 70%.'
            },
            rep_kpi_saving: {
                badge: 'Relatórios • Indicador 2',
                title: 'Margem / Sobra Prevista (%)',
                whatIs: 'Percentual da sua renda que sobra depois de pagar todas as despesas cadastradas do mês.',
                howToRead: 'Quanto maior a %, mais espaço real existe para formar reserva. Se ficar negativo, significa que as despesas cadastradas superaram a receita do mês.',
                actionTip: 'Se a margem estiver alta aqui mas "Guardar (Reserva)" for menor, lembre que a meta da barra azul também reserva fôlego para a média do cartão e giro do mês.'
            },
            rep_kpi_split: {
                badge: 'Relatórios • Indicador 3',
                title: 'Fixas vs. Parceladas (%)',
                whatIs: 'Divide o quanto do seu mês vai para contas recorrentes (aluguel, internet, energia) versus compras parceladas.',
                howToRead: 'Primeiro número = peso das Fixas; segundo número = peso das Parcelas. Parcelas acima de 20–25% costumam engessar o orçamento pelos meses seguintes.',
                actionTip: 'Se a segunda % estiver alta, dê um tempo de novas compras parceladas até o saldo futuro aliviar.'
            },
            rep_kpi_daily: {
                badge: 'Relatórios • Indicador 4',
                title: 'Custo Diário Médio',
                whatIs: 'Quanto custa em média cada dia da sua vida neste mês (despesas totais divididas por 30 dias).',
                howToRead: 'Ajuda a enxergar o tamanho do seu padrão de vida em valores do dia a dia.',
                actionTip: 'Multiplique esse valor por 3 para saber rapidamente quanto precisa juntar para ter 90 dias (3 meses) de tranquilidade.'
            },
            rep_auto_insights: {
                badge: 'Relatórios • Insights',
                title: 'Diagnóstico Financeiro Automático',
                whatIs: 'Leitura automática dos principais alertas e pontos fortes encontrados nas contas do mês selecionado.',
                howToRead: 'Cartões vermelhos/amarelos indicam pontos críticos (gargalos de despesa ou parcelas); cartões verdes/azuis mostram conquistas e folgas para aproveitar.',
                actionTip: 'Use os 3 cartões como checklist rápido antes de planejar gastos maiores no mês.'
            },
            rep_action_plan: {
                badge: 'Relatórios • Ações Práticas',
                title: 'Plano de Ação Financeiro do Mês',
                whatIs: 'Passo a passo automático calculado em cima das suas próprias contas para melhorar o caixa já neste mês.',
                howToRead: 'Cada item traz valores exatos em Reais (quanto falta quitar, quanto cortar de variáveis ou quanto transferir para a reserva).',
                actionTip: 'Siga os passos de cima para baixo ao longo do mês como um roteiro prático.'
            },
            rep_503020: {
                badge: 'Relatórios • Divisão Ideal',
                title: 'Como ler o Método 50 / 30 / 20',
                whatIs: 'Regra clássica de equilíbrio financeiro que divide sua renda em 3 baldes:\n50% Essenciais + 30% Estilo de Vida + 20% Guardar/Reserva.',
                howToRead: '• Essenciais (50%): moradia, alimentação, transporte, saúde, educação.\n• Estilo de Vida (30%): lazer, compras, delivery, assinaturas.\n• Poupança / Reserva (20%): sobra livre para construir segurança.\nCompare sua barra colorida com a meta ideal marcada em cada linha.',
                actionTip: 'Se Essenciais + Estilo de Vida passam de 80%, falta espaço para os 20% de reserva — comece ajustando Estilo de Vida.'
            },
            rep_leak_detector: {
                badge: 'Relatórios • Economia Real',
                title: 'Detector de Vazamentos (vs. Média 3m)',
                whatIs: 'Compara cada categoria de despesa deste mês com o que VOCÊ mesmo gastou nos últimos 3 meses.',
                howToRead: 'Categorias em vermelho/laranja subiram acima do seu padrão normal (a diferença aparece em % e em Reais). Os botões "-10%", "-15%", "-20%" simulam na hora quantos Reais extras você libera para a reserva se segurar essas categorias.',
                actionTip: 'Escolha um percentual realista (-10% ou -15%), veja o impacto em azul no topo do card e ataque primeiro a categoria número 1 da lista.'
            },
            rep_installment_radar: {
                badge: 'Relatórios • Previsão de Alívio',
                title: 'Dinheiro que Vai Desbloquear',
                whatIs: 'Mapeia automaticamente todas as compras parceladas que estão na reta final (encerrando nos próximos 3 meses).',
                howToRead: 'Mostra o nome do item, quantas parcelas faltam e exatamente quanto por mês vai sobrar livre quando a última parcela terminar.',
                actionTip: 'Regra de ouro: quando uma parcela acabar, transfira esse mesmo valor para a sua Conta Reserva para não "evaporar" em gastos pequenos.'
            },
            rep_cashflow_12m: {
                badge: 'Relatórios • Gráfico 12 Meses',
                title: 'Como ler o Gráfico Azul, Verde e Vermelho (12 Meses)',
                whatIs: 'Mostra a evolução de 12 meses lado a lado com 3 barras por mês:\nVerde = Receitas | Vermelha = Despesas | Azul = Quanto Guardar.',
                howToRead: '• Barra Verde maior que a Vermelha = mês fecha no positivo.\n• Barra Azul = quanto é realista guardar naquele mês já considerando faturas médias do cartão e giro mensal.\n• Toque ou passe o dedo sobre qualquer mês para atualizar o card resumo acima com Receitas, Despesas, Saldo e Meta para Guardar.',
                actionTip: 'No celular, arraste o gráfico horizontalmente para ver os meses anteriores e futuros e toque em qualquer barra para inspecionar.'
            },
            rep_top5: {
                badge: 'Relatórios • Maiores Gastos',
                title: 'Top 5 Maiores Despesas do Mês',
                whatIs: 'Ranking das 5 maiores contas ou faturas individuais que mais pesam no mês selecionado.',
                howToRead: 'Mostra o valor de cada item e quantos por cento apenas aquelas 5 contas representam no total de saídas.',
                actionTip: 'Revisar esses 5 itens costuma gerar muito mais economia do que cortar dezenas de centavos em gastos pequenos.'
            },
            rep_nature: {
                badge: 'Relatórios • Estrutura',
                title: 'Composição das Despesas por Natureza',
                whatIs: 'Agrupa os gastos pelo comportamento financeiro: Contas Fixas, Compras Parceladas, Faturas de Cartão e Gastos Variáveis.',
                howToRead: 'Permite entender se o aperto vem de custos fixos difíceis de cortar (moradia/contas) ou de parcelas/gastos variáveis que podem ser reduzidos já na próxima semana.',
                actionTip: 'Se "Cartão" ou "Variáveis" dominarem a barra, é onde você consegue resultado mais rápido.'
            },
            settings_family: {
                badge: 'Configurações • Família',
                title: 'Contas Integradas & Família',
                whatIs: 'Permite conectar sua conta à de cônjuge, filhos ou sócio(a) mediante convite e aceite expresso.',
                howToRead: 'Quando ativo, você ganha um seletor no topo da Visão Mensal para alternar entre apenas sua conta, apenas a do familiar ou Visão Conjunta somada.',
                actionTip: 'A outra pessoa também precisa ativar "Habilitar Contas Integradas" nas Configurações dela para receber o convite.'
            },
            settings_cards: {
                badge: 'Configurações • Cartões',
                title: 'Meus Cartões de Crédito (Virada & Vencimento)',
                whatIs: 'Centraliza as datas de Fechamento (virada da fatura) e Vencimento de cada cartão cadastrado ou sincronizado.',
                howToRead: 'Compras feitas após o dia de fechamento entram automaticamente na fatura do mês seguinte. Isso garante que suas projeções futuras batam com a fatura real.',
                actionTip: 'Se a fatura de algum mês divergir por 1 ou 2 dias do banco, ajuste o dia de fechamento no cadastro do banco/cartão correspondente.'
            },
            settings_reconciled: {
                badge: 'Configurações • Auditoria',
                title: 'Conciliações Realizadas (Desfazer Vínculos)',
                whatIs: 'Histórico das contas planejadas deste mês que foram casadas ("conciliadas") com transações reais do seu extrato.',
                howToRead: 'Cada bloco mostra a conta do planejamento vinculada ao lançamento do extrato bancário.',
                actionTip: 'Se conciliou algum item errado, basta desfazer o vínculo aqui que o lançamento volta ao status original.'
            },
            settings_backup: {
                badge: 'Configurações • Segurança',
                title: 'Backup .JSON e Dados de Teste',
                whatIs: 'Permite baixar uma cópia completa dos seus lançamentos, contas e configurações em arquivo .JSON, ou restaurar um backup salvo.',
                howToRead: '"Exportar JSON" salva tudo localmente no seu aparelho. "Importar .JSON" carrega um arquivo compatível. "Zerar Lançamentos" limpa apenas os lançamentos para recomeçar.',
                actionTip: 'Exporte um backup antes de fazer grandes importações ou testes em massa.'
            }
        };

function applyHelpTipsPreference(enabled, options = {}) {
            showHelpTips = Boolean(enabled);
            if (typeof document !== 'undefined' && document.body) {
                document.body.classList.toggle('hide-help-tips', !showHelpTips);
            }
            updateHelpTipsToggleUI();

            if (options.persist !== false && currentUser && currentUser.id) {
                safeLocalStorageSet(`finan_show_help_tips_${currentUser.id}`, showHelpTips ? 'true' : 'false');
                if (!currentUser.settings_json || typeof currentUser.settings_json !== 'object') {
                    currentUser.settings_json = {};
                }
                currentUser.settings_json.showHelpTips = showHelpTips;
                CloudDB.saveUserData(currentUser.id, currentUser, transactions).catch(() => {});
            }
        }

window.applyHelpTipsPreference = applyHelpTipsPreference;

function updateHelpTipsToggleUI() {
            const toggleEl = document.getElementById('toggle-help-tips-enabled');
            if (toggleEl) {
                toggleEl.checked = Boolean(showHelpTips);
            }
        }

window.updateHelpTipsToggleUI = updateHelpTipsToggleUI;

function closeHelpTipModal() {
            const modal = document.getElementById('app-help-modal');
            if (!modal) return;
            modal.classList.add('hidden');
            modal.classList.remove('flex');
        }

window.closeHelpTipModal = closeHelpTipModal;

function openHelpTipModal(helpKey) {
            const modal = document.getElementById('app-help-modal');
            const topic = APP_HELP_TOPICS[helpKey];
            if (!modal || !topic) return;

            const badgeEl = document.getElementById('app-help-modal-badge');
            const titleEl = document.getElementById('app-help-modal-title');
            const whatEl = document.getElementById('app-help-modal-what');
            const howEl = document.getElementById('app-help-modal-how');
            const actionEl = document.getElementById('app-help-modal-action');

            if (badgeEl) badgeEl.textContent = topic.badge || 'Guia do Aplicativo';
            if (titleEl) titleEl.textContent = topic.title || 'Explicação';
            if (whatEl) {
                whatEl.style.whiteSpace = 'pre-line';
                whatEl.textContent = topic.whatIs || '';
            }
            if (howEl) {
                howEl.style.whiteSpace = 'pre-line';
                howEl.textContent = topic.howToRead || '';
            }
            if (actionEl) {
                actionEl.style.whiteSpace = 'pre-line';
                actionEl.textContent = topic.actionTip || '';
            }

            modal.classList.remove('hidden');
            modal.classList.add('flex');
            refreshLucideIcons(modal);
        }

window.openHelpTipModal = openHelpTipModal;

function initHelpTipsSystem() {
            if (window._helpTipsSystemInitialized) return;
            window._helpTipsSystemInitialized = true;

            document.addEventListener('click', (ev) => {
                const tipBtn = ev.target && ev.target.closest ? ev.target.closest('.help-tip-btn[data-help-key]') : null;
                if (tipBtn) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    const key = tipBtn.getAttribute('data-help-key');
                    if (key) openHelpTipModal(key);
                    return;
                }

                const helpModal = document.getElementById('app-help-modal');
                if (helpModal && ev.target === helpModal) {
                    closeHelpTipModal();
                }
            });

            document.addEventListener('keydown', (ev) => {
                if (ev.key === 'Escape') {
                    const helpModal = document.getElementById('app-help-modal');
                    if (helpModal && !helpModal.classList.contains('hidden')) {
                        closeHelpTipModal();
                    }
                }
            });

            const closeBtn = document.getElementById('btn-close-app-help-modal');
            if (closeBtn) closeBtn.addEventListener('click', closeHelpTipModal);

            const confirmBtn = document.getElementById('btn-confirm-app-help-modal');
            if (confirmBtn) confirmBtn.addEventListener('click', closeHelpTipModal);

            const disableFromModalBtn = document.getElementById('btn-disable-help-tips-from-modal');
            if (disableFromModalBtn) {
                disableFromModalBtn.addEventListener('click', () => {
                    applyHelpTipsPreference(false, { persist: true });
                    closeHelpTipModal();
                });
            }

            const toggleEl = document.getElementById('toggle-help-tips-enabled');
            if (toggleEl) {
                toggleEl.addEventListener('change', (ev) => {
                    applyHelpTipsPreference(Boolean(ev.target.checked), { persist: true });
                });
            }

            applyHelpTipsPreference(showHelpTips, { persist: false });
        }

window.initHelpTipsSystem = initHelpTipsSystem;

function formatSaoPauloTimestampReadable(isoStr) {
            if (!isoStr) return '';
            try {
                const dt = new Date(isoStr);
                return new Intl.DateTimeFormat('pt-BR', {
                    timeZone: 'America/Sao_Paulo',
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit'
                }).format(dt);
            } catch {
                return String(isoStr);
            }
        }

function updateTermsAcceptanceUI() {
            const badgeEl = document.getElementById('settings-terms-status');
            const infoEl = document.getElementById('terms-modal-acceptance-info');
            const tc = currentUser?._termsAcceptance;

            if (tc && tc.accepted) {
                const readableDate = formatSaoPauloTimestampReadable(tc.acceptedAt);
                if (badgeEl) {
                    badgeEl.className = 'inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60';
                    badgeEl.innerHTML = `<i data-lucide="check-circle-2" class="w-3.5 h-3.5"></i> Termos aceitos em ${escapeHtml(readableDate)}`;
                }
                if (infoEl) {
                    infoEl.textContent = `✅ Aceite registrado na sua conta em ${readableDate} (Horário de Brasília).`;
                }
            } else {
                if (badgeEl) {
                    badgeEl.className = 'inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/60 cursor-pointer';
                    badgeEl.innerHTML = `<i data-lucide="alert-circle" class="w-3.5 h-3.5"></i> Termo pendente — Clique para aceitar`;
                    badgeEl.onclick = openMandatoryTermsModal;
                }
                if (infoEl) {
                    infoEl.textContent = '⚠️ Termo de Uso ainda pendente de aceite.';
                }
            }
            lucide.createIcons();
        }

function openMandatoryTermsModal() {
            const modal = document.getElementById('mandatory-terms-modal');
            const chk = document.getElementById('mandatory-terms-checkbox');
            const btn = document.getElementById('btn-accept-mandatory-terms');
            if (!modal) return;
            if (chk) chk.checked = false;
            if (btn) btn.disabled = true;
            modal.classList.remove('hidden');
            modal.classList.add('flex');
            lucide.createIcons();
        }

async function acceptTermsAndContinue() {
            const chk = document.getElementById('mandatory-terms-checkbox');
            const btn = document.getElementById('btn-accept-mandatory-terms');
            if (!chk || !chk.checked) return;

            if (btn) {
                btn.disabled = true;
                btn.textContent = 'Registrando aceite...';
            }

            const acceptedAt = getSaoPauloTimestamp();
            const termsData = {
                accepted: true,
                acceptedAt: acceptedAt,
                version: '1.0'
            };

            if (currentUser) {
                currentUser._termsAcceptance = termsData;
                currentUser.terms_accepted = true;
                currentUser.terms_accepted_at = acceptedAt;
                localStorage.setItem(`terms_accepted_${currentUser.id}`, JSON.stringify(termsData));
                await CloudDB.saveUserData(currentUser.id, currentUser, transactions);
            }

            const modal = document.getElementById('mandatory-terms-modal');
            if (modal) {
                modal.classList.add('hidden');
                modal.classList.remove('flex');
            }

            if (btn) {
                btn.disabled = false;
                btn.innerHTML = '<i data-lucide="check-circle-2" class="w-4 h-4"></i> Aceitar Termos e Acessar Aplicativo';
            }

            updateTermsAcceptanceUI();
            checkAndShowTour();
        }

function openTermsModal() {
            updateTermsAcceptanceUI();
            const modal = document.getElementById('terms-modal');
            if (modal) {
                modal.classList.remove('hidden');
                modal.classList.add('flex');
            }
        }

function closeTermsModal() {
            const modal = document.getElementById('terms-modal');
            if (modal) {
                modal.classList.add('hidden');
                modal.classList.remove('flex');
            }
        }

function openPrivacyModal() {
            const modal = document.getElementById('privacy-modal');
            if (modal) {
                modal.classList.remove('hidden');
                modal.classList.add('flex');
            }
        }

function closePrivacyModal() {
            const modal = document.getElementById('privacy-modal');
            if (modal) {
                modal.classList.add('hidden');
                modal.classList.remove('flex');
            }
        }

function openDeleteAccountModal() {
            const modal = document.getElementById('delete-account-modal');
            if (modal) {
                modal.classList.remove('hidden');
                modal.classList.add('flex');
                document.getElementById('delete-account-form').reset();
                hideDeleteAccountAlert();
            }
        }

function closeDeleteAccountModal() {
            const modal = document.getElementById('delete-account-modal');
            if (modal) {
                modal.classList.add('hidden');
                modal.classList.remove('flex');
                document.getElementById('delete-account-form').reset();
                hideDeleteAccountAlert();
            }
        }

async function handleDeleteAccount(e) {
            e.preventDefault();
            hideDeleteAccountAlert();

            const password = document.getElementById('delete-password').value;
            const confirmCheckbox = document.getElementById('confirm-delete').checked;

            if (!confirmCheckbox) {
                showDeleteAccountAlert('❌ Você precisa confirmar que entende a exclusão.', 'error');
                return;
            }

            const btn = document.getElementById('btn-delete-account');
            btn.disabled = true;
            btn.textContent = 'Excluindo...';

            try {
                // Verifica a senha antes de prosseguir
                const { data: { user } } = await supabaseClient.auth.getUser();
                if (!user) throw new Error('Usuário não autenticado');

                const { error: signInError } = await supabaseClient.auth.signInWithPassword({
                    email: user.email,
                    password: password
                });

                if (signInError) {
                    throw new Error('Senha incorreta');
                }

                // Confirma novamente com o usuário
                const confirmFinal = confirm(
                    '⚠️ ÚLTIMA CONFIRMAÇÃO\n\n' +
                    'Tem certeza absoluta que deseja excluir sua conta?\n\n' +
                    'TODOS os seus dados serão PERMANENTEMENTE apagados:\n' +
                    '• Lançamentos financeiros\n' +
                    '• Contas e saldos\n' +
                    '• Cartões salvos\n' +
                    '• Dados pessoais\n\n' +
                    'Esta ação NÃO pode ser desfeita!\n\n' +
                    'Clique OK para EXCLUIR ou Cancelar para manter sua conta.'
                );

                if (!confirmFinal) {
                    btn.disabled = false;
                    btn.textContent = 'Excluir Permanentemente';
                    return;
                }

                const userId = user.id;

                // 1. Tenta exclusão completa (dados + auth.users) via endpoint autenticado no servidor
                const headers = await getAuthHeaders(true);
                const apiDelResp = await fetch('/api/excluir-conta', {
                    method: 'POST',
                    headers
                });

                if (!apiDelResp.ok) {
                    // Fallback relacional caso esteja em ambiente local sem serverless
                    await Promise.all([
                        supabaseClient.from('transactions').delete().eq('user_id', userId),
                        supabaseClient.from('bank_statements').delete().eq('user_id', userId),
                        supabaseClient.from('banks').delete().eq('user_id', userId),
                        supabaseClient.from('categories').delete().eq('user_id', userId),
                        supabaseClient.from('profiles').delete().eq('id', userId)
                    ]);
                }

                // 2. Limpa localStorage
                Object.keys(localStorage).forEach(key => {
                    if (key.includes('financas') || key.includes(userId)) {
                        localStorage.removeItem(key);
                    }
                });

                // 3. Faz logout
                await supabaseClient.auth.signOut();

                // 5. Mostra mensagem e recarrega
                alert(
                    '✅ Conta Excluída com Sucesso\n\n' +
                    'Todos os seus dados foram marcados para exclusão.\n' +
                    'O processo será finalizado em até 30 dias conforme LGPD.\n\n' +
                    'Obrigado por ter usado nosso aplicativo!'
                );

                window.location.reload();

            } catch (err) {
                showDeleteAccountAlert(err.message || 'Erro ao excluir conta.', 'error');
            } finally {
                btn.disabled = false;
                btn.textContent = 'Excluir Permanentemente';
            }
        }

function showDeleteAccountAlert(message, type = 'error') {
            const alert = document.getElementById('delete-account-alert');
            if (!alert) return;
            alert.textContent = message;
            alert.className = `mb-4 p-3 rounded-xl text-xs font-semibold ${
                type === 'success' 
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                    : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800'
            }`;
            alert.classList.remove('hidden');
        }

function hideDeleteAccountAlert() {
            const alert = document.getElementById('delete-account-alert');
            if (alert) alert.classList.add('hidden');
        }

const TOUR_STEPS = [
            {
                view: 'dashboard',
                badge: 'Navegação Mensal',
                target: '#month-picker-wrapper',
                title: '📅 1. Escolha o Mês e Ano num Clique',
                desc: 'Clique sobre o mês (ex: Nov 2026) para abrir o seletor rápido de meses e anos, ou use as setas laterais.',
                tip: '💡 Dica: Meses com ponto verde já possuem lançamentos planejados registrados.',
                pos: 'bottom'
            },
            {
                view: 'dashboard',
                badge: 'Resumo Contábil',
                target: '.grid.grid-cols-2.lg\\:grid-cols-4.gap-3',
                title: '💰 2. Indicadores e Fechamento do Mês',
                desc: 'Veja seu Saldo Previsto (somando o saldo anterior dos bancos ativos + receitas - despesas), total recebido, pendente e % quitado.',
                tip: '💡 Dica: Use o ícone de olho no topo para ocultar valores em locais públicos.',
                pos: 'bottom'
            },
            {
                view: 'dashboard',
                badge: 'Saldos & Auditoria',
                target: '#dashboard-bank-balances',
                title: '⚖️ 3. Saldos Bancários & Alinhamento Real',
                desc: 'Acompanhe o saldo de cada conta no mês. Use o botão "Alinhar Saldos" sempre que quiser bater centavo por centavo com o app do seu banco.',
                tip: '💡 Dica: Contas marcadas como "Reserva" ficam isoladas e não inflam seu orçamento mensal.',
                pos: 'bottom'
            },
            {
                view: 'dashboard',
                badge: 'Ordem Inteligente',
                target: '#transactions-list',
                title: '✅ 4. Pendentes no Topo & Pagos no Final',
                desc: 'Seus lançamentos do mês ficam ordenados do Dia 01 ao Dia 31. Conforme você marca como Pago ou Recebido, eles descem para a seção "Concluídos" no final!',
                tip: '💡 Dica: Você pode alternar o modo de ordenação no botão "Pagos no Final" acima da lista.',
                pos: 'top'
            },
            {
                view: 'installments',
                badge: 'Projeção Real',
                target: '#view-installments .bg-gradient-to-r',
                title: '📆 5. Planejamento & Parcelas Futuras',
                desc: 'Acompanhe cada compra parcelada lendo os valores reais dos próximos meses, quanto falta quitar e quais parcelas acabam neste mês.',
                tip: '💡 Dica: Ao editar uma parcela que varia de valor num único mês, escolha "Apenas este mês" para preservar os meses seguintes.',
                pos: 'bottom'
            },
            {
                view: 'banks',
                badge: 'Open Finance & OFX',
                target: '#view-banks .bg-gradient-to-r',
                title: '🏦 6. Meus Bancos, Open Finance & Extratos',
                desc: 'Conecte bancos via Open Finance (Pluggy), cadastre contas com saldo inicial datado ou importe arquivos OFX/CSV isolados.',
                tip: '💡 Dica: Ao incluir um Saldo Inicial num banco, o app cria um lançamento datado auditável.',
                pos: 'bottom'
            },
            {
                view: 'reports',
                badge: 'Inteligência Financeira',
                target: '#view-reports .bg-gradient-to-r',
                title: '📈 7. Relatórios, Regra 50-30-20 & Plano de Ação',
                desc: 'Seu diagnóstico completo do mês com recomendações práticas passo a passo, bússola 50-30-20 e gráfico de 12 meses.',
                tip: '💡 Dica: Clique em qualquer barra do gráfico anual para abrir aquele mês imediatamente.',
                pos: 'bottom'
            },
            {
                view: 'settings',
                badge: 'Família, Cartões & LGPD',
                target: '#view-settings .grid.grid-cols-1.lg\\:grid-cols-2',
                title: '👨‍👩‍👧‍👦 8. Configurações & Contas Integradas (Família)',
                desc: 'Personalize categorias, gerencie cartões e, se desejar, habilite "Contas Integradas" para convidar esposa(o) ou filhos e ter Visão Individual e Conjunta!',
                tip: '💡 Dica: Use as setas do teclado (← / →) ou Esc a qualquer momento durante o tour.',
                pos: 'bottom'
            }
        ];

let tourStep = 0;

let tourActive = false;

// Navegação por teclado no Tour (←, →, Esc)
        document.addEventListener('keydown', (e) => {
            if (!tourActive) return;
            if (e.key === 'ArrowRight' || e.key === 'Enter') {
                e.preventDefault();
                nextTourStep();
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                prevTourStep();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                endTour();
            }
        });

// Abre o modal de boas-vindas (chamado após o login se tour_completed === false e termos aceitos)
        function checkAndShowTour() {
            if (!currentUser?.id) return;
            const localTourDone = safeLocalStorageGet(`finan_tour_completed_${currentUser.id}`) === '1';
            if (currentUser.tour_completed || localTourDone) return;
            if (currentUser._termsAcceptance?.accepted) {
                setTimeout(() => {
                    const m = document.getElementById('tour-welcome-modal');
                    if (m) { m.classList.remove('hidden'); lucide.createIcons(); }
                }, 900);
            }
        }

function closeTourWelcome(start) {
            const m = document.getElementById('tour-welcome-modal');
            if (m) m.classList.add('hidden');
            if (start) {
                startTour();
            } else {
                updateTourStatus(true);
            }
        }

function startTour() {
            tourActive = true;
            tourStep = 0;
            _tourRender();
        }

function endTour() {
            tourActive = false;
            document.getElementById('tour-overlay')?.classList.add('hidden');
            document.getElementById('tour-spotlight')?.classList.add('hidden');
            document.getElementById('tour-tooltip')?.classList.add('hidden');
            switchView('dashboard');
            updateTourStatus(true);
        }

function nextTourStep() {
            if (tourStep < TOUR_STEPS.length - 1) { tourStep++; _tourRender(); }
            else endTour();
        }

function prevTourStep() {
            if (tourStep > 0) { tourStep--; _tourRender(); }
        }

// Compatibilidade com botão ×
        function skipTour() { endTour(); }

function _tourRender() {
            if (!tourActive) return;
            const step = TOUR_STEPS[tourStep];
            const overlay   = document.getElementById('tour-overlay');
            const spotlight = document.getElementById('tour-spotlight');
            const tooltip   = document.getElementById('tour-tooltip');
            if (!overlay || !spotlight || !tooltip || !step) return;

            // Muda automaticamente para a tela correspondente ao passo do tour
            if (step.view) {
                switchView(step.view, { skipScroll: true });
            }

            // Textos, Badge, Dica Prática e Barra de Progresso
            document.getElementById('tour-step-indicator').textContent = `Passo ${tourStep + 1} de ${TOUR_STEPS.length}`;
            const badgeEl = document.getElementById('tour-step-badge');
            if (badgeEl) badgeEl.textContent = step.badge || '';
            document.getElementById('tour-title').textContent = step.title;
            document.getElementById('tour-description').textContent = step.desc;

            const tipEl = document.getElementById('tour-tip-box');
            if (tipEl) {
                if (step.tip) {
                    tipEl.textContent = step.tip;
                    tipEl.classList.remove('hidden');
                } else {
                    tipEl.classList.add('hidden');
                }
            }

            const progEl = document.getElementById('tour-progress-bar');
            if (progEl) {
                const pct = Math.round(((tourStep + 1) / TOUR_STEPS.length) * 100);
                progEl.style.width = `${pct}%`;
            }

            // Dots dinâmicos clicáveis
            const dotsEl = document.getElementById('tour-dots');
            if (dotsEl) {
                dotsEl.innerHTML = TOUR_STEPS.map((_, i) =>
                    `<button type="button" onclick="tourStep=${i};_tourRender();" class="inline-block rounded-full transition-all duration-200 ${i === tourStep
                        ? 'w-4 h-2 bg-[#FF2E4D]'
                        : 'w-2 h-2 bg-slate-300 dark:bg-slate-600 hover:bg-rose-500'
                    }" title="Ir para o passo ${i + 1}"></button>`
                ).join('');
            }

            // Botões
            const prevBtn = document.getElementById('tour-prev-btn');
            const nextBtn = document.getElementById('tour-next-btn');
            if (prevBtn) prevBtn.style.visibility = tourStep === 0 ? 'hidden' : 'visible';
            if (nextBtn) nextBtn.textContent = tourStep === TOUR_STEPS.length - 1 ? 'Concluir 🎉' : 'Próximo →';

            // Encontra o primeiro elemento visível dentre os seletores
            const selectors = step.target.split(',').map(s => s.trim());
            let target = null;
            for (const sel of selectors) {
                const candidate = document.querySelector(sel);
                if (candidate && candidate.offsetParent !== null) {
                    target = candidate;
                    break;
                }
            }
            if (!target) {
                for (const sel of selectors) {
                    const candidate = document.querySelector(sel);
                    if (candidate) { target = candidate; break; }
                }
            }

            overlay.classList.remove('hidden');
            tooltip.classList.remove('hidden');

            if (!target) {
                spotlight.classList.add('hidden');
                tooltip.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:min(350px,calc(100vw - 24px));';
                lucide.createIcons();
                return;
            }

            target.scrollIntoView({ behavior: 'smooth', block: 'center' });

            setTimeout(() => {
                if (!tourActive) return;
                const r = target.getBoundingClientRect();
                const vw = window.innerWidth;
                const vh = window.innerHeight;
                const isMobile = vw < 640;
                const pad = isMobile ? 6 : 8;

                // Spotlight ajustado à viewport
                const spTop = Math.max(4, r.top - pad);
                const spLeft = Math.max(4, r.left - pad);
                const spWidth = Math.min(vw - spLeft - 4, r.width + pad * 2);
                const spHeight = Math.min(vh - spTop - 4, r.height + pad * 2);

                spotlight.classList.remove('hidden');
                spotlight.style.cssText = `
                    position:fixed;
                    top:${spTop}px;
                    left:${spLeft}px;
                    width:${spWidth}px;
                    height:${spHeight}px;
                    box-shadow:0 0 0 9999px rgba(2,6,23,0.68);
                    border:2px solid rgba(99,102,241,0.9);
                    border-radius:14px;
                    pointer-events:none;
                    transition:all 0.25s ease;
                `;

                const tw = Math.min(350, vw - 24);
                const th = tooltip.offsetHeight || 235;

                let top, left;
                if (isMobile) {
                    left = Math.round((vw - tw) / 2);
                    const spaceBelow = vh - r.bottom - 70;
                    if (spaceBelow >= th + 16) {
                        top = r.bottom + pad + 10;
                    } else if (r.top >= th + 20) {
                        top = r.top - th - pad - 10;
                    } else {
                        top = Math.max(12, vh - th - 76);
                    }
                } else {
                    const pos = step.pos || 'bottom';
                    if (pos === 'top' && r.top >= th + 20) {
                        top = r.top - th - pad - 10;
                        left = r.left + r.width / 2 - tw / 2;
                    } else if (pos === 'right' && (vw - r.right) >= tw + 24) {
                        top = r.top + r.height / 2 - th / 2;
                        left = r.right + pad + 12;
                    } else {
                        top = r.bottom + pad + 10;
                        left = r.left + r.width / 2 - tw / 2;
                        if (top + th > vh - 16 && r.top > th + 20) {
                            top = r.top - th - pad - 10;
                        }
                    }
                }

                left = Math.max(12, Math.min(left, vw - tw - 12));
                top  = Math.max(12, Math.min(top,  vh - th - (isMobile ? 72 : 16)));

                tooltip.style.cssText = `position:fixed;top:${top}px;left:${left}px;width:${tw}px;transform:none;`;
                lucide.createIcons();
            }, 220);
        }

window.addEventListener('resize', () => {
            if (tourActive) _tourRender();
        });

async function updateTourStatus(completed) {
            if (!currentUser?.id) return;
            currentUser.tour_completed = completed;
            if (completed) {
                safeLocalStorageSet(`finan_tour_completed_${currentUser.id}`, '1');
            } else {
                try { localStorage.removeItem(`finan_tour_completed_${currentUser.id}`); } catch (_) {}
            }
            try {
                await supabaseClient.from('profiles').update({
                    tour_completed: completed,
                    updated_at: getSaoPauloTimestamp()
                }).eq('id', currentUser.id);
            } catch (err) {
                console.warn('Tour status update failed:', err);
            }
        }
