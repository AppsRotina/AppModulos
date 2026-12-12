/**
 * HARNESS LOCAL: casca mínima para rodar o módulo sozinho (login, escolha da
 * organização e rotas dos módulos). Não faz parte do que será integrado.
 */
import { Suspense, lazy, useMemo, useState, type FormEvent } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthProvider';
import { useOrg } from './org/OrgProvider';
import { MODULE_MANIFESTS, resolveModules } from './modules/registry';

function Login() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(await signIn(email, password));
  };
  return (
    <form onSubmit={submit} style={{ maxWidth: 360, margin: '48px auto', display: 'grid', gap: 16, padding: 16 }}>
      <h1>Entrar</h1>
      <label>E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required style={{ width: '100%', minHeight: 48 }} /></label>
      <label>Senha<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required style={{ width: '100%', minHeight: 48 }} /></label>
      {error ? <p role="alert">Não deu para entrar. Confira o e-mail e a senha e tente de novo.</p> : null}
      <button type="submit" style={{ minHeight: 48 }}>Entrar</button>
    </form>
  );
}

export function App() {
  const { user, loading, signOut } = useAuth();
  const org = useOrg();
  const available = useMemo(() => resolveModules(MODULE_MANIFESTS, org.modules, org.can), [org.modules, org.can]);
  const lazyPages = useMemo(
    () => Object.fromEntries(available.map((m) => [m.id, lazy(m.component)])),
    [available],
  );

  if (loading) return <p style={{ padding: 16 }}>Carregando...</p>;
  if (!user) return <Login />;
  if (!org.permissionsReady) return <p style={{ padding: 16 }}>Carregando...</p>;
  if (!org.activeOrgId) {
    return (
      <div style={{ padding: 16, display: 'grid', gap: 16, justifyItems: 'start' }}>
        <p>Você ainda não participa de nenhuma organização.</p>
        <button type="button" onClick={signOut} style={{ minHeight: 48 }}>Sair</button>
      </div>
    );
  }

  return (
    <div>
      <header style={{ display: 'flex', gap: 16, alignItems: 'center', padding: '8px 16px', flexWrap: 'wrap' }}>
        <strong>App Finanças (harness local)</strong>
        {org.memberships.length > 1 ? (
          <select aria-label="Organização" value={org.activeOrgId} onChange={(e) => org.switchOrg(e.target.value)} style={{ minHeight: 48 }}>
            {org.memberships.map((m) => <option key={m.organizationId} value={m.organizationId}>{m.name} ({m.roleName})</option>)}
          </select>
        ) : <span>{org.active?.name} ({org.active?.roleName})</span>}
        <button type="button" onClick={signOut} style={{ minHeight: 48 }}>Sair</button>
      </header>
      <Suspense fallback={<p style={{ padding: 16 }}>Carregando...</p>}>
        <Routes>
          {available.map((m) => {
            const Page = lazyPages[m.id];
            return <Route key={m.id} path={`${m.route}/*`} element={<Page />} />;
          })}
          <Route path="*" element={<Navigate to={available[0]?.route ?? '/'} replace />} />
        </Routes>
      </Suspense>
      {available.length === 0 ? <p style={{ padding: 16 }}>Nenhum módulo liberado para esta organização.</p> : null}
    </div>
  );
}
