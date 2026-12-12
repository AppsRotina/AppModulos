/**
 * Tokens do design system "Descomplicando Sites", escopo do módulo financas.
 * Valores em dp/sp do sistema; no web 1dp = 1px e sp = rem (16px = 1rem).
 * Regra: nenhum hex fora deste arquivo e de tokens.css. Os testes conferem que
 * os dois arquivos dizem a mesma coisa.
 */
export const brand = {
  roxo: '#240045', roxo2: '#380764', destaque: '#0f766e', destaqueClaro: '#5eead4',
  lilas: '#987fdd', lilasClaro: '#eaa8fe', lilasEscuro: '#bf6dd8',
  lilasPalido: '#f2eefb', destaquePalido: '#f0fdfa', bordaRoxo: '#d6c8f2',
  branco: '#ffffff', bg: '#f8fafc', tinta: '#0f172a', tinta2: '#475569',
  apoioEscuro: '#c9b6e8',
} as const;

export const themes = {
  claro: {
    fundo: brand.bg, superficie: brand.branco, realce: brand.lilasPalido,
    borda: brand.bordaRoxo, titulo: brand.roxo, texto: brand.tinta,
    textoApoio: brand.tinta2, acao: brand.destaque, acaoPressionada: '#115e59',
    acaoTexto: brand.branco, contorno: brand.roxo, icone: brand.roxo,
    iconeAtivo: brand.destaque, foco: brand.roxo, erro: '#b42318', sucesso: '#0f7a4d',
    seloFundo: brand.destaquePalido, seloTexto: brand.destaque,
  },
  escuro: {
    fundo: brand.roxo, superficie: brand.roxo2, realce: '#4b2a78',
    borda: '#5b3a8c', titulo: brand.branco, texto: brand.branco,
    textoApoio: brand.apoioEscuro, acao: brand.destaque, acaoPressionada: '#115e59',
    acaoTexto: brand.branco, contorno: brand.branco, icone: brand.lilasClaro,
    iconeAtivo: brand.destaqueClaro, foco: brand.lilasClaro, erro: '#ff9a8f', sucesso: '#6ee7b7',
    seloFundo: '#4b2a78', seloTexto: brand.destaqueClaro,
  },
} as const;

export type ThemeName = keyof typeof themes;
export type ThemeKey = keyof (typeof themes)['claro'];

export const space = { meio: 4, s1: 8, s2: 16, s3: 24, s4: 32, s5: 48, s6: 64 } as const;
export const radius = { sm: 8, md: 14, pill: 999 } as const;
export const size = {
  toque: 48, botao: 52, campo: 52, iconeUi: 24, iconeCard: 30, iconeDestaque: 44, traco: 1.75, logoMin: 32,
} as const;

export const type = {
  display: { fontSize: 34, lineHeight: 40, fontWeight: 800, letterSpacing: -0.68 },
  titulo1: { fontSize: 28, lineHeight: 34, fontWeight: 800 },
  titulo2: { fontSize: 24, lineHeight: 30, fontWeight: 700 },
  titulo3: { fontSize: 20, lineHeight: 26, fontWeight: 700 },
  corpoLg: { fontSize: 18, lineHeight: 28, fontWeight: 400 },
  corpo: { fontSize: 16, lineHeight: 24, fontWeight: 400 },
  corpoForte: { fontSize: 16, lineHeight: 24, fontWeight: 600 },
  botao: { fontSize: 16, lineHeight: 20, fontWeight: 700 },
  legenda: { fontSize: 14, lineHeight: 20, fontWeight: 400 },
  selo: { fontSize: 12, lineHeight: 16, fontWeight: 700, letterSpacing: 0.96 },
} as const;

export const fontFamily = "'Sora', system-ui, sans-serif";

/** Nome da variável CSS de um token de tema: acaoPressionada -> --fin-acao-pressionada */
export function cssVar(key: ThemeKey): string {
  return `--fin-${key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}`;
}
