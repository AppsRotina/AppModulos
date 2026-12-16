-- =============================================================================
-- APP FINANÇAS, parte 4-produtos: Estoque: produtos, quantidade, edição e resumo por produto
-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.
-- Rode as partes na ordem: 1, 2a, 2b, 2c, 2d, 3, 4, 5, 6, 7, 8 e 9, uma vez cada, num projeto NOVO e vazio. Projeto que já tem algumas partes: rode só as que faltam, na ordem.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 20261211000001_financas_products.sql
-- ---------------------------------------------------------------------------
-- Cadastro de produtos, entrada de várias unidades de uma vez e resumo por produto.
-- Regras:
--  * Produto = nome único por loja (sem diferenciar maiúsculas). Cada unidade segue sendo uma linha
--    em financas_stock_items (lucro por unidade, troca e venda não mudam).
--  * Toda unidade nova é ligada ao produto de mesmo nome (criado na hora, se não existir): vale para a
--    tela, para o bot do Telegram e para os aparelhos recebidos em troca.
--  * Renomear produto renomeia as unidades (inclusive as já vendidas), por isso o nome da unidade não é
--    mais editável direto.
--  * Mudar o custo de uma unidade em estoque corrige a saída da compra na conta.

-- -----------------------------------------------------------------------------
-- Tabela de produtos
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.financas_products (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    created_by          uuid NOT NULL DEFAULT public.auth_uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    name                text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
    min_stock           integer NOT NULL DEFAULT 0 CHECK (min_stock BETWEEN 0 AND 100000),
    asking_price_cents  bigint CHECK (asking_price_cents IS NULL OR asking_price_cents BETWEEN 0 AND 100000000000),
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, organization_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS financas_products_name_uniq
    ON public.financas_products (organization_id, lower(btrim(name)));

DROP TRIGGER IF EXISTS financas_products_set_updated_at ON public.financas_products;
CREATE TRIGGER financas_products_set_updated_at BEFORE UPDATE ON public.financas_products
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.financas_stock_items ADD COLUMN IF NOT EXISTS product_id uuid;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'financas_stock_items_product_fk') THEN
        ALTER TABLE public.financas_stock_items
            ADD CONSTRAINT financas_stock_items_product_fk
            FOREIGN KEY (product_id, organization_id) REFERENCES public.financas_products (id, organization_id);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS financas_stock_product_idx ON public.financas_stock_items (organization_id, product_id, status);

ALTER TABLE public.financas_products ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financas_products FROM anon, authenticated;
GRANT SELECT ON public.financas_products TO authenticated;
DROP POLICY IF EXISTS financas_products_select ON public.financas_products;
CREATE POLICY financas_products_select ON public.financas_products FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'financas.stock.read'));

-- o nome só muda pelo produto (financas_update_product)
REVOKE UPDATE (name) ON public.financas_stock_items FROM authenticated;

