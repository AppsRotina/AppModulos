-- =============================================================================
-- APP FINANÇAS, parte 2c-parcelas-e-relatorios: Troca com custo herdado, venda parcelada e relatórios
-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.
-- Rode as partes na ordem: 1, 2a, 2b, 2c, 2d, 3, 4, 5, 6, 7, 8 e 9, uma vez cada, num projeto NOVO e vazio. Projeto que já tem algumas partes: rode só as que faltam, na ordem.
-- =============================================================================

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
