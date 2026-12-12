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
