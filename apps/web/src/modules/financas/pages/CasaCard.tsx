import { useState, type FormEvent } from 'react';
import { api, useLoad } from '../api';
import { isValidIsoDate, todayIso } from '../dates';
import { parseMoneyToCents } from '../money';
import { T } from '../texts';
import { Botao, Campo, Card, Sucesso } from '../ui';

interface Props {
  org: string;
  can: (permission: string) => boolean;
  kind: 'loja' | 'casa';
  homeId: string | null;
  reloadOrgs: (selectOrgId?: string) => void;
  bump: () => void;
  homeShare: number;
}

/** Espaço da casa: criar (se ainda não existe) e tirar dinheiro da loja para a casa. */
export function CasaCard({ org, can, kind, homeId, reloadOrgs, bump, homeShare }: Props) {
  const [share, setShare] = useState(String(homeShare / 100).replace('.', ','));
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const saveShare = async () => {
    const pct = Number(share.replace(',', '.'));
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) { setShareMsg(T.casa.shareErr); return; }
    const res = await api.setHomeShare(org, Math.round(pct * 100));
    if (res.error !== null) { setShareMsg(res.error); return; }
    setShareMsg(T.casa.shareSaved); bump();
  };
  const storeAccounts = useLoad(() => api.accounts(org), [org]);
  const homeAccounts = useLoad(() => (homeId ? api.accounts(homeId) : Promise.resolve({ data: [], error: null })), [homeId]);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ amount: '', date: todayIso(), storeAcc: '', homeAcc: '', note: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);

  if (kind !== 'loja') return null;

  const createHome = async () => {
    setDone(null); setError(null); setSaving(true);
    const res = await api.createHomeSpace('Casa');
    setSaving(false);
    if (res.error !== null) { setError(res.error); return; }
    reloadOrgs(res.data);
  };

  const transfer = async (e: FormEvent) => {
    e.preventDefault();
    if (!homeId) return;
    const next: Record<string, string> = {};
    const cents = parseMoneyToCents(form.amount);
    if (cents === null || cents <= 0) next.amount = T.errors.amount;
    if (!isValidIsoDate(form.date)) next.date = T.errors.date;
    const storeAcc = form.storeAcc || storeAccounts.data?.find((a) => a.is_default)?.id || '';
    const homeAcc = form.homeAcc || homeAccounts.data?.find((a) => a.is_default)?.id || '';
    if (!storeAcc || !homeAcc) next.account = T.errors.required;
    setErrs(next);
    if (Object.keys(next).length > 0 || cents === null) return;
    setSaving(true); setError(null);
    const res = await api.transferToHome({
      _store_id: org, _home_id: homeId, _amount_cents: cents, _on: form.date,
      _store_account: storeAcc, _home_account: homeAcc, _note: form.note.trim() || null,
    });
    setSaving(false);
    if (res.error !== null) { setError(res.error); return; }
    setDone(T.casa.moved); setOpen(false);
    setForm({ amount: '', date: todayIso(), storeAcc: '', homeAcc: '', note: '' });
    bump();
  };

  if (!homeId) {
    return (
      <Card>
        <h2>{T.casa.title}</h2>
        <p className="fin-muted">{T.casa.intro}</p>
        {done ? <Sucesso>{done}</Sucesso> : null}
        {error ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{error}</p> : null}
        {can('financas.account.create') ? <Botao variant="principal" onClick={createHome} disabled={saving}>{T.casa.create}</Botao> : null}
      </Card>
    );
  }

  return (
    <Card>
      <h2>{T.casa.title}</h2>
      <p className="fin-muted">{T.casa.moveHint}</p>
      <div className="fin-stack">
        <Campo label={T.casa.shareLabel} hint={T.casa.shareHint}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={share} onChange={(e) => setShare(e.target.value)} />}</Campo>
        {shareMsg ? <p className="fin-legenda">{shareMsg}</p> : null}
        {can('financas.account.update') ? <Botao onClick={saveShare}>{T.casa.shareSave}</Botao> : null}
      </div>
      {done ? <Sucesso>{done}</Sucesso> : null}
      {error ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{error}</p> : null}
      {!open && can('financas.transaction.create') ? (
        <Botao variant="principal" onClick={() => { setDone(null); setError(null); setOpen(true); }}>{T.casa.moveOpen}</Botao>
      ) : null}
      {open ? (
        <form className="fin-stack" onSubmit={transfer} noValidate>
          <div className="fin-grid2">
            <Campo label={T.casa.amount} hint={T.lanc.amountHint} error={errs.amount}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />}</Campo>
            <Campo label={T.casa.date} error={errs.date}>{(p) => <input {...p} type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />}</Campo>
            <Campo label={T.casa.fromAccount}>
              {(p) => <select {...p} value={form.storeAcc} onChange={(e) => setForm({ ...form, storeAcc: e.target.value })}>
                {(storeAccounts.data ?? []).filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>}
            </Campo>
            <Campo label={T.casa.toAccount}>
              {(p) => <select {...p} value={form.homeAcc} onChange={(e) => setForm({ ...form, homeAcc: e.target.value })}>
                {(homeAccounts.data ?? []).filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>}
            </Campo>
          </div>
          <Campo label={T.casa.note}>{(p) => <input {...p} maxLength={120} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />}</Campo>
          {errs.account ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{errs.account}</p> : null}
          <Botao variant="principal" type="submit" disabled={saving}>{T.casa.moveSave}</Botao>
          <Botao onClick={() => setOpen(false)} disabled={saving}>{T.common.cancel}</Botao>
        </form>
      ) : null}
    </Card>
  );
}
