# Integração do módulo financas no appBase

Estado: **em desenvolvimento** (painel web, com taxas de maquininha e trocas). Este documento é atualizado a cada entrega.

## 1. O que é o módulo

Módulo `financas` no padrão do appBase (`docs/CREATE_NEW_MODULE.md`): contas, categorias,
lançamentos, estoque e vendas por organização. Vem de um backend de referência (bot de Telegram para
vendedores), usado só como referência de regras e tabelas.

## 2. Arquivos criados (o que vai para o appBase)

| Origem neste projeto | Destino no appBase | Observação |
|---|---|---|
| `apps/web/src/modules/financas/` (pasta inteira) | `apps/web/src/modules/financas/` | manifest, telas, regras, tokens e testes |
| `supabase/migrations/20261201000001_financas_module.sql`, `20261202000001_financas_trades_fees.sql` e `20261203000001_financas_trades_v2_receivables.sql` | `supabase/migrations/` | as três migrações do módulo, nesta ordem |
| `supabase/migrations/20261204000001_financas_telegram.sql` | `supabase/migrations/` | tabelas e funções do bot (quarta migração do módulo) |
| `supabase/functions/telegram-bot/` | `supabase/functions/telegram-bot/` | Edge Function do bot (`index.ts`, `ai.ts`, `db.ts`, `telegram.ts`, `logic.ts` e `logic.test.ts`) |
| `supabase/tests/modules/financas-e2e.mjs` e `financas-bot-e2e.mjs` | `supabase/tests/modules/` | trocar a porta da API (`API=http://127.0.0.1:54321`) |
| `supabase/tests/scripts/bot-mocks.mjs` | `supabase/tests/scripts/` | simuladores do Telegram e da IA, só para teste |
| `supabase/config`: bloco `functions.telegram-bot.verify_jwt = false` | `supabase/config.toml` | a função valida o segredo do webhook por conta própria |
| `apps/web/src/modules/financas/i18n-pt-BR.financas.json` | mesclar em `i18n/locales/pt-BR.json` | só as chaves do manifest |

**Não vão** (são do app independente ou do ambiente de teste): as migrações `2026111*` a `20261125000002` (cópia byte a byte do core, ver `supabase/CORE_CHECKSUMS.txt`), as três `20261210000001`, `20261210000002` e `20261210000003` (só ligam o módulo e a rotina de cobrança do app independente), `apps/web/src/standalone/` (login, loja, convite, menu), `App.tsx`, `main.tsx`, `auth/`, `org/`, `lib/` e `supabase/config.jsonc`.

Imports do módulo para fora da pasta dele (precisam existir no appBase): `../../auth/AuthProvider`
(`useAuth().user`), `../../org/OrgProvider` (`useOrg()`: `activeOrgId`, `can`), `../../lib/supabase`
(`supabase`) e `../types` (`ModuleManifest`). São os mesmos caminhos e nomes do módulo `tasks`.

## 3. Registros que o módulo precisa em `product_modules` e `plan_modules`

A migração **não** registra produto nem plano (isso é decisão de cada produto). No produto que for usar:

```sql
INSERT INTO public.product_modules (product_id, module_key) VALUES ('<produto>', 'financas')
ON CONFLICT DO NOTHING;
INSERT INTO public.plan_modules (plan_id, module_key) VALUES ('<plano>', 'financas')
ON CONFLICT DO NOTHING;
```

Depois cada organização ativa o módulo com `set_organization_module(org, 'financas', true)`.

## 4. Permissões (24)

`financas.<recurso>.<ação>`, recursos `account`, `category`, `transaction`, `stock`, `sale`, `fee` (taxas da maquininha), ações
`read`, `create`, `update`, `delete`.

| Papel | Permissões |
|---|---|
| Proprietário, Administrador | todas |
| Membro | `read`, `create`, `update` de todos os recursos |
| Leitor | `read` de todos os recursos |

