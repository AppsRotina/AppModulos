/**
 * HARNESS LOCAL (não faz parte do módulo): organização ativa e permissões, com a
 * mesma superfície que o módulo usa no appBase (`activeOrgId`, `can`, `modules`,
 * `permissionsReady`). A decisão real é sempre do banco (has_permission).
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { env } from '../lib/env';
import { useAuth } from '../auth/AuthProvider';
import { MODULE_MANIFESTS } from '../modules/registry';

export interface Membership {
  organizationId: string;
  name: string;
  roleName: string;
}

interface OrgState {
  memberships: Membership[];
  activeOrgId: string | null;
  active: Membership | null;
  permissions: ReadonlySet<string>;
  modules: ReadonlySet<string>;
  permissionsReady: boolean;
  switchOrg: (organizationId: string) => void;
  can: (permission: string) => boolean;
}

const PERMISSION_KEYS = Array.from(new Set(MODULE_MANIFESTS.flatMap((m) => m.permissions)));
const OrgContext = createContext<OrgState | null>(null);

export function OrgProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<Set<string>>(new Set());
  const [modules, setModules] = useState<Set<string>>(new Set());
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const [listLoaded, setListLoaded] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setMemberships([]);
      setActiveOrgId(null);
      setPermissions(new Set());
      setModules(new Set());
      setListLoaded(true);
      return;
    }
    let cancelled = false;
    setListLoaded(false);
    supabase
      .from('organization_members')
      .select('organization_id, organizations(name, deleted_at), roles(name)')
      .eq('user_id', user.id)
      .then(({ data }) => {
        if (cancelled) return;
        const list = ((data ?? []) as any[])
          .filter((r) => r.organizations && r.organizations.deleted_at === null)
          .map((r) => ({ organizationId: r.organization_id as string, name: r.organizations.name as string, roleName: r.roles?.name ?? '' }));
        setMemberships(list);
        setActiveOrgId((cur) => {
          const saved = cur ?? sessionStorage.getItem('fin-harness-org');
          return saved && list.some((m) => m.organizationId === saved) ? saved : list[0]?.organizationId ?? null;
        });
        setListLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [user, authLoading]);

  useEffect(() => {
    if (!activeOrgId || !user) {
      setPermissions(new Set());
      setModules(new Set());
      return;
    }
    let cancelled = false;
    const perms = Promise.all(
      PERMISSION_KEYS.map(async (key) => {
        const { data } = await supabase.rpc('has_permission', { _organization_id: activeOrgId, _permission_key: key });
        return data === true ? key : null;
      }),
    );
    const mods = supabase
      .from('product_modules')
      .select('module_key')
      .eq('product_id', env.productId)
      .then(async ({ data }) => {
        const keys = ((data ?? []) as { module_key: string }[]).map((r) => r.module_key);
        const on = await Promise.all(
          keys.map(async (key) => {
            const { data: ok } = await supabase.rpc('org_module_enabled', { _organization_id: activeOrgId, _module: key });
            return ok === true ? key : null;
          }),
        );
        return on.filter((k): k is string => k !== null);
      });
    Promise.all([perms, mods]).then(([p, m]) => {
      if (cancelled) return;
      setPermissions(new Set(p.filter((k): k is string => k !== null)));
      setModules(new Set(m));
      setReadyFor(activeOrgId);
    });
    return () => {
      cancelled = true;
    };
  }, [activeOrgId, user]);

  const value = useMemo<OrgState>(() => ({
    memberships,
    activeOrgId,
    active: memberships.find((m) => m.organizationId === activeOrgId) ?? null,
    permissions,
    modules,
    permissionsReady: listLoaded && (activeOrgId === null || readyFor === activeOrgId),
    switchOrg: (id) => { sessionStorage.setItem('fin-harness-org', id); setActiveOrgId(id); },
    can: (permission) => permissions.has(permission),
  }), [memberships, activeOrgId, permissions, modules, listLoaded, readyFor]);

  return <OrgContext.Provider value={value}>{children}</OrgContext.Provider>;
}

export function useOrg(): OrgState {
  const ctx = useContext(OrgContext);
  if (!ctx) throw new Error('useOrg precisa estar dentro de OrgProvider');
  return ctx;
}
