import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { Botao, Campo } from '../modules/financas/ui';
import { Frame } from './AuthScreens';
import { storeSlug } from './inviteToken';

/** Primeiro acesso: cria a loja (organização de equipe), liga o módulo e prepara contas e categorias. */
export function Onboarding({ onDone }: { onDone: (orgId: string) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (n.length < 2 || n.length > 60) return setError('Digite o nome da loja, com até 60 letras.');
    setBusy(true); setError(null);
    const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 6);
    const created = await supabase.rpc('create_organization', { _name: n, _slug: storeSlug(n, suffix), _type: 'team' });
    if (created.error || typeof created.data !== 'string') { setBusy(false); return setError('Não consegui criar a loja agora. Tente de novo em instantes.'); }
    const orgId = created.data;
    const on = await supabase.rpc('set_organization_module', { _organization_id: orgId, _module_key: 'financas', _enabled: true });
    if (on.error) { setBusy(false); return setError('A loja foi criada, mas não consegui ligar as finanças. Recarregue a página para tentar de novo.'); }
    await supabase.rpc('financas_seed_organization', { _organization_id: orgId });
    setBusy(false);
    onDone(orgId);
  };
  return (
    <Frame title="Como se chama a sua loja?" intro="Vou criar a sua conta principal e as categorias de gasto mais usadas. Você muda tudo depois.">
      <form className="fin-stack" onSubmit={submit} noValidate>
        <Campo label="Nome da loja" error={error ?? undefined}>{(p) => <input {...p} maxLength={60} autoComplete="organization" value={name} onChange={(e) => setName(e.target.value)} />}</Campo>
        <Botao variant="principal" type="submit" disabled={busy}>Criar minha loja e começar</Botao>
      </form>
    </Frame>
  );
}
