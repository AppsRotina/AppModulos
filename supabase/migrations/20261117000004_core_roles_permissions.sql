-- =============================================================================
-- CORE 20261117000004 — permissions, roles, role_permissions
-- =============================================================================
-- permissions: catálogo global. Chave no formato  modulo.recurso.acao
--              ações padronizadas: read | create | update | delete | admin.
-- roles:       papéis do sistema (organization_id NULL, is_system = true)
--              e papéis personalizados (organization_id preenchido).
-- role_permissions: quais permissões cada papel recebe.
--
-- O catálogo inicial e o mapeamento dos papéis do sistema são carregados
-- na etapa 3. Aqui ficam só os papéis do sistema com UUID fixo, usados
-- pelos triggers (ex.: criação do espaço pessoal como 'owner').
-- =============================================================================

-- -----------------------------------------------------------------------------
-- permissions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.permissions (
    key         text PRIMARY KEY
                CHECK (key ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*\.(read|create|update|delete|admin)$'),
    module      text NOT NULL CHECK (module ~ '^[a-z][a-z0-9_]*$'),
    description text NOT NULL CHECK (char_length(btrim(description)) > 0),
    created_at  timestamptz NOT NULL DEFAULT now(),

    -- O prefixo da chave precisa coincidir com o módulo que a registra.
    CONSTRAINT permissions_module_prefix_chk
        CHECK (split_part(key, '.', 1) = module)
);

COMMENT ON TABLE public.permissions IS
    'Catálogo global de permissões. Módulos registram suas chaves via manifest.';

-- -----------------------------------------------------------------------------
-- roles
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.roles (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid REFERENCES public.organizations (id) ON DELETE CASCADE,
    key             text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{1,39}$'),
    name            text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
    is_system       boolean NOT NULL DEFAULT false,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),

    -- Papel do sistema é global; papel personalizado pertence a uma organização.
    CONSTRAINT roles_scope_chk CHECK (
        (is_system AND organization_id IS NULL)
        OR (NOT is_system AND organization_id IS NOT NULL)
    )
);

-- Chave única entre papéis do sistema.
CREATE UNIQUE INDEX IF NOT EXISTS roles_system_key_uidx
    ON public.roles (key)
    WHERE is_system;

-- Chave única dentro de cada organização.
CREATE UNIQUE INDEX IF NOT EXISTS roles_org_key_uidx
    ON public.roles (organization_id, key)
    WHERE NOT is_system;

-- Papéis do sistema com UUID fixo (referenciados por triggers e pelo seed).
INSERT INTO public.roles (id, organization_id, key, name, is_system) VALUES
    ('00000000-0000-0000-0000-000000000001', NULL, 'owner',  'Proprietário', true),
    ('00000000-0000-0000-0000-000000000002', NULL, 'admin',  'Administrador', true),
    ('00000000-0000-0000-0000-000000000003', NULL, 'member', 'Membro', true),
    ('00000000-0000-0000-0000-000000000004', NULL, 'viewer', 'Leitor', true)
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- role_permissions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.role_permissions (
    role_id         uuid NOT NULL REFERENCES public.roles (id) ON DELETE CASCADE,
    permission_key  text NOT NULL REFERENCES public.permissions (key) ON DELETE CASCADE,
    created_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (role_id, permission_key)
);

CREATE INDEX IF NOT EXISTS role_permissions_permission_idx
    ON public.role_permissions (permission_key);

COMMENT ON TABLE public.role_permissions IS
    'Permissões concedidas por papel. Papéis personalizados só podem usar '
    'permissões liberadas pelo plano (validado na etapa 4).';
