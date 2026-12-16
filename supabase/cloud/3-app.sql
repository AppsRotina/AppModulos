-- =============================================================================
-- APP FINANÇAS, parte 3-app: Ajustes do app independente (módulo liberado, acesso rápido)
-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.
-- Rode as partes na ordem: 1, 2a, 2b, 2c, 2d, 3, 4, 5, 6, 7, 8 e 9, uma vez cada, num projeto NOVO e vazio. Projeto que já tem algumas partes: rode só as que faltam, na ordem.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 20261210000001_standalone_app_setup.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20261210000002_standalone_my_access.sql
-- ---------------------------------------------------------------------------
-- APP INDEPENDENTE (não vai para o appBase). Ver 20261210000001.

-- -----------------------------------------------------------------------------
-- Permissões e módulos da organização em UMA chamada (no celular, 30 chamadas
-- seguidas deixavam a primeira tela lenta). Só o app independente usa; o
-- appBase tem o seu próprio jeito de consultar.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.standalone_my_access(_organization_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'permissions', COALESCE((SELECT jsonb_agg(p.key ORDER BY p.key) FROM public.permissions p
                                  WHERE public.has_permission(_organization_id, p.key)), '[]'::jsonb),
        'modules', COALESCE((SELECT jsonb_agg(pm.module_key ORDER BY pm.module_key)
                               FROM public.product_modules pm
                               JOIN public.product_config c ON c.product_id = pm.product_id
                              WHERE public.org_module_enabled(_organization_id, pm.module_key)), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.standalone_my_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.standalone_my_access(uuid) TO authenticated;
