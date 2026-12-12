import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../auth/AuthProvider';
import { Botao } from '../modules/financas/ui';
import { AuthScreens, Frame } from './AuthScreens';
import { inviteErrorMessage } from './inviteToken';

const KEY = 'financas.invite';
export const savePendingInvite = (token: string) => localStorage.setItem(KEY, token);
export const readPendingInvite = () => localStorage.getItem(KEY);
export const clearPendingInvite = () => localStorage.removeItem(KEY);

/** Aceite do convite. Sem login, pede para entrar ou criar a conta com o e-mail do convite. */
export function InvitePage({ onAccepted }: { onAccepted: (orgId: string) => void }) {
  const { user } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const token = readPendingInvite();

  if (!token) {
    return (
      <Frame title="Convite não encontrado" intro="O link está incompleto. Peça um novo link a quem convidou você.">
        <p className="fin-muted">Copie o link inteiro, até o final.</p>
      </Frame>
    );
  }
  if (!user) {
    return <AuthScreens initial="cadastrar" note="Você recebeu um convite para uma loja. Entre ou crie sua conta com o mesmo e-mail do convite, e eu continuo daqui." />;
  }
  const accept = async () => {
    setBusy(true); setError(null);
    const { data, error: err } = await supabase.rpc('accept_invitation', { _token: token });
    setBusy(false);
    if (err || typeof data !== 'string') return setError(inviteErrorMessage(err?.message ?? ''));
    clearPendingInvite();
    onAccepted(data);
  };
  return (
    <Frame title="Você foi convidado para uma loja" intro={`Você entrou como ${user.email}. O convite só vale se for para esse e-mail.`}>
      {error ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{error}</p> : null}
      <Botao variant="principal" onClick={accept} disabled={busy}>Aceitar convite e entrar na loja</Botao>
      <Botao onClick={() => { clearPendingInvite(); onAccepted(''); }}>Agora não</Botao>
    </Frame>
  );
}
