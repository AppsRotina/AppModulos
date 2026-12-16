-- =============================================================================
-- APP FINANÇAS, parte 1-base: Base: usuários, lojas, papéis, permissões, convites e planos
-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.
-- Rode as partes na ordem: 1, 2a, 2b, 2c, 2d, 3, 4, 5, 6, 7, 8 e 9, uma vez cada, num projeto NOVO e vazio. Projeto que já tem algumas partes: rode só as que faltam, na ordem.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 20261117000001_core_extensions_enums.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- CORE 20261117000001 — Extensões e tipos enumerados
-- =============================================================================
-- Objetivo: instalar extensões e criar os ENUMs estáveis do CORE.
--
-- Decisão: ações de auditoria e chaves de permissão NÃO são ENUM. Módulos
-- precisam registrar novos valores sem migrar o CORE; por isso são TEXT com
-- CHECK de formato (ver 20261117000004 e 20261117000007).
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS extensions;

-- pgcrypto: gen_random_uuid() e digest() (hash de tokens de convite)
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- citext: e-mails case-insensitive
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA extensions;

-- Tipo de organização. 'personal' = espaço individual criado no cadastro.
DO $$ BEGIN
    CREATE TYPE public.organization_type AS ENUM ('personal', 'team', 'family');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- Estado do convite.
DO $$ BEGIN
    CREATE TYPE public.invitation_status AS ENUM ('pending', 'accepted', 'revoked', 'expired');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- Efeito de uma permissão individual: concede (allow) ou nega (deny).
-- Regra: deny sempre vence allow.
DO $$ BEGIN
    CREATE TYPE public.permission_effect AS ENUM ('allow', 'deny');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- auth.uid() encapsulado. Todas as políticas e funções usam public.auth_uid().
-- SECURITY DEFINER: o role authenticated não precisa de USAGE no schema auth.
CREATE OR REPLACE FUNCTION public.auth_uid()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- 20261117000002_core_profiles_settings.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20261117000003_core_organizations.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20261117000004_core_roles_permissions.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20261117000005_core_members.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20261117000006_core_invitations.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20261117000007_core_audit_logs.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- CORE 20261117000007 — audit_logs
-- =============================================================================
-- Histórico append-only de alterações importantes.
--  - Sem FK para organizations/profiles: o histórico sobrevive à exclusão.
--  - action no formato  dominio.acao  (ex.: member.role_changed). Módulos
--    podem registrar novas ações sem migrar o CORE.
--  - Escrita só pela função public.log_audit() e pelos triggers do CORE.
--    O bloqueio de UPDATE/DELETE via RLS é feito na etapa 2.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.audit_logs (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id uuid,
    actor_id        uuid,
    action          text NOT NULL
                    CHECK (action ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_.]*$'),
    target_type     text NOT NULL CHECK (char_length(target_type) BETWEEN 1 AND 60),
    target_id       text,
    metadata        jsonb NOT NULL DEFAULT '{}'::jsonb
                    CHECK (jsonb_typeof(metadata) = 'object'),
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_org_created_idx
    ON public.audit_logs (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_actor_idx
    ON public.audit_logs (actor_id);

COMMENT ON TABLE public.audit_logs IS
    'Auditoria append-only. Sem FKs de propósito, para preservar o histórico.';

-- ---------------------------------------------------------------------------
-- 20261117000008_core_functions_triggers.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- CORE 20261117000008 — funções, triggers e regras de integridade
-- =============================================================================
-- Responsabilidades:
--   - updated_at automático
--   - criação do perfil, configurações e espaço pessoal no cadastro
--   - sincronização de e-mail com auth.users
--   - integridade: papel dentro do escopo, espaço pessoal sem convites,
--     último proprietário protegido, dono do espaço pessoal protegido
--   - auditoria automática de organizações e membros
--
-- Todas as funções usam search_path vazio e nomes totalmente qualificados.
-- Autorização por papel (quem pode promover, convidar, remover) é a etapa 2.
-- =============================================================================

-- UUID fixo do papel do sistema 'owner' (ver 20261117000004).
-- Usado diretamente nas funções para evitar consulta extra.

-- -----------------------------------------------------------------------------
-- updated_at
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_set_updated_at ON public.profiles;
CREATE TRIGGER profiles_set_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS user_settings_set_updated_at ON public.user_settings;
CREATE TRIGGER user_settings_set_updated_at
    BEFORE UPDATE ON public.user_settings
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS organizations_set_updated_at ON public.organizations;
CREATE TRIGGER organizations_set_updated_at
    BEFORE UPDATE ON public.organizations
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS roles_set_updated_at ON public.roles;
CREATE TRIGGER roles_set_updated_at
    BEFORE UPDATE ON public.roles
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS organization_members_set_updated_at ON public.organization_members;
CREATE TRIGGER organization_members_set_updated_at
    BEFORE UPDATE ON public.organization_members
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS invitations_set_updated_at ON public.invitations;
CREATE TRIGGER invitations_set_updated_at
    BEFORE UPDATE ON public.invitations
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- log_audit: ponto único de escrita em audit_logs
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_audit(
    _organization_id uuid,
    _action          text,
    _target_type     text,
    _target_id       text,
    _metadata        jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
    INSERT INTO public.audit_logs (organization_id, actor_id, action, target_type, target_id, metadata)
    VALUES (_organization_id, public.auth_uid(), _action, _target_type, _target_id,
            COALESCE(_metadata, '{}'::jsonb));
$$;

-- Ninguém chama log_audit diretamente pela API; só os triggers do CORE.
REVOKE ALL ON FUNCTION public.log_audit(uuid, text, text, text, jsonb) FROM PUBLIC;

-- -----------------------------------------------------------------------------
-- Cadastro: perfil + configurações + espaço pessoal + membership de owner
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    _org_id uuid := gen_random_uuid();
    _name   text := NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), '');
    _locale text := COALESCE(NULLIF(NEW.raw_user_meta_data ->> 'locale', ''), 'pt-BR');
BEGIN
    INSERT INTO public.profiles (id, email, full_name, locale)
    VALUES (NEW.id, NEW.email, _name, _locale);

    INSERT INTO public.user_settings (user_id)
    VALUES (NEW.id);

    -- Espaço pessoal: organização de tipo 'personal' com o próprio usuário como dono.
    INSERT INTO public.organizations (id, type, name, slug, personal_owner_id, created_by)
    VALUES (
        _org_id,
        'personal',
        'Pessoal',
        'pessoal-' || substr(replace(NEW.id::text, '-', ''), 1, 12),
        NEW.id,
        NEW.id
    );

    INSERT INTO public.organization_members (organization_id, user_id, role_id)
    VALUES (_org_id, NEW.id, '00000000-0000-0000-0000-000000000001');

    UPDATE public.profiles
       SET active_organization_id = _org_id
     WHERE id = NEW.id;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- -----------------------------------------------------------------------------
-- Sincronização de e-mail: auth.users -> profiles
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_profile_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.profiles
       SET email = NEW.email
     WHERE id = NEW.id;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_email_changed ON auth.users;
CREATE TRIGGER on_auth_user_email_changed
    AFTER UPDATE OF email ON auth.users
    FOR EACH ROW
    WHEN (OLD.email IS DISTINCT FROM NEW.email)
    EXECUTE FUNCTION public.sync_profile_email();

-- -----------------------------------------------------------------------------
-- Integridade: papel precisa ser do sistema ou da mesma organização
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_member_role_scope()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM public.roles r
         WHERE r.id = NEW.role_id
           AND (r.is_system OR r.organization_id = NEW.organization_id)
    ) THEN
        RAISE EXCEPTION 'role_out_of_scope'
            USING ERRCODE = 'check_violation',
                  HINT = 'O papel precisa ser do sistema ou pertencer à mesma organização.';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS organization_members_role_scope ON public.organization_members;
