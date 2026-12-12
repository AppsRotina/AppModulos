import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, useLoad, type FeeRule, type StockItem } from '../api';
import { daysBetween, isValidIsoDate, todayIso } from '../dates';
import { feeCents, formatBasisPoints, formatCents, formatSignedCents, parseMoneyToCents, tradeDiffCents } from '../money';
import { PAYMENT_METHODS, profitOf } from '../financasRules';
import { T } from '../texts';
import { Botao, Campo, Card, Estado, Sucesso } from '../ui';
import type { PageProps } from './types';

type Panel = { kind: 'add' } | { kind: 'sell'; item: StockItem } | { kind: 'trade'; item: StockItem } | null;

export function Estoque({ org, can, version, bump }: PageProps) {
  const stock = useLoad(() => api.stock(org), [org, version]);
  const accounts = useLoad(() => api.accounts(org), [org, version]);
  const fees = useLoad(() => (can('financas.fee.read') ? api.fees(org) : Promise.resolve({ data: [] as FeeRule[], error: null as null })), [org, version]);
  const [panel, setPanel] = useState<Panel>(null);
  const [showSold, setShowSold] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<StockItem | null>(null);

  // formulário de compra
  const [add, setAdd] = useState({ name: '', identifier: '', cost: '', asking: '', from: '', date: todayIso(), pay: true, account: '' });
  const [addErr, setAddErr] = useState<Record<string, string>>({});
  // formulário de venda
  const [sell, setSell] = useState({ price: '', date: todayIso(), customer: '', method: 'pix', account: '', installments: '1' });
  const [sellErr, setSellErr] = useState<Record<string, string>>({});
  // formulário de troca
  const [trade, setTrade] = useState({ name: '', identifier: '', given: '', received: '', customer: '', date: todayIso(), account: '' });
  const [tradeErr, setTradeErr] = useState<Record<string, string>>({});

  if (stock.loading || accounts.loading || fees.loading) return <Estado kind="carregando">{T.common.loading}</Estado>;
  const err = stock.error ?? accounts.error ?? fees.error;
  if (err) return <Estado kind="erro" action={<Botao onClick={() => { stock.reload(); accounts.reload(); fees.reload(); }}>{T.common.retry}</Botao>}>{err}</Estado>;

  const activeAccounts = (accounts.data ?? []).filter((a) => a.active);
  const defaultAccount = activeAccounts.find((a) => a.is_default)?.id ?? activeAccounts[0]?.id ?? '';
  const today = todayIso();
  const items = (stock.data ?? []).filter((i) => showSold || i.status === 'em_estoque');

  const openAdd = () => {
    setDone(null); setFormError(null); setAddErr({});
    setAdd({ name: '', identifier: '', cost: '', asking: '', from: '', date: todayIso(), pay: true, account: defaultAccount });
    setPanel({ kind: 'add' });
  };
  const openSell = (item: StockItem) => {
    setDone(null); setFormError(null); setSellErr({});
    setSell({
      price: item.asking_price_cents !== null ? `${Math.floor(item.asking_price_cents / 100)},${String(item.asking_price_cents % 100).padStart(2, '0')}` : '',
      date: todayIso(), customer: '', method: 'pix', account: defaultAccount, installments: '1',
    });
    setPanel({ kind: 'sell', item });
  };
  const openTrade = (item: StockItem) => {
    setDone(null); setFormError(null); setTradeErr({});
    setTrade({
      name: '', identifier: '', received: '', customer: '', date: todayIso(), account: defaultAccount,
      given: item.asking_price_cents !== null ? `${Math.floor(item.asking_price_cents / 100)},${String(item.asking_price_cents % 100).padStart(2, '0')}` : '',
    });
    setPanel({ kind: 'trade', item });
  };

  const submitAdd = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const name = add.name.trim();
    if (name.length < 1 || name.length > 120) errs.name = T.errors.itemName;
    const cost = add.cost.trim() === '' ? 0 : parseMoneyToCents(add.cost);
    if (cost === null) errs.cost = T.errors.amount;
    const asking = add.asking.trim() === '' ? null : parseMoneyToCents(add.asking);
    if (add.asking.trim() !== '' && asking === null) errs.asking = T.errors.amount;
    if (!isValidIsoDate(add.date)) errs.date = T.errors.date;
    setAddErr(errs);
    if (Object.keys(errs).length > 0 || cost === null) return;
    setSaving(true); setFormError(null);
    const res = await api.addStock({
      _organization_id: org, _name: name, _cost_cents: cost, _identifier: add.identifier.trim() || null,
      _asking_cents: asking, _acquired_on: add.date, _acquired_from: add.from.trim() || null,
      _pay: add.pay && cost > 0, _account_id: add.account || null,
    });
    setSaving(false);
    if (res.error !== null) { setFormError(res.error); return; }
    setPanel(null); setDone(T.estoque.saved); stock.reload(); bump();
  };

  const submitSell = async (e: FormEvent) => {
    e.preventDefault();
    if (panel?.kind !== 'sell') return;
    const errs: Record<string, string> = {};
    const price = parseMoneyToCents(sell.price);
    if (price === null) errs.price = T.errors.price;
    if (!isValidIsoDate(sell.date)) errs.date = T.errors.date;
    setSellErr(errs);
    if (Object.keys(errs).length > 0 || price === null) return;
    setSaving(true); setFormError(null);
    const res = await api.registerSale({
      _organization_id: org, _stock_item_id: panel.item.id, _price_cents: price, _sold_on: sell.date,
      _customer: sell.customer.trim() || null, _account_id: sell.account || null, _payment_method: sell.method,
      _installments: sell.method === 'credito' ? Number(sell.installments) : 1,
    });
    setSaving(false);
    if (res.error !== null) { setFormError(res.error); return; }
    setPanel(null); setDone(T.estoque.sellSaved); stock.reload(); bump();
  };

  const submitTrade = async (ev: FormEvent) => {
    ev.preventDefault();
    if (panel?.kind !== 'trade') return;
    const errs: Record<string, string> = {};
    const name = trade.name.trim();
    if (name.length < 1 || name.length > 120) errs.name = T.troca.errName;
    const given = parseMoneyToCents(trade.given);
    const received = parseMoneyToCents(trade.received);
    if (given === null) errs.given = T.troca.errValue;
    if (received === null) errs.received = T.troca.errValue;
    if (!isValidIsoDate(trade.date)) errs.date = T.errors.date;
    setTradeErr(errs);
    if (Object.keys(errs).length > 0 || given === null || received === null) return;
    setSaving(true); setFormError(null);
    const res = await api.registerTrade({
      _organization_id: org, _out_item_id: panel.item.id, _in_name: name, _in_value_cents: received,
      _out_value_cents: given, _in_identifier: trade.identifier.trim() || null, _traded_on: trade.date,
      _customer: trade.customer.trim() || null, _account_id: trade.account || null,
    });
    setSaving(false);
    if (res.error !== null) { setFormError(res.error); return; }
    setPanel(null); setDone(T.troca.saved); stock.reload(); bump();
  };

  const doDelete = async () => {
    if (!confirmDelete) return;
    setSaving(true);
    const res = await api.deleteStock(confirmDelete.id);
    setSaving(false);
    setConfirmDelete(null);
    if (res.error !== null) { setFormError(res.error); return; }
    if (res.data.length === 0) { setFormError(T.common.noPermission); return; }
    setDone(T.estoque.deleted); stock.reload(); bump();
  };

  const sellPrice = panel?.kind === 'sell' ? parseMoneyToCents(sell.price) : null;
  const sellInstallments = sell.method === 'credito' ? Number(sell.installments) : 1;
  const feeRule = (fees.data ?? []).find((f) => f.method === sell.method && f.installments === sellInstallments);
  const tradeGiven = panel?.kind === 'trade' ? parseMoneyToCents(trade.given) : null;
  const tradeReceived = panel?.kind === 'trade' ? parseMoneyToCents(trade.received) : null;

  return (
    <div className="fin-stack">
      <div className="fin-between">
        <h2>{T.estoque.title}</h2>
        {can('financas.stock.create') && !panel ? <Botao icon={Plus} onClick={openAdd}>{T.estoque.open}</Botao> : null}
      </div>
      {done ? <Sucesso>{done}</Sucesso> : null}
      {formError && !panel ? <Estado kind="erro">{formError}</Estado> : null}

      {panel?.kind === 'add' ? (
        <Card>
          <form className="fin-stack" onSubmit={submitAdd} noValidate>
            <h2>{T.estoque.formTitle}</h2>
            <Campo label={T.estoque.name} hint={T.estoque.nameHint} error={addErr.name}>
              {(p) => <input {...p} maxLength={120} value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} />}
            </Campo>
            <div className="fin-grid2">
              <Campo label={T.estoque.identifier}>{(p) => <input {...p} maxLength={60} value={add.identifier} onChange={(e) => setAdd({ ...add, identifier: e.target.value })} />}</Campo>
              <Campo label={T.estoque.date} error={addErr.date}>{(p) => <input {...p} type="date" value={add.date} onChange={(e) => setAdd({ ...add, date: e.target.value })} />}</Campo>
              <Campo label={T.estoque.cost} error={addErr.cost}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={add.cost} onChange={(e) => setAdd({ ...add, cost: e.target.value })} />}</Campo>
              <Campo label={T.estoque.asking} error={addErr.asking}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={add.asking} onChange={(e) => setAdd({ ...add, asking: e.target.value })} />}</Campo>
            </div>
            <Campo label={T.estoque.from}>{(p) => <input {...p} maxLength={120} value={add.from} onChange={(e) => setAdd({ ...add, from: e.target.value })} />}</Campo>
            {can('financas.transaction.create') ? (
              <>
                <label className="fin-check"><input type="checkbox" checked={add.pay} onChange={(e) => setAdd({ ...add, pay: e.target.checked })} /><span>{T.estoque.pay}</span></label>
                {add.pay ? (
                  <Campo label={T.estoque.account}>
                    {(p) => (
                      <select {...p} value={add.account} onChange={(e) => setAdd({ ...add, account: e.target.value })}>
                        {activeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    )}
                  </Campo>
                ) : null}
              </>
            ) : null}
            {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
            <Botao variant="principal" type="submit" disabled={saving}>{T.estoque.save}</Botao>
            <Botao onClick={() => setPanel(null)} disabled={saving}>{T.common.cancel}</Botao>
          </form>
        </Card>
      ) : null}

      {panel?.kind === 'sell' ? (
        <Card>
          <form className="fin-stack" onSubmit={submitSell} noValidate>
            <h2>{T.estoque.sellTitle}: {panel.item.name}</h2>
            <div className="fin-grid2">
              <Campo label={T.estoque.price} error={sellErr.price}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={sell.price} onChange={(e) => setSell({ ...sell, price: e.target.value })} />}</Campo>
              <Campo label={T.estoque.soldOn} error={sellErr.date}>{(p) => <input {...p} type="date" value={sell.date} onChange={(e) => setSell({ ...sell, date: e.target.value })} />}</Campo>
              <Campo label={T.estoque.method}>
                {(p) => (
                  <select {...p} value={sell.method} onChange={(e) => setSell({ ...sell, method: e.target.value })}>
                    {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{T.methods[m]}</option>)}
                  </select>
                )}
              </Campo>
              {sell.method === 'credito' ? (
                <Campo label={T.taxas.installmentsLabel}>
                  {(p) => (
                    <select {...p} value={sell.installments} onChange={(e) => setSell({ ...sell, installments: e.target.value })}>
                      {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? T.taxas.avista : `${n}${T.taxas.vezes}`}</option>)}
                    </select>
                  )}
                </Campo>
              ) : null}
              <Campo label={T.estoque.account}>
                {(p) => (
                  <select {...p} value={sell.account} onChange={(e) => setSell({ ...sell, account: e.target.value })}>
                    {activeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                )}
              </Campo>
            </div>
            <Campo label={T.estoque.customer}>{(p) => <input {...p} maxLength={120} value={sell.customer} onChange={(e) => setSell({ ...sell, customer: e.target.value })} />}</Campo>
            {sellPrice !== null && (sell.method === 'debito' || sell.method === 'credito') ? (
              feeRule
                ? <p aria-live="polite"><strong>{T.taxas.preview} ({formatBasisPoints(feeRule.rate_bp)}): </strong>{formatSignedCents('saida', feeCents(sellPrice, feeRule.rate_bp))}</p>
                : <p className="fin-muted">{T.taxas.noRule}</p>
            ) : null}
            {sellPrice !== null ? (() => {
              const fee = feeRule ? feeCents(sellPrice, feeRule.rate_bp) : 0;
              const { profitCents, loss } = profitOf(sellPrice - fee, panel.item.cost_cents);
              return <p aria-live="polite"><strong>{loss ? T.vendas.loss : T.estoque.profitPreview}: </strong>{formatSignedCents(loss ? 'saida' : 'entrada', Math.abs(profitCents))}</p>;
            })() : null}
            {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
            <Botao variant="principal" type="submit" disabled={saving}>{T.estoque.sellSave}</Botao>
            <Botao onClick={() => setPanel(null)} disabled={saving}>{T.common.cancel}</Botao>
          </form>
        </Card>
      ) : null}

      {panel?.kind === 'trade' ? (
        <Card>
          <form className="fin-stack" onSubmit={submitTrade} noValidate>
            <h2>{T.troca.title}: {panel.item.name}</h2>
            <Campo label={T.troca.receivedName} hint={T.troca.receivedNameHint} error={tradeErr.name}>{(p) => <input {...p} maxLength={120} value={trade.name} onChange={(e) => setTrade({ ...trade, name: e.target.value })} />}</Campo>
            <div className="fin-grid2">
              <Campo label={T.troca.givenValue} error={tradeErr.given}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={trade.given} onChange={(e) => setTrade({ ...trade, given: e.target.value })} />}</Campo>
              <Campo label={T.troca.receivedValue} error={tradeErr.received}>{(p) => <input {...p} inputMode="decimal" autoComplete="off" value={trade.received} onChange={(e) => setTrade({ ...trade, received: e.target.value })} />}</Campo>
              <Campo label={T.troca.identifier}>{(p) => <input {...p} maxLength={60} value={trade.identifier} onChange={(e) => setTrade({ ...trade, identifier: e.target.value })} />}</Campo>
              <Campo label={T.troca.date} error={tradeErr.date}>{(p) => <input {...p} type="date" value={trade.date} onChange={(e) => setTrade({ ...trade, date: e.target.value })} />}</Campo>
              <Campo label={T.troca.customer}>{(p) => <input {...p} maxLength={120} value={trade.customer} onChange={(e) => setTrade({ ...trade, customer: e.target.value })} />}</Campo>
              <Campo label={T.troca.account}>
                {(p) => (
                  <select {...p} value={trade.account} onChange={(e) => setTrade({ ...trade, account: e.target.value })}>
                    {activeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                )}
              </Campo>
            </div>
            {tradeGiven !== null && tradeReceived !== null ? (() => {
              const diff = tradeDiffCents(tradeGiven, tradeReceived);
              const res = profitOf(tradeGiven, panel.item.cost_cents);
              return (
                <div aria-live="polite" className="fin-stack">
                  <p><strong>{diff > 0 ? T.troca.clientPays : diff < 0 ? T.troca.youPay : T.troca.noDiff}: </strong>{diff !== 0 ? formatSignedCents(diff > 0 ? 'entrada' : 'saida', Math.abs(diff)) : ''}</p>
                  <p><strong>{res.loss ? T.vendas.loss : T.troca.result}: </strong>{formatSignedCents(res.loss ? 'saida' : 'entrada', Math.abs(res.profitCents))}</p>
                </div>
              );
            })() : null}
            {formError ? <p className="fin-campo__msg fin-campo__msg--erro" role="alert">{formError}</p> : null}
            <Botao variant="principal" type="submit" disabled={saving}>{T.troca.save}</Botao>
            <Botao onClick={() => setPanel(null)} disabled={saving}>{T.common.cancel}</Botao>
          </form>
        </Card>
      ) : null}

      <label className="fin-check"><input type="checkbox" checked={showSold} onChange={(e) => setShowSold(e.target.checked)} /><span>{T.estoque.showSold}</span></label>

      {items.length === 0 ? (
        (stock.data ?? []).length > 0
          ? <Estado kind="vazio" title={T.estoque.allSoldTitle}>{T.estoque.allSoldBody}</Estado>
          : <Estado kind="vazio" title={T.estoque.emptyTitle}>{T.estoque.emptyBody}</Estado>
      ) : (
        <Card>
          <ul className="fin-lista">
            {items.map((i) => (
              <li key={i.id} className="fin-item">
                <div className="fin-item__topo">
                  <span className="fin-item__nome">{i.name}</span>
                  <span className="fin-legenda">{i.status === 'vendido' ? T.estoque.sold : i.status === 'trocado' ? T.troca.traded : `${Math.max(0, daysBetween(i.acquired_on, today))} ${T.estoque.daysIn}`}</span>
                </div>
                {i.identifier ? <span className="fin-legenda">{i.identifier}</span> : null}
                {i.acquired_via === 'troca' ? <span className="fin-legenda">{T.troca.via}</span> : null}
                <p>{T.estoque.costLabel}: {formatCents(i.cost_cents)}{i.asking_price_cents !== null ? ` · ${T.estoque.askingLabel}: ${formatCents(i.asking_price_cents)}` : ''}</p>
                {confirmDelete?.id === i.id ? (
                  <div className="fin-stack" role="alertdialog" aria-label={T.estoque.confirmDelete}>
                    <p>{T.estoque.confirmDelete}</p>
                    <div className="fin-row">
                      <Botao onClick={doDelete} disabled={saving}>{T.estoque.confirmYes}</Botao>
                      <Botao onClick={() => setConfirmDelete(null)}>{T.estoque.confirmNo}</Botao>
                    </div>
                  </div>
                ) : i.status === 'em_estoque' && !panel ? (
                  <div className="fin-row">
                    {can('financas.sale.create') ? <Botao onClick={() => openSell(i)}>{T.estoque.sell}</Botao> : null}
                    {can('financas.sale.create') && can('financas.stock.create') ? <Botao onClick={() => openTrade(i)}>{T.troca.open}</Botao> : null}
                    {can('financas.stock.delete') ? <Botao icon={Trash2} onClick={() => { setDone(null); setConfirmDelete(i); }}>{T.estoque.delete}</Botao> : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
