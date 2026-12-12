-- =============================================================================
-- APP FINANÇAS, parte 2-financas: Módulo de finanças: contas, lançamentos, estoque, vendas, taxas, trocas e Telegram
-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.
-- Rode as partes em ordem (1, 2 e 3), uma vez cada, num projeto NOVO e vazio.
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

-- ---------------------------------------------------------------------------
-- 20261202000001_financas_trades_fees.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- MÓDULO financas — 20261202000001: taxas de maquininha e trocas de aparelho
-- =============================================================================
-- Acrescenta ao módulo (migração 20261201000001):
--   * financas_fee_rules: taxa (em pontos-base, 1% = 100) por forma de pagamento
--     e número de parcelas. Na venda no cartão a taxa vira uma saída separada
--     ("Taxas de maquininha") e entra no cálculo do lucro.
--   * financas_trades: troca = um item nosso sai, um item do cliente entra, e a
--     diferença (valor do item que saiu menos o valor do que entrou) é paga por
--     um dos lados. A diferença sempre é calculada aqui, nunca recebida pronta.
--   * 4 permissões financas.fee.* (as trocas usam financas.sale.*).
-- Dinheiro em centavos inteiros; percentuais em pontos-base inteiros.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Permissões novas (taxas)
-- -----------------------------------------------------------------------------
INSERT INTO public.permissions (key, module, description) VALUES
    ('financas.fee.read',   'financas', 'Ver taxas da maquininha'),
    ('financas.fee.create', 'financas', 'Cadastrar taxas da maquininha'),
    ('financas.fee.update', 'financas', 'Editar taxas da maquininha'),
    ('financas.fee.delete', 'financas', 'Excluir taxas da maquininha')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_key)
SELECT r.id, p.key
  FROM public.roles r
  JOIN public.permissions p ON p.key LIKE 'financas.fee.%'
 WHERE r.is_system AND r.key IN ('owner', 'admin')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_key)
SELECT r.id, p.key
  FROM public.roles r
  JOIN public.permissions p ON p.key LIKE 'financas.fee.%'
 WHERE r.is_system AND r.key = 'member' AND split_part(p.key, '.', 3) IN ('read', 'create', 'update')
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_key)
SELECT r.id, p.key
  FROM public.roles r
  JOIN public.permissions p ON p.key LIKE 'financas.fee.%'
 WHERE r.is_system AND r.key = 'viewer' AND split_part(p.key, '.', 3) = 'read'
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- Ajustes nas tabelas existentes
-- -----------------------------------------------------------------------------
ALTER TABLE public.financas_stock_items DROP CONSTRAINT IF EXISTS financas_stock_items_status_check;
ALTER TABLE public.financas_stock_items
    ADD CONSTRAINT financas_stock_items_status_check CHECK (status IN ('em_estoque', 'vendido', 'trocado'));
ALTER TABLE public.financas_stock_items
    ADD COLUMN IF NOT EXISTS acquired_via text NOT NULL DEFAULT 'compra' CHECK (acquired_via IN ('compra', 'troca')),
    ADD COLUMN IF NOT EXISTS trade_id uuid;

ALTER TABLE public.financas_sales
    ADD COLUMN IF NOT EXISTS installments integer NOT NULL DEFAULT 1 CHECK (installments BETWEEN 1 AND 24),
    ADD COLUMN IF NOT EXISTS fee_cents bigint NOT NULL DEFAULT 0 CHECK (fee_cents BETWEEN 0 AND 100000000000);

ALTER TABLE public.financas_transactions DROP CONSTRAINT IF EXISTS financas_transactions_source_check;
ALTER TABLE public.financas_transactions
    ADD CONSTRAINT financas_transactions_source_check CHECK (source IN ('manual', 'venda', 'estoque', 'troca', 'importacao'));
ALTER TABLE public.financas_transactions ADD COLUMN IF NOT EXISTS trade_id uuid;

-- -----------------------------------------------------------------------------
-- Taxas da maquininha
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.financas_fee_rules (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    created_by      uuid NOT NULL DEFAULT public.auth_uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    method          text NOT NULL CHECK (method IN ('debito', 'credito')),
    installments    integer NOT NULL DEFAULT 1 CHECK (installments BETWEEN 1 AND 24),
    rate_bp         integer NOT NULL CHECK (rate_bp BETWEEN 0 AND 10000),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organization_id, method, installments),
    CHECK (method <> 'debito' OR installments = 1)
);
DROP TRIGGER IF EXISTS financas_fee_rules_set_updated_at ON public.financas_fee_rules;
CREATE TRIGGER financas_fee_rules_set_updated_at
    BEFORE UPDATE ON public.financas_fee_rules
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.financas_fee_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financas_fee_rules FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.financas_fee_rules TO authenticated;
GRANT UPDATE (rate_bp) ON public.financas_fee_rules TO authenticated;

DROP POLICY IF EXISTS financas_fee_rules_select ON public.financas_fee_rules;
CREATE POLICY financas_fee_rules_select ON public.financas_fee_rules FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'financas.fee.read'));
DROP POLICY IF EXISTS financas_fee_rules_insert ON public.financas_fee_rules;
CREATE POLICY financas_fee_rules_insert ON public.financas_fee_rules FOR INSERT TO authenticated
    WITH CHECK (public.has_permission(organization_id, 'financas.fee.create') AND created_by = public.auth_uid());
DROP POLICY IF EXISTS financas_fee_rules_update ON public.financas_fee_rules;
CREATE POLICY financas_fee_rules_update ON public.financas_fee_rules FOR UPDATE TO authenticated
    USING (public.has_permission(organization_id, 'financas.fee.update'))
    WITH CHECK (public.has_permission(organization_id, 'financas.fee.update'));
DROP POLICY IF EXISTS financas_fee_rules_delete ON public.financas_fee_rules;
CREATE POLICY financas_fee_rules_delete ON public.financas_fee_rules FOR DELETE TO authenticated
    USING (public.has_permission(organization_id, 'financas.fee.delete'));

-- -----------------------------------------------------------------------------
-- Trocas
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.financas_trades (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    created_by       uuid NOT NULL DEFAULT public.auth_uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    traded_on        date NOT NULL,
    customer         text CHECK (customer IS NULL OR char_length(customer) <= 120),
    item_out_id      uuid NOT NULL,
    item_in_id       uuid NOT NULL,
    out_value_cents  bigint NOT NULL CHECK (out_value_cents BETWEEN 0 AND 100000000000),
    in_value_cents   bigint NOT NULL CHECK (in_value_cents BETWEEN 0 AND 100000000000),
    -- positivo: o cliente pagou a diferença (entrada); negativo: nós pagamos (saída)
    cash_diff_cents  bigint NOT NULL CHECK (cash_diff_cents BETWEEN -100000000000 AND 100000000000),
    account_id       uuid NOT NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, organization_id),
    CHECK (cash_diff_cents = out_value_cents - in_value_cents),
    FOREIGN KEY (item_out_id, organization_id) REFERENCES public.financas_stock_items (id, organization_id),
    FOREIGN KEY (item_in_id, organization_id) REFERENCES public.financas_stock_items (id, organization_id),
    FOREIGN KEY (account_id, organization_id) REFERENCES public.financas_accounts (id, organization_id)
);
CREATE INDEX IF NOT EXISTS financas_trades_org_date_idx ON public.financas_trades (organization_id, traded_on DESC);

ALTER TABLE public.financas_stock_items DROP CONSTRAINT IF EXISTS financas_stock_trade_fk;
ALTER TABLE public.financas_stock_items
    ADD CONSTRAINT financas_stock_trade_fk FOREIGN KEY (trade_id, organization_id)
    REFERENCES public.financas_trades (id, organization_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE public.financas_transactions DROP CONSTRAINT IF EXISTS financas_tx_trade_fk;
ALTER TABLE public.financas_transactions
    ADD CONSTRAINT financas_tx_trade_fk FOREIGN KEY (trade_id, organization_id)
    REFERENCES public.financas_trades (id, organization_id) ON DELETE SET NULL (trade_id);

ALTER TABLE public.financas_trades ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financas_trades FROM anon, authenticated;
GRANT SELECT ON public.financas_trades TO authenticated;
DROP POLICY IF EXISTS financas_trades_select ON public.financas_trades;
CREATE POLICY financas_trades_select ON public.financas_trades FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'financas.sale.read'));

-- Lançamentos que nasceram de venda, compra de estoque ou troca só mudam pelas RPCs.
DROP POLICY IF EXISTS financas_transactions_insert ON public.financas_transactions;
CREATE POLICY financas_transactions_insert ON public.financas_transactions FOR INSERT TO authenticated
    WITH CHECK (public.has_permission(organization_id, 'financas.transaction.create')
                AND created_by = public.auth_uid()
                AND source = 'manual' AND sale_id IS NULL AND stock_item_id IS NULL AND trade_id IS NULL);
