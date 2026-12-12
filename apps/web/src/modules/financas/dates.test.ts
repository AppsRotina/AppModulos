import { describe, expect, it } from 'vitest';
import {
  daysBetween, formatDateBr, isValidIsoDate, monthLabel, monthStart, nextMonthStart, todayIso,
} from './dates';

describe('todayIso (fuso de São Paulo)', () => {
  it('21h em São Paulo ainda é o mesmo dia, mesmo já sendo o dia seguinte em UTC', () => {
    expect(todayIso(new Date('2026-12-12T00:30:00Z'))).toBe('2026-12-11');
  });
  it('depois da meia-noite local vira o dia seguinte', () => {
    expect(todayIso(new Date('2026-12-12T03:00:00Z'))).toBe('2026-12-12');
  });
  it('não depende do fuso do aparelho: o fuso é parâmetro', () => {
    expect(todayIso(new Date('2026-12-11T23:30:00Z'), 'Asia/Tokyo')).toBe('2026-12-12');
  });
});

describe('datas de negócio', () => {
  it('valida o calendário', () => {
    expect(isValidIsoDate('2026-02-28')).toBe(true);
    expect(isValidIsoDate('2026-02-29')).toBe(false);
    expect(isValidIsoDate('2028-02-29')).toBe(true);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('11/12/2026')).toBe(false);
  });
  it('formata em português sem passar por Date', () => {
    expect(formatDateBr('2026-12-11')).toBe('11/12/2026');
    expect(monthLabel('2026-03-15')).toBe('março de 2026');
  });
  it('limites de mês', () => {
    expect(monthStart('2026-12-11')).toBe('2026-12-01');
    expect(nextMonthStart('2026-12-11')).toBe('2027-01-01');
    expect(nextMonthStart('2026-02-10')).toBe('2026-03-01');
  });
  it('dias entre datas, inclusive na virada de horário de verão', () => {
    expect(daysBetween('2026-12-01', '2026-12-11')).toBe(10);
    expect(daysBetween('2026-02-27', '2026-03-01')).toBe(2);
    expect(daysBetween('2026-12-11', '2026-12-01')).toBe(-10);
  });
});
