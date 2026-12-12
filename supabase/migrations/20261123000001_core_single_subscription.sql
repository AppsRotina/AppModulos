-- =============================================================================
-- CORE 20261123000001 — uma assinatura autorizada por organização
-- =============================================================================
-- Impede criar uma nova assinatura enquanto a organização já tem uma
-- autorizada. Sem isso, duas autorizações no Mercado Pago gerariam duas
-- cobranças recorrentes (o cancelamento da anterior, feito no banco, não
-- cancela a cobrança no provedor).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.create_pending_subscription(
    _organization_id uuid,
    _plan_id         text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    _id uuid;
    _price numeric;
BEGIN
    IF public.auth_uid() IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;

    IF NOT public.has_permission(_organization_id, 'core.organization.update') THEN
        RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;

    SELECT p.price_amount INTO _price
      FROM public.plans p
     WHERE p.id = _plan_id AND p.is_active;

    IF NOT FOUND OR _plan_id = 'free' OR _price <= 0 THEN
        RAISE EXCEPTION 'plan_not_purchasable' USING ERRCODE = 'check_violation';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.subscriptions s
         WHERE s.organization_id = _organization_id
           AND s.status = 'authorized'
    ) THEN
        RAISE EXCEPTION 'already_subscribed' USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO public.subscriptions (organization_id, plan_id, status)
    VALUES (_organization_id, _plan_id, 'pending')
    RETURNING id INTO _id;

    RETURN _id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_pending_subscription(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_pending_subscription(uuid, text) TO authenticated;
