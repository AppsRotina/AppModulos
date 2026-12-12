-- =============================================================================
-- CORE 20261119000001 — planos, módulos, assinaturas e ativação
-- =============================================================================
-- Duas camadas, de propósito separadas (ARQUITETURA.md, seção 6):
--   1. plano: o que o PRODUTO/assinatura permite   (plan_modules)
--   2. organização: o que ela ATIVA dentro do permitido (organization_modules)
-- Permissões de usuário (papéis, concessões) vêm depois, na etapa 2.
--
-- Plano sem assinatura ativa cai no plano 'free'.
-- Escrita em subscriptions é feita pelo backend (webhook do Mercado Pago, etapa 5).
-- =============================================================================

-- Produto: configuração de um app derivado do template.
CREATE TABLE IF NOT EXISTS public.products (
    id          text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{1,39}$'),
    name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- Planos comerciais.
CREATE TABLE IF NOT EXISTS public.plans (
    id          text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9_]{1,39}$'),
    product_id  text NOT NULL REFERENCES public.products (id) ON DELETE CASCADE,
    name        text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    is_active   boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Módulos que cada plano libera. module_key segue o prefixo de permissions.module.
CREATE TABLE IF NOT EXISTS public.plan_modules (
    plan_id     text NOT NULL REFERENCES public.plans (id) ON DELETE CASCADE,
    module_key  text NOT NULL CHECK (module_key ~ '^[a-z][a-z0-9_]*$'),
    PRIMARY KEY (plan_id, module_key)
);

-- Módulos que o produto oferece (catálogo do produto, independente de plano).
CREATE TABLE IF NOT EXISTS public.product_modules (
    product_id  text NOT NULL REFERENCES public.products (id) ON DELETE CASCADE,
    module_key  text NOT NULL CHECK (module_key ~ '^[a-z][a-z0-9_]*$'),
    PRIMARY KEY (product_id, module_key)
);

-- Ativação por organização dentro do que o plano permite.
CREATE TABLE IF NOT EXISTS public.organization_modules (
    organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
    module_key      text NOT NULL CHECK (module_key ~ '^[a-z][a-z0-9_]*$'),
    enabled         boolean NOT NULL DEFAULT false,
    enabled_by      uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    updated_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, module_key)
);

-- Assinatura. Mercado Pago: provider_ref é o id da assinatura (preapproval) no provedor.
CREATE TABLE IF NOT EXISTS public.subscriptions (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
    plan_id             text NOT NULL REFERENCES public.plans (id) ON DELETE RESTRICT,
    provider            text NOT NULL DEFAULT 'mercadopago' CHECK (provider = 'mercadopago'),
    provider_ref        text UNIQUE,
    status              text NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'authorized', 'paused', 'cancelled')),
    current_period_end  timestamptz,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now()
);

-- No máximo uma assinatura autorizada por organização.
CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_one_authorized_uidx
    ON public.subscriptions (organization_id)
    WHERE status = 'authorized';

-- -----------------------------------------------------------------------------
-- Triggers de updated_at
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS plans_set_updated_at ON public.plans;
CREATE TRIGGER plans_set_updated_at
    BEFORE UPDATE ON public.plans
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS organization_modules_set_updated_at ON public.organization_modules;
CREATE TRIGGER organization_modules_set_updated_at
    BEFORE UPDATE ON public.organization_modules
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS subscriptions_set_updated_at ON public.subscriptions;
CREATE TRIGGER subscriptions_set_updated_at
    BEFORE UPDATE ON public.subscriptions
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Catálogo de cobrança e permissão de leitura
-- -----------------------------------------------------------------------------
INSERT INTO public.permissions (key, module, description) VALUES
    ('core.billing.read', 'core', 'Ver plano e assinatura da organização')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_key)
SELECT r.id, 'core.billing.read'
  FROM public.roles r
 WHERE r.is_system AND r.key IN ('owner', 'admin')
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- Seed: produto base, plano free (só core) e plano pro de exemplo
-- O módulo 'tasks' é exemplo para testes; ele só passa a existir de fato na etapa 8.
-- -----------------------------------------------------------------------------
INSERT INTO public.products (id, name) VALUES ('base', 'Produto base')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.plans (id, product_id, name) VALUES
    ('free', 'base', 'Gratuito'),
    ('pro',  'base', 'Profissional')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.plan_modules (plan_id, module_key) VALUES
    ('pro', 'tasks')
ON CONFLICT DO NOTHING;

INSERT INTO public.product_modules (product_id, module_key) VALUES
    ('base', 'tasks')
ON CONFLICT DO NOTHING;
