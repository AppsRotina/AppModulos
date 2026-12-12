-- =============================================================================
-- CORE 20261117000006 — invitations
-- =============================================================================
-- Convites por e-mail. O token nunca é armazenado em claro: guardamos só o
-- hash SHA-256 (64 caracteres hex). Uso único e expiração obrigatória.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.invitations (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
    email           extensions.citext NOT NULL
                    CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    role_id         uuid NOT NULL REFERENCES public.roles (id) ON DELETE RESTRICT,
    token_hash      text NOT NULL UNIQUE CHECK (char_length(token_hash) = 64),
    status          public.invitation_status NOT NULL DEFAULT 'pending',
    invited_by      uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    accepted_by     uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    expires_at      timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
    accepted_at     timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT invitations_accepted_chk
        CHECK ((status = 'accepted') = (accepted_at IS NOT NULL)),
    CONSTRAINT invitations_accepted_by_chk
        CHECK (status <> 'accepted' OR accepted_by IS NOT NULL)
);

-- No máximo um convite pendente por e-mail em cada organização.
CREATE UNIQUE INDEX IF NOT EXISTS invitations_pending_uidx
    ON public.invitations (organization_id, email)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS invitations_organization_idx
    ON public.invitations (organization_id);

COMMENT ON TABLE public.invitations IS
    'Convites. Armazena apenas o hash do token (SHA-256). Espaços pessoais não recebem convites.';
