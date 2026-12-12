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
