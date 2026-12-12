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
