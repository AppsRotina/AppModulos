import { MAX_CENTS, parseMoneyToCents, signedCents, type Direction } from './money';
import { isValidIsoDate } from './dates';

export type Nature = 'fixo' | 'variavel';
export const PAYMENT_METHODS = ['pix', 'dinheiro', 'debito', 'credito', 'outro'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export interface TransactionRow {
  direction: Direction;
  amount_cents: number;
  occurred_on: string;
}

export interface Totals {
  incomeCents: number;
  expenseCents: number;
  netCents: number;
}

/** Soma entradas e saídas em centavos inteiros. */
export function totalsOf(rows: readonly Pick<TransactionRow, 'direction' | 'amount_cents'>[]): Totals {
  let income = 0;
  let expense = 0;
  for (const r of rows) {
    if (r.direction === 'entrada') income += r.amount_cents;
    else expense += r.amount_cents;
  }
  return { incomeCents: income, expenseCents: expense, netCents: income - expense };
}

/** Saldo de uma conta: saldo inicial mais entradas menos saídas. */
export function accountBalance(initialCents: number, rows: readonly Pick<TransactionRow, 'direction' | 'amount_cents'>[]): number {
  return rows.reduce((acc, r) => acc + signedCents(r.direction, r.amount_cents), initialCents);
}

/** Gastos agrupados por categoria, do maior para o menor. */
export function expensesByCategory(
  rows: readonly { direction: Direction; amount_cents: number; category: string | null }[],
): { category: string; totalCents: number }[] {
  const map = new Map<string, number>();
  for (const r of rows) {
    if (r.direction !== 'saida') continue;
    const key = r.category ?? 'Sem categoria';
    map.set(key, (map.get(key) ?? 0) + r.amount_cents);
  }
  return [...map.entries()]
    .map(([category, totalCents]) => ({ category, totalCents }))
    .sort((a, b) => b.totalCents - a.totalCents || a.category.localeCompare(b.category, 'pt-BR'));
}

export interface TransactionDraft {
  direction: Direction | '';
  amount: string;
  occurredOn: string;
  accountId: string;
  description: string;
}

export interface FieldErrors {
  direction?: string;
  amount?: string;
  occurredOn?: string;
  accountId?: string;
  description?: string;
}

/**
 * Valida o formulário de lançamento. As mensagens dizem o que aconteceu e como
 * resolver (guia "Voz e escrita"). A decisão final continua sendo do banco.
 */
export function validateTransactionDraft(d: TransactionDraft): { errors: FieldErrors; cents: number | null } {
  const errors: FieldErrors = {};
  if (d.direction !== 'entrada' && d.direction !== 'saida') {
    errors.direction = 'Escolha se o dinheiro entrou ou saiu.';
  }
  const cents = parseMoneyToCents(d.amount);
  if (d.amount.trim() === '') {
    errors.amount = 'Digite o valor. Exemplo: 25,90.';
  } else if (cents === null) {
    errors.amount = 'Esse valor não faz sentido. Use só números e vírgula, como 1.250,00.';
  } else if (cents === 0) {
    errors.amount = 'O valor precisa ser maior que zero.';
  } else if (cents > MAX_CENTS) {
    errors.amount = 'Esse valor passa do limite. Confira se não sobrou algum zero.';
  }
  if (!isValidIsoDate(d.occurredOn)) {
    errors.occurredOn = 'Escolha uma data que exista no calendário.';
  }
  if (d.accountId === '') {
    errors.accountId = 'Escolha em qual conta o dinheiro entrou ou saiu.';
  }
  if (d.description.length > 200) {
    errors.description = 'A descrição passa de 200 letras. Encurte o texto.';
  }
  return { errors, cents: Object.keys(errors).length === 0 ? cents : null };
}

/** Lucro de um item vendido (centavos) e se deu prejuízo. */
export function profitOf(priceCents: number, costCents: number): { profitCents: number; loss: boolean } {
  const profitCents = priceCents - costCents;
  return { profitCents, loss: profitCents < 0 };
}
