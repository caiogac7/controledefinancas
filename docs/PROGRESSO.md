# Progresso — `feat/pacote-melhorias`

Branch de trabalho: `feat/pacote-melhorias` (criada a partir da `main` após `v44`, incluindo commit inicial `fix: restaurar selecao multipla em despesas (v45)`).
Acesso ao Supabase (`ncpdgcxoziekwuralwzx`): ativo via MCP; snapshot inicial salvo em `sql/_esquema_antes.sql`.

## Checklist dos 6 Itens

- [ ] **1. Limites por categoria (`category_budgets` + `js/budgets.js`)**
- [ ] **2. Relatório PDF e Excel (`js/reports-export.js`, carregamento sob demanda)**
- [ ] **3. Projeção de saldo (`projectDailyBalance` em `js/finance-core.js` + `js/balance-projection.js`)**
- [ ] **4. Gasto por foto/áudio (`api/parse-expense.js` + `js/quick-capture.js`)**
- [ ] **5. Resumo diário (`daily_summaries` + `api/daily-summary.js` + Cron Vercel)**
- [ ] **6. Webhook WhatsApp Cloud API (`api/whatsapp-webhook.js`)**

## Migrações Aplicadas & Rollbacks
*(Será preenchido conforme cada migração for executada e verificada.)*

## Decisões Registradas
- Incluído commit prévio `fix: restaurar selecao multipla em despesas (v45)` na branch `feat/pacote-melhorias` para preservar trabalho já testado sem tocar na `main`.
- Todos os módulos JS novos serão carregados via `js/bootstrap.js` após `app.js` e incluídos em `scripts/build.cjs`.
