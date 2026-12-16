-- =============================================================================
-- APP FINANÇAS, parte 2b-taxas-e-trocas: Taxas da maquininha e trocas
-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.
-- Rode as partes na ordem: 1, 2a, 2b, 2c, 2d, 3, 4, 5, 6, 7, 8 e 9, uma vez cada, num projeto NOVO e vazio. Projeto que já tem algumas partes: rode só as que faltam, na ordem.
-- =============================================================================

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
