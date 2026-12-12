import { describe, expect, it } from 'vitest';
import {
  MAX_CENTS, feeCents, formatBasisPoints, formatCents, formatSignedCents, marginBasisPoints, parseMoneyToCents, parsePercentToBp, signedCents, tradeDiffCents,
} from './money';

describe('parseMoneyToCents', () => {
  it.each([
    ['25', 2500], ['25,5', 2550], ['25,50', 2550], ['0,99', 99], [',99', 99],
    ['1.234,56', 123456], ['1234,56', 123456], ['1234.56', 123456], ['1.234', 123400],
    ['R$ 2.500', 250000], ['R$2.500,00', 250000], ['  10  ', 1000], ['0', 0],
    ['1.000.000,01', 100000001], ['10,', 1000],
  ])('aceita %s', (input, cents) => expect(parseMoneyToCents(input)).toBe(cents));

  it.each(['', '  ', 'abc', '-5', '1,234,56', '1,2,3', '12,345', '1.2.3', 'R$', '1e5', '1.23.456,78x'])(
    'recusa %j', (input) => expect(parseMoneyToCents(input)).toBeNull(),
  );

  it('evita erro de ponto flutuante (0,1 + 0,2)', () => {
    expect((parseMoneyToCents('0,10') ?? 0) + (parseMoneyToCents('0,20') ?? 0)).toBe(30);
    expect(parseMoneyToCents('19,99')).toBe(1999);
    expect(parseMoneyToCents('1.005,05')).toBe(100505);
  });

  it('respeita o teto do banco', () => {
    expect(parseMoneyToCents('1.000.000.000,00')).toBe(MAX_CENTS);
    expect(parseMoneyToCents('1.000.000.000,01')).toBeNull();
    expect(parseMoneyToCents('99999999999999')).toBeNull();
  });
});

describe('formatCents', () => {
  it.each([
    [0, 'R$ 0,00'], [5, 'R$ 0,05'], [99, 'R$ 0,99'], [100, 'R$ 1,00'],
    [123456, 'R$ 1.234,56'], [100000001, 'R$ 1.000.000,01'], [-1050, '-R$ 10,50'],
  ])('%i -> %s', (cents, text) => expect(formatCents(cents)).toBe(text));

  it('mostra o sinal junto do valor, sem depender de cor', () => {
    expect(formatSignedCents('entrada', 250000)).toBe('+ R$ 2.500,00');
    expect(formatSignedCents('saida', 4500)).toBe('- R$ 45,00');
  });

  it('assina entrada positiva e saída negativa', () => {
    expect(signedCents('entrada', 10)).toBe(10);
    expect(signedCents('saida', 10)).toBe(-10);
  });
});

describe('margem', () => {
  it('calcula em pontos-base com inteiros', () => {
    expect(marginBasisPoints(250000, 180000)).toBe(2800);
    expect(marginBasisPoints(100, 120)).toBe(-2000);
    expect(marginBasisPoints(0, 100)).toBeNull();
  });
  it('formata', () => {
    expect(formatBasisPoints(2800)).toBe('28%');
    expect(formatBasisPoints(1250)).toBe('12,5%');
    expect(formatBasisPoints(1205)).toBe('12,05%');
    expect(formatBasisPoints(-2000)).toBe('-20%');
  });
});

describe('percentual em pontos-base', () => {
  it.each([['3,5', 350], ['3.5%', 350], ['1,5', 150], ['0', 0], ['100', 10000], ['2,99', 299], ['12', 1200], ['0,05', 5]])(
    'aceita %s', (input, bp) => expect(parsePercentToBp(input)).toBe(bp),
  );
  it.each(['', 'abc', '-1', '100,01', '101', '1,234', '1,,2', '%'])('recusa %j', (input) => expect(parsePercentToBp(input)).toBeNull());
});

describe('taxa da maquininha', () => {
  it('calcula em centavos com arredondamento ao mais próximo', () => {
    expect(feeCents(200000, 350)).toBe(7000);
    expect(feeCents(33367, 150)).toBe(501); // 500,505 sobe para 501
    expect(feeCents(33333, 150)).toBe(500); // 499,995 desce para 500
    expect(feeCents(100, 0)).toBe(0);
    expect(feeCents(0, 350)).toBe(0);
  });
  it('não usa ponto flutuante: valor grande continua exato', () => {
    expect(feeCents(100_000_000_000, 10_000)).toBe(100_000_000_000);
  });
});

describe('troca', () => {
  it('positivo quando o cliente paga, negativo quando nós pagamos', () => {
    expect(tradeDiffCents(100000, 80000)).toBe(20000);
    expect(tradeDiffCents(50000, 70000)).toBe(-20000);
    expect(tradeDiffCents(5, 5)).toBe(0);
  });
});
