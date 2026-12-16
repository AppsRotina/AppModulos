-- =============================================================================
-- APP FINANÇAS, parte 6-data-compra: Editar a data de uma compra também ajusta o lançamento na conta
-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.
-- Rode as partes na ordem: 1, 2a, 2b, 2c, 2d, 3, 4, 5, 6, 7, 8 e 9, uma vez cada, num projeto NOVO e vazio. Projeto que já tem algumas partes: rode só as que faltam, na ordem.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 20261213000001_financas_stock_edit_date.sql
-- ---------------------------------------------------------------------------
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
