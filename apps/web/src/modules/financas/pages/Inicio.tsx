import { Plus } from 'lucide-react';
import { api, useLoad } from '../api';
import { nextMonthStart } from '../dates';
import { expensesByCategory, totalsOf } from '../financasRules';
import { formatCents } from '../money';
import { T } from '../texts';
import { Botao, Card, Dica, Estado, Pill, Valor } from '../ui';
import type { PageProps } from './types';

export function Inicio({ org, can, month, version, goNew }: PageProps & { goNew: () => void }) {
  const tx = useLoad(() => api.transactions(org, month, nextMonthStart(month)), [org, month, version]);
  const bal = useLoad(() => api.balances(org), [org, version]);
  const cats = useLoad(() => api.categories(org), [org, version]);

  if (tx.loading || bal.loading || cats.loading) return <Estado kind="carregando">{T.common.loading}</Estado>;
  const err = tx.error ?? bal.error ?? cats.error;
  if (err) return <Estado kind="erro" action={<Botao onClick={() => { tx.reload(); bal.reload(); cats.reload(); }}>{T.common.retry}</Botao>}>{err}</Estado>;

  const rows = tx.data ?? [];
  const totals = totalsOf(rows);
  const total = (bal.data ?? []).filter((b) => b.active).reduce((s, b) => s + b.balance_cents, 0);
  const catName = new Map((cats.data ?? []).map((c) => [c.id, c.name]));
  const byCat = expensesByCategory(rows.map((r) => ({ ...r, category: r.category_id ? catName.get(r.category_id) ?? null : null })));
  const maxCat = byCat[0]?.totalCents ?? 0;

  return (
    <div className="fin-stack">
      <Card>
        <Pill>{T.inicio.title}</Pill>
        <p className="fin-muted">{T.inicio.balance}</p>
        <p className="fin-saldo">{formatCents(total)}</p>
        <div className="fin-grid2">
          <div><p className="fin-muted">{T.inicio.income}</p><Valor direction="entrada" cents={totals.incomeCents} /></div>
          <div><p className="fin-muted">{T.inicio.expense}</p><Valor direction="saida" cents={totals.expenseCents} /></div>
        </div>
        {can('financas.transaction.create') ? <Botao variant="principal" icon={Plus} onClick={goNew}>{T.inicio.cta}</Botao> : null}
      </Card>

      {rows.length === 0 ? (
        <>
          <Estado kind="vazio" title={T.inicio.emptyTitle}>{T.inicio.emptyBody}</Estado>
          <Dica>{T.inicio.tipBody}</Dica>
        </>
      ) : (
        <>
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
        </>
      )}
    </div>
  );
}