CREATE TRIGGER organization_members_role_scope
    BEFORE INSERT OR UPDATE OF role_id, organization_id ON public.organization_members
    FOR EACH ROW EXECUTE FUNCTION public.guard_member_role_scope();

-- -----------------------------------------------------------------------------
-- Integridade: convites
--   - espaço pessoal não recebe convites
--   - papel dentro do escopo
--   - data de expiração futura na criação
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_invitation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.organizations o
         WHERE o.id = NEW.organization_id AND o.type = 'personal'
    ) THEN
        RAISE EXCEPTION 'personal_organization_no_invitations'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.roles r
         WHERE r.id = NEW.role_id
           AND (r.is_system OR r.organization_id = NEW.organization_id)
    ) THEN
        RAISE EXCEPTION 'role_out_of_scope'
            USING ERRCODE = 'check_violation';
    END IF;

    IF TG_OP = 'INSERT' AND NEW.expires_at <= now() THEN
        RAISE EXCEPTION 'invitation_expiration_in_past'
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS invitations_guard ON public.invitations;
CREATE TRIGGER invitations_guard
    BEFORE INSERT OR UPDATE OF organization_id, role_id ON public.invitations
    FOR EACH ROW EXECUTE FUNCTION public.guard_invitation();

-- -----------------------------------------------------------------------------
-- Integridade: proprietários
--   - o dono do espaço pessoal não pode ser removido nem rebaixado
--   - toda organização ativa mantém pelo menos um proprietário
--   - remoção de conta (perfil ausente ou excluído) e de organização
--     inteira (cascata) não são bloqueadas por estas regras
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_organization_members()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    _owner_role   constant uuid := '00000000-0000-0000-0000-000000000001';
    _org_type     public.organization_type;
    _personal_own uuid;
    _org_active   boolean;
    _profile_on   boolean;
    _other_owners integer;
BEGIN
    IF TG_OP = 'DELETE' THEN
        -- Encerramento de conta ou cascata de exclusão: não bloqueia.
        SELECT (p.deleted_at IS NULL) INTO _profile_on
          FROM public.profiles p WHERE p.id = OLD.user_id;
        IF NOT COALESCE(_profile_on, false) THEN
            RETURN OLD;
        END IF;

        SELECT (o.deleted_at IS NULL) INTO _org_active
          FROM public.organizations o WHERE o.id = OLD.organization_id;
        IF NOT COALESCE(_org_active, false) THEN
            RETURN OLD;
        END IF;
    END IF;

    IF TG_OP = 'DELETE' OR NEW.role_id IS DISTINCT FROM OLD.role_id THEN
        SELECT o.type, o.personal_owner_id
          INTO _org_type, _personal_own
          FROM public.organizations o
         WHERE o.id = OLD.organization_id;

        IF _org_type = 'personal' AND OLD.user_id = _personal_own THEN
            RAISE EXCEPTION 'personal_owner_immutable'
                USING ERRCODE = 'check_violation',
                      HINT = 'O dono do espaço pessoal não pode ser removido nem rebaixado.';
        END IF;
    END IF;

    IF OLD.role_id = _owner_role
       AND (TG_OP = 'DELETE' OR NEW.role_id IS DISTINCT FROM _owner_role) THEN
        SELECT count(*) INTO _other_owners
          FROM public.organization_members m
         WHERE m.organization_id = OLD.organization_id
           AND m.role_id = _owner_role
           AND m.user_id <> OLD.user_id;

        IF _other_owners = 0 THEN
            RAISE EXCEPTION 'last_owner'
                USING ERRCODE = 'check_violation',
                      HINT = 'Toda organização precisa de pelo menos um proprietário.';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS organization_members_guard ON public.organization_members;