-- -----------------------------------------------------------------------------
-- Produto de mesmo nome (cria se faltar). Uso interno: não é exposta ao app.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financas_ensure_product(_organization_id uuid, _name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id uuid;
    v_name text := btrim(_name);
BEGIN
    SELECT id INTO v_id FROM public.financas_products
     WHERE organization_id = _organization_id AND lower(btrim(name)) = lower(v_name);
    IF v_id IS NULL THEN
        INSERT INTO public.financas_products (organization_id, name)
        VALUES (_organization_id, v_name)
        ON CONFLICT DO NOTHING
        RETURNING id INTO v_id;
        IF v_id IS NULL THEN
            SELECT id INTO v_id FROM public.financas_products
             WHERE organization_id = _organization_id AND lower(btrim(name)) = lower(v_name);
        END IF;
    END IF;
    RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.financas_ensure_product(uuid, text) FROM PUBLIC, anon, authenticated;

-- Toda unidade nova nasce ligada ao produto de mesmo nome (e com o nome igual ao do produto).
CREATE OR REPLACE FUNCTION public.financas_stock_link_product()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.product_id IS NULL THEN
        NEW.product_id := public.financas_ensure_product(NEW.organization_id, NEW.name);
    END IF;
    SELECT p.name INTO NEW.name FROM public.financas_products p
     WHERE p.id = NEW.product_id AND p.organization_id = NEW.organization_id;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS financas_stock_link_product ON public.financas_stock_items;
CREATE TRIGGER financas_stock_link_product BEFORE INSERT ON public.financas_stock_items
    FOR EACH ROW EXECUTE FUNCTION public.financas_stock_link_product();

-- Custo corrigido na unidade em estoque: acerta a saída da compra na conta.
CREATE OR REPLACE FUNCTION public.financas_stock_cost_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.cost_cents = 0 THEN
        DELETE FROM public.financas_transactions
         WHERE stock_item_id = NEW.id AND organization_id = NEW.organization_id AND source = 'estoque';
    ELSE
        UPDATE public.financas_transactions SET amount_cents = NEW.cost_cents
         WHERE stock_item_id = NEW.id AND organization_id = NEW.organization_id AND source = 'estoque';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS financas_stock_cost_sync ON public.financas_stock_items;
CREATE TRIGGER financas_stock_cost_sync AFTER UPDATE OF cost_cents ON public.financas_stock_items
    FOR EACH ROW WHEN (OLD.cost_cents IS DISTINCT FROM NEW.cost_cents AND NEW.status = 'em_estoque')
    EXECUTE FUNCTION public.financas_stock_cost_sync();

-- Quem já tinha estoque: cria os produtos pelos nomes existentes.
INSERT INTO public.financas_products (organization_id, created_by, name)
SELECT DISTINCT ON (s.organization_id, lower(btrim(s.name))) s.organization_id, s.created_by, btrim(s.name)
  FROM public.financas_stock_items s
 ORDER BY s.organization_id, lower(btrim(s.name)), s.created_at
ON CONFLICT DO NOTHING;
UPDATE public.financas_stock_items s
   SET product_id = p.id
  FROM public.financas_products p
 WHERE s.product_id IS NULL AND p.organization_id = s.organization_id
   AND lower(btrim(p.name)) = lower(btrim(s.name));

-- -----------------------------------------------------------------------------
-- RPCs de produto
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financas_create_product(
    _organization_id uuid, _name text, _min_stock integer DEFAULT 0, _asking_cents bigint DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_id uuid;
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.stock.create') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    IF char_length(btrim(COALESCE(_name, ''))) NOT BETWEEN 1 AND 120 THEN
        RAISE EXCEPTION 'nome inválido';
    END IF;
    IF EXISTS (SELECT 1 FROM public.financas_products
                WHERE organization_id = _organization_id AND lower(btrim(name)) = lower(btrim(_name))) THEN
        RAISE EXCEPTION 'produto já existe' USING ERRCODE = '23505';
    END IF;
    INSERT INTO public.financas_products (organization_id, name, min_stock, asking_price_cents)
    VALUES (_organization_id, btrim(_name), COALESCE(_min_stock, 0), _asking_cents)
    RETURNING id INTO v_id;
    RETURN v_id;
END $$;

-- Edita nome, estoque mínimo e preço de venda sugerido. Trocar o nome renomeia todas as unidades.
CREATE OR REPLACE FUNCTION public.financas_update_product(
    _organization_id uuid, _product_id uuid, _name text, _min_stock integer, _asking_cents bigint DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_name text := btrim(COALESCE(_name, ''));
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.stock.update') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    IF char_length(v_name) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'nome inválido'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.financas_products WHERE id = _product_id AND organization_id = _organization_id) THEN
        RAISE EXCEPTION 'produto não encontrado';
    END IF;
    IF EXISTS (SELECT 1 FROM public.financas_products
                WHERE organization_id = _organization_id AND id <> _product_id
                  AND lower(btrim(name)) = lower(v_name)) THEN
        RAISE EXCEPTION 'produto já existe' USING ERRCODE = '23505';
    END IF;
    UPDATE public.financas_products
       SET name = v_name, min_stock = COALESCE(_min_stock, 0), asking_price_cents = _asking_cents
     WHERE id = _product_id AND organization_id = _organization_id;
    UPDATE public.financas_stock_items SET name = v_name
     WHERE product_id = _product_id AND organization_id = _organization_id AND name <> v_name;
END $$;

-- Só apaga produto que nunca teve unidade.
CREATE OR REPLACE FUNCTION public.financas_delete_product(_organization_id uuid, _product_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.stock.delete') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.financas_stock_items WHERE product_id = _product_id AND organization_id = _organization_id) THEN
        RAISE EXCEPTION 'produto tem unidades';
    END IF;
    DELETE FROM public.financas_products WHERE id = _product_id AND organization_id = _organization_id;
END $$;

-- Entrada de VÁRIAS unidades iguais de uma vez. O custo é POR UNIDADE; com _pay = true cada unidade
-- gera a sua saída de compra. Uma transação só: entram todas ou nenhuma. IMEI só com quantidade 1.
CREATE OR REPLACE FUNCTION public.financas_add_stock_many(
    _organization_id uuid,
    _name            text,
    _quantity        integer,
    _cost_cents      bigint DEFAULT 0,
    _identifier      text DEFAULT NULL,
    _asking_cents    bigint DEFAULT NULL,
    _acquired_on     date DEFAULT NULL,
    _acquired_from   text DEFAULT NULL,
    _pay             boolean DEFAULT false,
    _account_id      uuid DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    i integer;
BEGIN
    IF NOT public.has_permission(_organization_id, 'financas.stock.create') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    IF _quantity IS NULL OR _quantity < 1 OR _quantity > 200 THEN
        RAISE EXCEPTION 'quantidade inválida (de 1 a 200)';
    END IF;
    IF _quantity > 1 AND NULLIF(btrim(_identifier), '') IS NOT NULL THEN
        RAISE EXCEPTION 'IMEI só pode ser usado com quantidade 1';
    END IF;

    FOR i IN 1.._quantity LOOP
        PERFORM public.financas_add_stock(
            _organization_id, _name, _cost_cents, _identifier, _asking_cents,
            _acquired_on, _acquired_from, _pay, _account_id);
    END LOOP;
    RETURN _quantity;
END $$;

REVOKE ALL ON FUNCTION public.financas_create_product(uuid, text, integer, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.financas_update_product(uuid, uuid, text, integer, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.financas_delete_product(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.financas_add_stock_many(uuid, text, integer, bigint, text, bigint, date, text, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_create_product(uuid, text, integer, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financas_update_product(uuid, uuid, text, integer, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financas_delete_product(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.financas_add_stock_many(uuid, text, integer, bigint, text, bigint, date, text, boolean, uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- Resumo por produto: comprei, em estoque, vendidos, lucro, tempo para vender
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.financas_v_product_summary WITH (security_invoker = true) AS
SELECT p.organization_id, p.id AS product_id, p.name, p.min_stock, p.asking_price_cents,
       count(i.id)::integer AS units_total,
       (count(i.id) FILTER (WHERE i.status = 'em_estoque'))::integer AS in_stock,
       COALESCE(sum(i.cost_cents) FILTER (WHERE i.status = 'em_estoque'), 0)::bigint AS stock_cost_cents,
       (count(i.id) FILTER (WHERE i.status = 'vendido'))::integer AS sold_count,
       (count(i.id) FILTER (WHERE i.status = 'trocado'))::integer AS traded_count,
       COALESCE(sum(sp.sale_price_cents), 0)::bigint AS revenue_cents,
       COALESCE(sum(sp.profit_cents), 0)::bigint AS profit_cents,
       round(avg((i.sold_on - i.acquired_on)) FILTER (WHERE i.status = 'vendido'))::integer AS avg_days_to_sell,
       min(i.acquired_on) FILTER (WHERE i.status = 'em_estoque') AS oldest_stock_on,
       max(i.sold_on) FILTER (WHERE i.status = 'vendido') AS last_sold_on
  FROM public.financas_products p
  LEFT JOIN public.financas_stock_items i ON i.product_id = p.id AND i.organization_id = p.organization_id
  LEFT JOIN public.financas_v_sales_profit sp ON sp.stock_item_id = i.id AND sp.organization_id = p.organization_id
 GROUP BY p.organization_id, p.id, p.name, p.min_stock, p.asking_price_cents;
GRANT SELECT ON public.financas_v_product_summary TO authenticated;
