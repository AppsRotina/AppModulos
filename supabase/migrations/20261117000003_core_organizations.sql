-- =============================================================================
-- CORE 20261117000003 — organizations
-- =============================================================================
-- Tenant do sistema. Tipos: personal (individual, 1 por usuário), team e family.
-- Toda tabela de negócio referencia organizations(id).
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.organizations (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type                public.organization_type NOT NULL,
    name                text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
    slug                text NOT NULL
                        CHECK (char_length(slug) BETWEEN 3 AND 60
                               AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),

    -- Dono do espaço pessoal. Obrigatório só quando type = 'personal'.
    personal_owner_id   uuid REFERENCES public.profiles (id) ON DELETE CASCADE,

    created_by          uuid REFERENCES public.profiles (id) ON DELETE SET NULL,

    deleted_at          timestamptz,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT organizations_personal_owner_chk
        CHECK ((type = 'personal') = (personal_owner_id IS NOT NULL))
);

-- Slug único entre organizações ativas.
CREATE UNIQUE INDEX IF NOT EXISTS organizations_slug_active_uidx
    ON public.organizations (slug)
    WHERE deleted_at IS NULL;

-- Um espaço pessoal por usuário.
CREATE UNIQUE INDEX IF NOT EXISTS organizations_personal_owner_uidx
    ON public.organizations (personal_owner_id)
    WHERE type = 'personal';

-- Organização ativa do perfil aponta para uma organização existente.
ALTER TABLE public.profiles
    DROP CONSTRAINT IF EXISTS profiles_active_organization_fk;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_active_organization_fk
    FOREIGN KEY (active_organization_id)
    REFERENCES public.organizations (id)
    ON DELETE SET NULL;

COMMENT ON TABLE public.organizations IS
    'Tenant. type: personal | team | family. Soft delete via deleted_at.';