CREATE TRIGGER organization_members_guard
    BEFORE UPDATE OR DELETE ON public.organization_members
    FOR EACH ROW EXECUTE FUNCTION public.guard_organization_members();

-- -----------------------------------------------------------------------------
-- Auditoria automática
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_organization_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM public.log_audit(NEW.id, 'organization.created', 'organization', NEW.id::text,
            jsonb_build_object('type', NEW.type));
    ELSIF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
        PERFORM public.log_audit(NEW.id, 'organization.deleted', 'organization', NEW.id::text, '{}'::jsonb);
    ELSIF NEW.name IS DISTINCT FROM OLD.name OR NEW.slug IS DISTINCT FROM OLD.slug THEN
        PERFORM public.log_audit(NEW.id, 'organization.updated', 'organization', NEW.id::text,
            jsonb_build_object('name', NEW.name, 'slug', NEW.slug));
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS organizations_audit ON public.organizations;
CREATE TRIGGER organizations_audit
    AFTER INSERT OR UPDATE ON public.organizations
    FOR EACH ROW EXECUTE FUNCTION public.audit_organization_changes();

CREATE OR REPLACE FUNCTION public.audit_member_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM public.log_audit(NEW.organization_id, 'member.joined', 'member', NEW.user_id::text,
            jsonb_build_object('role_id', NEW.role_id));
    ELSIF TG_OP = 'UPDATE' THEN
        PERFORM public.log_audit(NEW.organization_id, 'member.role_changed', 'member', NEW.user_id::text,
            jsonb_build_object('from_role_id', OLD.role_id, 'to_role_id', NEW.role_id));
    ELSE
        PERFORM public.log_audit(OLD.organization_id, 'member.removed', 'member', OLD.user_id::text,
            jsonb_build_object('role_id', OLD.role_id));
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS organization_members_audit_insert ON public.organization_members;
CREATE TRIGGER organization_members_audit_insert
    AFTER INSERT ON public.organization_members
    FOR EACH ROW EXECUTE FUNCTION public.audit_member_changes();

DROP TRIGGER IF EXISTS organization_members_audit_update ON public.organization_members;
CREATE TRIGGER organization_members_audit_update
    AFTER UPDATE ON public.organization_members
    FOR EACH ROW
    WHEN (OLD.role_id IS DISTINCT FROM NEW.role_id)
    EXECUTE FUNCTION public.audit_member_changes();

DROP TRIGGER IF EXISTS organization_members_audit_delete ON public.organization_members;
CREATE TRIGGER organization_members_audit_delete
    AFTER DELETE ON public.organization_members
    FOR EACH ROW EXECUTE FUNCTION public.audit_member_changes();

-- ---------------------------------------------------------------------------
-- 20261118000001_core_rls_helpers.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- CORE 20261118000001 — funções de decisão, catálogo mínimo e papéis de acesso
-- =============================================================================
-- Estas funções são a fonte única de decisão de autorização. As políticas RLS
-- (20261118000002) e as RPCs (20261118000003) chamam estas funções.
--
-- Regras (ver ARQUITETURA.md, seção 5):
--   1. membro ativo da organização (organização não excluída)
--   2. permissão negada individualmente  -> false (deny vence)
--   3. permissão concedida individualmente -> true
--   4. permissão do papel -> true
--   5. caso contrário -> false
-- A condição 2 do modelo (plano liberar o módulo) entra na etapa 4.
--
-- Hierarquia dos papéis do sistema (role_rank), usada para impedir que alguém
-- atribua, altere ou remova um papel acima do seu. Papéis personalizados têm
-- rank 0: só owner/admin os atribuem e só podem gerenciar rank 0.
-- =============================================================================

-- Roles de acesso do Supabase. Já existem no Supabase; criados aqui para que
-- as migrações também rodem em ambientes locais de teste.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
    END IF;
END $$;

GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- -----------------------------------------------------------------------------
-- Catálogo core (o restante é carregado pelos módulos na etapa 3/8)
-- -----------------------------------------------------------------------------
INSERT INTO public.permissions (key, module, description) VALUES
    ('core.organization.read',   'core', 'Ver dados da organização'),
    ('core.organization.update', 'core', 'Editar dados da organização'),
    ('core.organization.delete', 'core', 'Excluir a organização'),
    ('core.members.read',        'core', 'Ver membros'),
    ('core.members.update',      'core', 'Alterar papel de membros'),
    ('core.members.delete',      'core', 'Remover membros'),
    ('core.members.admin',       'core', 'Conceder ou negar permissões individuais'),
    ('core.invitations.read',    'core', 'Ver convites'),
    ('core.invitations.create',  'core', 'Criar convites'),
    ('core.invitations.delete',  'core', 'Revogar convites'),
    ('core.roles.read',          'core', 'Ver papéis'),
    ('core.roles.create',        'core', 'Criar papéis personalizados'),
    ('core.roles.update',        'core', 'Editar papéis personalizados'),
    ('core.roles.delete',        'core', 'Excluir papéis personalizados'),
    ('core.audit.read',          'core', 'Ver histórico de auditoria')
