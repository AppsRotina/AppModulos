/**
 * Dinheiro sempre em centavos inteiros. Nunca use ponto flutuante para somar,
 * subtrair ou comparar valores: só aqui, na borda, o texto digitado vira centavos.
 */

/** Teto igual ao do banco (R$ 1 bilhão em centavos). */
export const MAX_CENTS = 100_000_000_000;

/**
 * Converte o que a pessoa digitou em centavos. Aceita "1.234,56", "1234,56",
 * "R$ 25", "25,5" (= 25,50) e "1234.56". Devolve null se não for um valor válido
 * ou passar do teto. Não aceita negativo: o sinal vem da direção (entrada ou saída).
 */
export function parseMoneyToCents(input: string): number | null {
  let s = input.replace(/R\$/gi, '').replace(/\s/g, '');
  if (s === '' || /[^0-9.,]/.test(s)) return null;

  let intPart: string;
  let fracPart = '';
  const lastComma = s.lastIndexOf(',');
  if (lastComma >= 0) {
    // vírgula é o decimal; pontos antes dela são milhar
    intPart = s.slice(0, lastComma);
    fracPart = s.slice(lastComma + 1);
    if (!/^\d{1,2}$/.test(fracPart) && fracPart !== '') return null;
    if (intPart.includes(',')) return null;
    if (!/^\d{1,3}(\.\d{3})*$|^\d*$/.test(intPart)) return null;
    intPart = intPart.replace(/\./g, '');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    // só pontos, em grupos de 3: milhar (1.234 = 1234)
    intPart = s.replace(/\./g, '');
  } else if (/^\d*\.\d{1,2}$/.test(s)) {
    // um ponto com 1 ou 2 casas: decimal (1234.56)
    const i = s.indexOf('.');
    intPart = s.slice(0, i);
    fracPart = s.slice(i + 1);
  } else if (/^\d+$/.test(s)) {
    intPart = s;
  } else {
    return null;
  }

  if (intPart === '' && fracPart === '') return null;
  if (intPart === '') intPart = '0';
  if (intPart.length > 12) return null;
  const cents = Number(intPart) * 100 + Number(fracPart.padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return null;
  return cents;
}

function groupThousands(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** 123456 -> "R$ 1.234,56". Negativo: "-R$ 10,00". */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  const reais = Math.floor(abs / 100);
  const rest = String(abs % 100).padStart(2, '0');
  return `${sign}R$ ${groupThousands(reais)},${rest}`;
}

export type Direction = 'entrada' | 'saida';

/** Valor com sinal explícito, para não diferenciar só pela cor: "+ R$ 10,00" / "- R$ 10,00". */
export function formatSignedCents(direction: Direction, cents: number): string {
  const abs = formatCents(Math.abs(cents));
  return direction === 'entrada' ? `+ ${abs}` : `- ${abs}`;
}

/** Valor assinado (entrada positiva, saída negativa), em centavos. */
export function signedCents(direction: Direction, cents: number): number {
  return direction === 'entrada' ? cents : -cents;
}

/** Margem em pontos-base (1% = 100) sobre o preço de venda. null se o preço for zero. */
export function marginBasisPoints(priceCents: number, costCents: number): number | null {
  if (priceCents <= 0) return null;
  return Math.round(((priceCents - costCents) * 10_000) / priceCents);
}

/** 1250 -> "12,5%". */
export function formatBasisPoints(bp: number): string {
  const sign = bp < 0 ? '-' : '';
  const abs = Math.abs(bp);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const fracStr = frac === 0 ? '' : ',' + String(frac).padStart(2, '0').replace(/0$/, '');
  return `${sign}${whole}${fracStr}%`;
}

/** Teto de uma taxa: 100% em pontos-base. */
export const MAX_RATE_BP = 10_000;

/**
 * "3,5" ou "3.5%" -> 350 (pontos-base, 1% = 100). Aceita até 2 casas decimais.
 * null se não for um percentual entre 0 e 100.
 */
export function parsePercentToBp(input: string): number | null {
  const s = input.replace(/%/g, '').replace(/\s/g, '').replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s) && !/^\d{1,3}\.$/.test(s)) return null;
  const [whole, frac = ''] = s.replace(/\.$/, '').split('.');
  const bp = Number(whole) * 100 + Number(frac.padEnd(2, '0') || '0');
  return bp <= MAX_RATE_BP ? bp : null;
}

/** Taxa da maquininha em centavos, arredondada ao centavo mais próximo, só com inteiros (igual ao banco). */
export function feeCents(priceCents: number, rateBp: number): number {
  return Math.floor((priceCents * rateBp + 5000) / 10_000);
}

/** Diferença de uma troca: valor do item que saiu menos o do que entrou. Positivo: o cliente paga. */
export function tradeDiffCents(outValueCents: number, inValueCents: number): number {
  return outValueCents - inValueCents;
}