DROP POLICY IF EXISTS financas_transactions_update ON public.financas_transactions;
CREATE POLICY financas_transactions_update ON public.financas_transactions FOR UPDATE TO authenticated
    USING (public.has_permission(organization_id, 'financas.transaction.update')
           AND sale_id IS NULL AND stock_item_id IS NULL AND trade_id IS NULL)
    WITH CHECK (public.has_permission(organization_id, 'financas.transaction.update'));
DROP POLICY IF EXISTS financas_transactions_delete ON public.financas_transactions;
CREATE POLICY financas_transactions_delete ON public.financas_transactions FOR DELETE TO authenticated
    USING (public.has_permission(organization_id, 'financas.transaction.delete')
           AND sale_id IS NULL AND stock_item_id IS NULL AND trade_id IS NULL);

-- -----------------------------------------------------------------------------
-- Categoria garantida (uso interno das RPCs; ninguém chama direto)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financas_ensure_category(
    _organization_id uuid, _name text, _direction text, _nature text DEFAULT 'variavel'
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_id uuid;
BEGIN
    SELECT id INTO v_id FROM public.financas_categories
     WHERE organization_id = _organization_id AND name = _name AND direction = _direction;
    IF v_id IS NULL THEN
        INSERT INTO public.financas_categories (organization_id, created_by, name, direction, nature)
        VALUES (_organization_id, public.auth_uid(), _name, _direction, _nature)
        ON CONFLICT (organization_id, name, direction) DO NOTHING;
        SELECT id INTO v_id FROM public.financas_categories
         WHERE organization_id = _organization_id AND name = _name AND direction = _direction;
    END IF;
    RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.financas_ensure_category(uuid, text, text, text) FROM PUBLIC, anon, authenticated;

-- Organizações novas já nascem com as categorias de taxa e de troca.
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
        (_organization_id, 'Vendas',                'entrada', 'variavel'),
        (_organization_id, 'Trocas',                'entrada', 'variavel'),
        (_organization_id, 'Salário',               'entrada', 'fixo'),
        (_organization_id, 'Outras receitas',       'entrada', 'variavel'),
        (_organization_id, 'Compra de mercadoria',  'saida',   'variavel'),
        (_organization_id, 'Taxas de maquininha',   'saida',   'variavel'),
        (_organization_id, 'Aluguel',               'saida',   'fixo'),
        (_organization_id, 'Energia',               'saida',   'fixo'),
        (_organization_id, 'Água',                  'saida',   'fixo'),
        (_organization_id, 'Internet e telefone',   'saida',   'fixo'),
        (_organization_id, 'Impostos e taxas',      'saida',   'fixo'),
        (_organization_id, 'Assinaturas',           'saida',   'fixo'),
        (_organization_id, 'Alimentação',           'saida',   'variavel'),
        (_organization_id, 'Transporte',            'saida',   'variavel'),
        (_organization_id, 'Saúde',                 'saida',   'variavel'),
        (_organization_id, 'Lazer',                 'saida',   'variavel'),
        (_organization_id, 'Educação',              'saida',   'variavel'),
        (_organization_id, 'Outros',                'saida',   'variavel')
    ON CONFLICT DO NOTHING;
END $$;

-- -----------------------------------------------------------------------------
-- Venda com taxa de maquininha (substitui a versão de 7 parâmetros)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.financas_register_sale(uuid, uuid, bigint, date, text, uuid, text);

CREATE OR REPLACE FUNCTION public.financas_register_sale(
    _organization_id uuid,
    _stock_item_id   uuid,
    _price_cents     bigint,
    _sold_on         date DEFAULT NULL,
    _customer        text DEFAULT NULL,
    _account_id      uuid DEFAULT NULL,
    _payment_method  text DEFAULT NULL,
    _installments    integer DEFAULT 1
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_item public.financas_stock_items%ROWTYPE;
    v_day  date := COALESCE(_sold_on, public.financas_today());
    v_inst integer := CASE WHEN _payment_method = 'credito' THEN COALESCE(_installments, 1) ELSE 1 END;
    v_acc  uuid;
    v_sale uuid;
    v_rate integer;
    v_fee  bigint := 0;
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.sale.create') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    IF _price_cents IS NULL OR _price_cents < 0 THEN
        RAISE EXCEPTION 'valor inválido';
    END IF;
    IF v_inst < 1 OR v_inst > 24 THEN
        RAISE EXCEPTION 'parcelas inválidas';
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

    IF _payment_method IN ('debito', 'credito') THEN
        SELECT f.rate_bp INTO v_rate FROM public.financas_fee_rules f
         WHERE f.organization_id = _organization_id AND f.method = _payment_method AND f.installments = v_inst;
        -- arredonda para o centavo mais próximo, só com inteiros
        IF v_rate IS NOT NULL THEN v_fee := (_price_cents * v_rate + 5000) / 10000; END IF;
    END IF;

    INSERT INTO public.financas_sales
        (organization_id, sold_on, customer, total_cents, account_id, payment_method, installments, fee_cents)
    VALUES (_organization_id, v_day, NULLIF(btrim(_customer), ''), _price_cents, v_acc, _payment_method, v_inst, v_fee)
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
                public.financas_ensure_category(_organization_id, 'Vendas', 'entrada'),
                'entrada', _price_cents, v_day, 'Venda: ' || v_item.name, 'variavel',
                _payment_method, 'venda', v_sale, v_item.id);
    END IF;

    IF v_fee > 0 THEN
        INSERT INTO public.financas_transactions
            (organization_id, account_id, category_id, direction, amount_cents, occurred_on,
             description, nature, payment_method, source, sale_id)
        VALUES (_organization_id, v_acc,
                public.financas_ensure_category(_organization_id, 'Taxas de maquininha', 'saida'),
                'saida', v_fee, v_day, 'Taxa da maquininha: ' || v_item.name, 'variavel',
                _payment_method, 'venda', v_sale);
    END IF;
    RETURN v_sale;
END $$;

REVOKE ALL ON FUNCTION public.financas_register_sale(uuid, uuid, bigint, date, text, uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_register_sale(uuid, uuid, bigint, date, text, uuid, text, integer) TO authenticated;

-- -----------------------------------------------------------------------------
-- Troca: o item nosso sai, o do cliente entra no estoque com custo = valor da troca
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financas_register_trade(
    _organization_id uuid,
    _out_item_id     uuid,
    _in_name         text,
    _in_value_cents  bigint,
    _out_value_cents bigint DEFAULT NULL,
    _in_identifier   text DEFAULT NULL,
    _traded_on       date DEFAULT NULL,
    _customer        text DEFAULT NULL,
    _account_id      uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_out   public.financas_stock_items%ROWTYPE;
    v_day   date := COALESCE(_traded_on, public.financas_today());
    v_acc   uuid;
    v_in    uuid;
    v_trade uuid;
    v_outv  bigint;
    v_diff  bigint;
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.sale.create')
       OR NOT public.has_permission(_organization_id, 'financas.stock.create') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    IF _in_value_cents IS NULL OR _in_value_cents < 0 THEN RAISE EXCEPTION 'valor inválido'; END IF;
    IF _in_name IS NULL OR char_length(btrim(_in_name)) = 0 THEN RAISE EXCEPTION 'nome inválido'; END IF;

    SELECT * INTO v_out FROM public.financas_stock_items
     WHERE id = _out_item_id AND organization_id = _organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'item não encontrado'; END IF;
    IF v_out.status <> 'em_estoque' THEN RAISE EXCEPTION 'item já vendido'; END IF;

    v_outv := COALESCE(_out_value_cents, v_out.asking_price_cents, v_out.cost_cents);
    IF v_outv < 0 THEN RAISE EXCEPTION 'valor inválido'; END IF;
    v_diff := v_outv - _in_value_cents;

    v_acc := COALESCE(_account_id,
                      (SELECT a.id FROM public.financas_accounts a
                        WHERE a.organization_id = _organization_id AND a.active
                        ORDER BY a.is_default DESC, a.created_at LIMIT 1));
    IF v_acc IS NULL THEN RAISE EXCEPTION 'organização sem conta'; END IF;

    INSERT INTO public.financas_stock_items
        (organization_id, name, identifier, cost_cents, acquired_on, acquired_from, acquired_via)
    VALUES (_organization_id, btrim(_in_name), NULLIF(btrim(_in_identifier), ''), _in_value_cents, v_day,
            NULLIF(btrim(_customer), ''), 'troca')
    RETURNING id INTO v_in;

    INSERT INTO public.financas_trades
        (organization_id, traded_on, customer, item_out_id, item_in_id, out_value_cents, in_value_cents,
         cash_diff_cents, account_id)
    VALUES (_organization_id, v_day, NULLIF(btrim(_customer), ''), v_out.id, v_in, v_outv,
            _in_value_cents, v_diff, v_acc)
    RETURNING id INTO v_trade;

    UPDATE public.financas_stock_items SET status = 'trocado', sold_on = v_day, trade_id = v_trade WHERE id = v_out.id;
    UPDATE public.financas_stock_items SET trade_id = v_trade WHERE id = v_in;

    IF v_diff <> 0 THEN
        INSERT INTO public.financas_transactions
            (organization_id, account_id, category_id, direction, amount_cents, occurred_on,
             description, nature, source, trade_id, stock_item_id)
        VALUES (_organization_id, v_acc,
                CASE WHEN v_diff > 0 THEN public.financas_ensure_category(_organization_id, 'Trocas', 'entrada')
                     ELSE public.financas_ensure_category(_organization_id, 'Compra de mercadoria', 'saida') END,
                CASE WHEN v_diff > 0 THEN 'entrada' ELSE 'saida' END, abs(v_diff), v_day,
                'Troca: ' || v_out.name || ' por ' || btrim(_in_name), 'variavel', 'troca', v_trade, v_out.id);
    END IF;
    RETURN v_trade;
END $$;

-- Desfaz a troca, desde que o item recebido ainda esteja no estoque.
CREATE OR REPLACE FUNCTION public.financas_undo_trade(_organization_id uuid, _trade_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_trade public.financas_trades%ROWTYPE;
    v_in_status text;
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.sale.delete') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_trade FROM public.financas_trades
     WHERE id = _trade_id AND organization_id = _organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'troca não encontrada'; END IF;

    SELECT status INTO v_in_status FROM public.financas_stock_items
     WHERE id = v_trade.item_in_id AND organization_id = _organization_id FOR UPDATE;
    IF v_in_status IS DISTINCT FROM 'em_estoque' THEN
        RAISE EXCEPTION 'item recebido já saiu do estoque';
    END IF;

    DELETE FROM public.financas_transactions WHERE trade_id = _trade_id AND organization_id = _organization_id;
    UPDATE public.financas_stock_items
       SET status = 'em_estoque', sold_on = NULL, trade_id = NULL
     WHERE id = v_trade.item_out_id AND organization_id = _organization_id;
    UPDATE public.financas_stock_items SET trade_id = NULL WHERE id = v_trade.item_in_id AND organization_id = _organization_id;
    DELETE FROM public.financas_trades WHERE id = _trade_id AND organization_id = _organization_id;
    DELETE FROM public.financas_stock_items WHERE id = v_trade.item_in_id AND organization_id = _organization_id;
END $$;

REVOKE ALL ON FUNCTION public.financas_register_trade(uuid, uuid, text, bigint, bigint, text, date, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.financas_undo_trade(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_register_trade(uuid, uuid, text, bigint, bigint, text, date, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financas_undo_trade(uuid, uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- Views: lucro da venda desconta a taxa; resumo das trocas
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.financas_v_sales_profit WITH (security_invoker = true) AS
SELECT s.organization_id, s.id AS sale_id, s.sold_on, s.customer, s.payment_method,
       si.stock_item_id, i.name AS item_name,
       si.sale_price_cents, si.cost_snapshot_cents,
       (si.sale_price_cents - si.cost_snapshot_cents - s.fee_cents)::bigint AS profit_cents,
       s.fee_cents, s.installments
  FROM public.financas_sales s
  JOIN public.financas_sale_items si ON si.sale_id = s.id
  JOIN public.financas_stock_items i ON i.id = si.stock_item_id;

CREATE OR REPLACE VIEW public.financas_v_trades WITH (security_invoker = true) AS
SELECT t.organization_id, t.id AS trade_id, t.traded_on, t.customer,
       o.name AS out_name, n.name AS in_name,
       t.out_value_cents, t.in_value_cents, t.cash_diff_cents,
       o.cost_cents AS out_cost_cents,
       (t.out_value_cents - o.cost_cents)::bigint AS profit_cents,
       n.status AS in_status
  FROM public.financas_trades t
  JOIN public.financas_stock_items o ON o.id = t.item_out_id
  JOIN public.financas_stock_items n ON n.id = t.item_in_id;

GRANT SELECT ON public.financas_v_sales_profit, public.financas_v_trades TO authenticated;

-- ---------------------------------------------------------------------------
-- 20261203000001_financas_trades_v2_receivables.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- MÓDULO financas — 20261203000001: troca com custo herdado, venda parcelada e relatórios
-- =============================================================================
-- 1) Troca v2: vários aparelhos saem e vários entram. O custo dos aparelhos
--    recebidos é HERDADO: soma do custo dos que saíram, menos o dinheiro que o
--    cliente pagou (ou mais o que nós pagamos). O lucro só aparece quando o
--    aparelho recebido é vendido. Se o cliente pagou mais do que os aparelhos
--    custaram, o excedente é registrado como ganho da troca (realized_cents).
--    O custo é repartido entre os recebidos em proporção ao valor de referência
--    informado para cada um, só com inteiros; as sobras de centavo vão para os
--    primeiros itens.
-- 2) Venda parcelada (a receber): entrada na hora mais N parcelas mensais. Cada
--    parcela recebida gera uma entrada na conta, na data do recebimento.
--    Também vale para o dinheiro que o cliente paga numa troca.
-- 3) Views: vendas por dia, resultado por aparelho, parcelas, trocas.
-- Dinheiro em centavos inteiros. Sem permissões novas: usa financas.sale.*.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Ajustes nas tabelas existentes
-- -----------------------------------------------------------------------------
DROP VIEW IF EXISTS public.financas_v_trades;

ALTER TABLE public.financas_transactions DROP CONSTRAINT IF EXISTS financas_transactions_source_check;
ALTER TABLE public.financas_transactions
    ADD CONSTRAINT financas_transactions_source_check
    CHECK (source IN ('manual', 'venda', 'estoque', 'troca', 'parcela', 'importacao'));
DO $do$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financas_transactions_id_org_key') THEN
        ALTER TABLE public.financas_transactions
            ADD CONSTRAINT financas_transactions_id_org_key UNIQUE (id, organization_id);
    END IF;
END $do$;

-- -----------------------------------------------------------------------------
-- Troca v2: itens da troca e novos campos
-- -----------------------------------------------------------------------------
ALTER TABLE public.financas_trades
    ADD COLUMN IF NOT EXISTS cash_cents     bigint,
    ADD COLUMN IF NOT EXISTS basis_cents    bigint,
    ADD COLUMN IF NOT EXISTS realized_cents bigint NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.financas_trade_items (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    trade_id        uuid NOT NULL,
    stock_item_id   uuid NOT NULL,
    side            text NOT NULL CHECK (side IN ('out', 'in')),
    ref_value_cents bigint NOT NULL DEFAULT 0 CHECK (ref_value_cents BETWEEN 0 AND 100000000000),
    UNIQUE (stock_item_id, side),
    FOREIGN KEY (trade_id, organization_id) REFERENCES public.financas_trades (id, organization_id) ON DELETE CASCADE,
    FOREIGN KEY (stock_item_id, organization_id) REFERENCES public.financas_stock_items (id, organization_id)
);
CREATE INDEX IF NOT EXISTS financas_trade_items_trade_idx ON public.financas_trade_items (trade_id);

-- Troca antiga (1 por 1): vira dois itens, com a mesma lógica de antes.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'financas_trades' AND column_name = 'item_out_id') THEN
        INSERT INTO public.financas_trade_items (organization_id, trade_id, stock_item_id, side, ref_value_cents)
        SELECT organization_id, id, item_out_id, 'out', out_value_cents FROM public.financas_trades
        ON CONFLICT DO NOTHING;
        INSERT INTO public.financas_trade_items (organization_id, trade_id, stock_item_id, side, ref_value_cents)
        SELECT organization_id, id, item_in_id, 'in', in_value_cents FROM public.financas_trades
        ON CONFLICT DO NOTHING;
        UPDATE public.financas_trades SET cash_cents = cash_diff_cents, basis_cents = in_value_cents
         WHERE cash_cents IS NULL;
    END IF;
END $$;

ALTER TABLE public.financas_trades
    DROP COLUMN IF EXISTS item_out_id,
    DROP COLUMN IF EXISTS item_in_id,
    DROP COLUMN IF EXISTS out_value_cents,
    DROP COLUMN IF EXISTS in_value_cents,
    DROP COLUMN IF EXISTS cash_diff_cents;
ALTER TABLE public.financas_trades
    ALTER COLUMN cash_cents SET NOT NULL,
    ALTER COLUMN basis_cents SET NOT NULL;
ALTER TABLE public.financas_trades DROP CONSTRAINT IF EXISTS financas_trades_amounts_check;
ALTER TABLE public.financas_trades
    ADD CONSTRAINT financas_trades_amounts_check CHECK (
        cash_cents BETWEEN -100000000000 AND 100000000000
        AND basis_cents BETWEEN 0 AND 100000000000
        AND realized_cents BETWEEN 0 AND 100000000000);

ALTER TABLE public.financas_trade_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financas_trade_items FROM anon, authenticated;
GRANT SELECT ON public.financas_trade_items TO authenticated;
DROP POLICY IF EXISTS financas_trade_items_select ON public.financas_trade_items;
CREATE POLICY financas_trade_items_select ON public.financas_trade_items FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'financas.sale.read'));

-- -----------------------------------------------------------------------------
-- Valores a receber (venda parcelada e dinheiro de troca parcelado)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.financas_receivables (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    created_by      uuid NOT NULL DEFAULT public.auth_uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    sale_id         uuid,
    trade_id        uuid,
    customer        text,
    total_cents     bigint NOT NULL CHECK (total_cents > 0 AND total_cents <= 100000000000),
    account_id      uuid NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, organization_id),
    CHECK ((sale_id IS NOT NULL) <> (trade_id IS NOT NULL)),
    FOREIGN KEY (sale_id, organization_id) REFERENCES public.financas_sales (id, organization_id) ON DELETE CASCADE,
    FOREIGN KEY (trade_id, organization_id) REFERENCES public.financas_trades (id, organization_id) ON DELETE CASCADE,
    FOREIGN KEY (account_id, organization_id) REFERENCES public.financas_accounts (id, organization_id)
);

CREATE TABLE IF NOT EXISTS public.financas_installments (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    receivable_id   uuid NOT NULL,
    number          integer NOT NULL CHECK (number BETWEEN 1 AND 24),
    due_on          date NOT NULL,
    amount_cents    bigint NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 100000000000),
    paid_on         date,
    transaction_id  uuid,
    UNIQUE (receivable_id, number),
    UNIQUE (id, organization_id),
    FOREIGN KEY (receivable_id, organization_id) REFERENCES public.financas_receivables (id, organization_id) ON DELETE CASCADE,
    FOREIGN KEY (transaction_id, organization_id) REFERENCES public.financas_transactions (id, organization_id)
        ON DELETE SET NULL (transaction_id)
);
CREATE INDEX IF NOT EXISTS financas_installments_due_idx ON public.financas_installments (organization_id, due_on) WHERE paid_on IS NULL;

