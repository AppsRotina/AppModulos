/**
 * ORGANIZAÇÃO ATIVA E PERMISSÕES DO APP INDEPENDENTE (não faz parte do módulo).
 * Mesma superfície que o módulo usa no appBase: `activeOrgId`, `can`, `modules`,
 * `permissionsReady`. A decisão real é sempre do banco (has_permission).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { callBilling } from '../lib/billing';
import { useAuth } from '../auth/AuthProvider';

export interface Membership {
  organizationId: string;
  name: string;
  type: 'personal' | 'team' | 'family';
  roleKey: string;
  roleName: string;
  plan_type?: string | null;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  subscription_status?: string | null;
  next_billing_date?: string | null;
  payment_method?: string | null;
}

const STORAGE_KEY = 'modula.org';

/** Pode registrar: trial ainda válido ou assinatura ativa. Sem isso, o espaço fica só para consulta. */
export function planAllowsWriting(m: Membership | null): boolean {
  if (!m) return true;
  if (m.plan_type === 'modula') {
    if (m.subscription_status === 'active') return true;
    // cancelada: o período já pago continua valendo até a data da próxima cobrança
    if (m.subscription_status === 'canceled' && m.next_billing_date) return new Date(`${m.next_billing_date}T23:59:59`) >= new Date();
    return false;
  }
  if (m.plan_type === 'trial') return !m.trial_ends_at || new Date(m.trial_ends_at) > new Date();
  return false;
}

interface OrgState {
  memberships: Membership[];
  activeOrgId: string | null;
  active: Membership | null;
  permissions: ReadonlySet<string>;
  modules: ReadonlySet<string>;
  permissionsReady: boolean;
  switchOrg: (organizationId: string) => void;
  /** Recarrega a lista de organizações (depois de criar uma loja ou aceitar um convite). */
  reload: (selectOrgId?: string) => void;
  /** Reconsulta permissões e módulos (depois de ligar o módulo). */
  refreshAccess: () => void;
  can: (permission: string) => boolean;
  /** false quando o espaço está só para consulta (trial vencido ou assinatura inativa). */
  writable: boolean;
}

const OrgContext = createContext<OrgState | null>(null);

