-- =============================================================================
-- CORE 20261117000002 — profiles e user_settings
-- =============================================================================
-- profiles: extensão 1:1 de auth.users (não alteramos o schema auth).
-- user_settings: preferências pessoais do usuário (tema, notificações).
-- Idioma fica em profiles.locale; padrão pt-BR (i18n funcional na v1).
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.profiles (
    id                      uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    full_name               text CHECK (full_name IS NULL OR char_length(full_name) BETWEEN 1 AND 120),
    avatar_url              text,
    locale                  text NOT NULL DEFAULT 'pt-BR'
                            CHECK (locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
    email                   extensions.citext NOT NULL,

    -- Organização ativa na sessão. FK adicionada em 20261117000003.
    active_organization_id  uuid,

    -- Soft delete. Perfis nunca são apagados de verdade (auditoria e LGPD).
    deleted_at              timestamptz,
    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now()
);

-- Um e-mail ativo por perfil; perfis excluídos liberam o e-mail.
CREATE UNIQUE INDEX IF NOT EXISTS profiles_email_active_uidx
    ON public.profiles (email)
    WHERE deleted_at IS NULL;

COMMENT ON TABLE public.profiles IS
    'Dados públicos do usuário. 1:1 com auth.users. Soft delete via deleted_at.';

-- -----------------------------------------------------------------------------
-- user_settings
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_settings (
    user_id     uuid PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
    theme       text NOT NULL DEFAULT 'system'
                CHECK (theme IN ('system', 'light', 'dark')),
    preferences jsonb NOT NULL DEFAULT '{}'::jsonb
                CHECK (jsonb_typeof(preferences) = 'object'),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.user_settings IS
    'Preferências pessoais do usuário. Não é dado de organização.';
