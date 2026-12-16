-- =============================================================================
-- APP FINANÇAS, parte 2a-financas-modulo: Módulo de finanças: contas, lançamentos, estoque e vendas
-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.
-- Rode as partes na ordem: 1, 2a, 2b, 2c, 2d, 3, 4, 5, 6, 7, 8 e 9, uma vez cada, num projeto NOVO e vazio. Projeto que já tem algumas partes: rode só as que faltam, na ordem.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 20261201000001_financas_module.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- MÓDULO financas — 20261201000001 (padrão do módulo tasks, ver docs/CREATE_NEW_MODULE.md)
-- =============================================================================
-- Contas, categorias, lançamentos, estoque e vendas por organização.
-- Toda leitura e escrita passa por has_permission(), que já exige: membro ativo,
-- módulo liberado pelo produto e pelo plano E ativado na organização, e a
-- permissão do papel (ou allow individual).
--
-- Regras de dados:
--   * dinheiro em centavos inteiros (bigint), nunca em ponto flutuante;
--   * datas de negócio (occurred_on, sold_on, acquired_on) são `date` e quem
--     chama informa o dia. Na falta dele, as RPCs usam o dia de America/Sao_Paulo,
--     nunca o fuso do servidor;
--   * chaves estrangeiras compostas (id, organization_id) impedem ligar um
--     lançamento a uma conta, categoria ou item de OUTRA organização;
--   * operações que mexem em várias tabelas (venda, desfazer venda, compra de
--     estoque) são RPCs que conferem has_permission antes de gravar.
--
-- Este arquivo NÃO registra produto nem plano: ver docs/INTEGRACAO.md
-- (product_modules e plan_modules) e supabase/seed.sql (só para teste local).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Catálogo de permissões (chave: modulo.recurso.acao)
-- -----------------------------------------------------------------------------
INSERT INTO public.permissions (key, module, description) VALUES
    ('financas.account.read',       'financas', 'Ver contas'),
    ('financas.account.create',     'financas', 'Criar contas'),
    ('financas.account.update',     'financas', 'Editar contas'),
    ('financas.account.delete',     'financas', 'Excluir contas'),
    ('financas.category.read',      'financas', 'Ver categorias'),
    ('financas.category.create',    'financas', 'Criar categorias'),
    ('financas.category.update',    'financas', 'Editar categorias'),
    ('financas.category.delete',    'financas', 'Excluir categorias'),
    ('financas.transaction.read',   'financas', 'Ver lançamentos'),
    ('financas.transaction.create', 'financas', 'Criar lançamentos'),
    ('financas.transaction.update', 'financas', 'Editar lançamentos'),
    ('financas.transaction.delete', 'financas', 'Excluir lançamentos'),
    ('financas.stock.read',         'financas', 'Ver estoque'),
    ('financas.stock.create',       'financas', 'Cadastrar itens no estoque'),
    ('financas.stock.update',       'financas', 'Editar itens do estoque'),
    ('financas.stock.delete',       'financas', 'Excluir itens do estoque'),
    ('financas.sale.read',          'financas', 'Ver vendas'),
    ('financas.sale.create',        'financas', 'Registrar vendas'),
    ('financas.sale.update',        'financas', 'Editar vendas'),
    ('financas.sale.delete',        'financas', 'Desfazer vendas')
ON CONFLICT (key) DO NOTHING;

-- Proprietário e administrador: tudo. Membro: lê, cria e edita (não exclui).
-- Leitor: só lê.
INSERT INTO public.role_permissions (role_id, permission_key)
SELECT r.id, p.key
  FROM public.roles r
  JOIN public.permissions p ON p.module = 'financas'
 WHERE r.is_system AND r.key IN ('owner', 'admin')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_key)
SELECT r.id, p.key
  FROM public.roles r
  JOIN public.permissions p ON p.module = 'financas'
 WHERE r.is_system AND r.key = 'member'
   AND split_part(p.key, '.', 3) IN ('read', 'create', 'update')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_key)
