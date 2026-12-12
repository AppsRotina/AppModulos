/**
 * Datas de negócio são texto "AAAA-MM-DD" (sem hora, sem fuso), como a coluna
 * `date` do banco. O "hoje" sempre é calculado no fuso do negócio, nunca no do aparelho.
 */

export const BUSINESS_TIME_ZONE = 'America/Sao_Paulo';

/** Dia de hoje (AAAA-MM-DD) no fuso do negócio, para o instante informado. */
export function todayIso(now: Date = new Date(), timeZone: string = BUSINESS_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function isValidIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1) return false;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d <= last;
}

/** "2026-12-11" -> "11/12/2026". Só texto, sem passar por Date. */
export function formatDateBr(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** "2026-12-11" -> "2026-12-01". */
export function monthStart(iso: string): string {
  return iso.slice(0, 8) + '01';
}

/** Primeiro dia do mês seguinte: limite exclusivo de um filtro por mês. */
export function nextMonthStart(iso: string): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

/** Dias entre duas datas de negócio (b - a), contando dias de calendário. */
export function daysBetween(aIso: string, bIso: string): number {
  const toUtc = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  return Math.round((toUtc(bIso) - toUtc(aIso)) / 86_400_000);
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "2026-12-01" -> "dezembro de 2026". */
export function monthLabel(iso: string): string {
  return `${MONTHS[Number(iso.slice(5, 7)) - 1]} de ${iso.slice(0, 4)}`;
}
