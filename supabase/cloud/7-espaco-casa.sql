-- =============================================================================
-- APP FINANÇAS, parte 7-espaco-casa: Espaço da casa e retirada da loja para a casa
-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.
-- Rode as partes na ordem: 1, 2a, 2b, 2c, 2d, 3, 4, 5, 6, 7, 8 e 9, uma vez cada, num projeto NOVO e vazio. Projeto que já tem algumas partes: rode só as que faltam, na ordem.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 20261214000001_financas_casa.sql
-- ---------------------------------------------------------------------------
-- Espaço da casa: um segundo espaço (organização) para gastos pessoais das mesmas pessoas da loja.
-- Os gastos de casa NÃO são despesa da loja. O dinheiro passa da loja para a casa por uma
-- "Retirada dos sócios" (saída na loja) e um "Dinheiro da loja" (entrada na casa).

CREATE TABLE IF NOT EXISTS public.financas_spaces (
    organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
    kind            text NOT NULL CHECK (kind IN ('loja', 'casa')),
    created_at      timestamptz NOT NULL DEFAULT now()
);

-- lojas que já existiam: tudo que tem contas do módulo e é de equipe
INSERT INTO public.financas_spaces (organization_id, kind)
SELECT o.id, 'loja' FROM public.organizations o
 WHERE o.type = 'team' AND EXISTS (SELECT 1 FROM public.financas_accounts a WHERE a.organization_id = o.id)
ON CONFLICT DO NOTHING;

ALTER TABLE public.financas_spaces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financas_spaces FROM anon, authenticated;
GRANT SELECT ON public.financas_spaces TO authenticated;
DROP POLICY IF EXISTS financas_spaces_select ON public.financas_spaces;
CREATE POLICY financas_spaces_select ON public.financas_spaces FOR SELECT TO authenticated
    USING (public.is_member_of(organization_id));

-- Cria o espaço da casa: organização de equipe, módulo ligado, conta e categorias de casa.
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

    -- categorias de casa no lugar das de loja (sem lançamentos ainda, pode remover)
    DELETE FROM public.financas_categories
     WHERE organization_id = v_org AND name IN ('Vendas', 'Compra de mercadoria');
    INSERT INTO public.financas_categories (organization_id, created_by, name, direction, nature)
    VALUES (v_org, public.auth_uid(), 'Dinheiro da loja', 'entrada', 'variavel'),
           (v_org, public.auth_uid(), 'Mercado', 'saida', 'variavel'),
           (v_org, public.auth_uid(), 'Almoço fora', 'saida', 'variavel')
    ON CONFLICT DO NOTHING;
    RETURN v_org;
END $$;
REVOKE ALL ON FUNCTION public.financas_create_home_space(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_create_home_space(text) TO authenticated;

-- Tira dinheiro da loja e coloca na casa: dois lançamentos, um em cada espaço, no mesmo dia.
CREATE OR REPLACE FUNCTION public.financas_transfer_to_home(
    _store_id     uuid,
    _home_id      uuid,
    _amount_cents bigint,
    _on           date,
    _store_account uuid,
    _home_account  uuid,
    _note         text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_out_cat uuid;
    v_in_cat  uuid;
    v_day     date := COALESCE(_on, public.financas_today());
BEGIN
    IF _store_id = _home_id THEN RAISE EXCEPTION 'escolha dois espaços diferentes'; END IF;
    IF _amount_cents IS NULL OR _amount_cents <= 0 THEN RAISE EXCEPTION 'valor inválido'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.financas_spaces WHERE organization_id = _home_id AND kind = 'casa') THEN
        RAISE EXCEPTION 'destino não é o espaço da casa';
    END IF;
    IF NOT public.has_permission(_store_id, 'financas.transaction.create')
       OR NOT public.has_permission(_home_id, 'financas.transaction.create') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.financas_categories (organization_id, created_by, name, direction, nature)
    VALUES (_store_id, public.auth_uid(), 'Retirada dos sócios', 'saida', 'variavel')
    ON CONFLICT DO NOTHING;
    SELECT id INTO v_out_cat FROM public.financas_categories
     WHERE organization_id = _store_id AND name = 'Retirada dos sócios' AND direction = 'saida';

    INSERT INTO public.financas_categories (organization_id, created_by, name, direction, nature)
    VALUES (_home_id, public.auth_uid(), 'Dinheiro da loja', 'entrada', 'variavel')
    ON CONFLICT DO NOTHING;
    SELECT id INTO v_in_cat FROM public.financas_categories
     WHERE organization_id = _home_id AND name = 'Dinheiro da loja' AND direction = 'entrada';

    INSERT INTO public.financas_transactions
        (organization_id, created_by, account_id, category_id, direction, amount_cents, occurred_on, description, nature, source)
    VALUES (_store_id, public.auth_uid(), _store_account, v_out_cat, 'saida', _amount_cents, v_day,
            COALESCE(NULLIF(btrim(_note), ''), 'Retirada para a casa'), 'variavel', 'manual');
    INSERT INTO public.financas_transactions
        (organization_id, created_by, account_id, category_id, direction, amount_cents, occurred_on, description, nature, source)
    VALUES (_home_id, public.auth_uid(), _home_account, v_in_cat, 'entrada', _amount_cents, v_day,
            COALESCE(NULLIF(btrim(_note), ''), 'Dinheiro da loja'), 'variavel', 'manual');
END $$;
REVOKE ALL ON FUNCTION public.financas_transfer_to_home(uuid, uuid, bigint, date, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_transfer_to_home(uuid, uuid, bigint, date, uuid, uuid, text) TO authenticated;
