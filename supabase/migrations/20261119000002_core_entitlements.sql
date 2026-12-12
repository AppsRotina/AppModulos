-- =============================================================================
-- CORE 20261119000002 — condição de plano no has_permission, RLS e RPC de módulos
-- =============================================================================
-- Ordem de decisão (ARQUITETURA.md, seção 5.1), agora completa:
--   1. membro ativo da organização
--   2. módulo da permissão liberado pelo plano E ativado na organização  (NOVO)
--   3. deny individual vence
--   4. allow individual
--   5. permissão do papel
--
-- Um papel personalizado que tinha permissão de um módulo continua com a linha
-- em role_permissions, mas deixa de valer quando o plano não libera mais o
-- módulo. Não é preciso apagar nada ao rebaixar o plano.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- org_plan_id: plano efetivo (assinatura autorizada ou 'free')
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.org_plan_id(_organization_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        (SELECT s.plan_id
           FROM public.subscriptions s
          WHERE s.organization_id = _organization_id
            AND s.status = 'authorized'
          ORDER BY s.created_at DESC
          LIMIT 1),
        'free');
$$;

-- -----------------------------------------------------------------------------
-- org_module_enabled: plano libera E organização ativou
--   'core' é sempre liberado.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.org_module_enabled(_organization_id uuid, _module text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT _module IS NOT NULL AND (
        _module = 'core'
        OR (
            EXISTS (
                SELECT 1
                  FROM public.organization_modules om
                  JOIN public.organizations o ON o.id = om.organization_id
                 WHERE om.organization_id = _organization_id
                   AND om.module_key = _module
                   AND om.enabled
                   AND o.deleted_at IS NULL
            )
            AND EXISTS (
                SELECT 1
                  FROM public.plan_modules pm
                 WHERE pm.plan_id = public.org_plan_id(_organization_id)
                   AND pm.module_key = _module
            )
        )
    );
$$;

-- -----------------------------------------------------------------------------
-- has_permission: acrescenta a condição 2 (módulo liberado e ativado)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_permission(_organization_id uuid, _permission_key text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    _uid    uuid := public.auth_uid();
    _module text;
BEGIN
    IF _uid IS NULL OR NOT public.is_member_of(_organization_id) THEN
        RETURN false;
    END IF;

    SELECT p.module INTO _module FROM public.permissions p WHERE p.key = _permission_key;
    IF NOT public.org_module_enabled(_organization_id, _module) THEN
        RETURN false;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.member_permissions mp
         WHERE mp.organization_id = _organization_id
           AND mp.user_id = _uid
           AND mp.permission_key = _permission_key
           AND mp.effect = 'deny'
    ) THEN
        RETURN false;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.member_permissions mp
         WHERE mp.organization_id = _organization_id
           AND mp.user_id = _uid
           AND mp.permission_key = _permission_key
           AND mp.effect = 'allow'
    ) THEN
        RETURN true;
    END IF;

    RETURN EXISTS (
        SELECT 1
          FROM public.organization_members m
          JOIN public.role_permissions rp ON rp.role_id = m.role_id
         WHERE m.organization_id = _organization_id
           AND m.user_id = _uid
           AND rp.permission_key = _permission_key
    );
END;
$$;

-- -----------------------------------------------------------------------------
-- RLS e grants das tabelas novas
-- -----------------------------------------------------------------------------
ALTER TABLE public.products            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plans               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_modules        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_modules     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions       ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.products, public.plans, public.plan_modules, public.product_modules,
              public.organization_modules, public.subscriptions
    FROM anon, authenticated;

-- Catálogo de produtos e planos: legível por qualquer usuário autenticado.
DROP POLICY IF EXISTS products_select ON public.products;
CREATE POLICY products_select ON public.products FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS plans_select ON public.plans;
CREATE POLICY plans_select ON public.plans FOR SELECT TO authenticated USING (is_active);

DROP POLICY IF EXISTS plan_modules_select ON public.plan_modules;
CREATE POLICY plan_modules_select ON public.plan_modules FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS product_modules_select ON public.product_modules;
CREATE POLICY product_modules_select ON public.product_modules FOR SELECT TO authenticated USING (true);

GRANT SELECT ON public.products, public.plans, public.plan_modules, public.product_modules
    TO authenticated;

-- Módulos ativados: membros veem; quem altera usa a RPC set_organization_module.
DROP POLICY IF EXISTS organization_modules_select ON public.organization_modules;
CREATE POLICY organization_modules_select ON public.organization_modules
    FOR SELECT TO authenticated
    USING (public.is_member_of(organization_id));

GRANT SELECT ON public.organization_modules TO authenticated;

-- Assinatura: só quem tem core.billing.read. Escrita só pelo backend.
DROP POLICY IF EXISTS subscriptions_select ON public.subscriptions;
CREATE POLICY subscriptions_select ON public.subscriptions
    FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'core.billing.read'));

GRANT SELECT ON public.subscriptions TO authenticated;

-- -----------------------------------------------------------------------------
-- RPC set_organization_module
--   Ativar exige que o plano libere o módulo. Desativar é sempre permitido.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_organization_module(
    _organization_id uuid,
    _module_key      text,
    _enabled         boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    _uid uuid := public.auth_uid();
BEGIN
    IF _uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;

    IF NOT public.has_permission(_organization_id, 'core.organization.update') THEN
        RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;

    IF _module_key = 'core' THEN
        RAISE EXCEPTION 'core_is_always_enabled' USING ERRCODE = 'check_violation';
    END IF;

    IF _enabled AND NOT EXISTS (
        SELECT 1 FROM public.plan_modules pm
         WHERE pm.plan_id = public.org_plan_id(_organization_id)
           AND pm.module_key = _module_key
    ) THEN
        RAISE EXCEPTION 'module_not_in_plan' USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO public.organization_modules (organization_id, module_key, enabled, enabled_by)
    VALUES (_organization_id, _module_key, _enabled, _uid)
    ON CONFLICT (organization_id, module_key)
    DO UPDATE SET enabled = EXCLUDED.enabled, enabled_by = EXCLUDED.enabled_by;

    PERFORM public.log_audit(_organization_id,
        CASE WHEN _enabled THEN 'organization.module_enabled' ELSE 'organization.module_disabled' END,
        'module', _module_key, '{}'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.set_organization_module(uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_organization_module(uuid, text, boolean) TO authenticated;