SELECT r.id, p.key
  FROM public.roles r
  JOIN public.permissions p ON p.module = 'financas'
 WHERE r.is_system AND r.key = 'viewer'
   AND split_part(p.key, '.', 3) = 'read'
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- Tabelas
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.financas_accounts (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    created_by            uuid NOT NULL DEFAULT public.auth_uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    name                  text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    bank                  text CHECK (bank IS NULL OR char_length(bank) <= 80),
    kind                  text NOT NULL DEFAULT 'corrente'
                          CHECK (kind IN ('corrente', 'poupanca', 'carteira', 'cartao', 'investimento')),
    initial_balance_cents bigint NOT NULL DEFAULT 0
                          CHECK (initial_balance_cents BETWEEN -100000000000 AND 100000000000),
    is_default            boolean NOT NULL DEFAULT false,
    active                boolean NOT NULL DEFAULT true,
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, organization_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS financas_accounts_one_default
    ON public.financas_accounts (organization_id) WHERE is_default;

CREATE TABLE IF NOT EXISTS public.financas_categories (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    created_by      uuid NOT NULL DEFAULT public.auth_uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    name            text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    direction       text NOT NULL CHECK (direction IN ('entrada', 'saida')),
    nature          text NOT NULL DEFAULT 'variavel' CHECK (nature IN ('fixo', 'variavel')),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, name, direction),
    UNIQUE (id, organization_id)
);

CREATE TABLE IF NOT EXISTS public.financas_stock_items (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    created_by          uuid NOT NULL DEFAULT public.auth_uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    name                text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
    identifier          text CHECK (identifier IS NULL OR char_length(identifier) <= 60),
    details             text CHECK (details IS NULL OR char_length(details) <= 2000),
    cost_cents          bigint NOT NULL DEFAULT 0 CHECK (cost_cents BETWEEN 0 AND 100000000000),
    asking_price_cents  bigint CHECK (asking_price_cents IS NULL OR asking_price_cents BETWEEN 0 AND 100000000000),
    status              text NOT NULL DEFAULT 'em_estoque' CHECK (status IN ('em_estoque', 'vendido')),
    acquired_on         date NOT NULL,
    acquired_from       text CHECK (acquired_from IS NULL OR char_length(acquired_from) <= 120),
    sold_on             date,
    sale_id             uuid,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, organization_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS financas_stock_identifier_uniq
    ON public.financas_stock_items (organization_id, identifier) WHERE identifier IS NOT NULL;
CREATE INDEX IF NOT EXISTS financas_stock_status_idx
    ON public.financas_stock_items (organization_id, status, acquired_on);

CREATE TABLE IF NOT EXISTS public.financas_sales (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    created_by       uuid NOT NULL DEFAULT public.auth_uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    sold_on          date NOT NULL,
    customer         text CHECK (customer IS NULL OR char_length(customer) <= 120),
    total_cents      bigint NOT NULL CHECK (total_cents BETWEEN 0 AND 100000000000),
    account_id       uuid NOT NULL,
    payment_method   text CHECK (payment_method IS NULL
                                 OR payment_method IN ('pix', 'dinheiro', 'debito', 'credito', 'outro')),
    created_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, organization_id),
    FOREIGN KEY (account_id, organization_id) REFERENCES public.financas_accounts (id, organization_id)
);
CREATE INDEX IF NOT EXISTS financas_sales_org_date_idx ON public.financas_sales (organization_id, sold_on DESC);

CREATE TABLE IF NOT EXISTS public.financas_sale_items (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    sale_id             uuid NOT NULL,
    stock_item_id       uuid NOT NULL,
    sale_price_cents    bigint NOT NULL CHECK (sale_price_cents BETWEEN 0 AND 100000000000),
    cost_snapshot_cents bigint NOT NULL CHECK (cost_snapshot_cents BETWEEN 0 AND 100000000000),
    FOREIGN KEY (sale_id, organization_id) REFERENCES public.financas_sales (id, organization_id) ON DELETE CASCADE,
    FOREIGN KEY (stock_item_id, organization_id) REFERENCES public.financas_stock_items (id, organization_id)
);

