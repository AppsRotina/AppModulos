-- =============================================================================
-- CORE 20261120000001 — sincronização de assinatura vinda do provedor
-- =============================================================================
-- Chamada somente pela Edge Function mercadopago-webhook, com a service role.
-- Usuários não executam esta função (grant apenas para service_role).
--
-- Regra: só pode existir uma assinatura 'authorized' por organização.
-- Ao autorizar uma nova, a anterior autorizada vai para 'cancelled' na mesma
-- transação, então o índice único parcial nunca é violado.
-- =============================================================================

-- service_role já existe no Supabase; criado aqui só para ambientes de teste.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.sync_subscription_from_provider(
    _subscription_id   uuid,
    _provider_ref      text,
    _status            text,
    _current_period_end timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    _org uuid;
BEGIN
    IF _status NOT IN ('pending', 'authorized', 'paused', 'cancelled') THEN
        RAISE EXCEPTION 'invalid_status' USING ERRCODE = 'check_violation';
    END IF;

    SELECT s.organization_id INTO _org
      FROM public.subscriptions s
     WHERE s.id = _subscription_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'subscription_not_found' USING ERRCODE = 'P0002';
    END IF;

    IF _status = 'authorized' THEN
        UPDATE public.subscriptions
           SET status = 'cancelled'
         WHERE organization_id = _org
           AND status = 'authorized'
           AND id <> _subscription_id;
    END IF;

    UPDATE public.subscriptions
       SET provider_ref        = COALESCE(_provider_ref, provider_ref),
           status              = _status,
           current_period_end  = COALESCE(_current_period_end, current_period_end)
     WHERE id = _subscription_id;

    PERFORM public.log_audit(_org, 'subscription.status_changed', 'subscription',
        _subscription_id::text, jsonb_build_object('status', _status));
END;
$$;

REVOKE ALL ON FUNCTION public.sync_subscription_from_provider(uuid, text, text, timestamptz)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_subscription_from_provider(uuid, text, text, timestamptz)
    TO service_role;
