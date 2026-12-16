import { useEffect, useState, type FormEvent } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../../../auth/AuthProvider';
import { api, useLoad, type Tx } from '../api';
import { nextMonthStart, todayIso } from '../dates';
import { validateTransactionDraft, type FieldErrors, type TransactionDraft } from '../financasRules';
import { formatCents, type Direction } from '../money';
import { T } from '../texts';
import { Botao, Campo, Card, Estado, Sucesso, Valor } from '../ui';
import type { PageProps } from './types';

const emptyDraft = (accountId: string): TransactionDraft & { categoryId: string } => ({
  direction: '', amount: '', occurredOn: todayIso(), accountId, description: '', categoryId: '',
});

/** Fatias de pizza (SVG) para duas partes; a soma vai do topo, no sentido horário. */
function pieSlices(first: number, second: number): { key: string; d: string; fill: string }[] {
  const total = first + second;
  if (total <= 0) return [];
  const C = 60, R = 56;
  const point = (f: number) => {
    const ang = -Math.PI / 2 + 2 * Math.PI * f;
    return [C + R * Math.cos(ang), C + R * Math.sin(ang)];
  };
  const slice = (from: number, to: number, key: string, fill: string) => {
    if (to - from >= 1) return { key, fill, d: `M ${C} ${C - R} A ${R} ${R} 0 1 1 ${C - 0.01} ${C - R} Z` };
    const [x1, y1] = point(from), [x2, y2] = point(to);
    const large = to - from > 0.5 ? 1 : 0;
    return { key, fill, d: `M ${C} ${C} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${R} ${R} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z` };
  };
  const f1 = first / total;
  return [slice(0, f1, 'venda', 'var(--fin-acao)'), slice(f1, 1, 'compra', 'var(--fin-contorno)')].filter((s) => s.d !== '');
}

