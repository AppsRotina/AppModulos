-- =============================================================================
-- APP FINANÇAS, parte 9-repasse-casa: Repasse automático de cada venda para a casa
-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.
-- Rode as partes na ordem: 1, 2a, 2b, 2c, 2d, 3, 4, 5, 6, 7, 8 e 9, uma vez cada, num projeto NOVO e vazio. Projeto que já tem algumas partes: rode só as que faltam, na ordem.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 20261214000003_financas_repasse_casa.sql
-- ---------------------------------------------------------------------------
-- Repasse automático de cada venda para a casa (25% padrão, configurável por loja).
-- Vale para o dinheiro recebido na hora. Desfazer a venda desfaz o repasse.
ALTER TABLE public.financas_spaces ADD COLUMN IF NOT EXISTS home_share_bp integer NOT NULL DEFAULT 2500 CHECK (home_share_bp BETWEEN 0 AND 10000);

CREATE OR REPLACE FUNCTION public.financas_set_home_share(_organization_id uuid, _share_bp integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.account.update') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    IF _share_bp IS NULL OR _share_bp < 0 OR _share_bp > 10000 THEN RAISE EXCEPTION 'percentual inválido'; END IF;
    UPDATE public.financas_spaces SET home_share_bp = _share_bp
     WHERE organization_id = _organization_id AND kind = 'loja';
END $$;
REVOKE ALL ON FUNCTION public.financas_set_home_share(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_set_home_share(uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.financas_repasse_venda(_organization_id uuid, _sale_id uuid, _received_cents bigint, _day date, _account uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_share integer;
    v_home  uuid;
    v_amt   bigint;
    v_home_acc uuid;
BEGIN
    SELECT s.home_share_bp INTO v_share FROM public.financas_spaces s WHERE s.organization_id = _organization_id AND s.kind = 'loja';
    SELECT h.organization_id INTO v_home FROM public.financas_spaces h WHERE h.kind = 'casa'
       AND EXISTS (SELECT 1 FROM public.financas_spaces l WHERE l.organization_id = _organization_id AND l.kind = 'loja');
    IF v_home IS NULL OR COALESCE(v_share, 0) <= 0 OR COALESCE(_received_cents, 0) <= 0 THEN RETURN; END IF;
    v_amt := (_received_cents * v_share + 5000) / 10000;
    IF v_amt <= 0 THEN RETURN; END IF;
    SELECT a.id INTO v_home_acc FROM public.financas_accounts a
     WHERE a.organization_id = v_home AND a.active ORDER BY a.is_default DESC, a.created_at LIMIT 1;
    IF v_home_acc IS NULL THEN RAISE EXCEPTION 'casa sem conta'; END IF;
    PERFORM public.financas_transfer_to_home(_organization_id, v_home, v_amt, _day, _account, v_home_acc, 'Repasse da venda ' || _sale_id::text);
END $$;
REVOKE ALL ON FUNCTION public.financas_repasse_venda(uuid, uuid, bigint, date, uuid) FROM PUBLIC, anon, authenticated;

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

    -- repasse automático para a casa: uma parte do dinheiro recebido na hora (padrão 25%)
    PERFORM public.financas_repasse_venda(_organization_id, v_sale, v_now, v_day, v_acc);
    RETURN v_sale;
END $$;

REVOKE ALL ON FUNCTION public.financas_register_sale(uuid, uuid, bigint, date, text, uuid, text, integer, bigint, integer, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_register_sale(uuid, uuid, bigint, date, text, uuid, text, integer, bigint, integer, date) TO authenticated;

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
    DELETE FROM public.financas_transactions WHERE description = 'Repasse da venda ' || _sale_id::text;
    UPDATE public.financas_stock_items
       SET status = 'em_estoque', sold_on = NULL, sale_id = NULL
     WHERE sale_id = _sale_id AND organization_id = _organization_id;
    DELETE FROM public.financas_sales WHERE id = _sale_id AND organization_id = _organization_id;
END $$;

-- ---------------------------------------------------------------------------
-- 20261214000004_financas_repasse_lucro.sql
-- ---------------------------------------------------------------------------
-- Repasse para a casa agora é 25% do LUCRO da venda (não do valor cheio).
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
    v_base bigint := 0;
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

    -- repasse automático para a casa: uma parte do dinheiro recebido na hora (padrão 25%)
    -- base do repasse: o lucro da venda (preço menos custo e taxa), na mesma proporção do que entrou agora
    IF _price_cents > 0 AND v_now > 0 THEN
        v_base := GREATEST(0, _price_cents - v_item.cost_cents - v_fee) * v_now / _price_cents;
    ELSE
        v_base := 0;
    END IF;
    PERFORM public.financas_repasse_venda(_organization_id, v_sale, v_base, v_day, v_acc);
    RETURN v_sale;
END $$;

REVOKE ALL ON FUNCTION public.financas_register_sale(uuid, uuid, bigint, date, text, uuid, text, integer, bigint, integer, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_register_sale(uuid, uuid, bigint, date, text, uuid, text, integer, bigint, integer, date) TO authenticated;
