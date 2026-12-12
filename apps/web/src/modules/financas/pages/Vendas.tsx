import { useState } from 'react';
import { Undo2 } from 'lucide-react';
import { api, useLoad } from '../api';
import { formatCents, formatSignedCents } from '../money';
import { T } from '../texts';
import { Botao, Card, Estado, Sucesso, Valor } from '../ui';
import type { PageProps } from './types';

type Entry =
  | { kind: 'venda'; id: string; date: string; title: string; profit: number; price: number; meta: string; fee: number }
  | { kind: 'troca'; id: string; date: string; title: string; profit: number; diff: number; meta: string; receivedLeft: boolean };

const dateBr = (iso: string) => iso.split('-').reverse().join('/');

export function Vendas({ org, can, version, bump }: PageProps) {
  const sales = useLoad(() => api.sales(org), [org, version]);
  const trades = useLoad(() => api.trades(org), [org, version]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (sales.loading || trades.loading) return <Estado kind="carregando">{T.common.loading}</Estado>;
  const err = sales.error ?? trades.error;
  if (err) return <Estado kind="erro" action={<Botao onClick={() => { sales.reload(); trades.reload(); }}>{T.common.retry}</Botao>}>{err}</Estado>;

  const entries: Entry[] = [
    ...(sales.data ?? []).map((r): Entry => ({
      kind: 'venda', id: r.sale_id, date: r.sold_on, title: r.item_name, profit: r.profit_cents, price: r.sale_price_cents, fee: r.fee_cents,
      meta: `${dateBr(r.sold_on)}${r.customer ? ` · ${r.customer}` : ''}${r.payment_method ? ` · ${T.methods[r.payment_method as keyof typeof T.methods] ?? r.payment_method}` : ''}`,
    })),
    ...(trades.data ?? []).map((t): Entry => ({
      kind: 'troca', id: t.trade_id, date: t.traded_on, title: `${t.out_name} por ${t.in_name}`, profit: t.profit_cents, diff: t.cash_diff_cents,
      meta: `${dateBr(t.traded_on)}${t.customer ? ` · ${t.customer}` : ''} · ${T.troca.label}`, receivedLeft: t.in_status !== 'em_estoque',
    })),
  ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  const totalProfit = entries.reduce((s, e) => s + e.profit, 0);

  const undo = async (e: Entry) => {
    setSaving(true); setError(null);
    const res = e.kind === 'venda' ? await api.undoSale(org, e.id) : await api.undoTrade(org, e.id);
    setSaving(false); setConfirm(null);
    if (res.error !== null) { setError(res.error); return; }
    setDone(e.kind === 'venda' ? T.vendas.undone : T.troca.undone); sales.reload(); trades.reload(); bump();
  };

  return (
    <div className="fin-stack">
      <h2>{T.vendas.title}</h2>
      {done ? <Sucesso>{done}</Sucesso> : null}
      {error ? <Estado kind="erro">{error}</Estado> : null}
      {entries.length === 0 ? <Estado kind="vazio" title={T.vendas.emptyTitle}>{T.vendas.emptyBody}</Estado> : (
        <>
          <Card className="fin-card--realce">
            <p className="fin-muted">{T.vendas.total}</p>
            <Valor direction={totalProfit < 0 ? 'saida' : 'entrada'} cents={Math.abs(totalProfit)} />
          </Card>
          <Card>
            <ul className="fin-lista">
              {entries.map((r) => (
                <li key={`${r.kind}-${r.id}`} className="fin-item">
                  <div className="fin-item__topo">
                    <span className="fin-item__nome">{r.title}</span>
                    {r.kind === 'venda' ? <span>{formatCents(r.price)}</span> : null}
                  </div>
                  <span className="fin-legenda">{r.meta}</span>
                  {r.kind === 'venda' && r.fee > 0 ? <span className="fin-legenda">{T.taxas.preview}: {formatSignedCents('saida', r.fee)}</span> : null}
                  {r.kind === 'troca' && r.diff !== 0 ? <span className="fin-legenda">{r.diff > 0 ? T.troca.clientPays : T.troca.youPay}: {formatCents(Math.abs(r.diff))}</span> : null}
                  <p><strong>{r.profit < 0 ? T.vendas.loss : T.vendas.profit}: </strong><Valor direction={r.profit < 0 ? 'saida' : 'entrada'} cents={Math.abs(r.profit)} /></p>
                  {confirm === `${r.kind}-${r.id}` ? (
                    <div className="fin-stack" role="alertdialog" aria-label={r.kind === 'venda' ? T.vendas.confirmUndo : T.troca.confirmUndo}>
                      <p>{r.kind === 'venda' ? T.vendas.confirmUndo : T.troca.confirmUndo}</p>
                      <div className="fin-row">
                        <Botao onClick={() => undo(r)} disabled={saving}>{r.kind === 'venda' ? T.vendas.confirmYes : T.troca.confirmYes}</Botao>
                        <Botao onClick={() => setConfirm(null)}>{r.kind === 'venda' ? T.vendas.confirmNo : T.troca.confirmNo}</Botao>
                      </div>
                    </div>
                  ) : can('financas.sale.delete') ? (
                    <div className="fin-row"><Botao icon={Undo2} onClick={() => { setDone(null); setError(null); setConfirm(`${r.kind}-${r.id}`); }}>{r.kind === 'venda' ? T.vendas.undo : T.troca.undo}</Botao></div>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}