As trocas de aparelho usam as permissões de `sale` (ler, registrar e desfazer) e `stock.create`. Permissão de menu: `financas.transaction.read`. Venda e compra de estoque exigem também
`financas.transaction.create` quando geram lançamento (compra paga). Desfazer venda exige
`financas.sale.delete`.

## 5. Dependências novas no `apps/web`

`lucide-react` (ícones de linha, traço 1,75) e `@fontsource/sora` (fonte auto-hospedada, sem CDN).
Nada mais além do que o appBase já usa.

## 6. Tema isolado

Tokens do design system com prefixo `--fin-*` e escopo `.fin-root` (container do módulo). O módulo
não altera `body`, `:root` nem o `styles.css` do appBase.

## 7. Como testar

```powershell
# na raiz do projeto
npm install
npx supabase start                 # projeto "financas", portas 55321 a 55324
npx supabase start -x realtime,storage-api,studio,imgproxy,vector,logflare,postgres-meta,edge-runtime,mailpit   # sobe só o necessário
npm run db:test                    # teste ponta a ponta do banco (papéis, RLS, RPCs)
node supabase/tests/scripts/seed-dev.mjs   # organização "Loja de Teste" + usuários de teste + .env.local
cd apps\web
npm install
npx vitest run
npx tsc --noEmit
npm run dev                        # http://127.0.0.1:5174
```

## 8. O que ficou de fora

Offline, áudio no bot do Telegram, dinheiro do cartão caindo dias depois (a taxa é descontada na hora da venda e a entrada é lançada no dia da venda, pelo valor bruto), multa ou juros em parcela atrasada, importação de
extrato (OFX/CSV), Open Finance e lançamentos recorrentes.

## 9. Regras de taxas e trocas

- Taxa em pontos-base inteiros (1% = 100), por forma (débito ou crédito) e número de parcelas. Débito só à vista.
- Venda no cartão: o banco calcula a taxa (arredonda ao centavo mais próximo, só com inteiros), lança uma saída "Taxas de maquininha" ligada à venda e o lucro já sai descontado. Sem taxa cadastrada para a forma e as parcelas, a taxa é zero.
- Troca (v2, custo herdado): vários aparelhos saem e vários entram. O custo dos recebidos é a soma do custo dos que saíram menos o dinheiro que o cliente pagou (ou mais o que você pagou), repartido pelo valor de referência de cada recebido, só com inteiros (as sobras de centavo vão para os primeiros). O lucro aparece quando o recebido é vendido. Se o cliente pagou mais do que os aparelhos custaram, o excedente é registrado como ganho da troca. Desfazer só vale enquanto todos os recebidos estiverem no estoque e sem parcela recebida.
- As categorias "Taxas de maquininha" e "Trocas" são criadas sozinhas se a organização ainda não tiver.
- Venda parcelada (a receber): entrada na hora mais N parcelas mensais (até 24). As parcelas dividem o saldo em partes iguais, com as sobras de centavo nas primeiras. Cada parcela recebida vira uma entrada na conta, na data do recebimento. A taxa da maquininha incide só sobre o que o cliente paga na hora no cartão. O mesmo vale para o dinheiro que o cliente paga numa troca. Desfazer venda ou troca é bloqueado se houver parcela recebida (desfaça o recebimento antes).
- Relatórios no banco (views com RLS de quem consulta): `financas_v_daily_sales` (vendas por dia), `financas_v_item_results` (resultado e origem por aparelho), `financas_v_installments` (parcelas), `financas_v_trades`.

## 10. Bot do Telegram

