import { describe, expect, it } from 'vitest';
import { accountBalance, expensesByCategory, profitOf, totalsOf, validateTransactionDraft } from './financasRules';

describe('totais e saldo', () => {
  const rows = [
    { direction: 'entrada' as const, amount_cents: 250000 },
    { direction: 'saida' as const, amount_cents: 180000 },
    { direction: 'saida' as const, amount_cents: 4500 },
  ];
  it('soma em centavos', () => {
    expect(totalsOf(rows)).toEqual({ incomeCents: 250000, expenseCents: 184500, netCents: 65500 });
    expect(totalsOf([])).toEqual({ incomeCents: 0, expenseCents: 0, netCents: 0 });
  });
  it('saldo da conta', () => {
    expect(accountBalance(10000, rows)).toBe(75500);
    expect(accountBalance(-500, [])).toBe(-500);
  });
});

describe('gastos por categoria', () => {
  it('agrupa só saídas e ordena do maior para o menor', () => {
    const out = expensesByCategory([
      { direction: 'saida', amount_cents: 100, category: 'Lazer' },
      { direction: 'saida', amount_cents: 900, category: 'Aluguel' },
      { direction: 'saida', amount_cents: 50, category: 'Lazer' },
      { direction: 'entrada', amount_cents: 9999, category: 'Vendas' },
      { direction: 'saida', amount_cents: 10, category: null },
    ]);
    expect(out).toEqual([
      { category: 'Aluguel', totalCents: 900 },
      { category: 'Lazer', totalCents: 150 },
      { category: 'Sem categoria', totalCents: 10 },
    ]);
  });
});

describe('validação de lançamento', () => {
  const ok = { direction: 'saida' as const, amount: '45,00', occurredOn: '2026-12-11', accountId: 'a1', description: 'Almoço' };
  it('aceita um lançamento completo e devolve centavos', () => {
    expect(validateTransactionDraft(ok)).toEqual({ errors: {}, cents: 4500 });
  });
  it('explica o que fazer em cada erro', () => {
    const r = validateTransactionDraft({ direction: '', amount: '', occurredOn: '2026-02-30', accountId: '', description: 'x'.repeat(201) });
    expect(Object.keys(r.errors).sort()).toEqual(['accountId', 'amount', 'description', 'direction', 'occurredOn']);
    expect(r.cents).toBeNull();
  });
  it('recusa valor zero e valor inválido', () => {
    expect(validateTransactionDraft({ ...ok, amount: '0' }).errors.amount).toMatch(/maior que zero/);
    expect(validateTransactionDraft({ ...ok, amount: 'abc' }).errors.amount).toMatch(/não faz sentido/);
  });
  it('mensagens sem travessão', () => {
    const r = validateTransactionDraft({ direction: '', amount: 'x', occurredOn: '', accountId: '', description: '' });
    for (const m of Object.values(r.errors)) expect(m).not.toMatch(/[—–]/);
  });
});

describe('lucro', () => {
  it('detecta prejuízo', () => {
    expect(profitOf(250000, 180000)).toEqual({ profitCents: 70000, loss: false });
    expect(profitOf(100000, 120000)).toEqual({ profitCents: -20000, loss: true });
  });
});

import { addMonthsIso, allocateCents, installmentDueDates, splitInstallments, tradeBasis } from './financasRules';

describe('troca com custo herdado', () => {
  it('custo dos recebidos = custo dos que saíram menos o dinheiro do cliente', () => {
    expect(tradeBasis([150000], 20000)).toEqual({ basisCents: 130000, realizedCents: 0 });
    expect(tradeBasis([150000, 30000], 0)).toEqual({ basisCents: 180000, realizedCents: 0 });
  });
  it('quando nós pagamos a diferença, o custo sobe', () => {
    expect(tradeBasis([50000], -20000)).toEqual({ basisCents: 70000, realizedCents: 0 });
  });
  it('se o cliente pagou mais do que custou, o excedente é ganho da troca', () => {
    expect(tradeBasis([10000], 25000)).toEqual({ basisCents: 0, realizedCents: 15000 });
  });
});

