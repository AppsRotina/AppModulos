import { useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { Botao, Campo, Card, Sucesso } from '../modules/financas/ui';
import { authErrorMessage, emailProblem, passwordProblem } from './inviteToken';

/** Moldura das telas de entrada: tema do módulo, coluna estreita, uma ação principal por tela. */
export function Frame({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <div className="fin-root">
      <div className="fin-wrap fin-narrow">
        <p className="fin-brand">App Finanças</p>
        <Card>
          <h1>{title}</h1>
          {intro ? <p className="fin-muted">{intro}</p> : null}
          {children}
        </Card>
      </div>
    </div>
  );
}

export type AuthView = 'entrar' | 'cadastrar' | 'esqueci';

export function AuthScreens({ initial = 'entrar', note }: { initial?: AuthView; note?: string }) {
  const [view, setView] = useState<AuthView>(initial);
  if (view === 'cadastrar') return <SignUp onView={setView} note={note} />;
  if (view === 'esqueci') return <Forgot onView={setView} />;
  return <SignIn onView={setView} note={note} />;
}

function SignIn({ onView, note }: { onView: (v: AuthView) => void; note?: string }) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const bad = emailProblem(email);
    if (bad) return setError(bad);
    if (password === '') return setError('Digite sua senha.');
    setBusy(true); setError(null);
    const err = await signIn(email, password);
    setBusy(false);
    if (err) setError(authErrorMessage(err));
  };
  return (
    <Frame title="Entrar na sua loja" intro={note}>
      <form className="fin-stack" onSubmit={submit} noValidate>
        <Campo label="E-mail">{(p) => <input {...p} type="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Campo>
        <Campo label="Senha">{(p) => <input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Campo>
        {error ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{error}</p> : null}
        <Botao variant="principal" type="submit" disabled={busy}>Entrar e ver minhas finanças</Botao>
        <Botao onClick={() => onView('cadastrar')}>Criar minha conta</Botao>
        <Botao onClick={() => onView('esqueci')}>Esqueci minha senha</Botao>
      </form>
    </Frame>
  );
}

function SignUp({ onView, note }: { onView: (v: AuthView) => void; note?: string }) {
  const { signUp } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [aceito, setAceito] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!aceito) next.termos = 'Para criar a conta, aceite os termos de uso e a política de privacidade.';
    if (name.trim().length < 2) next.name = 'Digite seu nome.';
    const eb = emailProblem(email); if (eb) next.email = eb;
    const pb = passwordProblem(password); if (pb) next.password = pb;
    setErrors(next); setFormError(null);
    if (Object.keys(next).length > 0) return;
    setBusy(true);
    const r = await signUp(email, password, name, new Date().toISOString());
    setBusy(false);
    if (r.error) return setFormError(authErrorMessage(r.error));
    if (r.needsConfirmation) setSentTo(email.trim());
  };
  if (sentTo) {
    return (
      <Frame title="Falta só confirmar seu e-mail">
        <Sucesso>Enviamos uma mensagem para {sentTo}.</Sucesso>
        <p>Abra o e-mail, toque no link para ativar sua conta e volte aqui para entrar. Se não achar, olhe a caixa de spam.</p>
        <Botao variant="principal" onClick={() => onView('entrar')}>Já confirmei, quero entrar</Botao>
      </Frame>
    );
  }
  return (
    <Frame title="Criar sua conta" intro={note ?? 'É rápido. Depois você cria a sua loja e convida quem for usar com você.'}>
      <form className="fin-stack" onSubmit={submit} noValidate>
        <Campo label="Seu nome" error={errors.name}>{(p) => <input {...p} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />}</Campo>
        <Campo label="E-mail" error={errors.email}>{(p) => <input {...p} type="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Campo>
        <Campo label="Senha" hint="Pelo menos 8 caracteres, com letras e números." error={errors.password}>{(p) => <input {...p} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Campo>
        <label className="fin-check"><input type="checkbox" checked={aceito} onChange={(e) => setAceito(e.target.checked)} /><span>Li e aceito os <a href="/termos" target="_blank" rel="noreferrer">termos de uso</a> e a <a href="/privacidade" target="_blank" rel="noreferrer">política de privacidade</a>.</span></label>
        {errors.termos ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{errors.termos}</p> : null}
        {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
        <Botao variant="principal" type="submit" disabled={busy}>Criar minha conta e organizar minhas finanças</Botao>
        <Botao onClick={() => onView('entrar')}>Já tenho conta</Botao>
      </form>
    </Frame>
  );
}

function Forgot({ onView }: { onView: (v: AuthView) => void }) {
  const { resetPassword } = useAuth();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const bad = emailProblem(email);
    if (bad) return setError(bad);
    setBusy(true); setError(null);
    const err = await resetPassword(email);
    setBusy(false);
    if (err && /fetch|network/i.test(err)) return setError(authErrorMessage(err));
    setSent(true); // resposta igual exista ou não a conta, para não revelar quem tem cadastro
  };
  return (
    <Frame title="Criar uma nova senha" intro="Digite o e-mail da sua conta. Se ele tiver cadastro, enviamos um link para você escolher outra senha.">
      {sent ? <Sucesso>Se esse e-mail tiver conta, o link já foi enviado. Olhe também a caixa de spam.</Sucesso> : null}
      <form className="fin-stack" onSubmit={submit} noValidate>
        <Campo label="E-mail" error={error ?? undefined}>{(p) => <input {...p} type="email" autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />}</Campo>
        <Botao variant="principal" type="submit" disabled={busy}>Enviar link para criar nova senha</Botao>
        <Botao onClick={() => onView('entrar')}>Voltar para entrar</Botao>
      </form>
    </Frame>
  );
}

export function NewPassword() {
  const { updatePassword } = useAuth();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const bad = passwordProblem(password);
    if (bad) return setError(bad);
    setBusy(true); setError(null);
    const err = await updatePassword(password);
    setBusy(false);
    if (err) setError(authErrorMessage(err));
  };
  return (
    <Frame title="Escolha sua nova senha">
      <form className="fin-stack" onSubmit={submit} noValidate>
        <Campo label="Nova senha" hint="Pelo menos 8 caracteres, com letras e números." error={error ?? undefined}>{(p) => <input {...p} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Campo>
        <Botao variant="principal" type="submit" disabled={busy}>Salvar nova senha e entrar</Botao>
      </form>
    </Frame>
  );
}