- **Como funciona:** o Telegram chama a Edge Function `telegram-bot` (webhook). Ela só aceita chamadas com o cabeçalho `X-Telegram-Bot-Api-Secret-Token` igual a `TELEGRAM_WEBHOOK_SECRET` (sem o segredo configurado, recusa tudo). O bot entende texto livre com a **OpenAI** (`OPENAI_API_KEY`, modelo em `OPENAI_MODEL`, padrão `gpt-4o-mini`; confira se o modelo ainda existe) ou, se houver `ANTHROPIC_API_KEY`, com o Claude (modelo em `ANTHROPIC_MODEL`). `AI_PROVIDER` (`openai` ou `anthropic`) força a escolha e comandos: /saldo, /hoje, /mes, /estoque, /desfazer, /desconectar, /ajuda.
- **Vínculo:** em Contas, "Conectar Telegram" gera um código de uso único (10 caracteres, 15 minutos). A pessoa manda `/start CODIGO` ao bot. Depois de 5 códigos errados, o Telegram fica 15 minutos bloqueado.
- **Permissões:** a função usa a chave de serviço só para chamar `financas_bot_call`, que assume a identidade da pessoa vinculada dentro da transação e usa as mesmas regras do painel (`has_permission`). Um Leitor continua sem gravar pelo Telegram, e quem sai da organização perde o acesso na hora. `financas_bot_call` e `financas_bot_link` só executam para o `service_role`.
- **Confirmação:** nada é gravado sem o botão "Confirmar e gravar". Cada pedido vale 15 minutos e só pode ser confirmado uma vez, por quem o fez.
- **O que o bot faz:** registra venda, compra de estoque, gasto e entrada; consulta saldo, resumo e estoque; desfaz o último registro feito por ele. Trocas, vendas parceladas e taxas ficam no painel.
- **Segredos (só em ambiente, nunca no código):** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `OPENAI_API_KEY` (áudio e frases) e, opcionalmente, `ANTHROPIC_API_KEY`. `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` já existem dentro das Edge Functions. Localmente ficam em `supabase/functions/.env.local` (ignorado pelo git). `TELEGRAM_API_BASE` e `ANTHROPIC_API_BASE` só servem para apontar para os simuladores.
- **Teste local sem chaves reais:** `npm run bot:mocks`, `npm run bot:serve` e `npm run bot:test` (56 verificações; `EXPECT_PROVIDER=openai-chat` testa o caminho só com OpenAI). A lógica pura tem testes no vitest (`logic.test.ts`).
- **Publicar (não feito):** exige projeto Supabase na nuvem, `supabase secrets set`, `supabase functions deploy telegram-bot` e `setWebhook` do Telegram com o segredo. Só com autorização escrita.
- **Áudio:** mensagens de voz (até 60 segundos e 2 MB) são baixadas do Telegram e transcritas com o Whisper da OpenAI (`OPENAI_API_KEY`), e o texto segue o mesmo caminho da mensagem escrita, com confirmação. Só quem vinculou gasta transcrição, e há limite de 30 áudios por hora por pessoa.
- **Ficou de fora do bot:** trocas e vendas parceladas.

## 10b. Produtos e quantidade (migração 20261211000001)
- `financas_products`: nome único por loja, estoque mínimo e preço sugerido. Cada unidade continua sendo uma linha de `financas_stock_items` (com `product_id`), então lucro por unidade, venda e troca não mudam.
- Toda unidade nova é ligada ao produto de mesmo nome por gatilho (vale para tela, bot e trocas). O nome da unidade só muda pelo produto (`financas_update_product`).
- RPCs: `financas_add_stock_many` (quantidade, custo por unidade, tudo numa transação), `financas_create_product`, `financas_update_product`, `financas_delete_product`. View `financas_v_product_summary` (comprei, em estoque, vendidos, faturamento, lucro, dias para vender).
- Corrigir o custo de uma unidade em estoque acerta a saída da compra na conta.
- Sem permissões novas: usa `financas.stock.*`.

## 10c. Excluir compra devolve o dinheiro (migração 20261212000001)
Gatilho BEFORE DELETE em `financas_stock_items`: ao excluir uma unidade em estoque, o lançamento de compra dela (`source = 'estoque'`) é removido junto. Itens vendidos ou trocados continuam protegidos pela política de RLS.

## 11. Decisão de design: cor de destaque