ON CONFLICT (key) DO NOTHING;

-- Permissões dos papéis do sistema.
--   owner:  tudo
--   admin:  tudo, exceto excluir a organização
--   member: leitura básica
--   viewer: leitura básica (módulos darão mais permissões na etapa 8)
INSERT INTO public.role_permissions (role_id, permission_key)
SELECT r.id, p.key
  FROM public.roles r
  JOIN public.permissions p ON p.module = 'core'
 WHERE r.is_system AND r.key = 'owner'
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_key)
SELECT r.id, p.key
  FROM public.roles r
  JOIN public.permissions p ON p.module = 'core'
 WHERE r.is_system AND r.key = 'admin'
   AND p.key <> 'core.organization.delete'
ON CONFLICT DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_key)
SELECT r.id, p.key
  FROM public.roles r
  JOIN public.permissions p ON p.key IN (
        'core.organization.read', 'core.members.read', 'core.roles.read')
 WHERE r.is_system AND r.key IN ('member', 'viewer')
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- role_rank: rank de um papel (0 para personalizados)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.role_rank(_role_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(
        (SELECT CASE r.key
                    WHEN 'owner'  THEN 4
                    WHEN 'admin'  THEN 3
                    WHEN 'member' THEN 2
                    WHEN 'viewer' THEN 1
                    ELSE 0
                END
           FROM public.roles r
          WHERE r.id = _role_id AND r.is_system),
        0);
$$;

-- -----------------------------------------------------------------------------
-- is_member_of: usuário atual é membro de uma organização ativa
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_member_of(_organization_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.organization_members m
          JOIN public.organizations o ON o.id = m.organization_id
         WHERE m.organization_id = _organization_id
           AND m.user_id = public.auth_uid()
           AND o.deleted_at IS NULL
    );
$$;

-- -----------------------------------------------------------------------------
-- actor_rank: maior rank do usuário atual na organização (0 se não for membro)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.actor_rank(_organization_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(MAX(public.role_rank(m.role_id)), 0)
      FROM public.organization_members m
      JOIN public.organizations o ON o.id = m.organization_id
     WHERE m.organization_id = _organization_id
       AND m.user_id = public.auth_uid()
       AND o.deleted_at IS NULL;
$$;

-- -----------------------------------------------------------------------------
-- member_rank: rank do papel de um membro específico
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.member_rank(_organization_id uuid, _user_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(MAX(public.role_rank(m.role_id)), 0)
      FROM public.organization_members m
     WHERE m.organization_id = _organization_id
       AND m.user_id = _user_id;
$$;

-- -----------------------------------------------------------------------------
-- has_permission: decisão central de autorização
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_permission(_organization_id uuid, _permission_key text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    _uid uuid := public.auth_uid();
BEGIN
    IF _uid IS NULL OR NOT public.is_member_of(_organization_id) THEN
        RETURN false;
    END IF;

    -- deny individual vence qualquer concessão
    IF EXISTS (
        SELECT 1 FROM public.member_permissions mp
         WHERE mp.organization_id = _organization_id
           AND mp.user_id = _uid
           AND mp.permission_key = _permission_key
           AND mp.effect = 'deny'
    ) THEN
        RETURN false;
    END IF;

    -- concessão individual
    IF EXISTS (
        SELECT 1 FROM public.member_permissions mp
         WHERE mp.organization_id = _organization_id
           AND mp.user_id = _uid
           AND mp.permission_key = _permission_key
           AND mp.effect = 'allow'
    ) THEN
        RETURN true;
    END IF;

    -- permissão do papel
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
-- shares_organization_with: dois usuários estão numa mesma organização ativa
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.shares_organization_with(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.organization_members me
          JOIN public.organization_members them
            ON them.organization_id = me.organization_id
          JOIN public.organizations o ON o.id = me.organization_id
         WHERE me.user_id = public.auth_uid()
           AND them.user_id = _user_id
           AND o.deleted_at IS NULL
    );
$$;

-- ---------------------------------------------------------------------------
-- 20261118000002_core_rls_policies.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- CORE 20261118000002 — RLS, políticas e grants
-- =============================================================================
-- Princípios:
--   - anon não tem acesso a nenhuma tabela do CORE.
--   - authenticated tem só os grants mínimos; RLS filtra as linhas.
--   - Escritas que exigem regra especial (criar organização, criar convite,
--     aceitar convite, trocar organização ativa) passam pelas RPCs da 0003.
--   - As tabelas NÃO usam FORCE ROW LEVEL SECURITY: o dono (migrações e
--     funções SECURITY DEFINER) continua bypassando RLS, o que evita
--     recursão nas próprias políticas.
-- =============================================================================

-- Começa de zero para authenticated/anon nas tabelas do CORE.
REVOKE ALL ON public.profiles, public.user_settings, public.organizations,
              public.permissions, public.roles, public.role_permissions,
              public.organization_members, public.member_permissions,
              public.invitations, public.audit_logs
    FROM anon, authenticated;

ALTER TABLE public.profiles             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_permissions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs           ENABLE ROW LEVEL SECURITY;

-- =============================================================================
-- profiles
--   Vê o próprio perfil e perfis de quem compartilha uma organização ativa.
--   Atualiza apenas nome, avatar e idioma. E-mail vem de auth.users.
--   Organização ativa muda só pela RPC set_active_organization.
-- =============================================================================
DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select ON public.profiles
    FOR SELECT TO authenticated
    USING (
        deleted_at IS NULL
        AND (id = public.auth_uid() OR public.shares_organization_with(id))
    );

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles
    FOR UPDATE TO authenticated
    USING (id = public.auth_uid() AND deleted_at IS NULL)
    WITH CHECK (id = public.auth_uid() AND deleted_at IS NULL);

GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (full_name, avatar_url, locale) ON public.profiles TO authenticated;

-- =============================================================================
-- user_settings: somente o próprio usuário
-- =============================================================================
DROP POLICY IF EXISTS user_settings_select_self ON public.user_settings;
CREATE POLICY user_settings_select_self ON public.user_settings
    FOR SELECT TO authenticated
    USING (user_id = public.auth_uid());

DROP POLICY IF EXISTS user_settings_update_self ON public.user_settings;
CREATE POLICY user_settings_update_self ON public.user_settings
    FOR UPDATE TO authenticated
    USING (user_id = public.auth_uid())
    WITH CHECK (user_id = public.auth_uid());

GRANT SELECT ON public.user_settings TO authenticated;
GRANT UPDATE (theme, preferences) ON public.user_settings TO authenticated;

-- =============================================================================
-- organizations
--   Leitura: membros ativos. Criação: RPC create_organization.
--   Edição: core.organization.update. Exclusão (soft delete via deleted_at):
--   core.organization.delete, verificada pelo trigger da 0003.
-- =============================================================================
DROP POLICY IF EXISTS organizations_select ON public.organizations;
CREATE POLICY organizations_select ON public.organizations
    FOR SELECT TO authenticated
    USING (public.is_member_of(id));

DROP POLICY IF EXISTS organizations_update ON public.organizations;
CREATE POLICY organizations_update ON public.organizations
    FOR UPDATE TO authenticated
    USING (public.has_permission(id, 'core.organization.update'))
    WITH CHECK (public.has_permission(id, 'core.organization.update'));

GRANT SELECT ON public.organizations TO authenticated;
GRANT UPDATE (name, deleted_at) ON public.organizations TO authenticated;

-- =============================================================================
-- permissions: catálogo público para usuários autenticados (somente leitura)
-- =============================================================================
DROP POLICY IF EXISTS permissions_select ON public.permissions;
CREATE POLICY permissions_select ON public.permissions
    FOR SELECT TO authenticated
    USING (true);

GRANT SELECT ON public.permissions TO authenticated;

-- =============================================================================
-- roles
--   Papéis do sistema: visíveis a todos. Personalizados: só a própria organização.
--   Escrita: só em papéis personalizados e com a permissão correspondente.
--   Papéis do sistema nunca são alterados por usuários.
-- =============================================================================
DROP POLICY IF EXISTS roles_select ON public.roles;
CREATE POLICY roles_select ON public.roles
    FOR SELECT TO authenticated
    USING (is_system OR public.is_member_of(organization_id));

DROP POLICY IF EXISTS roles_insert ON public.roles;
CREATE POLICY roles_insert ON public.roles
    FOR INSERT TO authenticated
    WITH CHECK (
        NOT is_system
        AND organization_id IS NOT NULL
        AND public.has_permission(organization_id, 'core.roles.create')
    );

DROP POLICY IF EXISTS roles_update ON public.roles;
CREATE POLICY roles_update ON public.roles
    FOR UPDATE TO authenticated
    USING (NOT is_system AND public.has_permission(organization_id, 'core.roles.update'))
    WITH CHECK (NOT is_system AND public.has_permission(organization_id, 'core.roles.update'));

DROP POLICY IF EXISTS roles_delete ON public.roles;
CREATE POLICY roles_delete ON public.roles
    FOR DELETE TO authenticated
    USING (NOT is_system AND public.has_permission(organization_id, 'core.roles.delete'));

GRANT SELECT ON public.roles TO authenticated;
GRANT INSERT (organization_id, key, name, is_system) ON public.roles TO authenticated;
GRANT UPDATE (name) ON public.roles TO authenticated;
GRANT DELETE ON public.roles TO authenticated;

-- =============================================================================
-- role_permissions
--   Só papéis personalizados, e só permissões que o próprio usuário possui
--   (ninguém concede acima do que tem).
-- =============================================================================
DROP POLICY IF EXISTS role_permissions_select ON public.role_permissions;
CREATE POLICY role_permissions_select ON public.role_permissions
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.roles r
             WHERE r.id = role_permissions.role_id
               AND (r.is_system OR public.is_member_of(r.organization_id))
        )
    );

DROP POLICY IF EXISTS role_permissions_insert ON public.role_permissions;
CREATE POLICY role_permissions_insert ON public.role_permissions
    FOR INSERT TO authenticated
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.roles r
             WHERE r.id = role_permissions.role_id
               AND NOT r.is_system
               AND public.has_permission(r.organization_id, 'core.roles.update')
               AND public.has_permission(r.organization_id, role_permissions.permission_key)
        )
    );

