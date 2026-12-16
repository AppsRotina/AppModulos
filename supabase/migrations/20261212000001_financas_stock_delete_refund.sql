-- Excluir uma unidade do estoque (compra lançada errada) também remove o gasto da compra na conta.
-- Antes, o gasto ficava para trás, solto no extrato, e o saldo não voltava ao que era.
-- Só mexe no lançamento que nasceu da compra daquela unidade (source = 'estoque').
-- Itens vendidos ou trocados continuam não podendo ser apagados (política de RLS do estoque).
CREATE OR REPLACE FUNCTION public.financas_stock_delete_refund()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    DELETE FROM public.financas_transactions
     WHERE stock_item_id = OLD.id
       AND organization_id = OLD.organization_id
       AND source = 'estoque';
    RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS financas_stock_delete_refund ON public.financas_stock_items;
CREATE TRIGGER financas_stock_delete_refund BEFORE DELETE ON public.financas_stock_items
    FOR EACH ROW EXECUTE FUNCTION public.financas_stock_delete_refund();
