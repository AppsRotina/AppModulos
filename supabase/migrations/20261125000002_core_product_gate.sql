-- =============================================================================
-- CORE 20261125000002 — checagem de produto no acesso a módulos
-- =============================================================================
-- Antes: um módulo era liberado se o plano o incluía E a organização o ligou.
-- Faltava a terceira condição: o módulo precisa existir no PRODUTO deste banco
-- (product_modules). Assim, um módulo liberado num plano por engano não valia
-- para um produto que não o tem.
--
-- Agora são quatro condições, todas no banco:
--   1. o produto deste banco (product_config) tem o módulo;
--   2. o plano da organização inclui o módulo;
--   3. a organização ligou o módulo;
--   4. a permissão existe no papel ou em concessão individual (como antes).
--
-- Falha fechada: se product_config não existir, nenhum módulo (exceto 'core')
-- é liberado. 'core' continua sempre liberado, então o núcleo não muda.
--
-- Efeito em produção: nenhum. O produto base-projetos não tem módulos, e nenhum
-- plano de produção inclui módulos. Os módulos existentes não mudam de acesso.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Configuração do produto deste banco (uma única linha)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_config (
    id         boolean PRIMARY KEY DEFAULT true CHECK (id),
    product_id text NOT NULL REFERENCES public.products(id)
);

ALTER TABLE public.product_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.product_config FROM anon, authenticated;

-- Produto de produção (base-projetos). Outros produtos definem este valor no
-- próprio banco (ver scripts/new-product.mjs).
INSERT INTO public.product_config (id, product_id) VALUES (true, 'base-projetos')
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- org_module_enabled: produto + plano + organização (núcleo sempre liberado)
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
                  FROM public.product_config c
                  JOIN public.product_modules pm ON pm.product_id = c.product_id
                 WHERE pm.module_key = _module
            )
            AND EXISTS (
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
-- set_organization_module: ligar exige produto e plano; desligar é sempre permitido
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
        SELECT 1
          FROM public.product_config c
          JOIN public.product_modules pm ON pm.product_id = c.product_id
         WHERE pm.module_key = _module_key
    ) THEN
        RAISE EXCEPTION 'module_not_in_product' USING ERRCODE = 'check_violation';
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
