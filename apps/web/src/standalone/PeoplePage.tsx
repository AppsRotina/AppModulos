import { useState, type FormEvent } from 'react';
import { Copy, MessageCircle } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useOrg } from '../org/OrgProvider';
import { useLoad } from '../modules/financas/api';
import { Botao, Campo, Card, Estado, Icon, Sucesso } from '../modules/financas/ui';
import { emailProblem, inviteErrorMessage, inviteLink, whatsappLink } from './inviteToken';

const ROLES = [
  { id: '00000000-0000-0000-0000-000000000003', label: 'Membro: registra e edita, mas não exclui' },
  { id: '00000000-0000-0000-0000-000000000004', label: 'Leitor: só consulta' },
  { id: '00000000-0000-0000-0000-000000000002', label: 'Administrador: tudo, menos apagar a loja' },
] as const;

interface Member { user_id: string; roles: { name: string } | null; profiles: { full_name: string | null; email: string | null } | null }
interface PendingInvite { id: string; email: string; expires_at: string }

export default function PeoplePage() {
  const { activeOrgId, active, can } = useOrg();
  const org = activeOrgId ?? '';
  const members = useLoad(async () => {
    const r = await supabase.from('organization_members').select('user_id, roles(name), profiles!organization_members_user_id_fkey(full_name, email)').eq('organization_id', org);
    return r.error ? { data: null, error: 'Não consegui carregar as pessoas agora. Tente de novo.' } : { data: (r.data ?? []) as unknown as Member[], error: null };
  }, [org]);
  const invites = useLoad(async () => {
    const r = await supabase.from('invitations').select('id, email, expires_at').eq('organization_id', org).eq('status', 'pending');
    return r.error ? { data: [] as PendingInvite[], error: null } : { data: (r.data ?? []) as PendingInvite[], error: null };
  }, [org]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<string>(ROLES[0].id);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; email: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const canInvite = can('core.invitations.create');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const bad = emailProblem(email);
    if (bad) return setError(bad);
    setBusy(true); setError(null); setCopied(false);
    const { data, error: err } = await supabase.rpc('create_invitation', { _organization_id: org, _email: email.trim().toLowerCase(), _role_id: role });
    setBusy(false);
    if (err || typeof data !== 'string') return setError(inviteErrorMessage(err?.message ?? ''));
    setLink({ url: inviteLink(window.location.origin, data), email: email.trim() });
    setEmail('');
    invites.reload();
  };
  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link.url); setCopied(true); } catch { setCopied(false); }
  };

  return (
    <div className="fin-root">
      <div className="fin-wrap">
        <h1>Pessoas da loja</h1>
        <p className="fin-muted">{active?.name}</p>

        {members.loading ? <Estado kind="carregando">Carregando as pessoas...</Estado> : members.error ? <Estado kind="erro" action={<Botao onClick={members.reload}>Tentar de novo</Botao>}>{members.error}</Estado> : (
          <Card>
            <h2>Quem usa</h2>
            <ul className="fin-lista">
              {(members.data ?? []).map((m) => (
                <li key={m.user_id} className="fin-item">
                  <div className="fin-item__topo">
                    <span className="fin-item__nome">{m.profiles?.full_name || m.profiles?.email || 'Pessoa'}</span>
                    <span className="fin-legenda">{m.roles?.name}</span>
                  </div>
                  {m.profiles?.email ? <span className="fin-legenda">{m.profiles.email}</span> : null}
                </li>
              ))}
            </ul>
          </Card>
        )}

        {canInvite ? (
          <Card>
            <h2>Convidar alguém</h2>
            <p className="fin-muted">Digite o e-mail da pessoa. Eu gero um link, você manda pelo WhatsApp, e ela entra com esse mesmo e-mail.</p>
            <form className="fin-stack" onSubmit={submit} noValidate>
              <Campo label="E-mail da pessoa" error={error ?? undefined}>{(p) => <input {...p} type="email" inputMode="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />}</Campo>
              <Campo label="O que ela pode fazer">
                {(p) => <select {...p} value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select>}
              </Campo>
              <Botao variant="principal" type="submit" disabled={busy}>Gerar link e convidar para a loja</Botao>
            </form>
            {link ? (
              <div className="fin-stack fin-resumo">
                <Sucesso>Convite criado para {link.email}. O link vale por alguns dias e só funciona uma vez.</Sucesso>
                <p className="fin-linkbox">{link.url}</p>
                <div className="fin-row">
                  <a className="fin-btn fin-btn--secundario" href={whatsappLink(`Oi! Entre na nossa loja no App Finanças por este link: ${link.url}`)} target="_blank" rel="noreferrer"><Icon icon={MessageCircle} size={20} /><span>Mandar pelo WhatsApp</span></a>
                  <Botao icon={Copy} onClick={copy}>{copied ? 'Link copiado' : 'Copiar o link'}</Botao>
                </div>
              </div>
            ) : null}
            {(invites.data ?? []).length > 0 ? (
              <>
                <h2>Convites esperando</h2>
                <ul className="fin-lista">{(invites.data ?? []).map((i) => <li key={i.id} className="fin-item"><span className="fin-item__nome">{i.email}</span></li>)}</ul>
              </>
            ) : null}
          </Card>
        ) : <Estado kind="vazio">Só quem administra a loja pode convidar pessoas.</Estado>}
      </div>
    </div>
  );
}