describe('rateio de centavos', () => {
  it('a soma sempre fecha', () => {
    for (const [total, ws] of [[100, [1, 1, 1]], [130000, [80000, 20000]], [1, [5, 5, 5]], [999, [0, 0, 0]], [100_000_000_000, [3, 7, 11]]] as const) {
      const out = allocateCents(total, ws);
      expect(out.reduce((s, v) => s + v, 0), `${total} ${ws}`).toBe(total);
    }
  });
  it('proporcional aos valores e sobra para os primeiros', () => {
    expect(allocateCents(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateCents(130000, [80000, 20000])).toEqual([104000, 26000]);
  });
  it('pesos zerados: partes iguais', () => {
    expect(allocateCents(10, [0, 0, 0])).toEqual([4, 3, 3]);
  });
  it('sem itens ou sem custo', () => {
    expect(allocateCents(0, [5, 5])).toEqual([0, 0]);
    expect(allocateCents(10, [])).toEqual([]);
  });
});

describe('parcelas a receber', () => {
  it('divide em partes iguais e as sobras vão para as primeiras', () => {
    expect(splitInstallments(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitInstallments(9000, 3)).toEqual([3000, 3000, 3000]);
    expect(splitInstallments(5, 3)).toEqual([2, 2, 1]);
  });
  it('vencimentos mensais sem estourar o fim do mês', () => {
    expect(addMonthsIso('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsIso('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonthsIso('2026-11-15', 2)).toBe('2027-01-15');
    expect(installmentDueDates('2026-12-12', 3)).toEqual(['2026-12-12', '2027-01-12', '2027-02-12']);
  });
});

import { lowStock, parseQuantity, stalledProducts } from './financasRules';
describe('estoque por produto', () => {
  const p = (name: string, min: number, inStock: number, oldest: string | null = null) => ({ name, min_stock: min, in_stock: inStock, stock_cost_cents: inStock * 100, oldest_stock_on: oldest });
  it('avisa quando chega no mínimo ou zera, ignora quem não definiu mínimo', () => {
    const r = lowStock([p('A', 2, 5), p('B', 2, 2), p('C', 0, 0), p('D', 3, 0)]);
    expect(r.map((x) => x.name)).toEqual(['D', 'B']);
  });
  it('lista parados há 30 dias ou mais, do mais antigo ao mais novo, sem estoque zerado', () => {
    const r = stalledProducts([p('Novo', 0, 3, '2026-12-01'), p('Velho', 0, 1, '2026-10-01'), p('Limite', 0, 2, '2026-11-13'), p('Zerado', 0, 0, null)], '2026-12-13');
    expect(r.map((x) => [x.name, x.daysStuck])).toEqual([['Velho', 73], ['Limite', 30]]);
  });
  it('valida a quantidade', () => {
    expect(parseQuantity('3')).toBe(3);
    expect(parseQuantity(' 200 ')).toBe(200);
    for (const bad of ['', '0', '201', '1,5', '-1', 'a', '1000']) expect(parseQuantity(bad)).toBeNull();
  });
});

import { bucketTransactions, mondayOf } from './financasRules';
describe('gráficos por dia e semana', () => {
  it('segunda-feira da semana', () => {
    expect(mondayOf('2026-12-14')).toBe('2026-12-14'); // segunda
    expect(mondayOf('2026-12-20')).toBe('2026-12-14'); // domingo
    expect(mondayOf('2026-12-01')).toBe('2026-11-30'); // terça
  });
  it('um balde por dia do mês, com entradas e saídas', () => {
    const b = bucketTransactions([
      { occurred_on: '2026-12-02', direction: 'entrada', amount_cents: 500 },
      { occurred_on: '2026-12-02', direction: 'saida', amount_cents: 200 },
    ], '2026-12-01', '2027-01-01', 'dia');
    expect(b.length).toBe(31);
    expect(b[1]).toMatchObject({ start: '2026-12-02', incomeCents: 500, expenseCents: 200 });
    expect(b[0].incomeCents).toBe(0);
  });
  it('baldes por semana começam na segunda e somam o mês', () => {
    const b = bucketTransactions([
      { occurred_on: '2026-12-03', direction: 'entrada', amount_cents: 100 },
      { occurred_on: '2026-12-10', direction: 'saida', amount_cents: 50 },
    ], '2026-12-01', '2027-01-01', 'semana');
    expect(b[0].start).toBe('2026-11-30');
    expect(b.every((x) => mondayOf(x.start) === x.start)).toBe(true);
    expect(b.reduce((s, x) => s + x.incomeCents, 0)).toBe(100);
    expect(b.reduce((s, x) => s + x.expenseCents, 0)).toBe(50);
  });
});
