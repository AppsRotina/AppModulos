import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { Botao, Campo } from '../lib/ui';
import { Frame } from './AuthScreens';
import { storeSlug } from './inviteToken';

/** Primeiro acesso: cria o espaço (organização de equipe). Os módulos são ligados depois, por espaço. */
export function Onboarding({ onDone }: { onDone: (orgId: string) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (n.length < 2 || n.length > 60) return setError('Digite um nome com 2 a 60 letras.');
    setBusy(true); setError(null);
    const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 6);
    const created = await supabase.rpc('create_organization', { _name: n, _slug: storeSlug(n, suffix), _type: 'team' });
    setBusy(false);
    if (created.error || typeof created.data !== 'string') return setError('Não consegui criar o espaço agora. Tente de novo em instantes.');
    onDone(created.data);
  };
  return (
    <Frame title="Como se chama o seu espaço?" intro="Pode ser o seu nome, o nome da sua casa ou da sua família. Você muda depois.">
      <form className="fin-stack" onSubmit={submit} noValidate>
        <Campo label="Nome do espaço" error={error ?? undefined}>{(p) => <input {...p} maxLength={60} autoComplete="organization" value={name} onChange={(e) => setName(e.target.value)} />}</Campo>
        <Botao variant="principal" type="submit" disabled={busy}>Criar meu espaço e começar</Botao>
      </form>
    </Frame>
  );
}
