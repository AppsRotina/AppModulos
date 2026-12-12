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
