# Progresso — `feat/pacote-melhorias`

Branch de trabalho: `feat/pacote-melhorias` (criada a partir da `main` após `v44`, incluindo commit inicial `fix: restaurar selecao multipla em despesas (v45)`).
Acesso ao Supabase (`ncpdgcxoziekwuralwzx`): ativo via MCP; snapshot inicial salvo em `sql/_esquema_antes.sql`.

## Checklist dos 6 Itens

- [x] **1. Limites por categoria (`category_budgets` + `js/budgets.js`)** — concl., 34/34 testes passando
- [x] **2. Relatório PDF e Excel (`js/reports-export.js`, carregamento sob demanda)** — concl., 36/36 testes passando
- [x] **3. Projeção de saldo (`projectDailyBalance` em `js/finance-core.js` + `js/balance-projection.js`)** — concl., 40/40 testes passando
- [x] **4. Gasto por foto/áudio (`api/parse-expense.js` + `js/quick-capture.js`)** — concl., 44/44 testes passando
- [x] **5. Resumo diário (`daily_summaries` + `api/daily-summary.js` + Cron Vercel)** — concl., 46/46 testes passando
- [x] **6. Webhook WhatsApp Cloud API (`api/whatsapp-webhook.js`)** — concl. (unitários OK; **NÃO TESTADO: precisa de conta Meta**)

## Migrações Aplicadas & Rollbacks
- `sql/001_category_budgets.sql` (rollback: `sql/001_category_budgets_rollback.sql`): tabela `public.category_budgets`, `rowsecurity = true`, 4 policies `(select auth.uid()) = user_id`, testada com select autenticado.
- `sql/002_daily_summaries.sql` (rollback: `sql/002_daily_summaries_rollback.sql`): tabela `public.daily_summaries`, `rowsecurity = true`, 4 policies `(select auth.uid()) = user_id`, testada com select autenticado.

## Itens Pulados
- Nenhum item pulado.

## Decisões Registradas
- Incluído commit prévio `fix: restaurar selecao multipla em despesas (v45)` na branch `feat/pacote-melhorias` para preservar trabalho já testado sem tocar na `main`.
- Todos os módulos JS novos serão carregados via `js/bootstrap.js` após `app.js` e incluídos em `scripts/build.cjs`.
- Respostas de webhook WhatsApp são enviadas em texto simples dentro da janela de 24h (sem templates) apenas para o número autorizado em `WHATSAPP_ALLOWED_NUMBER`.

## Resultado do Push
- Branch enviada com sucesso: `origin/feat/pacote-melhorias` (`git push -u origin feat/pacote-melhorias` — `0` erros, `main` intacta).
- Suíte de testes: `npm test` — 49/49 passando.
