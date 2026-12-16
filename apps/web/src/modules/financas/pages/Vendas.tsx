import { useState } from 'react';
import { Undo2 } from 'lucide-react';
import { api, useLoad, type Installment } from '../api';
import { formatDateBr, todayIso } from '../dates';
import { formatCents, formatSignedCents } from '../money';
import { T } from '../texts';
import { Botao, Card, Estado, Sucesso, Valor } from '../ui';
import type { PageProps } from './types';

type Seg = 'todas' | 'dia' | 'aparelho';

type Entry =
  | { kind: 'venda'; id: string; date: string; title: string; profit: number; price: number; fee: number; open: number; meta: string }
  | { kind: 'troca'; id: string; date: string; title: string; cash: number; basis: number; realized: number; stillIn: number; totalIn: number; open: number; meta: string };

export function Vendas({ org, can, version, bump }: PageProps) {
  const [seg, setSeg] = useState<Seg>('todas');
  const sales = useLoad(() => api.sales(org), [org, version]);
  const trades = useLoad(() => api.trades(org), [org, version]);
  const parcels = useLoad(() => api.installments(org), [org, version]);
  const daily = useLoad(() => api.daily(org), [org, version]);
  const results = useLoad(() => api.itemResults(org), [org, version]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (sales.loading || trades.loading || parcels.loading || daily.loading || results.loading) return <Estado kind="carregando">{T.common.loading}</Estado>;
  const err = sales.error ?? trades.error ?? parcels.error ?? daily.error ?? results.error;
  if (err) return <Estado kind="erro" action={<Botao onClick={() => { sales.reload(); trades.reload(); parcels.reload(); daily.reload(); results.reload(); }}>{T.common.retry}</Botao>}>{err}</Estado>;

  const reloadAll = () => { sales.reload(); trades.reload(); parcels.reload(); daily.reload(); results.reload(); bump(); };
  const today = todayIso();

  const entries: Entry[] = [
    ...(sales.data ?? []).map((r): Entry => ({
      kind: 'venda', id: r.sale_id, date: r.sold_on, title: r.item_name, profit: r.profit_cents, price: r.sale_price_cents, fee: r.fee_cents, open: r.open_cents,
      meta: `${formatDateBr(r.sold_on)}${r.customer ? ` · ${r.customer}` : ''}${r.payment_method ? ` · ${T.methods[r.payment_method as keyof typeof T.methods] ?? r.payment_method}` : ''}`,
    })),
    ...(trades.data ?? []).map((t): Entry => ({
      kind: 'troca', id: t.trade_id, date: t.traded_on, title: `${t.out_names ?? ''} por ${t.in_names ?? ''}`,
      cash: t.cash_cents, basis: t.basis_cents, realized: t.realized_cents, stillIn: t.in_in_stock, totalIn: t.in_total, open: t.open_cents,
      meta: `${formatDateBr(t.traded_on)}${t.customer ? ` · ${t.customer}` : ''} · ${T.troca.label}`,
    })),
  ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  const totalProfit = entries.reduce((s, e) => s + (e.kind === 'venda' ? e.profit : e.realized), 0);
  const unpaid = (parcels.data ?? []).filter((p) => p.paid_on === null);
  const paidBy = (e: Entry): Installment[] => (parcels.data ?? []).filter((p) => p.paid_on !== null && (e.kind === 'venda' ? p.sale_id === e.id : p.trade_id === e.id));
  const unpaidTotal = unpaid.reduce((s, p) => s + p.amount_cents, 0);

  const undo = async (e: Entry) => {
    setSaving(true); setError(null);
    const res = e.kind === 'venda' ? await api.undoSale(org, e.id) : await api.undoTrade(org, e.id);
    setSaving(false); setConfirm(null);
    if (res.error !== null) { setError(res.error); return; }
    setDone(e.kind === 'venda' ? T.vendas.undone : T.troca.undone); reloadAll();
  };
  const receive = async (p: Installment) => {
    setSaving(true); setError(null); setDone(null);
    const res = await api.receiveInstallment(org, p.installment_id, todayIso());
    setSaving(false);
    if (res.error !== null) { setError(res.error); return; }
    setDone(T.vendas.received); reloadAll();
  };
  const unreceive = async (p: Installment) => {
    setSaving(true); setError(null); setDone(null);
    const res = await api.unreceiveInstallment(org, p.installment_id);
    setSaving(false);
    if (res.error !== null) { setError(res.error); return; }
    setDone(T.vendas.unreceived); reloadAll();
  };

  return (
    <div className="fin-stack">
      <h2>{T.vendas.title}</h2>
      <div className="fin-seg3" role="group" aria-label={T.vendas.title}>
        {([['todas', T.vendas.segAll], ['dia', T.vendas.segDay], ['aparelho', T.vendas.segItem]] as const).map(([id, label]) => (
          <button key={id} type="button" className="fin-pilltab" aria-pressed={seg === id} onClick={() => { setSeg(id); setDone(null); setError(null); }}>{label}</button>
        ))}
      </div>
      {done ? <Sucesso>{done}</Sucesso> : null}
      {error ? <Estado kind="erro">{error}</Estado> : null}

      {seg === 'todas' ? (
        entries.length === 0 ? <Estado kind="vazio" title={T.vendas.emptyTitle}>{T.vendas.emptyBody}</Estado> : (
          <>
            <Card className="fin-card--realce">
              <p className="fin-muted">{T.vendas.total}</p>
              <Valor direction={totalProfit < 0 ? 'saida' : 'entrada'} cents={Math.abs(totalProfit)} />
            </Card>

            {unpaid.length > 0 ? (
              <Card>
                <h2>{T.vendas.toReceive}</h2>
                <p><strong>{formatCents(unpaidTotal)}</strong> <span className="fin-muted">({unpaid.length})</span></p>
                <details className="fin-detalhes">
                <summary>{T.vendas.seeInstallments} ({unpaid.length})</summary>
                <ul className="fin-lista">
                  {unpaid.slice(0, 20).map((p) => (
                    <li key={p.installment_id} className="fin-item">
                      <div className="fin-item__topo">
                        <span className="fin-item__nome">{p.title ?? T.vendas.installmentOf}</span>
                        <strong>{formatCents(p.amount_cents)}</strong>
                      </div>
                      <span className="fin-legenda">
                        {T.vendas.installmentOf} {p.number}/{p.total_count} · {T.vendas.dueOn} {formatDateBr(p.due_on)}{p.customer ? ` · ${p.customer}` : ''}
                        {p.due_on < today ? ` · ${T.vendas.overdue}` : ''}
                      </span>
                      {can('financas.sale.update') ? <div className="fin-row"><Botao onClick={() => receive(p)} disabled={saving}>{T.vendas.receive}</Botao></div> : null}
                    </li>
                  ))}
                </ul>
                </details>
              </Card>
            ) : null}

            <Card>
              <ul className="fin-lista">
                {entries.map((r) => (
                  <li key={`${r.kind}-${r.id}`} className="fin-item">
                    <div className="fin-item__topo">
                      <span className="fin-item__nome">{r.title}</span>
                      {r.kind === 'venda' ? <span>{formatCents(r.price)}</span> : null}
                    </div>
                    <span className="fin-legenda">{r.meta}</span>
                    {r.kind === 'venda' ? (
                      <>
                        {r.fee > 0 ? <span className="fin-legenda">{T.taxas.preview}: {formatSignedCents('saida', r.fee)}</span> : null}
                        {r.open > 0 ? <span className="fin-legenda">{T.vendas.open}: {formatCents(r.open)}</span> : null}
                        <p><strong>{r.profit < 0 ? T.vendas.loss : T.vendas.profit}: </strong><Valor direction={r.profit < 0 ? 'saida' : 'entrada'} cents={Math.abs(r.profit)} /></p>
                      </>
                    ) : (
                      <>
                        {r.cash !== 0 ? <span className="fin-legenda">{r.cash > 0 ? T.troca.clientPaid : T.troca.youPaid}: {formatCents(Math.abs(r.cash))}</span> : null}
                        {r.open > 0 ? <span className="fin-legenda">{T.vendas.open}: {formatCents(r.open)}</span> : null}
                        <span className="fin-legenda">{T.troca.basis}: {formatCents(r.basis)} · {r.stillIn} {T.troca.of} {r.totalIn} {T.troca.stillInStock}</span>
                        {r.realized > 0 ? <p><strong>{T.troca.gain}: </strong><Valor direction="entrada" cents={r.realized} /></p> : null}
                      </>
                    )}
                    {paidBy(r).length > 0 ? (
                    <details className="fin-detalhes">
                    <summary>{T.vendas.paidSummary}: {paidBy(r).length}</summary>
                    {paidBy(r).map((p) => (
                      <div key={p.installment_id} className="fin-row">
                        <span className="fin-legenda">{T.vendas.installmentOf} {p.number}/{p.total_count}: {formatCents(p.amount_cents)} · {T.vendas.paidOn} {formatDateBr(p.paid_on ?? '')}</span>
                        {can('financas.sale.delete') ? <Botao onClick={() => unreceive(p)} disabled={saving}>{T.vendas.unreceive}</Botao> : null}
                      </div>
                    ))}
                    </details>
                    ) : null}
                    {confirm === `${r.kind}-${r.id}` ? (
                      <div className="fin-stack" role="alertdialog" aria-label={r.kind === 'venda' ? T.vendas.confirmUndo : T.troca.confirmUndo}>
                        <p>{r.kind === 'venda' ? T.vendas.confirmUndo : T.troca.confirmUndo}</p>
                        <div className="fin-row">
                          <Botao onClick={() => undo(r)} disabled={saving}>{r.kind === 'venda' ? T.vendas.confirmYes : T.troca.confirmYes}</Botao>
                          <Botao onClick={() => setConfirm(null)}>{r.kind === 'venda' ? T.vendas.confirmNo : T.troca.confirmNo}</Botao>
                        </div>
                      </div>
                    ) : can('financas.sale.delete') ? (
                      <div className="fin-row"><Botao iconOnly icon={Undo2} onClick={() => { setDone(null); setError(null); setConfirm(`${r.kind}-${r.id}`); }}>{r.kind === 'venda' ? T.vendas.undo : T.troca.undo}</Botao></div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Card>
          </>
        )
      ) : null}

      {seg === 'dia' ? (
        (daily.data ?? []).length === 0 ? <Estado kind="vazio" title={T.vendas.emptyTitle}>{T.vendas.dayEmpty}</Estado> : (
          <Card>
            <ul className="fin-lista">
              {(daily.data ?? []).map((d) => (
                <li key={d.day} className="fin-item">
                  <div className="fin-item__topo">
                    <span className="fin-item__nome">{formatDateBr(d.day)}</span>
                    <span>{d.items_count} {d.items_count === 1 ? T.vendas.item : T.vendas.items}</span>
                  </div>
                  <span className="fin-legenda">{T.vendas.gross}: {formatCents(d.gross_cents)}{d.fee_cents > 0 ? ` · ${T.vendas.fee}: ${formatCents(d.fee_cents)}` : ''}</span>
                  <p><strong>{d.profit_cents < 0 ? T.vendas.loss : T.vendas.profit}: </strong><Valor direction={d.profit_cents < 0 ? 'saida' : 'entrada'} cents={Math.abs(d.profit_cents)} /></p>
                </li>
              ))}
            </ul>
          </Card>
        )
      ) : null}

      {seg === 'aparelho' ? (
        (results.data ?? []).length === 0 ? <Estado kind="vazio" title={T.vendas.itemEmpty} /> : (
          <Card>
            <ul className="fin-lista">
              {(results.data ?? []).map((r) => (
                <li key={r.item_id} className="fin-item">
                  <div className="fin-item__topo">
                    <span className="fin-item__nome">{r.name}</span>
                    <span className="fin-legenda">{r.status === 'vendido' ? T.estoque.sold : r.status === 'trocado' ? T.troca.traded : T.vendas.inStock}</span>
                  </div>
                  {r.origin_names ? <span className="fin-legenda">{T.vendas.origin}: {r.origin_names}</span> : null}
                  {r.traded_for_names ? <span className="fin-legenda">{T.vendas.tradedFor}: {r.traded_for_names}</span> : null}
                  <p>{T.vendas.cost}: {formatCents(r.cost_cents)}{r.sale_price_cents !== null ? ` · ${T.vendas.soldFor}: ${formatCents(r.sale_price_cents)}` : ''}{r.fee_cents ? ` · ${T.vendas.fee}: ${formatCents(r.fee_cents)}` : ''}</p>
                  {r.profit_cents !== null ? <p><strong>{r.profit_cents < 0 ? T.vendas.loss : T.vendas.profit}: </strong><Valor direction={r.profit_cents < 0 ? 'saida' : 'entrada'} cents={Math.abs(r.profit_cents)} /></p> : null}
                  {r.open_cents ? <span className="fin-legenda">{T.vendas.open}: {formatCents(r.open_cents)}</span> : null}
                </li>
              ))}
            </ul>
          </Card>
        )
      ) : null}
    </div>
  );
}
