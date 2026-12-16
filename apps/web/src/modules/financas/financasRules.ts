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

// ---------------------------------------------------------------------------
// Troca com custo herdado, parcelas a receber (espelham as funções do banco)
// ---------------------------------------------------------------------------

/**
 * Custo herdado de uma troca: soma do custo dos aparelhos que saíram, menos o
 * dinheiro que o cliente pagou (ou mais o que nós pagamos: `cashCents` negativo).
 * Se o cliente pagou mais do que os aparelhos custaram, o excedente é ganho da troca.
 */
export function tradeBasis(outCostsCents: readonly number[], cashCents: number): { basisCents: number; realizedCents: number } {
  const cost = outCostsCents.reduce((s, c) => s + c, 0);
  return { basisCents: Math.max(0, cost - cashCents), realizedCents: Math.max(0, cashCents - cost) };
}

/**
 * Reparte um valor em centavos entre itens, em proporção a pesos (valores de
 * referência). Só inteiros: a soma sempre fecha. Pesos todos zero: partes iguais.
 * Sobras de centavo vão, uma a uma, para os primeiros itens.
 */
export function allocateCents(totalCents: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return [];
  const allZero = weights.every((w) => w === 0);
  const ws = allZero ? weights.map(() => 1) : weights;
  const sum = ws.reduce((s, w) => s + w, 0);
  const out = ws.map((w) => Number((BigInt(totalCents) * BigInt(w)) / BigInt(sum)));
  let rest = totalCents - out.reduce((s, v) => s + v, 0);
  for (let i = 0; rest > 0; i++, rest--) out[i] += 1;
  return out;
}

/** Divide um valor em N parcelas iguais; os centavos que sobram vão para as primeiras. */
export function splitInstallments(totalCents: number, n: number): number[] {
  const base = Math.floor(totalCents / n);
  const extra = totalCents % n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

/** Soma meses a uma data AAAA-MM-DD, sem estourar o fim do mês (31/01 + 1 mês = 28/02). */
export function addMonthsIso(iso: string, months: number): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7)) - 1 + months;
  const d = Number(iso.slice(8, 10));
  const ny = y + Math.floor(m / 12);
  const nm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Vencimentos mensais das parcelas, a partir do primeiro. */
export function installmentDueDates(firstDueIso: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => addMonthsIso(firstDueIso, i));
}

/** Quantidade válida (inteiro de 1 a 200) ou null. */
export function parseQuantity(raw: string): number | null {
  const t = raw.trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 200 ? n : null;
}

export type ProductLike = {
  name: string; min_stock: number; in_stock: number; stock_cost_cents: number; oldest_stock_on: string | null;
};
/** Dias sem vender para considerar um produto parado. */
export const STALLED_DAYS = 30;

/** Produtos com estoque mínimo definido que chegaram nele (ou zeraram). Os mais vazios primeiro. */
export function lowStock<T extends ProductLike>(products: T[]): T[] {
  return products.filter((p) => p.min_stock > 0 && p.in_stock <= p.min_stock)
    .sort((a, b) => a.in_stock - b.in_stock || a.name.localeCompare(b.name, 'pt-BR'));
}

/** Produtos cuja unidade mais antiga em estoque já passou de N dias. Os mais antigos primeiro. */
export function stalledProducts<T extends ProductLike>(products: T[], todayIso: string, days: number = STALLED_DAYS): (T & { daysStuck: number })[] {
  const toUtc = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  return products
    .filter((p) => p.in_stock > 0 && p.oldest_stock_on !== null)
    .map((p) => ({ ...p, daysStuck: Math.round((toUtc(todayIso) - toUtc(p.oldest_stock_on as string)) / 86_400_000) }))
    .filter((p) => p.daysStuck >= days)
    .sort((a, b) => b.daysStuck - a.daysStuck);
}

export type Granularity = 'dia' | 'semana';
export interface Bucket { label: string; start: string; incomeCents: number; expenseCents: number }

const toUtc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const shortBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Segunda-feira da semana de uma data AAAA-MM-DD. */
export function mondayOf(iso: string): string {
  const d = new Date(toUtc(iso));
  const dow = (d.getUTCDay() + 6) % 7; // 0 = segunda
  return fromUtc(toUtc(iso) - dow * 86_400_000);
}

/**
 * Agrupa lançamentos do mês por dia ou por semana (semana começa na segunda).
 * Cada balde tem a soma de entradas e de saídas. Dias/semanas sem movimento saem zerados,
 * para o gráfico não pular datas.
 */
export function bucketTransactions(
  rows: readonly { occurred_on: string; direction: Direction; amount_cents: number }[],
  monthFrom: string,
  monthTo: string,
  gran: Granularity,
): Bucket[] {
  const startKeys: string[] = [];
  const first = gran === 'semana' ? mondayOf(monthFrom) : monthFrom;
  for (let t = toUtc(first); t < toUtc(monthTo); t += gran === 'semana' ? 7 * 86_400_000 : 86_400_000) {
    startKeys.push(fromUtc(t));
  }
  const map = new Map<string, Bucket>(startKeys.map((s) => [s, { label: shortBr(s), start: s, incomeCents: 0, expenseCents: 0 }]));
  for (const r of rows) {
    const key = gran === 'semana' ? mondayOf(r.occurred_on) : r.occurred_on;
    const b = map.get(key);
    if (!b) continue;
    if (r.direction === 'entrada') b.incomeCents += r.amount_cents;
    else b.expenseCents += r.amount_cents;
  }
  return startKeys.map((s) => map.get(s) as Bucket);
}