ALTER TABLE public.financas_stock_items
    DROP CONSTRAINT IF EXISTS financas_stock_sale_fk;
ALTER TABLE public.financas_stock_items
    ADD CONSTRAINT financas_stock_sale_fk
    FOREIGN KEY (sale_id, organization_id) REFERENCES public.financas_sales (id, organization_id)
    DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE IF NOT EXISTS public.financas_transactions (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    created_by       uuid NOT NULL DEFAULT public.auth_uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    account_id       uuid NOT NULL,
    category_id      uuid,
    direction        text NOT NULL CHECK (direction IN ('entrada', 'saida')),
    amount_cents     bigint NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 100000000000),
    occurred_on      date NOT NULL,
    description      text CHECK (description IS NULL OR char_length(description) <= 200),
    nature           text NOT NULL DEFAULT 'variavel' CHECK (nature IN ('fixo', 'variavel')),
    payment_method   text CHECK (payment_method IS NULL
                                 OR payment_method IN ('pix', 'dinheiro', 'debito', 'credito', 'outro')),
    source           text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'venda', 'estoque', 'importacao')),
    external_id      text,
    sale_id          uuid,
    stock_item_id    uuid,
    reconciled       boolean NOT NULL DEFAULT false,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (account_id, organization_id) REFERENCES public.financas_accounts (id, organization_id),
    FOREIGN KEY (category_id, organization_id) REFERENCES public.financas_categories (id, organization_id),
    FOREIGN KEY (sale_id, organization_id) REFERENCES public.financas_sales (id, organization_id) ON DELETE SET NULL (sale_id),
    FOREIGN KEY (stock_item_id, organization_id) REFERENCES public.financas_stock_items (id, organization_id) ON DELETE SET NULL (stock_item_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS financas_tx_external_uniq
    ON public.financas_transactions (account_id, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS financas_tx_org_date_idx
    ON public.financas_transactions (organization_id, occurred_on DESC);

-- updated_at automático
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['financas_accounts', 'financas_categories', 'financas_stock_items', 'financas_transactions']
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_set_updated_at', t);
        EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()',
                       t || '_set_updated_at', t);
    END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- RLS e grants. Só as colunas editáveis podem ser alteradas.
-- Vendas e itens de venda são gravados somente pelas RPCs.
-- -----------------------------------------------------------------------------
ALTER TABLE public.financas_accounts     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financas_categories   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financas_stock_items  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financas_sales        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financas_sale_items   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financas_transactions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.financas_accounts, public.financas_categories, public.financas_stock_items,
              public.financas_sales, public.financas_sale_items, public.financas_transactions
    FROM anon, authenticated;

GRANT SELECT, INSERT, DELETE ON public.financas_accounts, public.financas_categories,
                                public.financas_transactions TO authenticated;
GRANT SELECT, DELETE ON public.financas_stock_items TO authenticated;
GRANT SELECT ON public.financas_sales, public.financas_sale_items TO authenticated;

GRANT UPDATE (name, bank, kind, initial_balance_cents, active) ON public.financas_accounts TO authenticated;
GRANT UPDATE (name, direction, nature) ON public.financas_categories TO authenticated;
GRANT UPDATE (name, identifier, details, cost_cents, asking_price_cents, acquired_from)
    ON public.financas_stock_items TO authenticated;
GRANT UPDATE (account_id, category_id, direction, amount_cents, occurred_on, description, nature,
              payment_method, reconciled)
    ON public.financas_transactions TO authenticated;

-- contas
DROP POLICY IF EXISTS financas_accounts_select ON public.financas_accounts;
CREATE POLICY financas_accounts_select ON public.financas_accounts FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'financas.account.read'));
DROP POLICY IF EXISTS financas_accounts_insert ON public.financas_accounts;
CREATE POLICY financas_accounts_insert ON public.financas_accounts FOR INSERT TO authenticated
    WITH CHECK (public.has_permission(organization_id, 'financas.account.create')
                AND created_by = public.auth_uid() AND is_default = false);
