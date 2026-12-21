import { useState, type FormEvent } from 'react';
import { Copy, MessageCircle, UserMinus, X } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { supabase } from '../lib/supabase';
import { useOrg } from '../org/OrgProvider';
// import { useLoad } from '../api/financas'; // Removed: module not found
import { Botao, Estado, Card, Campo, Sucesso } from '../lib/ui';
import { emailProblem, inviteErrorMessage, inviteLink, whatsappLink } from './inviteToken';

const ROLES = [
  { id: '00000000-0000-0000-0000-000000000003', label: 'Membro: registra e edita, mas não exclui' },
  { id: '00000000-0000-0000-0000-000000000004', label: 'Leitor: só consulta' },
  { id: '00000000-0000-0000-0000-000000000002', label: 'Administrador: tudo, menos apagar a loja' },
] as const;

const OWNER_ROLE = '00000000-0000-0000-0000-000000000001';
interface Member { user_id: string; role_id: string; roles: { name: string } | null; profiles: { full_name: string | null; email: string | null } | null }
interface PendingInvite { id: string; email: string; expires_at: string }

export default function PeoplePage() {
  const { activeOrgId, active, can } = useOrg();
  const { user } = useAuth();
  const org = activeOrgId ?? '';
  const members = useLoad(async () => {
    const r = await supabase.from('organization_members').select('user_id, role_id, roles(name), profiles!organization_members_user_id_fkey(full_name, email)').eq('organization_id', org);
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
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [note, setNote] = useState<{ kind: 'ok' | 'erro'; text: string } | null>(null);

  const canInvite = can('core.invitations.create');
  const canRole = can('core.members.update');
  const canRemove = can('core.members.delete');
  const canRevoke = can('core.invitations.delete');
  const fail = 'Não consegui fazer isso. Confira se você tem permissão e tente de novo.';

  const changeRole = async (m: Member, roleId: string) => {
    setNote(null);
    const r = await supabase.from('organization_members').update({ role_id: roleId }).eq('organization_id', org).eq('user_id', m.user_id).select('user_id');
    if (r.error || (r.data ?? []).length === 0) { setNote({ kind: 'erro', text: fail }); return; }
    setNote({ kind: 'ok', text: 'O que a pessoa pode fazer foi atualizado.' }); members.reload();
  };
  const removeMember = async (m: Member) => {
    setNote(null); setConfirmRemove(null);
    const r = await supabase.from('organization_members').delete().eq('organization_id', org).eq('user_id', m.user_id).select('user_id');
    if (r.error || (r.data ?? []).length === 0) { setNote({ kind: 'erro', text: fail }); return; }
    setNote({ kind: 'ok', text: 'Pessoa removida da loja. Os registros dela continuam na loja.' }); members.reload();
  };
  const revokeInvite = async (id: string) => {
    setNote(null);
    const r = await supabase.from('invitations').update({ status: 'revoked' }).eq('id', id).select('id');
    if (r.error || (r.data ?? []).length === 0) { setNote({ kind: 'erro', text: fail }); return; }
    setNote({ kind: 'ok', text: 'Convite cancelado. O link não funciona mais.' }); invites.reload();
  };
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
            {note ? (note.kind === 'ok' ? <Sucesso>{note.text}</Sucesso> : <Estado kind="erro">{note.text}</Estado>) : null}
            <ul className="fin-lista">
              {(members.data ?? []).map((m) => (
                <li key={m.user_id} className="fin-item">
                  <div className="fin-item__topo">
                    <span className="fin-item__nome">{m.profiles?.full_name || m.profiles?.email || 'Pessoa'}</span>
                    <span className="fin-legenda">{m.roles?.name}</span>
                  </div>
                  {m.profiles?.email ? <span className="fin-legenda">{m.profiles.email}</span> : null}
                  {m.user_id !== user?.id && m.role_id !== OWNER_ROLE && (canRole || canRemove) ? (
                    confirmRemove === m.user_id ? (
                      <div className="fin-stack" role="alertdialog" aria-label="Remover pessoa">
                        <p>Remover esta pessoa da loja? Ela perde o acesso. Os registros que ela fez continuam.</p>
                        <div className="fin-row">
                          <Botao onClick={() => removeMember(m)}>Remover</Botao>
                          <Botao onClick={() => setConfirmRemove(null)}>Deixar para depois</Botao>
                        </div>
                      </div>
                    ) : (
                      <div className="fin-stack">
                        {canRole ? (
                          <Campo label="O que ela pode fazer">
                            {(p) => <select {...p} value={ROLES.some((r) => r.id === m.role_id) ? m.role_id : ''} onChange={(e) => changeRole(m, e.target.value)}>
                              {!ROLES.some((r) => r.id === m.role_id) ? <option value="">{m.roles?.name}</option> : null}
                              {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                            </select>}
                          </Campo>
                        ) : null}
                        {canRemove ? <div className="fin-row"><Botao iconOnly icon={UserMinus} onClick={() => { setNote(null); setConfirmRemove(m.user_id); }}>Remover da loja</Botao></div> : null}
                      </div>
                    )
                  ) : null}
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
                <ul className="fin-lista">{(invites.data ?? []).map((i) => <li key={i.id} className="fin-item"><div className="fin-item__topo"><span className="fin-item__nome">{i.email}</span>{canRevoke ? <Botao iconOnly icon={X} onClick={() => revokeInvite(i.id)}>Cancelar convite</Botao> : null}</div></li>)}</ul>
              </>
            ) : null}
          </Card>
        ) : <Estado kind="vazio">Só quem administra a loja pode convidar pessoas.</Estado>}
      </div>
    </div>
  );
}
