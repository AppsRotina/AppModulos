-- =============================================================================
-- CORE 20261117000005 — organization_members e member_permissions
-- =============================================================================
-- organization_members: vínculo usuário × organização, com papel nessa organização.
-- member_permissions:   concessão (allow) ou negação (deny) individual, sobre o papel.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.organization_members (
    organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
    user_id         uuid NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
    role_id         uuid NOT NULL REFERENCES public.roles (id) ON DELETE RESTRICT,
    invited_by      uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    joined_at       timestamptz NOT NULL DEFAULT now(),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, user_id)
);

-- Consultas "em quais organizações este usuário está" (troca de contexto).
CREATE INDEX IF NOT EXISTS organization_members_user_idx
    ON public.organization_members (user_id);

CREATE INDEX IF NOT EXISTS organization_members_role_idx
    ON public.organization_members (role_id);

COMMENT ON TABLE public.organization_members IS
    'Membros de cada organização. Um usuário pode ter papéis diferentes em organizações diferentes.';

-- -----------------------------------------------------------------------------
-- member_permissions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.member_permissions (
    organization_id uuid NOT NULL,
    user_id         uuid NOT NULL,
    permission_key  text NOT NULL REFERENCES public.permissions (key) ON DELETE CASCADE,
    effect          public.permission_effect NOT NULL,
    granted_by      uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, user_id, permission_key),
    FOREIGN KEY (organization_id, user_id)
        REFERENCES public.organization_members (organization_id, user_id)
        ON DELETE CASCADE
);

COMMENT ON TABLE public.member_permissions IS
    'Overrides individuais. deny sempre vence allow. Allow nunca ultrapassa o plano.';