export function Lancamentos({ org, can, month, version, bump, startOpen, onOpened, kind }: PageProps & { startOpen: boolean; onOpened: () => void }) {
  const { user } = useAuth();
  const tx = useLoad(() => api.transactions(org, month, nextMonthStart(month)), [org, month, version]);
  const accounts = useLoad(() => api.accounts(org), [org, version]);
  const cats = useLoad(() => api.categories(org), [org, version]);

  const [form, setForm] = useState<(TransactionDraft & { categoryId: string }) | null>(null);
  const [editing, setEditing] = useState<Tx | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Tx | null>(null);

  const activeAccounts = (accounts.data ?? []).filter((a) => a.active);
  const defaultAccount = activeAccounts.find((a) => a.is_default)?.id ?? activeAccounts[0]?.id ?? '';

  useEffect(() => {
    if (startOpen && accounts.data) {
      setForm(emptyDraft(defaultAccount));
      setEditing(null);
      onOpened();
    }
  }, [startOpen, accounts.data, defaultAccount, onOpened]);

  if (tx.loading || accounts.loading || cats.loading) return <Estado kind="carregando">{T.common.loading}</Estado>;
  const err = tx.error ?? accounts.error ?? cats.error;
  if (err) return <Estado kind="erro" action={<Botao onClick={() => { tx.reload(); accounts.reload(); cats.reload(); }}>{T.common.retry}</Botao>}>{err}</Estado>;

  const catName = new Map((cats.data ?? []).map((c) => [c.id, c.name]));
  const accName = new Map((accounts.data ?? []).map((a) => [a.id, a.name]));
  const canCreate = can('financas.transaction.create');
  const canUpdate = can('financas.transaction.update');
  const canDelete = can('financas.transaction.delete');
  // na casa, lançamentos feitos à mão podem ser editados e excluídos (ícones)
  const homeManual = kind === 'casa';
  const openEdit = (r: Tx) => {
    setDone(null); setEditing(r); setErrors({}); setFormError(null);
    setForm({
      direction: r.direction, amount: `${Math.floor(r.amount_cents / 100)},${String(r.amount_cents % 100).padStart(2, '0')}`, occurredOn: r.occurred_on,
      accountId: r.account_id, description: r.description ?? '', categoryId: r.category_id ?? '',
    });
  };
  const doDelete = async () => {
    if (!confirmDelete) return;
    setSaving(true);
    const res = await api.deleteTransaction(confirmDelete.id);
    setSaving(false);
    setConfirmDelete(null);
    if (res.error !== null) { setFormError(res.error); return; }
    if (res.data.length === 0) { setFormError(T.common.noPermission); return; }
    setDone(T.lanc.deleted);
    tx.reload();
    bump();
  };
  const linked = (r: Tx) => r.sale_id !== null || r.stock_item_id !== null || r.source === 'troca';

  const close = () => { setForm(null); setEditing(null); setErrors({}); setFormError(null); };
  const openNew = () => { setDone(null); setEditing(null); setErrors({}); setFormError(null); setForm(emptyDraft(defaultAccount)); };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || !user) return;
    const { errors: fe, cents } = validateTransactionDraft(form);
    setErrors(fe);
    setFormError(null);
    if (cents === null) return;
    const category = (cats.data ?? []).find((c) => c.id === form.categoryId);
    const common = {
      account_id: form.accountId,
      category_id: form.categoryId || null,
      direction: form.direction,
      amount_cents: cents,
      occurred_on: form.occurredOn,
      description: form.description.trim() || null,
      nature: category?.nature ?? 'variavel',
    };
    setSaving(true);
    const res = editing
      ? await api.updateTransaction(editing.id, common)
      : await api.insertTransaction({ ...common, organization_id: org, created_by: user.id, source: 'manual' });
    setSaving(false);
    if (res.error !== null) { setFormError(res.error); return; }
    setDone(editing ? T.lanc.savedEdit : T.lanc.saved);
    close();
    tx.reload();
    bump();
  };

  const direction = form?.direction as Direction | '' | undefined;
  const catOptions = (cats.data ?? []).filter((c) => !direction || c.direction === direction);

  return (
    <div className="fin-stack">
      <div className="fin-between">
        <h2>{T.lanc.title}</h2>
        {canCreate && !form ? <Botao icon={Plus} onClick={openNew}>{T.lanc.open}</Botao> : null}
      </div>

      {done ? <Sucesso>{done}</Sucesso> : null}
      {formError && !form ? <Estado kind="erro">{formError}</Estado> : null}

      {form ? (
        <Card>
          <form className="fin-stack" onSubmit={submit} noValidate>
            <h2>{editing ? T.lanc.formEdit : T.lanc.formNew}</h2>
            <fieldset className="fin-seg" aria-describedby={errors.direction ? 'fin-dir-err' : undefined}>
              <legend>{T.lanc.direction}</legend>
              {(['entrada', 'saida'] as const).map((d) => (
                <label key={d}>
                  <input type="radio" name="direction" value={d} checked={form.direction === d}
                    onChange={() => setForm({ ...form, direction: d, categoryId: '' })} />
                  <span>{d === 'entrada' ? T.lanc.entrou : T.lanc.saiu}</span>
                </label>
              ))}
            </fieldset>
            {errors.direction ? <p id="fin-dir-err" className="fin-campo__msg fin-campo__msg--erro" role="alert">{errors.direction}</p> : null}

            <div className="fin-grid2">
              <Campo label={T.lanc.amount} hint={T.lanc.amountHint} error={errors.amount}>
                {(p) => <input {...p} inputMode="decimal" autoComplete="off" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />}
              </Campo>
              <Campo label={T.lanc.date} error={errors.occurredOn}>
                {(p) => <input {...p} type="date" value={form.occurredOn} onChange={(e) => setForm({ ...form, occurredOn: e.target.value })} />}
              </Campo>
              <Campo label={T.lanc.account} error={errors.accountId}>
                {(p) => (
                  <select {...p} value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })}>
                    <option value="">{T.lanc.account}</option>
                    {activeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                )}
              </Campo>
              <Campo label={T.lanc.category}>
                {(p) => (
                  <select {...p} value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                    <option value="">{T.lanc.noCategory}</option>
                    {catOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                )}
              </Campo>
            </div>
            <Campo label={T.lanc.description} error={errors.description}>
              {(p) => <input {...p} maxLength={220} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}
            </Campo>
            {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
            <Botao variant="principal" type="submit" disabled={saving}>{editing ? T.lanc.saveEdit : T.lanc.save}</Botao>
            <Botao onClick={close} disabled={saving}>{T.common.cancel}</Botao>
          </form>
        </Card>
      ) : null}

      {(() => {
        const rows = tx.data ?? [];
        const sold = rows.filter((r) => r.source === 'venda' && r.direction === 'entrada').reduce((s, r) => s + r.amount_cents, 0);
        const bought = rows.filter((r) => r.source === 'estoque' && r.direction === 'saida').reduce((s, r) => s + r.amount_cents, 0);
        const total = sold + bought;
        if (total === 0) return null;
        return (
          <Card>
            <h2>{T.lanc.pieTitle}</h2>
            <div className="fin-pie">
              <svg viewBox="0 0 120 120" role="img" aria-label={T.lanc.pieAria} className="fin-pie__svg">
                {pieSlices(sold, bought).map((s) => <path key={s.key} d={s.d} fill={s.fill} />)}
              </svg>
              <ul className="fin-lista fin-pie__legenda">
                <li><span className="fin-pie__cor fin-pie__cor--venda" aria-hidden="true" /> <strong>{T.lanc.pieSold}</strong>: {formatCents(sold)} <span className="fin-legenda">({Math.round((100 * sold) / total)}%)</span></li>
                <li><span className="fin-pie__cor fin-pie__cor--compra" aria-hidden="true" /> <strong>{T.lanc.pieBought}</strong>: {formatCents(bought)} <span className="fin-legenda">({Math.round((100 * bought) / total)}%)</span></li>
              </ul>
            </div>
          </Card>
        );
      })()}
      {(tx.data ?? []).length === 0 ? (
        <Estado kind="vazio" title={T.lanc.emptyTitle}>{T.lanc.emptyBody}</Estado>
      ) : (
        <Card>
          <ul className="fin-lista">
            {(tx.data ?? []).map((r) => (
              <li key={r.id} className="fin-item">
                <div className="fin-item__topo">
                  <span className="fin-item__nome">{r.description || (r.category_id ? catName.get(r.category_id) : null) || T.lanc.noCategory}</span>
                  <Valor direction={r.direction} cents={r.amount_cents} />
                </div>
                <span className="fin-legenda">
                  {r.occurred_on.split('-').reverse().join('/')} · {accName.get(r.account_id) ?? ''}
                  {r.category_id ? ` · ${catName.get(r.category_id) ?? ''}` : ''}
                </span>
                {homeManual && !linked(r) && confirmDelete?.id === r.id ? (
                  <div className="fin-stack" role="alertdialog" aria-label={T.lanc.confirmDelete}>
                    <p>{T.lanc.confirmDelete} ({formatCents(r.amount_cents)})</p>
                    <div className="fin-row">
                      <Botao onClick={doDelete} disabled={saving}>{T.lanc.confirmYes}</Botao>
                      <Botao onClick={() => setConfirmDelete(null)}>{T.lanc.confirmNo}</Botao>
                    </div>
                  </div>
                ) : homeManual && !linked(r) && !form ? (
                  <div className="fin-row">
                    {canUpdate ? <Botao iconOnly icon={Pencil} onClick={() => openEdit(r)}>{T.common.edit}</Botao> : null}
                    {canDelete ? <Botao iconOnly icon={Trash2} onClick={() => { setDone(null); setConfirmDelete(r); }}>{T.common.delete}</Botao> : null}
                  </div>
                ) : null}
                {linked(r) ? <span className="fin-legenda">{r.sale_id ? T.lanc.fromSale : r.source === 'troca' ? T.lanc.fromTrade : T.lanc.fromStock}</span> : null}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
