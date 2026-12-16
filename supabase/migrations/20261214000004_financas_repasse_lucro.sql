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

