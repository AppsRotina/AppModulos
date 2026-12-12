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
| `supabase/tests/modules/financas-e2e.mjs` | `supabase/tests/modules/` | trocar a porta da API (`API=http://127.0.0.1:54321`) |
| `apps/web/src/modules/financas/i18n-pt-BR.financas.json` | mesclar em `i18n/locales/pt-BR.json` | só as chaves do manifest |

**Não vão** (são do ambiente isolado): `supabase/migrations/2026111*` a `20261125000002` (cópia
byte a byte do core, ver `supabase/CORE_CHECKSUMS.txt`), `apps/web/src/App.tsx`, `main.tsx`,
`auth/`, `org/`, `lib/` (harness local, descartáveis), `supabase/config.jsonc`.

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

Bot do Telegram, offline, dinheiro do cartão caindo dias depois (a taxa é descontada na hora da venda e a entrada é lançada no dia da venda, pelo valor bruto), multa ou juros em parcela atrasada, importação de
extrato (OFX/CSV), Open Finance e lançamentos recorrentes.

## 9. Regras de taxas e trocas

- Taxa em pontos-base inteiros (1% = 100), por forma (débito ou crédito) e número de parcelas. Débito só à vista.
- Venda no cartão: o banco calcula a taxa (arredonda ao centavo mais próximo, só com inteiros), lança uma saída "Taxas de maquininha" ligada à venda e o lucro já sai descontado. Sem taxa cadastrada para a forma e as parcelas, a taxa é zero.
- Troca (v2, custo herdado): vários aparelhos saem e vários entram. O custo dos recebidos é a soma do custo dos que saíram menos o dinheiro que o cliente pagou (ou mais o que você pagou), repartido pelo valor de referência de cada recebido, só com inteiros (as sobras de centavo vão para os primeiros). O lucro aparece quando o recebido é vendido. Se o cliente pagou mais do que os aparelhos custaram, o excedente é registrado como ganho da troca. Desfazer só vale enquanto todos os recebidos estiverem no estoque e sem parcela recebida.
- As categorias "Taxas de maquininha" e "Trocas" são criadas sozinhas se a organização ainda não tiver.
- Venda parcelada (a receber): entrada na hora mais N parcelas mensais (até 24). As parcelas dividem o saldo em partes iguais, com as sobras de centavo nas primeiras. Cada parcela recebida vira uma entrada na conta, na data do recebimento. A taxa da maquininha incide só sobre o que o cliente paga na hora no cartão. O mesmo vale para o dinheiro que o cliente paga numa troca. Desfazer venda ou troca é bloqueado se houver parcela recebida (desfaça o recebimento antes).
- Relatórios no banco (views com RLS de quem consulta): `financas_v_daily_sales` (vendas por dia), `financas_v_item_results` (resultado e origem por aparelho), `financas_v_installments` (parcelas), `financas_v_trades`.
