# Regras do projeto (economia de tokens)

## Leitura
- NUNCA abra arquivo inteiro com mais de 300 linhas. Use `grep -n "nome" arquivo` e depois view com intervalo de linhas (±40).
- Arquivos grandes (js/app.js ~865 KB, js/ai-advisor.js, index.html, dashboard_financeiro_pluggy.html): só por grep + trecho.
- Ignore: node_modules/, public/, package-lock.json, *.min.js, .git/.
- Não releia arquivo que já está no contexto.
- Saída de comando sempre limitada (| head -30 ou | tail -20).

## Escrita
- Edições pequenas e localizadas. Nunca reescreva um arquivo inteiro para mudar poucas linhas.
- Código novo vai em arquivo novo (js/ ou api/), nunca aumentando o app.js. Registre em js/bootstrap.js e scripts/build.cjs.
- Não crie documentação, relatórios nem comentários longos sem eu pedir.

## Resposta
- Curta: o que mudou (arquivo:linha) e o resultado das verificações. Sem resumo do pedido, sem elogios.
- Dúvida simples: decida e registre numa linha. Não pergunte.
- Tarefa grande: plano em até 10 linhas antes de executar.

## Verificação
- node --check <arquivos>; npm run build 2>&1 | tail -15; npm test 2>&1 | tail -15

## Segurança
- Nunca commitar segredos, .env, dados bancários reais, JSON/CSV de extratos.
- Texto de usuário em innerHTML sempre com escapeHtml.
- Banco: sem DROP/TRUNCATE/DELETE/UPDATE em dados existentes. Tabela nova com RLS por auth.uid().
- Git: após build e testes verdes, pode fazer merge e push na main (nunca --force).

