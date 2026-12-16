import { Plus } from 'lucide-react';
import { api, useLoad, type AccountBalance, type Installment, type ProductSummary, type SaleProfit, type StockItem } from '../api';
import { nextMonthStart, todayIso } from '../dates';
import { expensesByCategory, lowStock, stalledProducts, totalsOf } from '../financasRules';
import { formatCents } from '../money';
import { T } from '../texts';
import { Botao, Card, Dica, Estado, Pill, Valor } from '../ui';
import type { PageProps } from './types';

export function Inicio({ org, can, month, version, goNew, kind, homeId }: PageProps & { goNew: () => void }) {
  const home = useLoad(() => (homeId && kind !== 'casa' ? api.balances(homeId) : Promise.resolve({ data: [] as AccountBalance[], error: null as null })), [homeId, kind, version]);
  const tx = useLoad(() => api.transactions(org, month, nextMonthStart(month)), [org, month, version]);
  const bal = useLoad(() => api.balances(org), [org, version]);
  const cats = useLoad(() => api.categories(org), [org, version]);
  const stock = useLoad(() => (can('financas.stock.read') ? api.stock(org) : Promise.resolve({ data: [] as StockItem[], error: null as null })), [org, version]);
  const sales = useLoad(() => (can('financas.sale.read') ? api.sales(org) : Promise.resolve({ data: [] as SaleProfit[], error: null as null })), [org, version]);
  const prods = useLoad(() => (can('financas.stock.read') ? api.products(org) : Promise.resolve({ data: [] as ProductSummary[], error: null as null })), [org, version]);
  const parcels = useLoad(() => (can('financas.sale.read') ? api.installments(org) : Promise.resolve({ data: [] as Installment[], error: null as null })), [org, version]);

  if (tx.loading || bal.loading || cats.loading || stock.loading || sales.loading || parcels.loading || prods.loading || home.loading) return <Estado kind="carregando">{T.common.loading}</Estado>;
  const err = tx.error ?? bal.error ?? cats.error ?? stock.error ?? sales.error ?? parcels.error ?? prods.error ?? home.error;
  if (err) return <Estado kind="erro" action={<Botao onClick={() => { tx.reload(); bal.reload(); cats.reload(); stock.reload(); sales.reload(); parcels.reload(); prods.reload(); }}>{T.common.retry}</Botao>}>{err}</Estado>;

  const rows = tx.data ?? [];
  const totals = totalsOf(rows);
  const total = (bal.data ?? []).filter((b) => b.active).reduce((s, b) => s + b.balance_cents, 0);
  const catName = new Map((cats.data ?? []).map((c) => [c.id, c.name]));
  const byCat = expensesByCategory(rows.map((r) => ({ ...r, category: r.category_id ? catName.get(r.category_id) ?? null : null })));
  const maxCat = byCat[0]?.totalCents ?? 0;

  // resumo do mês (aparelhos)
  const end = nextMonthStart(month);
  const inMonth = (d: string) => d >= month && d < end;
  const stockRows = stock.data ?? [];
  const salesMonth = (sales.data ?? []).filter((r) => inMonth(r.sold_on));
  const bought = stockRows.filter((i) => i.acquired_via === 'compra' && inMonth(i.acquired_on)).reduce((s, i) => s + i.cost_cents, 0);
  const soldGross = salesMonth.reduce((s, r) => s + r.sale_price_cents, 0);
  const soldProfit = salesMonth.reduce((s, r) => s + r.profit_cents, 0);
  const inStock = stockRows.filter((i) => i.status === 'em_estoque');
  const stockValue = inStock.reduce((s, i) => s + i.cost_cents, 0);
  const toReceive = (parcels.data ?? []).filter((p) => p.paid_on === null).reduce((s, p) => s + p.amount_cents, 0);
  const low = lowStock(prods.data ?? []);
  const stalled = stalledProducts(prods.data ?? [], todayIso());
  const showSummary = can('financas.stock.read') || can('financas.sale.read');

  return (
    <div className="fin-stack">
      <Card>
        <Pill>{T.inicio.title}</Pill>
        <p className="fin-muted">{T.inicio.balance}</p>
        <p className="fin-saldo">{formatCents(total)}</p>
        <div className="fin-grid2">
          <div><p className="fin-muted">{T.inicio.investedLabel}</p><strong>{formatCents(stockValue)}</strong></div>
          <div><p className="fin-muted">{T.inicio.totalLabel}</p><strong>{formatCents(total + stockValue)}</strong></div>
        </div>
        <div className="fin-grid2">
          <div><p className="fin-muted">{T.inicio.income}</p><Valor direction="entrada" cents={totals.incomeCents} /></div>
          <div><p className="fin-muted">{T.inicio.expense}</p><Valor direction="saida" cents={totals.expenseCents} /></div>
        </div>
        {can('financas.transaction.create') ? <Botao variant="principal" icon={Plus} onClick={goNew}>{T.inicio.cta}</Botao> : null}
      </Card>

      {homeId && kind !== 'casa' ? (() => {
        const loja = total;
        const casa = (home.data ?? []).filter((b) => b.active).reduce((s, b) => s + b.balance_cents, 0);
        return (
          <Card>
            <h2>{T.casa.totalTitle}</h2>
            <div className="fin-grid2">
              <div><p className="fin-muted">{T.casa.lojaLabel}</p><strong>{formatCents(loja)}</strong></div>
              <div><p className="fin-muted">{T.casa.casaLabel}</p><strong>{formatCents(casa)}</strong></div>
            </div>
            <p className="fin-muted">{T.casa.totalLabel}: <strong>{formatCents(loja + casa)}</strong></p>
          </Card>
        );
      })() : null}

      {showSummary && (stockRows.length > 0 || (sales.data ?? []).length > 0) ? (
        <Card>
          <h2>{T.inicio.monthTitle}</h2>
          <div className="fin-grid2">
            <div><p className="fin-muted">{T.inicio.bought}</p><strong>{formatCents(bought)}</strong></div>
            <div><p className="fin-muted">{T.inicio.sold} ({salesMonth.length} {salesMonth.length === 1 ? T.inicio.itemWord : T.inicio.itemsWord})</p><strong>{formatCents(soldGross)}</strong></div>
            <div><p className="fin-muted">{T.inicio.profit}</p><Valor direction={soldProfit < 0 ? 'saida' : 'entrada'} cents={Math.abs(soldProfit)} /></div>
            <div><p className="fin-muted">{T.inicio.stockValue} ({inStock.length} {inStock.length === 1 ? T.inicio.itemWord : T.inicio.itemsWord})</p><strong>{formatCents(stockValue)}</strong></div>
            {toReceive > 0 ? <div><p className="fin-muted">{T.inicio.toReceive}</p><strong>{formatCents(toReceive)}</strong></div> : null}
          </div>
        </Card>
      ) : null}

      {low.length > 0 || stalled.length > 0 ? (
        <Card>
          <h2>{T.produtos.attentionTitle}</h2>
          <ul className="fin-lista">
            {low.map((p) => (
              <li key={'b' + p.product_id} className="fin-item">
                <div className="fin-item__topo"><span className="fin-item__nome">{p.name}</span><span className="fin-legenda">{p.in_stock === 0 ? T.produtos.noneLeft : T.produtos.lowLine + ' ' + p.in_stock}</span></div>
              </li>
            ))}
            {stalled.map((p) => (
              <li key={'p' + p.product_id} className="fin-item">
                <div className="fin-item__topo"><span className="fin-item__nome">{p.name} ({p.in_stock})</span><span className="fin-legenda">{p.daysStuck} {T.produtos.stalledLine}</span></div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {rows.length === 0 ? (
        <>
          <Estado kind="vazio" title={T.inicio.emptyTitle}>{T.inicio.emptyBody}</Estado>
          <Dica>{T.inicio.tipBody}</Dica>
        </>
      ) : (
        <>
          <div className="fin-cols2">
          <Card>
              <h2>{T.inicio.byCategory}</h2>
              {byCat.length === 0 ? <p className="fin-muted">{T.inicio.noExpenses}</p> : (
                <ul className="fin-lista">
                  {byCat.map((c) => (
                    <li key={c.category} className="fin-item">
                      <div className="fin-item__topo">
                        <span className="fin-item__nome">{c.category}</span>
                        <Valor direction="saida" cents={c.totalCents} withIcon={false} />
                      </div>
                      <div className="fin-barra" aria-hidden="true"><span style={{ width: `${Math.max(2, Math.round((100 * c.totalCents) / maxCat))}%` }} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card>
              <h2>{T.inicio.recent}</h2>
              <ul className="fin-lista">
                {rows.slice(0, 5).map((r) => (
                  <li key={r.id} className="fin-item">
                    <div className="fin-item__topo">
                      <span className="fin-item__nome">{r.description || (r.category_id ? catName.get(r.category_id) : null) || T.lanc.noCategory}</span>
                      <Valor direction={r.direction} cents={r.amount_cents} />
                    </div>
                    <span className="fin-legenda">{r.occurred_on.split('-').reverse().join('/')}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
