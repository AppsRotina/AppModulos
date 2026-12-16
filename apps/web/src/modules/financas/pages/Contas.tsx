import { useState, type FormEvent } from 'react';
import { Archive, ArchiveRestore, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { useAuth } from '../../../auth/AuthProvider';
import { api, useLoad, type Account, type Category, type FeeRule } from '../api';
import { nextMonthStart } from '../dates';
import { expensesByCategory } from '../financasRules';
import { PieChart } from '../charts';
import { formatBasisPoints, formatCents, parseMoneyToCents, parsePercentToBp } from '../money';
import { T } from '../texts';
import { Botao, Campo, Card, Estado, Sucesso } from '../ui';
import type { PageProps } from './types';
import { CasaCard } from './CasaCard';

type Panel = 'conta' | 'categoria' | 'taxa' | null;
const KINDS = ['corrente', 'poupanca', 'carteira', 'cartao', 'investimento'] as const;

export function Contas({ org, can, version, bump, kind, homeId, reloadOrgs, homeShare, month }: PageProps) {
  const { user } = useAuth();
  const accounts = useLoad(() => api.accounts(org), [org, version]);
  const balances = useLoad(() => api.balances(org), [org, version]);
  const cats = useLoad(() => api.categories(org), [org, version]);
  const monthTx = useLoad(() => api.transactions(org, month, nextMonthStart(month)), [org, month, version]);
  const fees = useLoad(() => (can('financas.fee.read') ? api.fees(org) : Promise.resolve({ data: [] as FeeRule[], error: null as null })), [org, version]);

  const [panel, setPanel] = useState<Panel>(null);
  const [done, setDone] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Category | null>(null);
  const [acc, setAcc] = useState({ name: '', bank: '', kind: 'corrente', initial: '', bankNow: '' });
  const [cat, setCat] = useState({ name: '', direction: 'saida', nature: 'variavel' });
  const tgLink = useLoad(() => (user && can('financas.transaction.read') ? api.telegramLinked(user.id) : Promise.resolve({ data: [] as { telegram_user_id: number }[], error: null as null })), [org, version, user?.id]);
  const [tgCode, setTgCode] = useState<string | null>(null);
  const [fee, setFee] = useState({ method: 'credito', installments: '1', rate: '' });
  const [confirmFee, setConfirmFee] = useState<FeeRule | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [editAcc, setEditAcc] = useState<Account | null>(null);
  const [editCat, setEditCat] = useState<Category | null>(null);
  const [editFee, setEditFee] = useState<FeeRule | null>(null);
  const [confirmAcc, setConfirmAcc] = useState<Account | null>(null);

  if (accounts.loading || balances.loading || cats.loading || fees.loading || tgLink.loading) return <Estado kind="carregando">{T.common.loading}</Estado>;
  const err = accounts.error ?? balances.error ?? cats.error ?? fees.error ?? tgLink.error;
  if (err) return <Estado kind="erro" action={<Botao onClick={() => { accounts.reload(); balances.reload(); cats.reload(); fees.reload(); }}>{T.common.retry}</Botao>}>{err}</Estado>;

  const balanceOf = new Map((balances.data ?? []).map((b) => [b.account_id, b.balance_cents]));
  const reloadAll = () => { accounts.reload(); balances.reload(); cats.reload(); fees.reload(); bump(); };

  const submitAccount = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const next: Record<string, string> = {};
    const name = acc.name.trim();
    if (name.length < 1 || name.length > 80) next.name = T.errors.name;
    let initial = acc.initial.trim() === '' ? 0 : parseMoneyToCents(acc.initial);
    if (editAcc && acc.bankNow.trim() !== '') {
      // o saldo do banco é o que vale: o saldo inicial é o que faz as movimentações baterem com ele
      const bankNow = parseMoneyToCents(acc.bankNow);
      if (bankNow === null) next.bankNow = T.errors.amount;
      else initial = bankNow - ((balanceOf.get(editAcc.id) ?? 0) - editAcc.initial_balance_cents);
    } else if (editAcc) {
      initial = editAcc.initial_balance_cents;
    }
    if (initial === null) next.initial = T.errors.amount;
    setErrs(next);
    if (Object.keys(next).length > 0 || initial === null) return;
    setSaving(true); setFormError(null);
    const fields = { name, bank: acc.bank.trim() || null, kind: acc.kind, initial_balance_cents: initial };
    const res = editAcc
      ? await api.updateAccount(editAcc.id, fields)
      : await api.insertAccount({ organization_id: org, created_by: user.id, ...fields });
    setSaving(false);
    if (res.error !== null) { setFormError(res.error); return; }
    if (editAcc && res.data.length === 0) { setFormError(T.common.noPermission); return; }
    setPanel(null); setDone(editAcc ? T.contas.accUpdated : T.contas.accSaved); setEditAcc(null); reloadAll();
  };

  const submitCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const next: Record<string, string> = {};
    const name = cat.name.trim();
    if (name.length < 1 || name.length > 80) next.name = T.errors.name;
    setErrs(next);
    if (Object.keys(next).length > 0) return;
    setSaving(true); setFormError(null);
    const nature = cat.direction === 'saida' ? cat.nature : 'variavel';
    const res = editCat
      ? await api.updateCategory(editCat.id, { name, nature })
      : await api.insertCategory({ organization_id: org, created_by: user.id, name, direction: cat.direction, nature });
    setSaving(false);
    if (res.error !== null) { setFormError(res.error); return; }
    if (editCat && res.data.length === 0) { setFormError(T.common.noPermission); return; }
    setPanel(null); setDone(editCat ? T.contas.catUpdated : T.contas.catSaved); setEditCat(null); reloadAll();
  };

  const connectTelegram = async () => {
    setDone(null); setFormError(null);
    const res = await api.createTelegramCode(org);
    if (res.error !== null) { setFormError(res.error); return; }
    setTgCode(res.data);
  };
  const disconnectTelegram = async () => {
    setDone(null); setFormError(null);
    const res = await api.unlinkTelegram();
    if (res.error !== null) { setFormError(res.error); return; }
    setTgCode(null); setDone(T.telegram.disconnected); tgLink.reload();
  };

  const submitFee = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const next: Record<string, string> = {};
    const bp = parsePercentToBp(fee.rate);
    if (bp === null) next.rate = T.taxas.errRate;
    setErrs(next);
    if (bp === null) return;
    if (editFee) {
      setSaving(true); setFormError(null);
      const up = await api.updateFee(editFee.id, { rate_bp: bp });
      setSaving(false);
      if (up.error !== null) { setFormError(up.error); return; }
      if (up.data.length === 0) { setFormError(T.common.noPermission); return; }
      setPanel(null); setDone(T.taxas.updated); setEditFee(null); reloadAll();
      return;
    }
    const installments = fee.method === 'debito' ? 1 : Number(fee.installments);
    if ((fees.data ?? []).some((f) => f.method === fee.method && f.installments === installments)) { setErrs({ rate: T.taxas.errDup }); return; }
    setSaving(true); setFormError(null);
    const res = await api.insertFee({ organization_id: org, created_by: user.id, method: fee.method, installments, rate_bp: bp });
    setSaving(false);
    if (res.error !== null) { setFormError(res.error); return; }
    setPanel(null); setDone(T.taxas.saved); reloadAll();
  };

  const deleteFee = async () => {
    if (!confirmFee) return;
    setSaving(true);
    const res = await api.deleteFee(confirmFee.id);
    setSaving(false); setConfirmFee(null);
    if (res.error !== null) { setFormError(res.error); return; }
    if (res.data.length === 0) { setFormError(T.common.noPermission); return; }
    setDone(T.taxas.deleted); reloadAll();
  };

  const toggleArchive = async (id: string, active: boolean) => {
    setDone(null); setFormError(null);
    const res = await api.updateAccount(id, { active: !active });
    if (res.error !== null) { setFormError(res.error); return; }
    if (res.data.length === 0) { setFormError(T.common.noPermission); return; }
    reloadAll();
  };

  const deleteAccount = async () => {
    if (!confirmAcc) return;
    setSaving(true);
    const res = await api.deleteAccount(confirmAcc.id);
    setSaving(false); setConfirmAcc(null);
    if (res.error !== null) { setFormError(res.error === T.common.inUse ? T.contas.accInUse : res.error); return; }
    if (res.data.length === 0) { setFormError(T.common.noPermission); return; }
    setDone(T.contas.accDeleted); reloadAll();
  };

  const deleteCategory = async () => {
    if (!confirmDelete) return;
    setSaving(true);
    const res = await api.deleteCategory(confirmDelete.id);
    setSaving(false); setConfirmDelete(null);
    if (res.error !== null) { setFormError(res.error); return; }
    if (res.data.length === 0) { setFormError(T.common.noPermission); return; }
    setDone(T.contas.catDeleted); reloadAll();
  };

  const openPanel = (p: Panel) => { setDone(null); setFormError(null); setErrs({}); setEditAcc(null); setEditCat(null); setEditFee(null); setConfirmAcc(null); setPanel(p); };
  const openEditAcc = (a: Account) => {
    openPanel('conta'); setEditAcc(a);
    const now = balanceOf.get(a.id) ?? a.initial_balance_cents;
    setAcc({ name: a.name, bank: a.bank ?? '', kind: a.kind, initial: '', bankNow: `${Math.floor(now / 100)},${String(now % 100).padStart(2, '0')}` });
  };
  const openEditCat = (c: Category) => { openPanel('categoria'); setEditCat(c); setCat({ name: c.name, direction: c.direction, nature: c.nature }); };
  const openEditFee = (f: FeeRule) => {
    openPanel('taxa'); setEditFee(f);
    setFee({ method: f.method, installments: String(f.installments), rate: String(f.rate_bp / 100).replace('.', ',') });
  };
  const byDir = (d: 'entrada' | 'saida') => (cats.data ?? []).filter((c) => c.direction === d);

  return (
    <div className="fin-stack">
      <h2>{T.contas.title}</h2>
      <CasaCard org={org} can={can} kind={kind ?? 'loja'} homeId={homeId ?? null} reloadOrgs={reloadOrgs ?? (() => {})} bump={bump} homeShare={homeShare ?? 2500} />
      {done ? <Sucesso>{done}</Sucesso> : null}
      {formError && !panel ? <Estado kind="erro">{formError}</Estado> : null}

      {panel === 'conta' ? (
        <Card>
          <form className="fin-stack" onSubmit={submitAccount} noValidate>
            <h2>{editAcc ? T.contas.accEditForm : T.contas.accountForm}</h2>
            <Campo label={T.contas.accName} error={errs.name}>{(p) => <input {...p} maxLength={80} value={acc.name} onChange={(e) => setAcc({ ...acc, name: e.target.value })} />}</Campo>
            <div className="fin-grid2">
              <Campo label={T.contas.accBank}>{(p) => <input {...p} maxLength={80} value={acc.bank} onChange={(e) => setAcc({ ...acc, bank: e.target.value })} />}</Campo>
              <Campo label={T.contas.accKind}>
                {(p) => (
                  <select {...p} value={acc.kind} onChange={(e) => setAcc({ ...acc, kind: e.target.value })}>
                    {KINDS.map((k) => <option key={k} value={k}>{T.contas.kinds[k]}</option>)}
                  </select>
                )}
              </Campo>
            </div>
            {editAcc ? (
              <Campo label={T.contas.accBankNow} hint={T.contas.accBankHint} error={errs.bankNow}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={acc.bankNow} onChange={(e) => setAcc({ ...acc, bankNow: e.target.value })} />}</Campo>
            ) : (
  <Campo label={T.contas.accInitial} hint={T.lanc.amountHint} error={errs.initial}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={acc.initial} onChange={(e) => setAcc({ ...acc, initial: e.target.value })} />}</Campo>
            )}
            {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
            <Botao variant="principal" type="submit" disabled={saving}>{editAcc ? T.contas.saveChanges : T.contas.accSave}</Botao>
            <Botao onClick={() => setPanel(null)} disabled={saving}>{T.common.cancel}</Botao>
          </form>
        </Card>
      ) : null}

      {panel === 'categoria' ? (
        <Card>
          <form className="fin-stack" onSubmit={submitCategory} noValidate>
            <h2>{editCat ? T.contas.catEditForm : T.contas.catForm}</h2>
            <Campo label={T.contas.catName} error={errs.name}>{(p) => <input {...p} maxLength={80} value={cat.name} onChange={(e) => setCat({ ...cat, name: e.target.value })} />}</Campo>
            <div className="fin-grid2">
              <Campo label={T.contas.catDirection}>
                {(p) => (
                  <select {...p} disabled={!!editCat} value={cat.direction} onChange={(e) => setCat({ ...cat, direction: e.target.value })}>
                    <option value="saida">{T.contas.saidas}</option>
                    <option value="entrada">{T.contas.entradas}</option>
                  </select>
                )}
              </Campo>
              {cat.direction === 'saida' ? (
                <Campo label={T.contas.catNature}>
                  {(p) => (
                    <select {...p} value={cat.nature} onChange={(e) => setCat({ ...cat, nature: e.target.value })}>
                      <option value="variavel">{T.contas.variavel}</option>
                      <option value="fixo">{T.contas.fixo}</option>
                    </select>
                  )}
                </Campo>
              ) : null}
            </div>
            {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
            <Botao variant="principal" type="submit" disabled={saving}>{editCat ? T.contas.saveChanges : T.contas.catSave}</Botao>
            <Botao onClick={() => setPanel(null)} disabled={saving}>{T.common.cancel}</Botao>
          </form>
        </Card>
      ) : null}

      <div className="fin-cols2">
      <Card>
        <div className="fin-between">
          <h2>{T.contas.accounts}</h2>
          {can('financas.account.create') && !panel ? <Botao icon={Plus} onClick={() => { setAcc({ name: '', bank: '', kind: 'corrente', initial: '', bankNow: '' }); openPanel('conta'); }}>{T.contas.openAccount}</Botao> : null}
        </div>
        <ul className="fin-lista">
          {(accounts.data ?? []).map((a) => (
            <li key={a.id} className="fin-item">
              <div className="fin-item__topo">
                <span className="fin-item__nome">{a.name}{a.is_default ? ` (${T.contas.default})` : ''}{!a.active ? ` (${T.contas.archived})` : ''}</span>
                <strong>{formatCents(balanceOf.get(a.id) ?? 0)}</strong>
              </div>
              <span className="fin-legenda">{T.contas.kinds[a.kind as keyof typeof T.contas.kinds] ?? a.kind}{a.bank ? ` · ${a.bank}` : ''}</span>
              {confirmAcc?.id === a.id ? (
                <div className="fin-stack" role="alertdialog" aria-label={T.contas.accDeleteConfirm}>
                  <p>{T.contas.accDeleteConfirm}</p>
                  <div className="fin-row">
                    <Botao onClick={deleteAccount} disabled={saving}>{T.common.delete}</Botao>
                    <Botao onClick={() => setConfirmAcc(null)}>{T.common.cancel}</Botao>
                  </div>
                </div>
              ) : !panel ? (
                <div className="fin-row">
                  {can('financas.account.update') ? <Botao iconOnly icon={Pencil} onClick={() => openEditAcc(a)}>{T.common.edit}</Botao> : null}
                  {can('financas.account.update') && !a.is_default ? <Botao iconOnly icon={a.active ? Archive : ArchiveRestore} onClick={() => toggleArchive(a.id, a.active)}>{a.active ? T.contas.archive : T.contas.unarchive}</Botao> : null}
                  {can('financas.account.delete') && !a.is_default ? <Botao iconOnly icon={Trash2} onClick={() => { setDone(null); setFormError(null); setConfirmAcc(a); }}>{T.common.delete}</Botao> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      {panel === 'taxa' ? (
        <Card>
          <form className="fin-stack" onSubmit={submitFee} noValidate>
            <h2>{editFee ? T.taxas.editTitle : T.taxas.open}</h2>
            <div className="fin-grid2">
              <Campo label={T.taxas.method}>
                {(p) => (
                  <select {...p} disabled={!!editFee} value={fee.method} onChange={(e) => setFee({ ...fee, method: e.target.value })}>
                    <option value="credito">{T.methods.credito}</option>
                    <option value="debito">{T.methods.debito}</option>
                  </select>
                )}
              </Campo>
              {fee.method === 'credito' ? (
                <Campo label={T.taxas.installments}>
                  {(p) => (
                    <select {...p} disabled={!!editFee} value={fee.installments} onChange={(e) => setFee({ ...fee, installments: e.target.value })}>
                      {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? T.taxas.avista : `${n}${T.taxas.vezes}`}</option>)}
                    </select>
                  )}
                </Campo>
              ) : null}
            </div>
            <Campo label={T.taxas.rate} hint={T.taxas.rateHint} error={errs.rate}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={fee.rate} onChange={(e) => setFee({ ...fee, rate: e.target.value })} />}</Campo>
            {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
            <Botao variant="principal" type="submit" disabled={saving}>{editFee ? T.contas.saveChanges : T.taxas.save}</Botao>
            <Botao onClick={() => setPanel(null)} disabled={saving}>{T.common.cancel}</Botao>
          </form>
        </Card>
      ) : null}

      {can('financas.fee.read') ? (
        <Card>
          <div className="fin-between">
            <h2>{T.taxas.title}</h2>
            {can('financas.fee.create') && !panel ? <Botao icon={Plus} onClick={() => { setFee({ method: 'credito', installments: '1', rate: '' }); openPanel('taxa'); }}>{T.taxas.open}</Botao> : null}
          </div>
          <p className="fin-muted">{T.taxas.intro}</p>
          {(fees.data ?? []).length === 0 ? <p>{T.taxas.empty}</p> : (
            <ul className="fin-lista">
              {(fees.data ?? []).map((f) => (
                <li key={f.id} className="fin-item">
                  <div className="fin-item__topo">
                    <span className="fin-item__nome">{T.methods[f.method]}{f.method === 'credito' ? ` ${f.installments === 1 ? T.taxas.avista : `${f.installments}${T.taxas.vezes}`}` : ''}</span>
                    <strong>{formatBasisPoints(f.rate_bp)}</strong>
                  </div>
                  {confirmFee?.id === f.id ? (
                    <div className="fin-row">
                      <Botao onClick={deleteFee} disabled={saving}>{T.common.delete}</Botao>
                      <Botao onClick={() => setConfirmFee(null)}>{T.common.cancel}</Botao>
                    </div>
                  ) : !panel ? (
                    <div className="fin-row">
                      {can('financas.fee.update') ? <Botao iconOnly icon={Pencil} onClick={() => openEditFee(f)}>{T.common.edit}</Botao> : null}
                      {can('financas.fee.delete') ? <Botao iconOnly icon={Trash2} onClick={() => { setDone(null); setFormError(null); setConfirmFee(f); }}>{T.common.delete}</Botao> : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {can('financas.transaction.read') ? (
        <Card>
          <h2>{T.telegram.title}</h2>
          <p className="fin-muted">{T.telegram.intro}</p>
          {(tgLink.data ?? []).length > 0 ? (
            <>
              <p>{T.telegram.connected}</p>
              <div className="fin-row"><Botao onClick={disconnectTelegram}>{T.telegram.disconnect}</Botao></div>
            </>
          ) : tgCode ? (
            <div className="fin-stack">
              <strong>{T.telegram.codeTitle}</strong>
              <p>{T.telegram.codeHow}</p>
              <p className="fin-saldo" aria-label={tgCode.split('').join(' ')}>/start {tgCode}</p>
              <div className="fin-row">
                {import.meta.env.VITE_TELEGRAM_BOT_USERNAME ? <a className="fin-btn fin-btn--secundario" href={`https://t.me/${import.meta.env.VITE_TELEGRAM_BOT_USERNAME}?start=${tgCode}`} target="_blank" rel="noreferrer">{T.telegram.openBot}</a> : null}
                <Botao onClick={connectTelegram}>{T.telegram.newCode}</Botao>
                <Botao onClick={() => tgLink.reload()}>{T.telegram.done}</Botao>
              </div>
            </div>
          ) : (
            <div className="fin-row"><Botao icon={Send} onClick={connectTelegram}>{T.telegram.connect}</Botao></div>
          )}
        </Card>
      ) : null}

      <Card>
        <div className="fin-between">
          <h2>{T.contas.categories}</h2>
          {can('financas.category.create') && !panel ? <Botao icon={Plus} onClick={() => { setCat({ name: '', direction: 'saida', nature: 'variavel' }); openPanel('categoria'); }}>{T.contas.openCategory}</Botao> : null}
        </div>
        {(() => {
          const names = new Map((cats.data ?? []).map((c) => [c.id, c.name]));
          // retirada dos sócios é dinheiro indo para a casa, não gasto
          const spent = expensesByCategory((monthTx.data ?? []).map((r) => ({ ...r, category: r.category_id ? names.get(r.category_id) ?? null : null }))).filter((s) => s.category !== 'Retirada dos sócios');
          if (spent.length === 0) return <p className="fin-muted">{T.contas.spentNone}</p>;
          const max = Math.max(1, ...spent.map((s) => s.totalCents));
          const total = spent.reduce((s, x) => s + x.totalCents, 0);
          const top = spent.slice(0, 6);
          const rest = spent.slice(6).reduce((s, x) => s + x.totalCents, 0);
          const parts = [...top.map((x) => ({ name: x.category, value: x.totalCents })), ...(rest > 0 ? [{ name: T.graficos.others, value: rest }] : [])];
          return (
            <div className="fin-stack">
              <h3 className="fin-muted">{T.contas.spentTitle}: {formatCents(total)}</h3>
              <PieChart parts={parts} ariaLabel={T.contas.spentTitle} format={formatCents} />
              <ul className="fin-lista">
                {spent.map((s) => (
                  <li key={s.category} className="fin-item">
                    <div className="fin-item__topo">
                      <span className="fin-item__nome">{s.category}</span>
                      <strong>{formatCents(s.totalCents)}</strong>
                    </div>
                    <div className="fin-barra" aria-hidden="true"><span style={{ width: `${Math.max(2, Math.round((100 * s.totalCents) / max))}%` }} /></div>
                  </li>
                ))}
              </ul>
            </div>
          );
        })()}
        {(['saida', 'entrada'] as const).map((d) => (
          <div key={d} className="fin-stack">
            <strong>{d === 'saida' ? T.contas.saidas : T.contas.entradas}</strong>
            <ul className="fin-lista">
              {byDir(d).map((c) => (
                <li key={c.id} className="fin-item">
                  <div className="fin-item__topo">
                    <span className="fin-item__nome">{c.name}</span>
                    {d === 'saida' ? <span className="fin-legenda">{T.contas[c.nature]}</span> : null}
                  </div>
                  {confirmDelete?.id === c.id ? (
                    <div className="fin-row">
                      <Botao onClick={deleteCategory} disabled={saving}>{T.common.delete}</Botao>
                      <Botao onClick={() => setConfirmDelete(null)}>{T.common.cancel}</Botao>
                    </div>
                  ) : !panel ? (
                    <div className="fin-row">
                      {can('financas.category.update') ? <Botao iconOnly icon={Pencil} onClick={() => openEditCat(c)}>{T.common.edit}</Botao> : null}
                      {can('financas.category.delete') ? <Botao iconOnly icon={Trash2} onClick={() => { setDone(null); setFormError(null); setConfirmDelete(c); }}>{T.common.delete}</Botao> : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Card>
      </div>
    </div>
  );
}
