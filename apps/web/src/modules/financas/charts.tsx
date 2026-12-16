/** Gráficos em SVG, sem biblioteca. As cores vêm dos tokens; o número sempre aparece em texto. */

export interface BarPoint { label: string; a: number; b: number }

/** Barras agrupadas: a (entradas) e b (saídas) por período. */
export function BarChart({ data, aName, bName, ariaLabel }: { data: BarPoint[]; aName: string; bName: string; ariaLabel: string }) {
  const W = 360, H = 180, PAD_B = 26, PAD_T = 8;
  const max = Math.max(1, ...data.map((d) => Math.max(d.a, d.b)));
  const slot = W / Math.max(1, data.length);
  const bw = Math.max(2, Math.min(12, slot * 0.36));
  // em períodos longos, mostra só alguns rótulos para não encavalar
  const every = Math.ceil(data.length / 8);
  const plot = H - PAD_B - PAD_T;
  return (
    <div className="fin-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} className="fin-chart__svg" preserveAspectRatio="none">
        <line x1="0" x2={W} y1={H - PAD_B} y2={H - PAD_B} className="fin-chart__eixo" />
        {data.map((d, i) => {
          const x = i * slot + slot / 2;
          const ha = (d.a / max) * plot, hb = (d.b / max) * plot;
          return (
            <g key={`${d.label}-${i}`}>
              <rect x={x - bw - 1} y={H - PAD_B - ha} width={bw} height={Math.max(0, ha)} className="fin-chart__a" />
              <rect x={x + 1} y={H - PAD_B - hb} width={bw} height={Math.max(0, hb)} className="fin-chart__b" />
              {i % every === 0 ? <text x={x} y={H - 8} textAnchor="middle" className="fin-chart__rotulo">{d.label}</text> : null}
            </g>
          );
        })}
      </svg>
      <ul className="fin-chart__legenda">
        <li><span className="fin-chart__cor fin-chart__cor--a" aria-hidden="true" /> {aName}</li>
        <li><span className="fin-chart__cor fin-chart__cor--b" aria-hidden="true" /> {bName}</li>
      </ul>
    </div>
  );
}

/** Fatias de pizza para uma lista de partes (valor >= 0). */
export function pieSlices(parts: { key: string; value: number; fill: string }[]): { key: string; d: string; fill: string }[] {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (total <= 0) return [];
  const C = 60, R = 56;
  const point = (f: number) => {
    const ang = -Math.PI / 2 + 2 * Math.PI * f;
    return [C + R * Math.cos(ang), C + R * Math.sin(ang)];
  };
  let from = 0;
  const out: { key: string; d: string; fill: string }[] = [];
  for (const p of parts) {
    if (p.value <= 0) continue;
    const to = from + p.value / total;
    if (to - from >= 0.9999) {
      out.push({ key: p.key, fill: p.fill, d: `M ${C} ${C - R} A ${R} ${R} 0 1 1 ${C - 0.01} ${C - R} Z` });
    } else {
      const [x1, y1] = point(from), [x2, y2] = point(to);
      const large = to - from > 0.5 ? 1 : 0;
      out.push({ key: p.key, fill: p.fill, d: `M ${C} ${C} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${R} ${R} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z` });
    }
    from = to;
  }
  return out;
}

const PIE_COLORS = ['var(--fin-acao)', 'var(--fin-contorno)', 'var(--fin-texto-apoio)', 'var(--fin-foco)', 'var(--fin-titulo)', 'var(--fin-realce)'];

/** Pizza com legenda em texto: nome, valor e porcentagem de cada fatia. */
export function PieChart({ parts, ariaLabel, format }: { parts: { name: string; value: number }[]; ariaLabel: string; format: (v: number) => string }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const coloured = parts.map((p, i) => ({ key: p.name, value: p.value, fill: PIE_COLORS[i % PIE_COLORS.length] }));
  return (
    <div className="fin-pie">
      <svg viewBox="0 0 120 120" role="img" aria-label={ariaLabel} className="fin-pie__svg">
        {pieSlices(coloured).map((s) => <path key={s.key} d={s.d} fill={s.fill} />)}
      </svg>
      <ul className="fin-lista fin-pie__legenda">
        {coloured.map((p) => (
          <li key={p.key}>
            <span className="fin-pie__cor" style={{ background: p.fill }} aria-hidden="true" /> <strong>{p.key}</strong>: {format(p.value)}{' '}
            <span className="fin-legenda">({total > 0 ? Math.round((100 * p.value) / total) : 0}%)</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
