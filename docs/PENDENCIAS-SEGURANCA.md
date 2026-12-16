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