DROP POLICY IF EXISTS role_permissions_delete ON public.role_permissions;
CREATE POLICY role_permissions_delete ON public.role_permissions
    FOR DELETE TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.roles r
             WHERE r.id = role_permissions.role_id
               AND NOT r.is_system
               AND public.has_permission(r.organization_id, 'core.roles.update')
        )
    );

GRANT SELECT, INSERT, DELETE ON public.role_permissions TO authenticated;

-- =============================================================================
-- organization_members
--   Leitura: membros da organização.
--   Criação: só via aceite de convite (RPC accept_invitation).
--   Troca de papel: quem tem core.members.update, sobre alguém de rank igual
--     ou inferior, sem alterar o próprio papel, e sem atribuir rank acima do seu.
--   Remoção: a própria pessoa (sair) ou quem tem core.members.delete, sobre
--     alguém de rank igual ou inferior. Último owner é protegido pelo trigger.
-- =============================================================================
DROP POLICY IF EXISTS members_select ON public.organization_members;
CREATE POLICY members_select ON public.organization_members
    FOR SELECT TO authenticated
    USING (public.is_member_of(organization_id));

DROP POLICY IF EXISTS members_update_role ON public.organization_members;
CREATE POLICY members_update_role ON public.organization_members
    FOR UPDATE TO authenticated
    USING (
        public.has_permission(organization_id, 'core.members.update')
        AND user_id <> public.auth_uid()
        AND public.actor_rank(organization_id) >= public.role_rank(role_id)
    )
    WITH CHECK (
        public.has_permission(organization_id, 'core.members.update')
        AND user_id <> public.auth_uid()
        AND public.actor_rank(organization_id) >= public.role_rank(role_id)
    );