DROP POLICY IF EXISTS financas_accounts_update ON public.financas_accounts;
CREATE POLICY financas_accounts_update ON public.financas_accounts FOR UPDATE TO authenticated
    USING (public.has_permission(organization_id, 'financas.account.update'))
    WITH CHECK (public.has_permission(organization_id, 'financas.account.update'));
DROP POLICY IF EXISTS financas_accounts_delete ON public.financas_accounts;
CREATE POLICY financas_accounts_delete ON public.financas_accounts FOR DELETE TO authenticated
    USING (public.has_permission(organization_id, 'financas.account.delete') AND is_default = false);

-- categorias
DROP POLICY IF EXISTS financas_categories_select ON public.financas_categories;
CREATE POLICY financas_categories_select ON public.financas_categories FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'financas.category.read'));
DROP POLICY IF EXISTS financas_categories_insert ON public.financas_categories;
CREATE POLICY financas_categories_insert ON public.financas_categories FOR INSERT TO authenticated
    WITH CHECK (public.has_permission(organization_id, 'financas.category.create')
                AND created_by = public.auth_uid());
DROP POLICY IF EXISTS financas_categories_update ON public.financas_categories;
CREATE POLICY financas_categories_update ON public.financas_categories FOR UPDATE TO authenticated
    USING (public.has_permission(organization_id, 'financas.category.update'))
    WITH CHECK (public.has_permission(organization_id, 'financas.category.update'));
DROP POLICY IF EXISTS financas_categories_delete ON public.financas_categories;
CREATE POLICY financas_categories_delete ON public.financas_categories FOR DELETE TO authenticated
    USING (public.has_permission(organization_id, 'financas.category.delete'));

-- lançamentos: os que nasceram de venda ou compra de estoque só mudam pelas RPCs
DROP POLICY IF EXISTS financas_transactions_select ON public.financas_transactions;
CREATE POLICY financas_transactions_select ON public.financas_transactions FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'financas.transaction.read'));
DROP POLICY IF EXISTS financas_transactions_insert ON public.financas_transactions;
CREATE POLICY financas_transactions_insert ON public.financas_transactions FOR INSERT TO authenticated
    WITH CHECK (public.has_permission(organization_id, 'financas.transaction.create')
                AND created_by = public.auth_uid()
                AND source = 'manual' AND sale_id IS NULL AND stock_item_id IS NULL);
DROP POLICY IF EXISTS financas_transactions_update ON public.financas_transactions;
CREATE POLICY financas_transactions_update ON public.financas_transactions FOR UPDATE TO authenticated
    USING (public.has_permission(organization_id, 'financas.transaction.update')
           AND sale_id IS NULL AND stock_item_id IS NULL)
    WITH CHECK (public.has_permission(organization_id, 'financas.transaction.update'));
DROP POLICY IF EXISTS financas_transactions_delete ON public.financas_transactions;
CREATE POLICY financas_transactions_delete ON public.financas_transactions FOR DELETE TO authenticated
    USING (public.has_permission(organization_id, 'financas.transaction.delete')
           AND sale_id IS NULL AND stock_item_id IS NULL);

-- estoque: criação só pela RPC financas_add_stock; item vendido não se edita nem se apaga
DROP POLICY IF EXISTS financas_stock_select ON public.financas_stock_items;
CREATE POLICY financas_stock_select ON public.financas_stock_items FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'financas.stock.read'));
DROP POLICY IF EXISTS financas_stock_update ON public.financas_stock_items;
CREATE POLICY financas_stock_update ON public.financas_stock_items FOR UPDATE TO authenticated
    USING (public.has_permission(organization_id, 'financas.stock.update') AND status = 'em_estoque')
    WITH CHECK (public.has_permission(organization_id, 'financas.stock.update'));
