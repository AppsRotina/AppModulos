/**
 * CASCA DO APP INDEPENDENTE (login, loja, convite, menu)
 * Template base limpo para adicionar novos módulos.
 */
import '@fontsource/sora/400.css';
import '@fontsource/sora/600.css';
import '@fontsource/sora/700.css';
import '@fontsource/sora/800.css';
import '../lib/theme.css';
import './shell.css';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { useOrg } from '../org/OrgProvider';
import { supabase } from '../lib/supabase';
import { env } from '../lib/env';
import { MODULE_MANIFESTS, resolveModules } from '../modules/registry';
import { Botao, Estado } from '../lib/ui';
import { AuthScreens, Frame, NewPassword } from './AuthScreens';
import { InvitePage, readPendingInvite, savePendingInvite } from './InvitePage';
import { PrivacidadePage, TermosPage } from './LegalPage';
import { MeusDadosPage } from './MeusDados';
import { Onboarding } from './Onboarding';
import { SubscriptionBanner } from './SubscriptionBanner';
import { AssinaturaPagina } from './AssinaturaPagina';
import './assinatura.css';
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

  // Verificar se trial expirou
  if (org.active?.plan_type === 'trial' && org.active?.trial_ends_at) {
    const trialEnd = new Date(org.active.trial_ends_at);
    const now = new Date();
    if (now > trialEnd && location.pathname !== '/assinatura') {
      return (
        <div className="fin-root fin-shell">
          <header className="fin-shellbar">
            <strong className="fin-shellbar__name">{org.active?.name}</strong>
            <nav className="fin-shellbar__nav" aria-label="Menu">
              <button type="button" className="fin-shellbar__link" onClick={signOut}>Sair</button>
            </nav>
          </header>
          <AssinaturaPagina />
        </div>
      );
    }
  }

  // Se não tem módulos disponíveis, mostra página de assinatura
  if (available.length === 0) {
    return (
      <div className="fin-root fin-shell">
        <header className="fin-shellbar">
          <strong className="fin-shellbar__name">{org.active?.name}</strong>
          <nav className="fin-shellbar__nav" aria-label="Menu">
            <button type="button" className="fin-shellbar__link" onClick={signOut}>Sair</button>
          </nav>
        </header>
        <AssinaturaPagina />
      </div>
    );
  }

  const stores = org.memberships.filter((m) => m.type !== 'personal');
  const first = available[0]?.route ?? '/pessoas';

  return (
    <div className="fin-root fin-shell">
      <SubscriptionBanner />
      <header className="fin-shellbar">
        {stores.length > 1 ? (
          <select aria-label="Loja" value={org.activeOrgId ?? ''} onChange={(e) => org.switchOrg(e.target.value)}>
            {stores.map((m) => <option key={m.organizationId} value={m.organizationId}>{m.name}</option>)}
          </select>
        ) : <strong className="fin-shellbar__name">{org.active?.name}</strong>}
        <nav className="fin-shellbar__nav" aria-label="Menu">
          {available.map((m) => <NavLink key={m.id} to={m.route} className="fin-shellbar__link">{m.name}</NavLink>)}
          <NavLink to="/pessoas" className="fin-shellbar__link">Pessoas</NavLink>
          <NavLink to="/assinatura" className="fin-shellbar__link">Plano</NavLink>
          <button type="button" className="fin-shellbar__link" onClick={signOut}>Sair</button>
        </nav>
      </header>
      <Suspense fallback={<Splash />}>
        <Routes>
          {available.map((m) => { const Page = pageFor(m); return <Route key={m.id} path={`${m.route}/*`} element={<Page />} />; })}
          <Route path="/pessoas" element={<PeoplePage />} />
          <Route path="/assinatura" element={<AssinaturaPagina />} />
          <Route path="/convite" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to={first} replace />} />
        </Routes>
      </Suspense>
      {available.length === 0 ? <div className="fin-wrap"><Estado kind="vazio" title="Nenhum módulo liberado">Você não tem permissão para ver as finanças desta loja. Peça a quem administra.</Estado><Link to="/pessoas">Pessoas</Link></div> : null}
    </div>
  );
}
