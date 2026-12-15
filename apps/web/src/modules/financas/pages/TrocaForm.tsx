import { useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { api, type Account, type StockItem } from '../api';
import { isValidIsoDate, todayIso } from '../dates';
import { addMonthsIso, allocateCents, splitInstallments, tradeBasis } from '../financasRules';
import { formatCents, formatSignedCents, parseMoneyToCents } from '../money';
import { T } from '../texts';
import { Botao, Campo, Card } from '../ui';

interface InRow { key: number; name: string; value: string; identifier: string }
type CashKind = 'none' | 'client' | 'you';

/**
 * Troca com vários aparelhos. O custo dos recebidos é HERDADO: custo de quem saiu
 * menos o dinheiro do cliente (ou mais o que você pagou), repartido pelo valor de
 * referência de cada recebido. O lucro aparece quando eles forem vendidos.
 */
export function TrocaForm({ org, stock, accounts, defaultAccount, initialOutId, onDone, onCancel }: {
  org: string; stock: StockItem[]; accounts: Account[]; defaultAccount: string; initialOutId?: string;
  onDone: () => void; onCancel: () => void;
}) {
  const available = stock.filter((i) => i.status === 'em_estoque');
  const [outIds, setOutIds] = useState<string[]>(initialOutId ? [initialOutId] : []);
  const [ins, setIns] = useState<InRow[]>([{ key: 1, name: '', value: '', identifier: '' }]);
  const [cashKind, setCashKind] = useState<CashKind>('none');
  const [cash, setCash] = useState('');
  const [term, setTerm] = useState(false);
  const [entry, setEntry] = useState('');
  const [n, setN] = useState('1');
  const [firstDue, setFirstDue] = useState(addMonthsIso(todayIso(), 1));
  const [date, setDate] = useState(todayIso());
  const [customer, setCustomer] = useState('');
  const [account, setAccount] = useState(defaultAccount);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const outItems = available.filter((i) => outIds.includes(i.id));
  const costOut = outItems.map((i) => i.cost_cents);
  const cashCents = cashKind === 'none' ? 0 : parseMoneyToCents(cash);
  const signedCash = cashCents === null ? null : cashKind === 'client' ? cashCents : cashKind === 'you' ? -cashCents : 0;
  const refValues = ins.map((r) => (r.value.trim() === '' ? 0 : parseMoneyToCents(r.value)));
  const valuesOk = refValues.every((v) => v !== null);
  const preview = signedCash !== null && valuesOk && outItems.length > 0
    ? (() => {
        const { basisCents, realizedCents } = tradeBasis(costOut, signedCash);
        return { basisCents, realizedCents, parts: allocateCents(basisCents, refValues as number[]) };
      })()
    : null;
  const entryCents = entry.trim() === '' ? 0 : parseMoneyToCents(entry);
  const parcels = term && cashKind === 'client' && cashCents !== null && cashCents > 0 && entryCents !== null && entryCents < cashCents
    ? splitInstallments(cashCents - entryCents, Number(n)) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (outIds.length === 0) next.out = T.troca.errOut;
    if (ins.some((r) => r.name.trim().length < 1 || r.name.trim().length > 120)) next.name = T.troca.errName;
    if (!valuesOk) next.value = T.troca.errValue;
    if (cashKind !== 'none' && (cashCents === null || cashCents === 0)) next.cash = T.troca.errCash;
    if (!isValidIsoDate(date)) next.date = T.errors.date;
    if (term && cashKind === 'client') {
      if (entryCents === null || (cashCents !== null && entryCents >= cashCents)) next.entry = T.troca.errEntry;
      if (!isValidIsoDate(firstDue)) next.firstDue = T.errors.date;
    }
    setErrs(next);
    if (Object.keys(next).length > 0 || signedCash === null) return;
    setSaving(true); setFormError(null);
    const useTerm = term && cashKind === 'client';
    const res = await api.registerTrade({
      _organization_id: org,
      _out_item_ids: outIds,
      _in_items: ins.map((r, i) => ({ name: r.name.trim(), identifier: r.identifier.trim() || null, ref_value_cents: refValues[i] ?? 0 })),
      _cash_cents: signedCash,
      _traded_on: date,
      _customer: customer.trim() || null,
      _account_id: account || null,
      _term_installments: useTerm ? Number(n) : 0,
      _first_due_on: useTerm ? firstDue : null,
      _entry_cents: useTerm ? entryCents ?? 0 : null,
    });
    setSaving(false);
    if (res.error !== null) { setFormError(res.error); return; }
    onDone();
  };

  return (
    <Card>
      <form className="fin-stack" onSubmit={submit} noValidate>
        <h2>{T.troca.title}</h2>

        <fieldset className="fin-fieldset">
          <legend>{T.troca.outTitle}</legend>
          <p className="fin-muted">{T.troca.outHint}</p>
          {available.map((i) => (
            <label key={i.id} className="fin-check">
              <input type="checkbox" checked={outIds.includes(i.id)}
                onChange={(e) => setOutIds(e.target.checked ? [...outIds, i.id] : outIds.filter((x) => x !== i.id))} />
              <span>{i.name} ({formatCents(i.cost_cents)})</span>
            </label>
          ))}
          {errs.out ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{errs.out}</p> : null}
        </fieldset>

        <fieldset className="fin-fieldset">
          <legend>{T.troca.inTitle}</legend>
          {ins.map((r, idx) => (
            <div key={r.key} className="fin-stack fin-subcard">
              <Campo label={`${T.troca.receivedName} ${ins.length > 1 ? idx + 1 : ''}`.trim()} hint={idx === 0 ? T.troca.receivedNameHint : undefined} error={idx === 0 ? errs.name : undefined}>
                {(p) => <input {...p} maxLength={120} value={r.name} onChange={(e) => setIns(ins.map((x) => (x.key === r.key ? { ...x, name: e.target.value } : x)))} />}
              </Campo>
              <div className="fin-grid2">
                <Campo label={T.troca.refValue} error={idx === 0 ? errs.value : undefined}>
                  {(p) => <input {...p} inputMode="decimal" autoComplete="off" value={r.value} onChange={(e) => setIns(ins.map((x) => (x.key === r.key ? { ...x, value: e.target.value } : x)))} />}
                </Campo>
                <Campo label={T.troca.identifier}>
                  {(p) => <input {...p} maxLength={60} value={r.identifier} onChange={(e) => setIns(ins.map((x) => (x.key === r.key ? { ...x, identifier: e.target.value } : x)))} />}
                </Campo>
              </div>
              {ins.length > 1 ? <div className="fin-row"><Botao icon={X} onClick={() => setIns(ins.filter((x) => x.key !== r.key))}>{T.troca.removeIn}</Botao></div> : null}
            </div>
          ))}
          {ins.length < 20 ? <div className="fin-row"><Botao icon={Plus} onClick={() => setIns([...ins, { key: Math.max(...ins.map((x) => x.key)) + 1, name: '', value: '', identifier: '' }])}>{T.troca.addIn}</Botao></div> : null}
        </fieldset>

        <div className="fin-grid2">
          <Campo label={T.troca.cashKind}>
            {(p) => (
              <select {...p} value={cashKind} onChange={(e) => { setCashKind(e.target.value as CashKind); if (e.target.value !== 'client') setTerm(false); }}>
                <option value="none">{T.troca.cashNone}</option>
                <option value="client">{T.troca.cashClient}</option>
                <option value="you">{T.troca.cashYou}</option>
              </select>
            )}
          </Campo>
          {cashKind !== 'none' ? (
            <Campo label={T.troca.cashAmount} error={errs.cash}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={cash} onChange={(e) => setCash(e.target.value)} />}</Campo>
          ) : null}
        </div>

        {cashKind === 'client' ? (
          <>
            <label className="fin-check"><input type="checkbox" checked={term} onChange={(e) => setTerm(e.target.checked)} /><span>{T.troca.term}</span></label>
            {term ? (
              <div className="fin-grid2">
                <Campo label={T.estoque.termEntry} error={errs.entry}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={entry} onChange={(e) => setEntry(e.target.value)} />}</Campo>
                <Campo label={T.estoque.termCount}>
                  {(p) => <select {...p} value={n} onChange={(e) => setN(e.target.value)}>{Array.from({ length: 24 }, (_, i) => i + 1).map((k) => <option key={k} value={k}>{k === 1 ? T.estoque.termOnce : `${k}x`}</option>)}</select>}
                </Campo>
                <Campo label={T.estoque.termFirst} error={errs.firstDue}>{(p) => <input {...p} type="date" value={firstDue} onChange={(e) => setFirstDue(e.target.value)} />}</Campo>
              </div>
            ) : null}
            {parcels ? <p aria-live="polite"><strong>{T.estoque.termPreview}: </strong>{parcels.length}x {formatCents(parcels[0])}</p> : null}
          </>
        ) : null}

        <div className="fin-grid2">
          <Campo label={T.troca.date} error={errs.date}>{(p) => <input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Campo>
          <Campo label={T.troca.customer}>{(p) => <input {...p} maxLength={120} value={customer} onChange={(e) => setCustomer(e.target.value)} />}</Campo>
          <Campo label={T.troca.account}>
            {(p) => (
              <select {...p} value={account} onChange={(e) => setAccount(e.target.value)}>
                {accounts.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            )}
          </Campo>
        </div>

        {preview ? (
          <div aria-live="polite" className="fin-stack fin-resumo">
            <p><strong>{T.troca.costOut}: </strong>{formatCents(costOut.reduce((s, c) => s + c, 0))}</p>
            <p><strong>{T.troca.basis}: </strong>{formatCents(preview.basisCents)}</p>
            {ins.length > 1 ? ins.map((r, i) => <p key={r.key} className="fin-muted">{T.troca.share} {r.name.trim() || `${T.troca.deviceN} ${i + 1}`}: {formatCents(preview.parts[i])}</p>) : null}
            {preview.realizedCents > 0 ? <p><strong>{T.troca.gain}: </strong>{formatSignedCents('entrada', preview.realizedCents)}</p> : null}
            <p className="fin-muted">{T.troca.basisHint}</p>
          </div>
        ) : null}

        {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
        <Botao variant="principal" type="submit" disabled={saving}>{T.troca.save}</Botao>
        <Botao onClick={onCancel} disabled={saving}>{T.common.cancel}</Botao>
      </form>
    </Card>
  );
}
