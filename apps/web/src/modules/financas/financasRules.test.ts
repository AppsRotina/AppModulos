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
