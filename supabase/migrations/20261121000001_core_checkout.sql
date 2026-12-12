-- =============================================================================
-- CORE 20261121000001 — preço dos planos e criação de assinatura pendente
-- =============================================================================
-- Fluxo de checkout:
--   1. create_pending_subscription (RPC, usuário) cria a linha 'pending'
--   2. a Edge Function cria o preapproval no Mercado Pago com external_reference
--      = id dessa linha, e devolve o init_point para redirecionar o usuário
--   3. o webhook muda o status quando a pessoa autorizar
-- =============================================================================

ALTER TABLE public.plans
    ADD COLUMN IF NOT EXISTS price_amount numeric(10, 2) NOT NULL DEFAULT 0
        CHECK (price_amount >= 0),
    ADD COLUMN IF NOT EXISTS currency_id text NOT NULL DEFAULT 'BRL'
        CHECK (currency_id ~ '^[A-Z]{3}$');

-- Preço de exemplo do plano pro (ajuste conforme o produto).
UPDATE public.plans SET price_amount = 49.90 WHERE id = 'pro';

-- -----------------------------------------------------------------------------
-- create_pending_subscription
--   Só quem pode gerenciar a organização (core.organization.update) cria a
--   assinatura. Plano gratuito e inativo não são vendáveis.
-- -----------------------------------------------------------------------------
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

    INSERT INTO public.subscriptions (organization_id, plan_id, status)
    VALUES (_organization_id, _plan_id, 'pending')
    RETURNING id INTO _id;

    RETURN _id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_pending_subscription(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_pending_subscription(uuid, text) TO authenticated;
