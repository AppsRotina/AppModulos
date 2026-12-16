import { useState } from 'react';
import { api, useLoad, type Category, type Tx } from '../api';
import { nextMonthStart } from '../dates';
import { bucketTransactions, expensesByCategory, totalsOf, type Granularity } from '../financasRules';
import { formatCents } from '../money';
import { BarChart, PieChart } from '../charts';
import { T } from '../texts';
import { Botao, Card, Estado, Valor } from '../ui';
import type { PageProps } from './types';

export function Graficos({ org, month, version, kind, homeId }: PageProps) {
  const end = nextMonthStart(month);
  const [gran, setGran] = useState<Granularity>('dia');
  const [scope, setScope] = useState<'este' | 'tudo'>('este');
  const tudo = scope === 'tudo' && kind !== 'casa' && !!homeId;

  const tx = useLoad(() => api.transactions(org, month, end), [org, month, version]);
  const cats = useLoad(() => api.categories(org), [org, version]);
  const homeTx = useLoad(() => (tudo && homeId ? api.transactions(homeId, month, end) : Promise.resolve({ data: [] as Tx[], error: null as null })), [tudo, homeId, month, version]);
  const homeCats = useLoad(() => (tudo && homeId ? api.categories(homeId) : Promise.resolve({ data: [] as Category[], error: null as null })), [tudo, homeId, version]);

  if (tx.loading || cats.loading || homeTx.loading || homeCats.loading) return <Estado kind="carregando">{T.common.loading}</Estado>;
  const err = tx.error ?? cats.error ?? homeTx.error ?? homeCats.error;
  if (err) return <Estado kind="erro" action={<Botao onClick={() => { tx.reload(); cats.reload(); }}>{T.common.retry}</Botao>}>{err}</Estado>;

  const rows = [...(tx.data ?? []), ...(tudo ? homeTx.data ?? [] : [])];
  const names = new Map([...(cats.data ?? []), ...(tudo ? homeCats.data ?? [] : [])].map((c) => [c.id, c.name]));
  const totals = totalsOf(rows);
  const buckets = bucketTransactions(rows, month, end, gran);
  const pie = expensesByCategory(rows.map((r) => ({ ...r, category: r.category_id ? names.get(r.category_id) ?? null : null })));
  const top = pie.slice(0, 6);
  const restCents = pie.slice(6).reduce((s, p) => s + p.totalCents, 0);
  const pieParts = [...top.map((p) => ({ name: p.category, value: p.totalCents })), ...(restCents > 0 ? [{ name: T.graficos.others, value: restCents }] : [])];

  return (
    <div className="fin-stack">
      <h2>{T.graficos.title}</h2>
      <div className="fin-seg2" role="group" aria-label={T.graficos.periodAria}>
        {([['dia', T.graficos.byDay], ['semana', T.graficos.byWeek]] as const).map(([id, label]) => (
          <button key={id} type="button" className="fin-pilltab" aria-pressed={gran === id} onClick={() => setGran(id)}>{label}</button>
        ))}
      </div>
      {kind !== 'casa' && homeId ? (
        <div className="fin-seg2" role="group" aria-label={T.graficos.scopeAria}>
          {([['este', T.graficos.onlyStore], ['tudo', T.graficos.both]] as const).map(([id, label]) => (
            <button key={id} type="button" className="fin-pilltab" aria-pressed={scope === id} onClick={() => setScope(id)}>{label}</button>
          ))}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <Estado kind="vazio" title={T.graficos.emptyTitle}>{T.graficos.emptyBody}</Estado>
      ) : (
        <>
          <Card>
            <div className="fin-grid2">
              <div><p className="fin-muted">{T.graficos.income}</p><Valor direction="entrada" cents={totals.incomeCents} /></div>
              <div><p className="fin-muted">{T.graficos.expense}</p><Valor direction="saida" cents={totals.expenseCents} /></div>
            </div>
            <p className="fin-muted">{T.graficos.left}: <strong>{formatCents(totals.incomeCents - totals.expenseCents)}</strong></p>
          </Card>
          <Card>
            <h2>{gran === 'dia' ? T.graficos.barDay : T.graficos.barWeek}</h2>
            <BarChart
              data={buckets.map((b) => ({ label: b.label, a: b.incomeCents, b: b.expenseCents }))}
              aName={T.graficos.income} bName={T.graficos.expense}
              ariaLabel={gran === 'dia' ? T.graficos.barDay : T.graficos.barWeek}
            />
          </Card>
          <Card>
            <h2>{T.graficos.pieTitle}</h2>
            {pieParts.length === 0 ? <p className="fin-muted">{T.graficos.noExpense}</p> : (
              <PieChart parts={pieParts} ariaLabel={T.graficos.pieTitle} format={formatCents} />
            )}
          </Card>
        </>
      )}
    </div>
  );
}
