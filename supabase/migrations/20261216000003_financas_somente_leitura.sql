-- Loja com assinatura vencida: modo somente leitura.
--
-- Regra:
--   * loja que nunca teve plano pago (plano 'free') continua escrevendo;
--   * loja que já teve plano pago só escreve enquanto tiver assinatura autorizada
--     e dentro do período pago (current_period_end >= agora).
-- Como o bloqueio é um gatilho nas tabelas, vale para qualquer escrita: telas, RPCs e bot.

CREATE OR REPLACE FUNCTION public.financas_escrita_liberada(_organization_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT
        -- nunca teve plano pago: segue como antes
        NOT EXISTS (
            SELECT 1 FROM public.subscriptions s
             WHERE s.organization_id = _organization_id AND s.plan_id <> 'free'
        )
        -- ou tem assinatura paga em dia
        OR EXISTS (
            SELECT 1 FROM public.subscriptions s
             WHERE s.organization_id = _organization_id
               AND s.plan_id <> 'free'
               AND s.status = 'authorized'
               AND (s.current_period_end IS NULL OR s.current_period_end >= now())
        );
$$;

REVOKE ALL ON FUNCTION public.financas_escrita_liberada(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_escrita_liberada(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.financas_bloqueia_vencida()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_org uuid;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_org := OLD.organization_id;
    ELSE
        v_org := NEW.organization_id;
    END IF;
    IF NOT public.financas_escrita_liberada(v_org) THEN
        RAISE EXCEPTION 'loja_somente_leitura' USING ERRCODE = 'P0001',
            HINT = 'A assinatura venceu. A loja está em modo somente leitura.';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.financas_bloqueia_vencida() FROM PUBLIC, anon, authenticated;

-- Aplica em todas as tabelas do financeiro que têm organização.
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'financas_accounts', 'financas_categories', 'financas_fee_rules', 'financas_installments',
        'financas_products', 'financas_receivables', 'financas_sales', 'financas_spaces',
        'financas_stock_items', 'financas_trades', 'financas_transactions'
    ] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_somente_leitura', t);
        EXECUTE format(
            'CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
            'FOR EACH ROW EXECUTE FUNCTION public.financas_bloqueia_vencida()',
            t || '_somente_leitura', t);
    END LOOP;
END $$;