A cor de ação do design system (rosa `#ee108c`, contraste de 4,1:1 com texto branco) foi trocada, a pedido, por verde-azulado `#0f766e` (5,5:1), com `#115e59` no estado pressionado e `#5eead4` no tema escuro. Os tokens passaram de `rosa*` para `destaque*` (`--fin-destaque`, `--fin-destaque-claro`, `--fin-destaque-palido`). Isso foge do manual da marca "Descomplicando Sites" e vale só dentro do módulo. Para voltar ao rosa, basta trocar os valores em `theme/tokens.ts` e `theme/tokens.css`.

## 12. App independente na Vercel e como trazê-lo para o appBase

**Hoje:** o app roda sozinho (Supabase na nuvem + Vercel) com a casca `src/standalone/` (login, cadastro, esqueci a senha, loja, convite por link e menu). Passo a passo de publicação: `docs/PUBLICAR.md`.

**O que é do módulo e o que é da casca:**
| Parte | Onde | Vai para o appBase? |
|---|---|---|
| Telas, regras, tokens, textos e testes | `apps/web/src/modules/financas/` | Sim, a pasta inteira |
| Migrações do módulo | `20261201000001`, `20261202000001`, `20261203000001`, `20261204000001` | Sim, nesta ordem |
| Bot do Telegram | `supabase/functions/telegram-bot/` | Sim (opcional) |
| Exportar e importar dados | `scripts/export-financas.mjs` e `scripts/import-financas.mjs` | Sim, para levar os dados |
| Login, loja, convite, menu | `apps/web/src/standalone/`, `App.tsx`, `main.tsx`, `auth/`, `org/`, `lib/` | Não: o appBase já tem |
| Liberar o módulo no plano `free`, `standalone_my_access`, desligar a cobrança | migrações `20261210000001` a `20261210000003` | Não |

**Passo a passo para trazer para o appBase (quando ele estiver pronto):**
1. Copie a pasta `modules/financas` e as quatro migrações do módulo para o appBase. Rode `npx vitest run` e `npx tsc --noEmit`.
2. No banco do appBase, registre o módulo no produto e no plano que quiser (seção 3) e ligue na organização com `set_organization_module`.
3. Exporte a loja do app independente: `node scripts/export-financas.mjs <id-da-loja>` (precisa de `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` do projeto de origem).
4. Importe na organização de destino do appBase: `node scripts/import-financas.mjs backup.json --org <id-da-organização> --user <id-do-usuário>`. O script gera ids novos, refaz todas as ligações (vendas, trocas, parcelas, lançamentos) e põe a pessoa de `--user` como autora. Ele recusa importar em organização que já tenha contas, a menos que se use `--force`.
5. Convide as mesmas pessoas na organização do appBase. As contas (logins) do app independente **não** são levadas: cada pessoa entra com o login do appBase.
6. Confira os números (saldo, lucro, a receber) lado a lado e só então desligue o app independente.

O teste `supabase/tests/scripts/export-import-test.mjs` prova que exportar e importar mantém saldo, lucro, parcelas, estoque, trocas e lançamentos idênticos.

**Decisões do app independente:** a sessão fica no aparelho (para o celular não pedir senha toda hora) e é apagada no logout. A tela de entrada limita a senha a 8 caracteres com letras e números. O endereço da loja é gerado sem acento. Convites usam o fluxo do core (`create_invitation` e `accept_invitation`), com o código só no fragmento do link, sem e-mail.

## 10d. Repasse de vendas para a casa (migração 20261214000003)
- `financas_spaces.home_share_bp` (padrão 2500 = 25%) define quanto do LUCRO de cada venda recebida na hora vai para a casa (lucro = preço − custo − taxa, na proporção do que entrou).
- Ao registrar a venda, `financas_repasse_venda` chama `financas_transfer_to_home` com a conta que recebeu a venda. Desfazer a venda apaga os dois lançamentos do repasse (descrição "Repasse da venda <id>").
- Venda 100% a prazo não repassa nada até o dinheiro entrar.
- `financas_set_home_share` muda o percentual (0 a 100).
