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