DROP POLICY IF EXISTS members_delete ON public.organization_members;
CREATE POLICY members_delete ON public.organization_members
    FOR DELETE TO authenticated
    USING (
        user_id = public.auth_uid()
        OR (
            public.has_permission(organization_id, 'core.members.delete')
            AND public.actor_rank(organization_id) >= public.role_rank(role_id)
        )
    );

GRANT SELECT ON public.organization_members TO authenticated;
GRANT UPDATE (role_id) ON public.organization_members TO authenticated;
GRANT DELETE ON public.organization_members TO authenticated;

-- =============================================================================
-- member_permissions
--   Leitura: a própria pessoa ou quem vê membros.
--   Escrita: core.members.admin, sobre alguém de rank igual ou inferior,
--   nunca em si mesmo, e só com permissões que o próprio usuário possui.
-- =============================================================================
DROP POLICY IF EXISTS member_permissions_select ON public.member_permissions;
CREATE POLICY member_permissions_select ON public.member_permissions
    FOR SELECT TO authenticated
    USING (
        user_id = public.auth_uid()
        OR public.has_permission(organization_id, 'core.members.read')
    );

DROP POLICY IF EXISTS member_permissions_write ON public.member_permissions;
CREATE POLICY member_permissions_write ON public.member_permissions
    FOR ALL TO authenticated
    USING (
        public.has_permission(organization_id, 'core.members.admin')
        AND user_id <> public.auth_uid()
        AND public.actor_rank(organization_id) >= public.member_rank(organization_id, user_id)
    )
    WITH CHECK (
        public.has_permission(organization_id, 'core.members.admin')
        AND user_id <> public.auth_uid()
        AND public.actor_rank(organization_id) >= public.member_rank(organization_id, user_id)
        AND public.has_permission(organization_id, permission_key)
    );

GRANT SELECT, INSERT, DELETE ON public.member_permissions TO authenticated;
GRANT UPDATE (effect) ON public.member_permissions TO authenticated;

-- =============================================================================
-- invitations
--   Leitura: core.invitations.read. Criação: RPC create_invitation (gera o token).
--   Revogação: core.invitations.delete, mudando status para 'revoked'.
--   Aceite: somente pela RPC accept_invitation.
-- =============================================================================
DROP POLICY IF EXISTS invitations_select ON public.invitations;
CREATE POLICY invitations_select ON public.invitations
    FOR SELECT TO authenticated
    USING (public.has_permission(organization_id, 'core.invitations.read'));

DROP POLICY IF EXISTS invitations_revoke ON public.invitations;
CREATE POLICY invitations_revoke ON public.invitations
    FOR UPDATE TO authenticated
    USING (
        status = 'pending'
        AND public.has_permission(organization_id, 'core.invitations.delete')
    )
    WITH CHECK (
        status = 'revoked'
        AND public.has_permission(organization_id, 'core.invitations.delete')
    );

GRANT SELECT ON public.invitations TO authenticated;
GRANT UPDATE (status) ON public.invitations TO authenticated;

-- =============================================================================
-- audit_logs
--   Leitura: core.audit.read da própria organização.
--   Sem nenhuma permissão de escrita para authenticated. A escrita é feita
--   pela função log_audit (dona da tabela) e pelos triggers.
--   Imutabilidade (UPDATE/DELETE/TRUNCATE) é garantida pelo trigger da 0003.
-- =============================================================================
DROP POLICY IF EXISTS audit_logs_select ON public.audit_logs;
CREATE POLICY audit_logs_select ON public.audit_logs
    FOR SELECT TO authenticated
    USING (
        organization_id IS NOT NULL
        AND public.has_permission(organization_id, 'core.audit.read')
    );

GRANT SELECT ON public.audit_logs TO authenticated;