export function OrgProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<Set<string>>(new Set());
  const [modules, setModules] = useState<Set<string>>(new Set());
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const [listLoaded, setListLoaded] = useState(false);
  const loadedFor = useRef<string | null>(null);
  const [listVersion, setListVersion] = useState(0);
  const [accessVersion, setAccessVersion] = useState(0);
  const forced = useRef<string | null>(null);
  const activeRef = useRef<string | null>(null);
  activeRef.current = activeOrgId;

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setMemberships([]);
      setActiveOrgId(null);
      setPermissions(new Set());
      setModules(new Set());
      setListLoaded(true);
      loadedFor.current = null;
      return;
    }
    let cancelled = false;
    // só mostra "carregando" na primeira vez de cada pessoa; recarregar a lista atualiza por baixo, sem trocar a tela
    if (loadedFor.current !== user.id) setListLoaded(false);
    loadedFor.current = user.id;
    supabase
      .from('organization_members')
      .select('organization_id, organizations(name, type, deleted_at, plan_type, trial_started_at, trial_ends_at, subscription_status, next_billing_date, payment_method), roles(key, name)')
      .eq('user_id', user.id)
      .then(({ data }) => {
        if (cancelled) return;
        const list: Membership[] = ((data ?? []) as any[])
          .filter((r) => r.organizations && r.organizations.deleted_at === null)
          .map((r) => ({
            organizationId: r.organization_id,
            name: r.organizations.name,
            type: r.organizations.type,
            roleKey: r.roles?.key ?? '',
            roleName: r.roles?.name ?? '',
            plan_type: r.organizations.plan_type ?? null,
            trial_started_at: r.organizations.trial_started_at ?? null,
            trial_ends_at: r.organizations.trial_ends_at ?? null,
            subscription_status: r.organizations.subscription_status ?? null,
            next_billing_date: r.organizations.next_billing_date ?? null,
            payment_method: r.organizations.payment_method ?? null,
          }));
        setMemberships(list);
        // a escolha forçada (loja recém-criada ou convite aceito) vence a atual; sem escolha, prefere a loja ao espaço pessoal
        const wanted = forced.current ?? activeRef.current ?? localStorage.getItem(STORAGE_KEY);
        forced.current = null;
        setActiveOrgId(wanted && list.some((m) => m.organizationId === wanted) ? wanted : (list.find((m) => m.type !== 'personal') ?? list[0])?.organizationId ?? null);
        setListLoaded(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, authLoading, listVersion]);

  useEffect(() => {
    if (!activeOrgId || !user) {
      setPermissions(new Set());
      setModules(new Set());
      return;
    }
    let cancelled = false;
    // uma única consulta traz todas as permissões e módulos da organização
    supabase.rpc('standalone_my_access', { _organization_id: activeOrgId }).then(({ data }) => {
      if (cancelled) return;
      const access = (data ?? { permissions: [], modules: [] }) as { permissions: string[]; modules: string[] };
      setPermissions(new Set(access.permissions));
      setModules(new Set(access.modules));
      setReadyFor(activeOrgId);
    });
    return () => {
      cancelled = true;
    };
  }, [activeOrgId, user?.id, accessVersion]);

  const switchOrg = useCallback((id: string) => {
    localStorage.setItem(STORAGE_KEY, id);
    setActiveOrgId(id);
  }, []);
  const reload = useCallback((selectOrgId?: string) => {
    if (selectOrgId) { localStorage.setItem(STORAGE_KEY, selectOrgId); forced.current = selectOrgId; }
    setListVersion((v) => v + 1);
  }, []);
  const active = memberships.find((m) => m.organizationId === activeOrgId) ?? null;
  const writable = planAllowsWriting(active);

  // passou a data da cobrança e o aviso do Mercado Pago não chegou: confere direto lá (uma vez por espaço)
  const renewalChecked = useRef(new Set<string>());
  useEffect(() => {
    if (!active || active.payment_method !== 'mp_assinatura') return;
    if (active.subscription_status !== 'active' || !active.next_billing_date) return;
    if (new Date(`${active.next_billing_date}T23:59:59`) >= new Date()) return;
    if (renewalChecked.current.has(active.organizationId)) return;
    renewalChecked.current.add(active.organizationId);
    callBilling('sync-subscription', active.organizationId).then(() => reload()).catch(() => undefined);
  }, [active, reload]);

  const refreshAccess = useCallback(() => { setReadyFor(null); setAccessVersion((v) => v + 1); }, []);

  // mesma função enquanto as permissões não mudam: quem depende de `can` não refaz o trabalho à toa
  const can = useCallback((permission: string) => {
    if (!permissions.has(permission)) return false;
    // espaço só para consulta: módulos não registram nada novo (pessoas e convites, do núcleo, continuam)
    if (!writable && !permission.startsWith('core.') && !permission.endsWith('.read')) return false;
    return true;
  }, [permissions, writable]);

  const value = useMemo<OrgState>(() => ({
    memberships,
    activeOrgId,
    active,
    permissions,
    modules,
    permissionsReady: listLoaded && (activeOrgId === null || readyFor === activeOrgId),
    switchOrg,
    reload,
    refreshAccess,
    can,
    writable,
  }), [memberships, activeOrgId, permissions, modules, listLoaded, readyFor, switchOrg, reload, refreshAccess, can, writable]);

  return <OrgContext.Provider value={value}>{children}</OrgContext.Provider>;
}

export function useOrg(): OrgState {
  const ctx = useContext(OrgContext);
  if (!ctx) throw new Error('useOrg precisa estar dentro de OrgProvider');
  return ctx;
}
