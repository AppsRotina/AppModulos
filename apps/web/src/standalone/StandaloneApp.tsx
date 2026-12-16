/**
 * CASCA DO APP INDEPENDENTE (login, loja, convite, menu). NÃO faz parte do módulo
 * financas: no appBase estas telas já existem. Para integrar, leve só a pasta
 * src/modules/financas (ver docs/INTEGRACAO.md).
 */
import '@fontsource/sora/400.css';
import '@fontsource/sora/600.css';
import '@fontsource/sora/700.css';
import '@fontsource/sora/800.css';
import '../modules/financas/theme/tokens.css';
import '../modules/financas/financas.css';
import './shell.css';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { useOrg } from '../org/OrgProvider';
import { supabase } from '../lib/supabase';
import { env } from '../lib/env';
import { MODULE_MANIFESTS, resolveModules } from '../modules/registry';
import { Botao, Estado } from '../modules/financas/ui';
import { AuthScreens, Frame, NewPassword } from './AuthScreens';
import { InvitePage, readPendingInvite, savePendingInvite } from './InvitePage';
import { PrivacidadePage, TermosPage } from './LegalPage';
import { MeusDadosPage } from './MeusDados';
import { Onboarding } from './Onboarding';
import { configLooksValid, readInviteToken } from './inviteToken';

const PeoplePage = lazy(() => import('./PeoplePage'));

function Splash() {
  return <div className="fin-root"><div className="fin-wrap fin-narrow"><Estado kind="carregando">Carregando...</Estado></div></div>;
}

/** Sem o endereço do banco, nada funcionaria. Em vez de um erro enganoso, explica o que falta. */
export function StandaloneApp() {
  if (!configLooksValid(env.supabaseUrl, env.supabaseAnonKey)) {
    return (
      <Frame title="Falta configurar o app" intro="O app foi publicado sem o endereço ou a chave do banco de dados.">
        <p>Quem publicou precisa conferir, na Vercel, as variáveis <strong>VITE_SUPABASE_URL</strong> e <strong>VITE_SUPABASE_ANON_KEY</strong> e fazer um novo Deploy. O guia docs/PUBLICAR.md mostra o passo a passo.</p>
      </Frame>
    );
  }
  return <StandaloneInner />;
}

// cada módulo vira um componente lazy só uma vez: recriar o componente faria a tela inteira desmontar e carregar de novo
const lazyPages = new Map<string, ReturnType<typeof lazy>>();
function pageFor(m: { id: string; component: Parameters<typeof lazy>[0] }) {
  let page = lazyPages.get(m.id);
  if (!page) { page = lazy(m.component); lazyPages.set(m.id, page); }
  return page;
}

function StandaloneInner() {
  const { user, loading, recovery, signOut } = useAuth();
  const org = useOrg();
  const location = useLocation();
  const navigate = useNavigate();

  // o link do convite guarda o código no aparelho e limpa o endereço da barra
  useEffect(() => {
    if (location.pathname === '/convite') {
      const token = readInviteToken(location.hash);
      if (token) { savePendingInvite(token); window.history.replaceState(null, '', '/convite'); }
    }
  }, [location.pathname, location.hash]);

  const available = useMemo(() => resolveModules(MODULE_MANIFESTS, org.modules, org.can), [org.modules, org.can]);

  // dono ou administrador de uma loja sem o módulo ligado: liga e prepara na hora
  const enabling = useRef(false);
  const [enableError, setEnableError] = useState(false);
  const needsEnable = Boolean(org.active && org.active.type !== 'personal' && org.permissionsReady && !org.modules.has('financas') && org.can('core.organization.update'));
  useEffect(() => {
    if (!needsEnable || enabling.current || !org.activeOrgId) return;
    enabling.current = true;
    const id = org.activeOrgId;
    (async () => {
      const on = await supabase.rpc('set_organization_module', { _organization_id: id, _module_key: 'financas', _enabled: true });
      if (on.error) { setEnableError(true); return; }
      await supabase.rpc('financas_seed_organization', { _organization_id: id });
      org.refreshAccess();
    })().finally(() => { enabling.current = false; });
  }, [needsEnable, org]);

  if (loading) return <Splash />;
  if (recovery) return <NewPassword />;
  // termos e privacidade ficam acessíveis com ou sem login
  if (location.pathname === '/termos') return <TermosPage />;
  if (location.pathname === '/privacidade') return <PrivacidadePage />;
  if (location.pathname === '/meus-dados') return <MeusDadosPage />;

  const invitePath = location.pathname === '/convite';
  if (!user) {
    if (invitePath) return <InvitePage onAccepted={() => navigate('/')} />;
    return <AuthScreens />;
  }
  if (invitePath && readPendingInvite()) {
    return <InvitePage onAccepted={(orgId) => { org.reload(orgId || undefined); navigate('/'); }} />;
  }
  if (!org.permissionsReady) return <Splash />;

  const hasStore = org.memberships.some((m) => m.type !== 'personal');
  if (!hasStore) return <Onboarding onDone={(id) => org.reload(id)} />;

  if (enableError) return <Frame title="Não consegui preparar a loja"><p>Recarregue a página para tentar de novo. Se continuar, avise quem cuida do app.</p><Botao variant="principal" onClick={() => window.location.reload()}>Recarregar a página</Botao></Frame>;
  if (needsEnable || (org.active?.type !== 'personal' && !org.modules.has('financas') && org.can('core.organization.update'))) return <Splash />;

  const stores = org.memberships.filter((m) => m.type !== 'personal');
  const first = available[0]?.route ?? '/pessoas';

  return (
    <div className="fin-root fin-shell">
      <header className="fin-shellbar">
        {stores.length > 1 ? (
          <select aria-label="Loja" value={org.activeOrgId ?? ''} onChange={(e) => org.switchOrg(e.target.value)}>
            {stores.map((m) => <option key={m.organizationId} value={m.organizationId}>{m.name}</option>)}
          </select>
        ) : <strong className="fin-shellbar__name">{org.active?.name}</strong>}
        <nav className="fin-shellbar__nav" aria-label="Menu">
          {available.map((m) => <NavLink key={m.id} to={m.route} className="fin-shellbar__link">Finanças</NavLink>)}
          <NavLink to="/pessoas" className="fin-shellbar__link">Pessoas</NavLink>
          <button type="button" className="fin-shellbar__link" onClick={signOut}>Sair</button>
        </nav>
      </header>
      <Suspense fallback={<Splash />}>
        <Routes>
          {available.map((m) => { const Page = pageFor(m); return <Route key={m.id} path={`${m.route}/*`} element={<Page />} />; })}
          <Route path="/pessoas" element={<PeoplePage />} />
          <Route path="/convite" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to={first} replace />} />
        </Routes>
      </Suspense>
      {available.length === 0 ? <div className="fin-wrap"><Estado kind="vazio" title="Nenhum módulo liberado">Você não tem permissão para ver as finanças desta loja. Peça a quem administra.</Estado><Link to="/pessoas">Pessoas</Link></div> : null}
    </div>
  );
}