-- Permissões de execução das funções de decisão (usadas pelas políticas).
GRANT EXECUTE ON FUNCTION public.auth_uid(), public.role_rank(uuid),
    public.is_member_of(uuid), public.actor_rank(uuid), public.member_rank(uuid, uuid),
    public.has_permission(uuid, text), public.shares_organization_with(uuid)
    TO authenticated;

-- ---------------------------------------------------------------------------
-- 20261118000003_core_rpc_guards.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- CORE 20261118000003 — RPCs de escrita especial e guards
-- =============================================================================
-- RPCs (SECURITY DEFINER, search_path vazio, valor de auth.uid() obrigatório):
--   create_organization(name, slug, type)     -> cria organização e owner
--   set_active_organization(org_id)           -> troca o contexto da sessão
--   create_invitation(org_id, email, role_id) -> gera token e devolve uma vez
--   accept_invitation(token)                  -> aceita o convite (e-mail confere)
--
-- Guards e auditoria:
--   - soft delete de organização exige core.organization.delete
--   - espaço pessoal não pode ser excluído nem ter tipo alterado
--   - audit_logs é append-only (UPDATE, DELETE e TRUNCATE bloqueados)
--   - convites criados, revogados e aceitos são auditados
--
-- Hash do token: sha256 nativo do Postgres (>= 11), sem depender de pgcrypto.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- create_organization
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_organization(
    _name text,
    _slug text,
    _type public.organization_type
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    _uid    uuid := public.auth_uid();
    _org_id uuid := gen_random_uuid();
BEGIN
    IF _uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;

    IF _type = 'personal' THEN
        RAISE EXCEPTION 'personal_organization_is_automatic' USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO public.organizations (id, type, name, slug, created_by)
    VALUES (_org_id, _type, _name, _slug, _uid);

    INSERT INTO public.organization_members (organization_id, user_id, role_id)
    VALUES (_org_id, _uid, '00000000-0000-0000-0000-000000000001');

    RETURN _org_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_organization(text, text, public.organization_type) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_organization(text, text, public.organization_type) TO authenticated;

-- -----------------------------------------------------------------------------
-- set_active_organization
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_active_organization(_organization_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF public.auth_uid() IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;

    IF NOT public.is_member_of(_organization_id) THEN
        RAISE EXCEPTION 'not_a_member' USING ERRCODE = '42501';
    END IF;

    UPDATE public.profiles
       SET active_organization_id = _organization_id
     WHERE id = public.auth_uid();
END;
$$;

REVOKE ALL ON FUNCTION public.set_active_organization(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_active_organization(uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- create_invitation
--   Retorna o token em claro UMA vez. Só o hash é gravado.
--   Papel precisa ser igual ou inferior ao do usuário que convida.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_invitation(
    _organization_id uuid,
    _email           text,
    _role_id         uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    _uid   uuid := public.auth_uid();
    _mail  text := lower(btrim(_email));
    _token text;
BEGIN
    IF _uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;

    IF NOT public.has_permission(_organization_id, 'core.invitations.create') THEN
        RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;

    IF public.role_rank(_role_id) > public.actor_rank(_organization_id) THEN
        RAISE EXCEPTION 'role_above_own_rank' USING ERRCODE = '42501';
    END IF;

    -- 256 bits a partir de dois UUIDs v4 (122 bits aleatórios cada).
    _token := replace(gen_random_uuid()::text, '-', '')
           || replace(gen_random_uuid()::text, '-', '');

    BEGIN
        INSERT INTO public.invitations (organization_id, email, role_id, token_hash, invited_by)
        VALUES (
            _organization_id,
            _mail,
            _role_id,
            encode(sha256(convert_to(_token, 'UTF8')), 'hex'),
            _uid
        );
    EXCEPTION
        WHEN unique_violation THEN
            RAISE EXCEPTION 'invitation_already_pending' USING ERRCODE = 'unique_violation';
    END;

    RETURN _token;
END;
$$;

REVOKE ALL ON FUNCTION public.create_invitation(uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_invitation(uuid, text, uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- accept_invitation
--   Mensagem de erro genérica para token inválido, expirado, revogado ou
--   e-mail que não confere: não revela qual dos casos aconteceu.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_invitation(_token text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    _uid   uuid := public.auth_uid();
    _email text;
    _inv   public.invitations%ROWTYPE;
BEGIN
    IF _uid IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;

    SELECT p.email::text INTO _email
      FROM public.profiles p
     WHERE p.id = _uid AND p.deleted_at IS NULL;

    SELECT i.* INTO _inv
      FROM public.invitations i
      JOIN public.organizations o ON o.id = i.organization_id
     WHERE i.token_hash = encode(sha256(convert_to(_token, 'UTF8')), 'hex')
       AND i.status = 'pending'
       AND i.expires_at > now()
       AND o.deleted_at IS NULL
       FOR UPDATE OF i;

    IF NOT FOUND OR lower(_inv.email::text) <> lower(_email) THEN
        RAISE EXCEPTION 'invitation_invalid' USING ERRCODE = 'P0001';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.organization_members m
         WHERE m.organization_id = _inv.organization_id AND m.user_id = _uid
    ) THEN
        RAISE EXCEPTION 'already_member' USING ERRCODE = 'unique_violation';
    END IF;

    INSERT INTO public.organization_members (organization_id, user_id, role_id, invited_by)
    VALUES (_inv.organization_id, _uid, _inv.role_id, _inv.invited_by);

    UPDATE public.invitations
       SET status = 'accepted', accepted_at = now(), accepted_by = _uid
     WHERE id = _inv.id;

    RETURN _inv.organization_id;
END;
$$;

REVOKE ALL ON FUNCTION public.accept_invitation(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_invitation(text) TO authenticated;

-- -----------------------------------------------------------------------------
-- Guard: alterações em organizations
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_organization_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.type IS DISTINCT FROM OLD.type
       OR NEW.personal_owner_id IS DISTINCT FROM OLD.personal_owner_id THEN
        RAISE EXCEPTION 'organization_type_immutable' USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
        IF OLD.type = 'personal' AND NEW.deleted_at IS NOT NULL THEN
            RAISE EXCEPTION 'personal_organization_undeletable' USING ERRCODE = 'check_violation';
        END IF;

        -- Usuários reais precisam da permissão. Migrações e cascatas (sem uid) não.
        IF public.auth_uid() IS NOT NULL
           AND NOT public.has_permission(OLD.id, 'core.organization.delete') THEN
            RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS organizations_guard_update ON public.organizations;
CREATE TRIGGER organizations_guard_update
    BEFORE UPDATE ON public.organizations
    FOR EACH ROW EXECUTE FUNCTION public.guard_organization_update();

-- -----------------------------------------------------------------------------
-- Auditoria de convites
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_invitation_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM public.log_audit(NEW.organization_id, 'invitation.created', 'invitation',
            NEW.id::text, jsonb_build_object('email', NEW.email, 'role_id', NEW.role_id));
    ELSIF NEW.status = 'revoked' AND OLD.status = 'pending' THEN
        PERFORM public.log_audit(NEW.organization_id, 'invitation.revoked', 'invitation',
            NEW.id::text, '{}'::jsonb);
    ELSIF NEW.status = 'accepted' AND OLD.status = 'pending' THEN
        PERFORM public.log_audit(NEW.organization_id, 'invitation.accepted', 'invitation',
            NEW.id::text, jsonb_build_object('accepted_by', NEW.accepted_by));
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS invitations_audit_insert ON public.invitations;
CREATE TRIGGER invitations_audit_insert
    AFTER INSERT ON public.invitations
    FOR EACH ROW EXECUTE FUNCTION public.audit_invitation_changes();

DROP TRIGGER IF EXISTS invitations_audit_update ON public.invitations;
CREATE TRIGGER invitations_audit_update
    AFTER UPDATE OF status ON public.invitations
    FOR EACH ROW
    WHEN (OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION public.audit_invitation_changes();

-- -----------------------------------------------------------------------------
-- audit_logs: append-only para todos os papéis, inclusive o dono da tabela
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.forbid_audit_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs_append_only' USING ERRCODE = 'insufficient_privilege';
END;
$$;

DROP TRIGGER IF EXISTS audit_logs_no_update_delete ON public.audit_logs;
CREATE TRIGGER audit_logs_no_update_delete
    BEFORE UPDATE OR DELETE ON public.audit_logs
    FOR EACH ROW EXECUTE FUNCTION public.forbid_audit_change();

DROP TRIGGER IF EXISTS audit_logs_no_truncate ON public.audit_logs;
CREATE TRIGGER audit_logs_no_truncate
    BEFORE TRUNCATE ON public.audit_logs
    FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_audit_change();

-- ---------------------------------------------------------------------------
-- 20261119000001_core_plans_modules.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20261119000002_core_entitlements.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20261120000001_core_subscription_sync.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20261121000001_core_checkout.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 20261121000002_product_base_projetos.sql
-- ---------------------------------------------------------------------------
-- Gerado por scripts/new-product.mjs para o produto base-projetos.
INSERT INTO public.products (id, name) VALUES
  ('base-projetos', 'Base Projetos')
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;

INSERT INTO public.plans (id, product_id, name, price_amount, currency_id, is_active) VALUES
  ('free', 'base-projetos', 'Gratuito', 0, 'BRL', true),
  ('pro', 'base-projetos', 'Profissional', 49.90, 'BRL', true)
ON CONFLICT (id) DO UPDATE SET product_id = EXCLUDED.product_id, name = EXCLUDED.name,
  price_amount = EXCLUDED.price_amount, currency_id = EXCLUDED.currency_id, is_active = true;

DELETE FROM public.plan_modules WHERE plan_id = 'pro';
DELETE FROM public.product_modules WHERE product_id = 'base-projetos';

-- ---------------------------------------------------------------------------
-- 20261123000001_core_single_subscription.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- CORE 20261123000001 — uma assinatura autorizada por organização
-- =============================================================================
-- Impede criar uma nova assinatura enquanto a organização já tem uma
-- autorizada. Sem isso, duas autorizações no Mercado Pago gerariam duas
-- cobranças recorrentes (o cancelamento da anterior, feito no banco, não
-- cancela a cobrança no provedor).
-- =============================================================================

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

    IF EXISTS (
        SELECT 1 FROM public.subscriptions s
         WHERE s.organization_id = _organization_id
           AND s.status = 'authorized'
    ) THEN
        RAISE EXCEPTION 'already_subscribed' USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO public.subscriptions (organization_id, plan_id, status)
    VALUES (_organization_id, _plan_id, 'pending')
    RETURNING id INTO _id;

    RETURN _id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_pending_subscription(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_pending_subscription(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 20261125000002_core_product_gate.sql
-- ---------------------------------------------------------------------------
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