ALTER TABLE public.financas_receivables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financas_installments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financas_receivables, public.financas_installments FROM anon, authenticated;
GRANT SELECT ON public.financas_receivables, public.financas_installments TO authenticated;
DROP POLICY IF EXISTS financas_receivables_select ON public.financas_receivables;
CREATE POLICY financas_receivables_select ON public.financas_receivables FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'financas.sale.read'));
DROP POLICY IF EXISTS financas_installments_select ON public.financas_installments;
CREATE POLICY financas_installments_select ON public.financas_installments FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'financas.sale.read'));

-- -----------------------------------------------------------------------------
-- Helpers internos (ninguém chama direto)
-- -----------------------------------------------------------------------------
-- Cria as parcelas de um valor a receber: divide em partes iguais; os centavos que
-- sobram vão, um a um, para as primeiras parcelas. Vencimento mensal.
CREATE OR REPLACE FUNCTION public.financas_create_receivable(
    _organization_id uuid, _sale_id uuid, _trade_id uuid, _customer text,
    _total_cents bigint, _account_id uuid, _parcelas integer, _first_due_on date
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id uuid;
    v_base bigint := _total_cents / _parcelas;
    v_extra bigint := _total_cents % _parcelas;
BEGIN
    INSERT INTO public.financas_receivables (organization_id, sale_id, trade_id, customer, total_cents, account_id)
    VALUES (_organization_id, _sale_id, _trade_id, _customer, _total_cents, _account_id)
    RETURNING id INTO v_id;

    INSERT INTO public.financas_installments (organization_id, receivable_id, number, due_on, amount_cents)
    SELECT _organization_id, v_id, g, (_first_due_on + make_interval(months => g - 1))::date,
           v_base + CASE WHEN g <= v_extra THEN 1 ELSE 0 END
      FROM generate_series(1, _parcelas) AS g;
    RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.financas_create_receivable(uuid, uuid, uuid, text, bigint, uuid, integer, date) FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Venda (com taxa de maquininha e/ou parcelas a receber)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.financas_register_sale(uuid, uuid, bigint, date, text, uuid, text, integer);

CREATE OR REPLACE FUNCTION public.financas_register_sale(
    _organization_id uuid,
    _stock_item_id   uuid,
    _price_cents     bigint,
    _sold_on         date DEFAULT NULL,
    _customer        text DEFAULT NULL,
    _account_id      uuid DEFAULT NULL,
    _payment_method  text DEFAULT NULL,
    _installments    integer DEFAULT 1,
    _entry_cents     bigint DEFAULT NULL,
    _term_installments integer DEFAULT 0,
    _first_due_on    date DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_item public.financas_stock_items%ROWTYPE;
    v_day  date := COALESCE(_sold_on, public.financas_today());
    v_inst integer := CASE WHEN _payment_method = 'credito' THEN COALESCE(_installments, 1) ELSE 1 END;
    v_term integer := COALESCE(_term_installments, 0);
    v_now  bigint;
    v_acc  uuid;
    v_sale uuid;
    v_rate integer;
    v_fee  bigint := 0;
    v_cust text := NULLIF(btrim(_customer), '');
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.sale.create') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    IF _price_cents IS NULL OR _price_cents < 0 THEN RAISE EXCEPTION 'valor inválido'; END IF;
    IF v_inst < 1 OR v_inst > 24 THEN RAISE EXCEPTION 'parcelas inválidas'; END IF;
    IF v_term < 0 OR v_term > 24 THEN RAISE EXCEPTION 'parcelas inválidas'; END IF;

    IF v_term = 0 THEN
        v_now := _price_cents;
    ELSE
        v_now := COALESCE(_entry_cents, 0);
        IF v_now < 0 OR v_now >= _price_cents THEN RAISE EXCEPTION 'entrada inválida'; END IF;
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

    -- a taxa da maquininha incide sobre o que o cliente paga no cartão na hora
    IF _payment_method IN ('debito', 'credito') THEN
        SELECT f.rate_bp INTO v_rate FROM public.financas_fee_rules f
         WHERE f.organization_id = _organization_id AND f.method = _payment_method AND f.installments = v_inst;
        IF v_rate IS NOT NULL THEN v_fee := (v_now * v_rate + 5000) / 10000; END IF;
    END IF;

    INSERT INTO public.financas_sales
        (organization_id, sold_on, customer, total_cents, account_id, payment_method, installments, fee_cents)
    VALUES (_organization_id, v_day, v_cust, _price_cents, v_acc, _payment_method, v_inst, v_fee)
    RETURNING id INTO v_sale;

    INSERT INTO public.financas_sale_items
        (organization_id, sale_id, stock_item_id, sale_price_cents, cost_snapshot_cents)
    VALUES (_organization_id, v_sale, v_item.id, _price_cents, v_item.cost_cents);

    UPDATE public.financas_stock_items
       SET status = 'vendido', sold_on = v_day, sale_id = v_sale
     WHERE id = v_item.id;

    IF v_now > 0 THEN
        INSERT INTO public.financas_transactions
            (organization_id, account_id, category_id, direction, amount_cents, occurred_on,
             description, nature, payment_method, source, sale_id, stock_item_id)
        VALUES (_organization_id, v_acc,
                public.financas_ensure_category(_organization_id, 'Vendas', 'entrada'),
                'entrada', v_now, v_day,
                CASE WHEN v_term > 0 THEN 'Entrada da venda: ' ELSE 'Venda: ' END || v_item.name,
                'variavel', _payment_method, 'venda', v_sale, v_item.id);
    END IF;

    IF v_fee > 0 THEN
        INSERT INTO public.financas_transactions
            (organization_id, account_id, category_id, direction, amount_cents, occurred_on,
             description, nature, payment_method, source, sale_id)
        VALUES (_organization_id, v_acc,
                public.financas_ensure_category(_organization_id, 'Taxas de maquininha', 'saida'),
                'saida', v_fee, v_day, 'Taxa da maquininha: ' || v_item.name, 'variavel',
                _payment_method, 'venda', v_sale);
    END IF;

    IF v_term > 0 THEN
        PERFORM public.financas_create_receivable(
            _organization_id, v_sale, NULL, v_cust, _price_cents - v_now, v_acc, v_term,
            COALESCE(_first_due_on, (v_day + interval '1 month')::date));
    END IF;
    RETURN v_sale;
END $$;

REVOKE ALL ON FUNCTION public.financas_register_sale(uuid, uuid, bigint, date, text, uuid, text, integer, bigint, integer, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_register_sale(uuid, uuid, bigint, date, text, uuid, text, integer, bigint, integer, date) TO authenticated;

-- Desfazer venda: não vale se alguma parcela já foi recebida.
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

    IF EXISTS (SELECT 1 FROM public.financas_installments i
                 JOIN public.financas_receivables r ON r.id = i.receivable_id AND r.organization_id = i.organization_id
                WHERE r.sale_id = _sale_id AND r.organization_id = _organization_id AND i.paid_on IS NOT NULL) THEN
        RAISE EXCEPTION 'venda com parcela recebida';
    END IF;

    DELETE FROM public.financas_transactions WHERE sale_id = _sale_id AND organization_id = _organization_id;
    UPDATE public.financas_stock_items
       SET status = 'em_estoque', sold_on = NULL, sale_id = NULL
     WHERE sale_id = _sale_id AND organization_id = _organization_id;
    DELETE FROM public.financas_sales WHERE id = _sale_id AND organization_id = _organization_id;
END $$;

-- -----------------------------------------------------------------------------
-- Recebimento de parcela
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financas_receive_installment(
    _organization_id uuid, _installment_id uuid, _paid_on date DEFAULT NULL, _account_id uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_i   public.financas_installments%ROWTYPE;
    v_r   public.financas_receivables%ROWTYPE;
    v_day date := COALESCE(_paid_on, public.financas_today());
    v_n   integer;
    v_tx  uuid;
    v_label text;
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.sale.update') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_i FROM public.financas_installments
     WHERE id = _installment_id AND organization_id = _organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'parcela não encontrada'; END IF;
    IF v_i.paid_on IS NOT NULL THEN RAISE EXCEPTION 'parcela já recebida'; END IF;
    SELECT * INTO v_r FROM public.financas_receivables WHERE id = v_i.receivable_id AND organization_id = _organization_id;
    SELECT count(*) INTO v_n FROM public.financas_installments WHERE receivable_id = v_r.id;

    v_label := CASE WHEN v_r.sale_id IS NOT NULL
                    THEN (SELECT 'Venda: ' || i.name FROM public.financas_sale_items si
                            JOIN public.financas_stock_items i ON i.id = si.stock_item_id
                           WHERE si.sale_id = v_r.sale_id LIMIT 1)
                    ELSE 'Troca' END;

    INSERT INTO public.financas_transactions
        (organization_id, account_id, category_id, direction, amount_cents, occurred_on,
         description, nature, source, sale_id, trade_id)
    VALUES (_organization_id, COALESCE(_account_id, v_r.account_id),
            public.financas_ensure_category(_organization_id,
                CASE WHEN v_r.sale_id IS NOT NULL THEN 'Vendas' ELSE 'Trocas' END, 'entrada'),
            'entrada', v_i.amount_cents, v_day,
            'Parcela ' || v_i.number || '/' || v_n || ' (' || v_label || ')', 'variavel', 'parcela',
            v_r.sale_id, v_r.trade_id)
    RETURNING id INTO v_tx;

    UPDATE public.financas_installments SET paid_on = v_day, transaction_id = v_tx WHERE id = v_i.id;
    RETURN v_tx;
END $$;

CREATE OR REPLACE FUNCTION public.financas_unreceive_installment(_organization_id uuid, _installment_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_i public.financas_installments%ROWTYPE;
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.sale.delete') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_i FROM public.financas_installments
     WHERE id = _installment_id AND organization_id = _organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'parcela não encontrada'; END IF;
    IF v_i.paid_on IS NULL THEN RAISE EXCEPTION 'parcela ainda não foi recebida'; END IF;
    UPDATE public.financas_installments SET paid_on = NULL, transaction_id = NULL WHERE id = v_i.id;
    DELETE FROM public.financas_transactions WHERE id = v_i.transaction_id AND organization_id = _organization_id;
END $$;

-- -----------------------------------------------------------------------------
-- Troca v2
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.financas_register_trade(uuid, uuid, text, bigint, bigint, text, date, text, uuid);

CREATE OR REPLACE FUNCTION public.financas_register_trade(
    _organization_id uuid,
    _out_item_ids    uuid[],
    _in_items        jsonb,
    _cash_cents      bigint DEFAULT 0,
    _traded_on       date DEFAULT NULL,
    _customer        text DEFAULT NULL,
    _account_id      uuid DEFAULT NULL,
    _term_installments integer DEFAULT 0,
    _first_due_on    date DEFAULT NULL,
    _entry_cents     bigint DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_day    date := COALESCE(_traded_on, public.financas_today());
    v_cust   text := NULLIF(btrim(_customer), '');
    v_cash   bigint := COALESCE(_cash_cents, 0);
    v_term   integer := COALESCE(_term_installments, 0);
    v_acc    uuid;
    v_trade  uuid;
    v_nout   integer;
    v_nin    integer;
    v_cost   bigint;
    v_basis  bigint;
    v_real   bigint;
    v_wsum   numeric := 0;
    v_alloc  bigint;
    v_given  bigint := 0;
    v_rest   bigint;
    v_now    bigint;
    v_it     jsonb;
    v_idx    integer := 0;
    v_w      bigint;
    v_item   uuid;
    v_names_out text;
    v_names_in  text := '';
    v_ws     bigint[] := '{}';
    v_ids    uuid[] := '{}';
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.sale.create')
       OR NOT public.has_permission(_organization_id, 'financas.stock.create') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    IF _out_item_ids IS NULL OR cardinality(_out_item_ids) = 0 OR cardinality(_out_item_ids) > 20 THEN
        RAISE EXCEPTION 'escolha os aparelhos que saem';
    END IF;
    IF (SELECT count(DISTINCT x) FROM unnest(_out_item_ids) x) <> cardinality(_out_item_ids) THEN
        RAISE EXCEPTION 'aparelho repetido';
    END IF;
    IF _in_items IS NULL OR jsonb_typeof(_in_items) <> 'array' OR jsonb_array_length(_in_items) = 0 OR jsonb_array_length(_in_items) > 20 THEN
        RAISE EXCEPTION 'informe os aparelhos recebidos';
    END IF;
    IF v_cash < -100000000000 OR v_cash > 100000000000 THEN RAISE EXCEPTION 'valor inválido'; END IF;
    IF v_term < 0 OR v_term > 24 THEN RAISE EXCEPTION 'parcelas inválidas'; END IF;
    IF v_term > 0 AND v_cash <= 0 THEN RAISE EXCEPTION 'só dá para parcelar dinheiro que o cliente paga'; END IF;
    IF v_term > 0 AND (COALESCE(_entry_cents, 0) < 0 OR COALESCE(_entry_cents, 0) >= v_cash) THEN
        RAISE EXCEPTION 'entrada inválida';
    END IF;

    -- aparelhos que saem: trava, confere organização e estoque
    PERFORM 1 FROM public.financas_stock_items
      WHERE organization_id = _organization_id AND id = ANY(_out_item_ids) ORDER BY id FOR UPDATE;
    SELECT count(*), COALESCE(sum(cost_cents), 0), string_agg(name, ' + ' ORDER BY name)
      INTO v_nout, v_cost, v_names_out
      FROM public.financas_stock_items
     WHERE organization_id = _organization_id AND id = ANY(_out_item_ids) AND status = 'em_estoque';
    IF v_nout <> cardinality(_out_item_ids) THEN RAISE EXCEPTION 'item já vendido'; END IF;

    -- aparelhos recebidos: valida e soma os pesos do rateio
    v_nin := jsonb_array_length(_in_items);
    FOR v_it IN SELECT * FROM jsonb_array_elements(_in_items) LOOP
        IF v_it->>'name' IS NULL OR char_length(btrim(v_it->>'name')) NOT BETWEEN 1 AND 120 THEN
            RAISE EXCEPTION 'nome inválido';
        END IF;
        v_w := COALESCE((v_it->>'ref_value_cents')::bigint, 0);
        IF v_w < 0 OR v_w > 100000000000 THEN RAISE EXCEPTION 'valor inválido'; END IF;
        v_ws := v_ws || v_w;
        v_wsum := v_wsum + v_w;
    END LOOP;
    IF v_wsum = 0 THEN
        v_ws := ARRAY(SELECT 1::bigint FROM generate_series(1, v_nin));
        v_wsum := v_nin;
    END IF;

    -- custo herdado
    v_basis := GREATEST(0, v_cost - v_cash);
    v_real  := GREATEST(0, v_cash - v_cost);

    v_acc := COALESCE(_account_id,
                      (SELECT a.id FROM public.financas_accounts a
                        WHERE a.organization_id = _organization_id AND a.active
                        ORDER BY a.is_default DESC, a.created_at LIMIT 1));
    IF v_acc IS NULL THEN RAISE EXCEPTION 'organização sem conta'; END IF;

    INSERT INTO public.financas_trades (organization_id, traded_on, customer, account_id, cash_cents, basis_cents, realized_cents)
    VALUES (_organization_id, v_day, v_cust, v_acc, v_cash, v_basis, v_real)
    RETURNING id INTO v_trade;

    -- rateio do custo entre os recebidos (inteiros; sobra de centavos vai para os primeiros)
    FOR v_it IN SELECT * FROM jsonb_array_elements(_in_items) LOOP
        v_idx := v_idx + 1;
        v_alloc := floor(v_basis::numeric * v_ws[v_idx] / v_wsum)::bigint;
        v_given := v_given + v_alloc;
        INSERT INTO public.financas_stock_items
            (organization_id, name, identifier, cost_cents, acquired_on, acquired_from, acquired_via, trade_id)
        VALUES (_organization_id, btrim(v_it->>'name'), NULLIF(btrim(v_it->>'identifier'), ''), v_alloc, v_day,
                v_cust, 'troca', v_trade)
        RETURNING id INTO v_item;
        v_ids := v_ids || v_item;
        v_names_in := v_names_in || CASE WHEN v_idx > 1 THEN ' + ' ELSE '' END || btrim(v_it->>'name');
        INSERT INTO public.financas_trade_items (organization_id, trade_id, stock_item_id, side, ref_value_cents)
        VALUES (_organization_id, v_trade, v_item, 'in', v_ws[v_idx]);
    END LOOP;
    v_rest := v_basis - v_given;
    IF v_rest > 0 THEN
        UPDATE public.financas_stock_items s SET cost_cents = s.cost_cents + 1
         WHERE s.id IN (SELECT x FROM unnest(v_ids) WITH ORDINALITY AS t(x, n) ORDER BY n LIMIT v_rest);
    END IF;

    INSERT INTO public.financas_trade_items (organization_id, trade_id, stock_item_id, side, ref_value_cents)
    SELECT _organization_id, v_trade, s.id, 'out', 0
      FROM public.financas_stock_items s WHERE s.organization_id = _organization_id AND s.id = ANY(_out_item_ids);
    UPDATE public.financas_stock_items
       SET status = 'trocado', sold_on = v_day, trade_id = v_trade
     WHERE organization_id = _organization_id AND id = ANY(_out_item_ids);

    -- dinheiro da troca
    IF v_cash > 0 THEN
        v_now := CASE WHEN v_term > 0 THEN COALESCE(_entry_cents, 0) ELSE v_cash END;
        IF v_now > 0 THEN
            INSERT INTO public.financas_transactions
                (organization_id, account_id, category_id, direction, amount_cents, occurred_on,
                 description, nature, source, trade_id)
            VALUES (_organization_id, v_acc, public.financas_ensure_category(_organization_id, 'Trocas', 'entrada'),
                    'entrada', v_now, v_day, 'Troca: ' || v_names_out || ' por ' || v_names_in, 'variavel', 'troca', v_trade);
        END IF;
        IF v_term > 0 THEN
            PERFORM public.financas_create_receivable(_organization_id, NULL, v_trade, v_cust, v_cash - v_now, v_acc,
                v_term, COALESCE(_first_due_on, (v_day + interval '1 month')::date));
        END IF;
    ELSIF v_cash < 0 THEN
        INSERT INTO public.financas_transactions
            (organization_id, account_id, category_id, direction, amount_cents, occurred_on,
             description, nature, source, trade_id)
        VALUES (_organization_id, v_acc, public.financas_ensure_category(_organization_id, 'Compra de mercadoria', 'saida'),
                'saida', -v_cash, v_day, 'Troca: ' || v_names_out || ' por ' || v_names_in, 'variavel', 'troca', v_trade);
    END IF;
    RETURN v_trade;
END $$;

CREATE OR REPLACE FUNCTION public.financas_undo_trade(_organization_id uuid, _trade_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_in_ids uuid[];
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.sale.delete') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    PERFORM 1 FROM public.financas_trades WHERE id = _trade_id AND organization_id = _organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'troca não encontrada'; END IF;

    PERFORM 1 FROM public.financas_stock_items s
      JOIN public.financas_trade_items ti ON ti.stock_item_id = s.id AND ti.organization_id = s.organization_id
     WHERE ti.trade_id = _trade_id AND ti.side = 'in' AND s.organization_id = _organization_id FOR UPDATE OF s;
    IF EXISTS (SELECT 1 FROM public.financas_stock_items s
                 JOIN public.financas_trade_items ti ON ti.stock_item_id = s.id AND ti.organization_id = s.organization_id
                WHERE ti.trade_id = _trade_id AND ti.side = 'in' AND s.organization_id = _organization_id
                  AND s.status <> 'em_estoque') THEN
        RAISE EXCEPTION 'item recebido já saiu do estoque';
    END IF;
    IF EXISTS (SELECT 1 FROM public.financas_installments i
                 JOIN public.financas_receivables r ON r.id = i.receivable_id AND r.organization_id = i.organization_id
                WHERE r.trade_id = _trade_id AND r.organization_id = _organization_id AND i.paid_on IS NOT NULL) THEN
        RAISE EXCEPTION 'troca com parcela recebida';
    END IF;

    DELETE FROM public.financas_transactions WHERE trade_id = _trade_id AND organization_id = _organization_id;
    UPDATE public.financas_stock_items s
       SET status = 'em_estoque', sold_on = NULL, trade_id = NULL
      FROM public.financas_trade_items ti
     WHERE ti.trade_id = _trade_id AND ti.side = 'out' AND ti.stock_item_id = s.id AND s.organization_id = _organization_id;
    SELECT array_agg(stock_item_id) INTO v_in_ids
      FROM public.financas_trade_items WHERE trade_id = _trade_id AND side = 'in';
    UPDATE public.financas_stock_items SET trade_id = NULL WHERE id = ANY(v_in_ids) AND organization_id = _organization_id;
    DELETE FROM public.financas_trades WHERE id = _trade_id AND organization_id = _organization_id;
    DELETE FROM public.financas_stock_items WHERE id = ANY(v_in_ids) AND organization_id = _organization_id;
END $$;

REVOKE ALL ON FUNCTION public.financas_register_trade(uuid, uuid[], jsonb, bigint, date, text, uuid, integer, date, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.financas_undo_trade(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.financas_receive_installment(uuid, uuid, date, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.financas_unreceive_installment(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_register_trade(uuid, uuid[], jsonb, bigint, date, text, uuid, integer, date, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financas_undo_trade(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financas_receive_installment(uuid, uuid, date, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financas_unreceive_installment(uuid, uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- Views
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.financas_v_sales_profit WITH (security_invoker = true) AS
SELECT s.organization_id, s.id AS sale_id, s.sold_on, s.customer, s.payment_method,
       si.stock_item_id, i.name AS item_name,
       si.sale_price_cents, si.cost_snapshot_cents,
       (si.sale_price_cents - si.cost_snapshot_cents - s.fee_cents)::bigint AS profit_cents,
       s.fee_cents, s.installments,
       COALESCE((SELECT sum(n.amount_cents) FROM public.financas_receivables r
                   JOIN public.financas_installments n ON n.receivable_id = r.id AND n.organization_id = r.organization_id
                  WHERE r.sale_id = s.id AND n.paid_on IS NULL), 0)::bigint AS open_cents
  FROM public.financas_sales s
  JOIN public.financas_sale_items si ON si.sale_id = s.id
  JOIN public.financas_stock_items i ON i.id = si.stock_item_id;

CREATE OR REPLACE VIEW public.financas_v_trades WITH (security_invoker = true) AS
SELECT t.organization_id, t.id AS trade_id, t.traded_on, t.customer,
       (SELECT string_agg(s.name, ' + ' ORDER BY s.name) FROM public.financas_trade_items ti
          JOIN public.financas_stock_items s ON s.id = ti.stock_item_id
         WHERE ti.trade_id = t.id AND ti.side = 'out') AS out_names,
       (SELECT string_agg(s.name, ' + ' ORDER BY s.name) FROM public.financas_trade_items ti
          JOIN public.financas_stock_items s ON s.id = ti.stock_item_id
         WHERE ti.trade_id = t.id AND ti.side = 'in') AS in_names,
       (SELECT COALESCE(sum(s.cost_cents), 0) FROM public.financas_trade_items ti
          JOIN public.financas_stock_items s ON s.id = ti.stock_item_id
         WHERE ti.trade_id = t.id AND ti.side = 'out')::bigint AS out_cost_cents,
       t.cash_cents, t.basis_cents, t.realized_cents,
       (SELECT count(*) FROM public.financas_trade_items ti
          JOIN public.financas_stock_items s ON s.id = ti.stock_item_id
         WHERE ti.trade_id = t.id AND ti.side = 'in' AND s.status = 'em_estoque')::integer AS in_in_stock,
       (SELECT count(*) FROM public.financas_trade_items ti WHERE ti.trade_id = t.id AND ti.side = 'in')::integer AS in_total,
       COALESCE((SELECT sum(n.amount_cents) FROM public.financas_receivables r
                   JOIN public.financas_installments n ON n.receivable_id = r.id AND n.organization_id = r.organization_id
                  WHERE r.trade_id = t.id AND n.paid_on IS NULL), 0)::bigint AS open_cents
  FROM public.financas_trades t;

CREATE OR REPLACE VIEW public.financas_v_installments WITH (security_invoker = true) AS
SELECT n.organization_id, n.id AS installment_id, n.receivable_id, r.sale_id, r.trade_id, r.customer,
       n.number, (SELECT count(*) FROM public.financas_installments x WHERE x.receivable_id = r.id)::integer AS total_count,
       n.due_on, n.amount_cents, n.paid_on,
       COALESCE((SELECT i.name FROM public.financas_sale_items si JOIN public.financas_stock_items i ON i.id = si.stock_item_id
                  WHERE si.sale_id = r.sale_id LIMIT 1),
                (SELECT 'Troca: ' || COALESCE(string_agg(s.name, ' + ' ORDER BY s.name), '') FROM public.financas_trade_items ti
                   JOIN public.financas_stock_items s ON s.id = ti.stock_item_id
                  WHERE ti.trade_id = r.trade_id AND ti.side = 'in')) AS title
  FROM public.financas_installments n
  JOIN public.financas_receivables r ON r.id = n.receivable_id AND r.organization_id = n.organization_id;

CREATE OR REPLACE VIEW public.financas_v_daily_sales WITH (security_invoker = true) AS
SELECT organization_id, sold_on AS day,
       count(*)::integer AS items_count,
       sum(sale_price_cents)::bigint AS gross_cents,
       sum(fee_cents)::bigint AS fee_cents,
       sum(profit_cents)::bigint AS profit_cents
  FROM public.financas_v_sales_profit
 GROUP BY organization_id, sold_on;

CREATE OR REPLACE VIEW public.financas_v_item_results WITH (security_invoker = true) AS
SELECT s.organization_id, s.id AS item_id, s.name, s.identifier, s.status, s.acquired_via, s.acquired_on,
       s.cost_cents, s.sold_on, s.asking_price_cents,
       sp.sale_price_cents, sp.fee_cents, sp.profit_cents, sp.open_cents,
       CASE WHEN s.acquired_via = 'troca' THEN
            (SELECT string_agg(o.name, ' + ' ORDER BY o.name) FROM public.financas_trade_items ti
               JOIN public.financas_stock_items o ON o.id = ti.stock_item_id
              WHERE ti.trade_id = (SELECT ti2.trade_id FROM public.financas_trade_items ti2
                                    WHERE ti2.stock_item_id = s.id AND ti2.side = 'in')
                AND ti.side = 'out')
       END AS origin_names,
       CASE WHEN s.status = 'trocado' THEN
            (SELECT string_agg(n.name, ' + ' ORDER BY n.name) FROM public.financas_trade_items ti
               JOIN public.financas_stock_items n ON n.id = ti.stock_item_id
              WHERE ti.trade_id = (SELECT ti2.trade_id FROM public.financas_trade_items ti2
                                    WHERE ti2.stock_item_id = s.id AND ti2.side = 'out')
                AND ti.side = 'in')
       END AS traded_for_names
  FROM public.financas_stock_items s
  LEFT JOIN public.financas_v_sales_profit sp ON sp.stock_item_id = s.id;

GRANT SELECT ON public.financas_v_sales_profit, public.financas_v_trades, public.financas_v_installments,
                public.financas_v_daily_sales, public.financas_v_item_results TO authenticated;

-- ---------------------------------------------------------------------------
-- 20261204000001_financas_telegram.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- MÓDULO financas — 20261204000001: bot do Telegram
-- =============================================================================
-- O bot é uma Edge Function (supabase/functions/telegram-bot). Ela NUNCA decide
-- permissão: toda ação passa por financas_bot_call(), que só o service_role
-- executa. Essa função descobre o usuário ligado àquele Telegram, assume a
-- identidade dele só dentro da transação (request.jwt.claim.sub) e chama as
-- mesmas regras do painel, que conferem has_permission() como sempre. Assim um
-- Leitor continua sendo Leitor pelo Telegram.
--
-- Vínculo: o usuário gera um código no painel (15 min, uso único) e manda
-- "/start CODIGO" ao bot. Tentativas erradas são limitadas por Telegram.
-- Nada de chave de API fica no banco.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.financas_telegram_links (
    telegram_user_id bigint PRIMARY KEY,
    user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    organization_id  uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    chat_id          bigint NOT NULL,
    created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.financas_telegram_codes (
    code            text PRIMARY KEY,
    user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    expires_at      timestamptz NOT NULL DEFAULT (now() + interval '15 minutes')
);

-- Ações esperando confirmação e histórico do que o bot gravou (para /desfazer).
CREATE TABLE IF NOT EXISTS public.financas_bot_pending (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    telegram_user_id bigint NOT NULL,
    organization_id  uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    payload          jsonb NOT NULL,
    source_text      text CHECK (source_text IS NULL OR char_length(source_text) <= 1000),
    status           text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'confirmada', 'cancelada', 'expirada')),
    result           jsonb,
    undone_at        timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS financas_bot_pending_user_idx ON public.financas_bot_pending (telegram_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.financas_bot_log (
    id               bigserial PRIMARY KEY,
    telegram_user_id bigint,
    kind             text NOT NULL,
    detail           text CHECK (detail IS NULL OR char_length(detail) <= 500),
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS financas_bot_log_user_idx ON public.financas_bot_log (telegram_user_id, kind, created_at DESC);

ALTER TABLE public.financas_telegram_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financas_telegram_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financas_bot_pending    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financas_bot_log        ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financas_telegram_links, public.financas_telegram_codes,
              public.financas_bot_pending, public.financas_bot_log FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.financas_bot_log_id_seq FROM anon, authenticated;

-- O usuário só enxerga o próprio vínculo (para a tela saber se já está conectado).
GRANT SELECT ON public.financas_telegram_links TO authenticated;
DROP POLICY IF EXISTS financas_telegram_links_select ON public.financas_telegram_links;
CREATE POLICY financas_telegram_links_select ON public.financas_telegram_links FOR SELECT TO authenticated
    USING (user_id = public.auth_uid() AND public.has_permission(organization_id, 'financas.transaction.read'));

-- -----------------------------------------------------------------------------
-- Painel: gerar código e desconectar
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financas_create_telegram_code(_organization_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_code text;
BEGIN
    IF public.auth_uid() IS NULL OR NOT public.has_permission(_organization_id, 'financas.transaction.read') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.financas_telegram_codes WHERE expires_at < now() OR user_id = public.auth_uid();
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
    INSERT INTO public.financas_telegram_codes (code, user_id, organization_id)
    VALUES (v_code, public.auth_uid(), _organization_id);
    RETURN v_code;
END $$;

CREATE OR REPLACE FUNCTION public.financas_unlink_telegram()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF public.auth_uid() IS NULL THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501'; END IF;
    DELETE FROM public.financas_telegram_links WHERE user_id = public.auth_uid();
    DELETE FROM public.financas_telegram_codes WHERE user_id = public.auth_uid();
END $$;

REVOKE ALL ON FUNCTION public.financas_create_telegram_code(uuid), public.financas_unlink_telegram() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_create_telegram_code(uuid), public.financas_unlink_telegram() TO authenticated;

-- -----------------------------------------------------------------------------
-- Bot (service_role): vincular
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financas_bot_link(_code text, _telegram_user_id bigint, _chat_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_c public.financas_telegram_codes%ROWTYPE;
    v_org text;
BEGIN
    IF (SELECT count(*) FROM public.financas_bot_log
         WHERE telegram_user_id = _telegram_user_id AND kind = 'link_fail' AND created_at > now() - interval '15 minutes') >= 5 THEN
        RETURN jsonb_build_object('ok', false, 'code', 'blocked');
    END IF;

    SELECT * INTO v_c FROM public.financas_telegram_codes
     WHERE code = upper(btrim(_code)) AND expires_at > now() FOR UPDATE;
    IF NOT FOUND THEN
        INSERT INTO public.financas_bot_log (telegram_user_id, kind, detail) VALUES (_telegram_user_id, 'link_fail', 'código inválido ou expirado');
        RETURN jsonb_build_object('ok', false, 'code', 'invalid_code');
    END IF;

    DELETE FROM public.financas_telegram_codes WHERE code = v_c.code;
    INSERT INTO public.financas_telegram_links (telegram_user_id, user_id, organization_id, chat_id)
    VALUES (_telegram_user_id, v_c.user_id, v_c.organization_id, _chat_id)
    ON CONFLICT (telegram_user_id) DO UPDATE
        SET user_id = EXCLUDED.user_id, organization_id = EXCLUDED.organization_id, chat_id = EXCLUDED.chat_id, created_at = now();
    SELECT name INTO v_org FROM public.organizations WHERE id = v_c.organization_id;
    RETURN jsonb_build_object('ok', true, 'organization', v_org);
END $$;

-- -----------------------------------------------------------------------------
-- Bot (service_role): executar uma operação como o usuário ligado
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financas_bot_call(_telegram_user_id bigint, _op text, _args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_link public.financas_telegram_links%ROWTYPE;
    v_org  uuid;
    v_res  jsonb;
    v_id   uuid;
    v_n    integer;
    v_from date;
    v_to   date;
BEGIN
    SELECT * INTO v_link FROM public.financas_telegram_links WHERE telegram_user_id = _telegram_user_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'not_linked'); END IF;
    v_org := v_link.organization_id;

    -- assume a identidade do usuário só dentro desta transação
    PERFORM set_config('request.jwt.claim.sub', v_link.user_id::text, true);

    IF NOT public.is_member_of(v_org) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
    END IF;

    IF _op = 'whoami' THEN
        RETURN jsonb_build_object('ok', true, 'data', jsonb_build_object(
            'organization', (SELECT name FROM public.organizations WHERE id = v_org)));

    ELSIF _op = 'saldo' THEN
        IF NOT public.has_permission(v_org, 'financas.account.read') OR NOT public.has_permission(v_org, 'financas.transaction.read') THEN
            RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
        END IF;
        SELECT COALESCE(jsonb_agg(jsonb_build_object('name', b.name, 'balance_cents', b.balance_cents) ORDER BY b.name), '[]'::jsonb)
          INTO v_res
          FROM (SELECT a.name,
                       a.initial_balance_cents + COALESCE(sum(CASE WHEN t.direction = 'entrada' THEN t.amount_cents ELSE -t.amount_cents END), 0)::bigint AS balance_cents
                  FROM public.financas_accounts a
                  LEFT JOIN public.financas_transactions t ON t.account_id = a.id
                 WHERE a.organization_id = v_org AND a.active GROUP BY a.id) b;
        RETURN jsonb_build_object('ok', true, 'data', v_res);

    ELSIF _op = 'resumo' THEN
        IF NOT public.has_permission(v_org, 'financas.transaction.read') THEN
            RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
        END IF;
        v_from := (_args->>'from')::date;
        v_to := (_args->>'to_exclusive')::date;
        SELECT jsonb_build_object(
                 'income_cents', COALESCE(sum(amount_cents) FILTER (WHERE direction = 'entrada'), 0)::bigint,
                 'expense_cents', COALESCE(sum(amount_cents) FILTER (WHERE direction = 'saida'), 0)::bigint)
          INTO v_res FROM public.financas_transactions
         WHERE organization_id = v_org AND occurred_on >= v_from AND occurred_on < v_to;
        v_res := v_res || jsonb_build_object('top', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('category', x.cat, 'total_cents', x.total) ORDER BY x.total DESC)
              FROM (SELECT COALESCE(c.name, 'Sem categoria') AS cat, sum(t.amount_cents)::bigint AS total
                      FROM public.financas_transactions t
                      LEFT JOIN public.financas_categories c ON c.id = t.category_id
                     WHERE t.organization_id = v_org AND t.direction = 'saida' AND t.occurred_on >= v_from AND t.occurred_on < v_to
                     GROUP BY c.name ORDER BY 2 DESC LIMIT 5) x), '[]'::jsonb));
        RETURN jsonb_build_object('ok', true, 'data', v_res);

    ELSIF _op = 'estoque' THEN
        IF NOT public.has_permission(v_org, 'financas.stock.read') THEN
            RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
        END IF;
        SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'cost_cents', s.cost_cents,
                        'asking_cents', s.asking_price_cents, 'acquired_on', s.acquired_on) ORDER BY s.acquired_on, s.name), '[]'::jsonb)
          INTO v_res FROM (SELECT * FROM public.financas_stock_items WHERE organization_id = v_org AND status = 'em_estoque'
                            ORDER BY acquired_on, name LIMIT 30) s;
        RETURN jsonb_build_object('ok', true, 'data', v_res);

    ELSIF _op = 'buscar_item' THEN
        IF NOT public.has_permission(v_org, 'financas.stock.read') THEN
            RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
        END IF;
        SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'cost_cents', s.cost_cents,
                        'asking_cents', s.asking_price_cents) ORDER BY s.name), '[]'::jsonb)
          INTO v_res FROM (SELECT * FROM public.financas_stock_items
                            WHERE organization_id = v_org AND status = 'em_estoque'
                              AND lower(name) LIKE '%' || replace(replace(lower(btrim(_args->>'name')), '%', ''), '_', '') || '%'
                            ORDER BY name LIMIT 5) s;
        RETURN jsonb_build_object('ok', true, 'data', v_res);

    ELSIF _op = 'compra' THEN
        v_id := public.financas_add_stock(v_org, _args->>'name', COALESCE((_args->>'cost_cents')::bigint, 0),
                    NULLIF(_args->>'identifier', ''), (_args->>'asking_cents')::bigint, (_args->>'date')::date,
                    NULLIF(_args->>'from', ''), COALESCE((_args->>'pay')::boolean, false), NULL);
        RETURN jsonb_build_object('ok', true, 'data', jsonb_build_object('item_id', v_id));

    ELSIF _op = 'venda' THEN
        v_id := public.financas_register_sale(v_org, (_args->>'item_id')::uuid, (_args->>'price_cents')::bigint,
                    (_args->>'date')::date, NULLIF(_args->>'customer', ''), NULL, NULLIF(_args->>'method', ''),
                    COALESCE((_args->>'installments')::integer, 1));
        SELECT to_jsonb(p) INTO v_res FROM (SELECT sale_id, item_name, sale_price_cents, fee_cents, profit_cents
                                              FROM public.financas_v_sales_profit WHERE sale_id = v_id) p;
        RETURN jsonb_build_object('ok', true, 'data', v_res);

    ELSIF _op = 'lancamento' THEN
        IF NOT public.has_permission(v_org, 'financas.transaction.create') THEN
            RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
        END IF;
        IF _args->>'direction' NOT IN ('entrada', 'saida') OR COALESCE((_args->>'amount_cents')::bigint, 0) <= 0 THEN
            RETURN jsonb_build_object('ok', false, 'code', 'invalid');
        END IF;
        INSERT INTO public.financas_transactions
            (organization_id, created_by, account_id, category_id, direction, amount_cents, occurred_on, description, nature, payment_method, source)
        SELECT v_org, v_link.user_id,
               (SELECT a.id FROM public.financas_accounts a WHERE a.organization_id = v_org AND a.active ORDER BY a.is_default DESC, a.created_at LIMIT 1),
               cat.id, _args->>'direction', (_args->>'amount_cents')::bigint,
               COALESCE((_args->>'date')::date, public.financas_today()), NULLIF(left(_args->>'description', 200), ''),
               COALESCE(cat.nature, 'variavel'), NULLIF(_args->>'method', ''), 'manual'
          FROM (SELECT 1) one
          LEFT JOIN LATERAL (SELECT c.id, c.nature FROM public.financas_categories c
                              WHERE c.organization_id = v_org AND c.direction = _args->>'direction'
                                AND lower(c.name) = lower(btrim(COALESCE(_args->>'category', ''))) LIMIT 1) cat ON true
        RETURNING id INTO v_id;
        IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'no_account'); END IF;
        RETURN jsonb_build_object('ok', true, 'data', jsonb_build_object('transaction_id', v_id));

    ELSIF _op = 'desfazer_venda' THEN
        PERFORM public.financas_undo_sale(v_org, (_args->>'sale_id')::uuid);
        RETURN jsonb_build_object('ok', true, 'data', '{}'::jsonb);

    ELSIF _op = 'desfazer_lancamento' THEN
        IF NOT public.has_permission(v_org, 'financas.transaction.delete') THEN
            RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
        END IF;
        DELETE FROM public.financas_transactions
         WHERE id = (_args->>'transaction_id')::uuid AND organization_id = v_org AND source = 'manual'
           AND sale_id IS NULL AND stock_item_id IS NULL AND trade_id IS NULL;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        IF v_n = 0 THEN RETURN jsonb_build_object('ok', false, 'code', 'not_found'); END IF;
        RETURN jsonb_build_object('ok', true, 'data', '{}'::jsonb);
    END IF;

    RETURN jsonb_build_object('ok', false, 'code', 'unknown_op');
EXCEPTION
    WHEN insufficient_privilege THEN
        RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
    WHEN OTHERS THEN
        INSERT INTO public.financas_bot_log (telegram_user_id, kind, detail) VALUES (_telegram_user_id, 'op_error', left(_op || ': ' || SQLERRM, 480));
        RETURN jsonb_build_object('ok', false, 'code', 'error', 'message', left(SQLERRM, 200));
END $$;

-- Só o service_role (a Edge Function) executa as funções do bot.
REVOKE ALL ON FUNCTION public.financas_bot_link(text, bigint, bigint), public.financas_bot_call(bigint, text, jsonb)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.financas_bot_link(text, bigint, bigint), public.financas_bot_call(bigint, text, jsonb) TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.financas_telegram_links, public.financas_telegram_codes,
    public.financas_bot_pending, public.financas_bot_log TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.financas_bot_log_id_seq TO service_role;