DROP POLICY IF EXISTS financas_stock_delete ON public.financas_stock_items;
CREATE POLICY financas_stock_delete ON public.financas_stock_items FOR DELETE TO authenticated
    USING (public.has_permission(organization_id, 'financas.stock.delete') AND status = 'em_estoque');

-- vendas e itens: só leitura direta
DROP POLICY IF EXISTS financas_sales_select ON public.financas_sales;
CREATE POLICY financas_sales_select ON public.financas_sales FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'financas.sale.read'));
DROP POLICY IF EXISTS financas_sale_items_select ON public.financas_sale_items;
CREATE POLICY financas_sale_items_select ON public.financas_sale_items FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'financas.sale.read'));

-- -----------------------------------------------------------------------------
-- RPCs (SECURITY DEFINER com has_permission explícito, como as RPCs do core)
-- -----------------------------------------------------------------------------

-- Dia de hoje no fuso do negócio (nunca o fuso do servidor).
CREATE OR REPLACE FUNCTION public.financas_today()
RETURNS date
LANGUAGE sql
STABLE
SET search_path = ''
AS $$ SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date; $$;

-- Cria conta principal e categorias padrão. Idempotente: não faz nada se já houver conta.
CREATE OR REPLACE FUNCTION public.financas_seed_organization(_organization_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.account.create')
       OR NOT public.has_permission(_organization_id, 'financas.category.create') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;

    IF EXISTS (SELECT 1 FROM public.financas_accounts WHERE organization_id = _organization_id) THEN
        RETURN;
    END IF;

    INSERT INTO public.financas_accounts (organization_id, name, kind, is_default)
    VALUES (_organization_id, 'Conta principal', 'corrente', true);

    INSERT INTO public.financas_categories (organization_id, name, direction, nature) VALUES
        (_organization_id, 'Vendas',               'entrada', 'variavel'),
        (_organization_id, 'Salário',              'entrada', 'fixo'),
        (_organization_id, 'Outras receitas',      'entrada', 'variavel'),
        (_organization_id, 'Compra de mercadoria', 'saida',   'variavel'),
        (_organization_id, 'Aluguel',              'saida',   'fixo'),
        (_organization_id, 'Energia',              'saida',   'fixo'),
        (_organization_id, 'Água',                 'saida',   'fixo'),
        (_organization_id, 'Internet e telefone',  'saida',   'fixo'),
        (_organization_id, 'Impostos e taxas',     'saida',   'fixo'),
        (_organization_id, 'Assinaturas',          'saida',   'fixo'),
        (_organization_id, 'Alimentação',          'saida',   'variavel'),
        (_organization_id, 'Transporte',           'saida',   'variavel'),
        (_organization_id, 'Saúde',                'saida',   'variavel'),
        (_organization_id, 'Lazer',                'saida',   'variavel'),
        (_organization_id, 'Educação',             'saida',   'variavel'),
        (_organization_id, 'Outros',               'saida',   'variavel')
    ON CONFLICT DO NOTHING;
END $$;

-- Entrada de item no estoque. Com _pay = true, gera a saída financeira da compra.
CREATE OR REPLACE FUNCTION public.financas_add_stock(
    _organization_id uuid,
    _name            text,
    _cost_cents      bigint DEFAULT 0,
    _identifier      text DEFAULT NULL,
    _asking_cents    bigint DEFAULT NULL,
    _acquired_on     date DEFAULT NULL,
    _acquired_from   text DEFAULT NULL,
    _pay             boolean DEFAULT false,
    _account_id      uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_day  date := COALESCE(_acquired_on, public.financas_today());
    v_item uuid;
    v_acc  uuid;
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.stock.create') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    IF COALESCE(_pay, false) AND NOT public.has_permission(_organization_id, 'financas.transaction.create') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.financas_stock_items
        (organization_id, name, identifier, cost_cents, asking_price_cents, acquired_on, acquired_from)
    VALUES (_organization_id, _name, NULLIF(btrim(_identifier), ''), COALESCE(_cost_cents, 0),
            _asking_cents, v_day, NULLIF(btrim(_acquired_from), ''))
    RETURNING id INTO v_item;

    IF COALESCE(_pay, false) AND COALESCE(_cost_cents, 0) > 0 THEN
        v_acc := COALESCE(_account_id,
                          (SELECT a.id FROM public.financas_accounts a
                            WHERE a.organization_id = _organization_id AND a.active
                            ORDER BY a.is_default DESC, a.created_at LIMIT 1));
        IF v_acc IS NULL THEN RAISE EXCEPTION 'organização sem conta'; END IF;

        INSERT INTO public.financas_transactions
            (organization_id, account_id, category_id, direction, amount_cents, occurred_on,
             description, nature, source, stock_item_id)
        VALUES (_organization_id, v_acc,
                (SELECT c.id FROM public.financas_categories c
                  WHERE c.organization_id = _organization_id AND c.direction = 'saida'
                    AND c.name = 'Compra de mercadoria'),
                'saida', _cost_cents, v_day, 'Compra: ' || _name, 'variavel', 'estoque', v_item);
    END IF;
    RETURN v_item;
END $$;

-- Venda de um item em estoque: baixa no estoque, lucro congelado e entrada na conta.
CREATE OR REPLACE FUNCTION public.financas_register_sale(
    _organization_id uuid,
    _stock_item_id   uuid,
    _price_cents     bigint,
    _sold_on         date DEFAULT NULL,
    _customer        text DEFAULT NULL,
    _account_id      uuid DEFAULT NULL,
    _payment_method  text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_item public.financas_stock_items%ROWTYPE;
    v_day  date := COALESCE(_sold_on, public.financas_today());
    v_acc  uuid;
    v_sale uuid;
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.sale.create') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    IF _price_cents IS NULL OR _price_cents < 0 THEN
        RAISE EXCEPTION 'valor inválido';
    END IF;

    SELECT * INTO v_item FROM public.financas_stock_items
     WHERE id = _stock_item_id AND organization_id = _organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'item não encontrado'; END IF;
    IF v_item.status <> 'em_estoque' THEN RAISE EXCEPTION 'item já vendido'; END IF;

    v_acc := COALESCE(_account_id,
                      (SELECT a.id FROM public.financas_accounts a
                        WHERE a.organization_id = _organization_id AND a.active
                        ORDER BY a.is_default DESC, a.created_at LIMIT 1));
    IF v_acc IS NULL THEN RAISE EXCEPTION 'organização sem conta'; END IF;

    INSERT INTO public.financas_sales (organization_id, sold_on, customer, total_cents, account_id, payment_method)
    VALUES (_organization_id, v_day, NULLIF(btrim(_customer), ''), _price_cents, v_acc, _payment_method)
    RETURNING id INTO v_sale;

    INSERT INTO public.financas_sale_items
        (organization_id, sale_id, stock_item_id, sale_price_cents, cost_snapshot_cents)
    VALUES (_organization_id, v_sale, v_item.id, _price_cents, v_item.cost_cents);

    UPDATE public.financas_stock_items
       SET status = 'vendido', sold_on = v_day, sale_id = v_sale
     WHERE id = v_item.id;

    IF _price_cents > 0 THEN
        INSERT INTO public.financas_transactions
            (organization_id, account_id, category_id, direction, amount_cents, occurred_on,
             description, nature, payment_method, source, sale_id, stock_item_id)
        VALUES (_organization_id, v_acc,
                (SELECT c.id FROM public.financas_categories c
                  WHERE c.organization_id = _organization_id AND c.direction = 'entrada' AND c.name = 'Vendas'),
                'entrada', _price_cents, v_day, 'Venda: ' || v_item.name, 'variavel',
                _payment_method, 'venda', v_sale, v_item.id);
    END IF;
    RETURN v_sale;
END $$;

-- Desfaz uma venda: apaga o lançamento, a venda e devolve o item ao estoque.
CREATE OR REPLACE FUNCTION public.financas_undo_sale(_organization_id uuid, _sale_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.sale.delete') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    PERFORM 1 FROM public.financas_sales WHERE id = _sale_id AND organization_id = _organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'venda não encontrada'; END IF;

    DELETE FROM public.financas_transactions WHERE sale_id = _sale_id AND organization_id = _organization_id;
    UPDATE public.financas_stock_items
       SET status = 'em_estoque', sold_on = NULL, sale_id = NULL
     WHERE sale_id = _sale_id AND organization_id = _organization_id;
    DELETE FROM public.financas_sales WHERE id = _sale_id AND organization_id = _organization_id;
END $$;

REVOKE ALL ON FUNCTION public.financas_seed_organization(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.financas_add_stock(uuid, text, bigint, text, bigint, date, text, boolean, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.financas_register_sale(uuid, uuid, bigint, date, text, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.financas_undo_sale(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_seed_organization(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financas_add_stock(uuid, text, bigint, text, bigint, date, text, boolean, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financas_register_sale(uuid, uuid, bigint, date, text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financas_undo_sale(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financas_today() TO authenticated;

-- -----------------------------------------------------------------------------
-- Views de relatório (security_invoker: respeitam a RLS de quem consulta)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.financas_v_account_balances WITH (security_invoker = true) AS
SELECT a.organization_id, a.id AS account_id, a.name, a.bank, a.kind, a.active,
       a.initial_balance_cents
       + COALESCE(SUM(CASE WHEN t.direction = 'entrada' THEN t.amount_cents ELSE -t.amount_cents END), 0)::bigint
         AS balance_cents
  FROM public.financas_accounts a
  LEFT JOIN public.financas_transactions t ON t.account_id = a.id
 GROUP BY a.id;

CREATE OR REPLACE VIEW public.financas_v_monthly_summary WITH (security_invoker = true) AS
SELECT organization_id,
       date_trunc('month', occurred_on)::date AS month,
       COALESCE(SUM(amount_cents) FILTER (WHERE direction = 'entrada'), 0)::bigint AS income_cents,
       COALESCE(SUM(amount_cents) FILTER (WHERE direction = 'saida'), 0)::bigint   AS expense_cents
  FROM public.financas_transactions
 GROUP BY organization_id, date_trunc('month', occurred_on);

CREATE OR REPLACE VIEW public.financas_v_expense_by_category WITH (security_invoker = true) AS
SELECT t.organization_id,
       date_trunc('month', t.occurred_on)::date AS month,
       COALESCE(c.name, 'Sem categoria') AS category,
       SUM(t.amount_cents)::bigint AS total_cents
  FROM public.financas_transactions t
  LEFT JOIN public.financas_categories c ON c.id = t.category_id
 WHERE t.direction = 'saida'
 GROUP BY t.organization_id, date_trunc('month', t.occurred_on), c.name;

CREATE OR REPLACE VIEW public.financas_v_sales_profit WITH (security_invoker = true) AS
SELECT s.organization_id, s.id AS sale_id, s.sold_on, s.customer, s.payment_method,
       si.stock_item_id, i.name AS item_name,
       si.sale_price_cents, si.cost_snapshot_cents,
       (si.sale_price_cents - si.cost_snapshot_cents)::bigint AS profit_cents
  FROM public.financas_sales s
  JOIN public.financas_sale_items si ON si.sale_id = s.id
  JOIN public.financas_stock_items i ON i.id = si.stock_item_id;

GRANT SELECT ON public.financas_v_account_balances, public.financas_v_monthly_summary,
                public.financas_v_expense_by_category, public.financas_v_sales_profit
    TO authenticated;
