-- Editar a unidade do estoque também pode mudar a data da compra.
-- O lançamento da compra na conta acompanha a nova data (mesmo dia).
GRANT UPDATE (acquired_on) ON public.financas_stock_items TO authenticated;

CREATE OR REPLACE FUNCTION public.financas_stock_date_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.financas_transactions SET occurred_on = NEW.acquired_on
     WHERE stock_item_id = NEW.id AND organization_id = NEW.organization_id AND source = 'estoque';
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS financas_stock_date_sync ON public.financas_stock_items;
CREATE TRIGGER financas_stock_date_sync AFTER UPDATE OF acquired_on ON public.financas_stock_items
    FOR EACH ROW WHEN (OLD.acquired_on IS DISTINCT FROM NEW.acquired_on)
    EXECUTE FUNCTION public.financas_stock_date_sync();
