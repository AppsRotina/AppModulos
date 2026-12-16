# Pendências de segurança (App Finanças)

Última checagem do alerta de segurança do Supabase (projeto financas): 16/12/2026.

## Para fazer por você

- [ ] **Ligar a proteção contra senha vazada (só no plano Pro do Supabase).** No plano gratuito essa opção não existe. Quando fizer upgrade para Pro: painel do Supabase > Authentication > Sign In / Providers (ou Password security) > ativar "Leaked password protection". Não é preciso mexer em código.

## Já feito

- Migração `20261216000001_revoga_funcoes_de_gatilho`: fechou para anônimos e logados as funções de gatilho e auditoria (11), que o app não chama. Aplicada na nuvem.
- Migração `20261216000002_revisa_funcoes_expostas`: fechou `create_pending_subscription` e `set_active_organization` para todos, e `create_organization`, `create_invitation`, `set_organization_module` para anônimos. Aplicada na nuvem.
- Convite por e-mail testado com sucesso.

## Não mexer por enquanto

- Funções de convite, compra, venda, parcela e de permissão ainda ficam expostas, porque o app depende delas. Reduzir isso exige teste de cada tela.
- Quatro tabelas com proteção ligada e sem regra (`financas_bot_log`, `financas_bot_pending`, `financas_telegram_codes`, `product_config`). Fechadas para todo mundo. Confirmar se alguma é usada antes de mudar.

## Plano decidido (cobrança, item 1)

- Preço: R$ 29,90 por mês.
- Limite: 2 lojas (a casa conta como uma loja) e 2 pessoas por loja.
- Próximo passo: ligar o pagamento e bloquear o acesso quando a assinatura vencer. Ainda não iniciado.
- Vencimento: depois de vencer, a loja fica em modo somente leitura (ver os dados, sem registrar nada). Hoje o plano "free" ainda libera o financeiro, então isso precisa ser implementado.
- Somente leitura: migração `20261216000003_financas_somente_leitura` criada e testada no banco local (gratuita escreve; paga em dia escreve; vencida ou cancelada bloqueia). Ainda NÃO aplicada na nuvem. Faltam: mensagem amigável no app e esconder os botões de registro quando a loja estiver em somente leitura.

## Exclusão de conta (LGPD, item 2)

- Feito: pedido de exclusão com prazo de 7 dias para cancelar. Migração `20261216000005_exclusao_de_conta` aplicada na nuvem. Execução diária pelo pg_cron às 03:00 (ativo).
- Decidido: a loja sempre fica com um admin; a exclusão de quem sai não apaga a loja se outra pessoa continua nela.
- Pendente (decisão sua): confirmação por e-mail. Por enquanto fica sem confirmação por e-mail; o pedido vale pelo prazo de 7 dias. Quando escolher um serviço de envio (ex.: Resend), ligar a confirmação.
