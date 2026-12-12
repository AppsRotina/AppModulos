-- =============================================================================
-- APP FINANÇAS (versão própria, fora do appBase) — 20261210000001
-- =============================================================================
-- SÓ PARA O APP INDEPENDENTE. NÃO VAI PARA O appBase (ver docs/INTEGRACAO.md).
--
-- No appBase, cada produto decide quais módulos oferece e em qual plano. Aqui o
-- app é só de uma loja, sem cobrança: o módulo financas vem liberado no plano
-- 'free', que é o plano de toda organização sem assinatura. Quem cria a loja
-- liga o módulo pela tela (set_organization_module, só dono ou administrador).
-- =============================================================================
INSERT INTO public.product_modules (product_id, module_key) VALUES ('base-projetos', 'financas')
ON CONFLICT DO NOTHING;
INSERT INTO public.plan_modules (plan_id, module_key) VALUES ('free', 'financas')
ON CONFLICT DO NOTHING;
