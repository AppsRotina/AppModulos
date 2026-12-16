-- =============================================================================
-- APP FINANÇAS, parte 8-padaria: Categoria Padaria na casa
-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.
-- Rode as partes na ordem: 1, 2a, 2b, 2c, 2d, 3, 4, 5, 6, 7, 8 e 9, uma vez cada, num projeto NOVO e vazio. Projeto que já tem algumas partes: rode só as que faltam, na ordem.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 20261214000002_financas_casa_padaria.sql
-- ---------------------------------------------------------------------------
-- Categoria "Padaria" nas casas: as que já existem e as que forem criadas daqui em diante.
INSERT INTO public.financas_categories (organization_id, created_by, name, direction, nature)
SELECT s.organization_id, COALESCE(
           (SELECT c.created_by FROM public.financas_categories c WHERE c.organization_id = s.organization_id ORDER BY c.created_at LIMIT 1),
           (SELECT m.user_id FROM public.organization_members m WHERE m.organization_id = s.organization_id ORDER BY m.created_at LIMIT 1)),
       'Padaria', 'saida', 'variavel'
  FROM public.financas_spaces s
 WHERE s.kind = 'casa'
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.financas_create_home_space(_name text DEFAULT 'Casa')
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_org uuid;
    v_name text := COALESCE(NULLIF(btrim(_name), ''), 'Casa');
BEGIN
    IF EXISTS (SELECT 1 FROM public.financas_spaces s
                WHERE s.kind = 'casa'
                  AND public.is_member_of(s.organization_id)
                  AND public.has_permission(s.organization_id, 'financas.account.read')) THEN
        RAISE EXCEPTION 'já existe um espaço da casa para você';
    END IF;

    v_org := public.create_organization(v_name, 'casa-' || substr(gen_random_uuid()::text, 1, 8), 'team');
    PERFORM public.set_organization_module(v_org, 'financas', true);
    INSERT INTO public.financas_spaces (organization_id, kind) VALUES (v_org, 'casa');
    PERFORM public.financas_seed_organization(v_org);

    DELETE FROM public.financas_categories
     WHERE organization_id = v_org AND name IN ('Vendas', 'Compra de mercadoria');
    INSERT INTO public.financas_categories (organization_id, created_by, name, direction, nature)
    VALUES (v_org, public.auth_uid(), 'Dinheiro da loja', 'entrada', 'variavel'),
           (v_org, public.auth_uid(), 'Mercado', 'saida', 'variavel'),
           (v_org, public.auth_uid(), 'Almoço fora', 'saida', 'variavel'),
           (v_org, public.auth_uid(), 'Padaria', 'saida', 'variavel')
    ON CONFLICT DO NOTHING;
    RETURN v_org;
END $$;
