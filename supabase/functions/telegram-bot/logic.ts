// Lógica pura do bot (sem Deno, sem rede): comandos, valores, datas, textos e
// validação do que a IA devolveu. Tem testes em logic.test.ts.

export const MAX_CENTS = 100_000_000_000;

// ---------------------------------------------------------------------------
// Dinheiro (centavos inteiros)
// ---------------------------------------------------------------------------
export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(cents));
  const reais = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}R$ ${reais},${String(abs % 100).padStart(2, "0")}`;
}

/** Reais (número vindo da IA) para centavos. null se não for um valor positivo razoável. */
export function reaisToCents(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
  const cents = Math.round(v * 100);
  return cents > MAX_CENTS ? null : cents;
}

// ---------------------------------------------------------------------------
// Datas de negócio (AAAA-MM-DD, fuso America/Sao_Paulo)
// ---------------------------------------------------------------------------
export function todayIso(now: Date = new Date(), timeZone = "America/Sao_Paulo"): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}`;
}

export function isValidIsoDate(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

function addDays(iso: string, n: number): string {
  const t = Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + n);
  return new Date(t).toISOString().slice(0, 10);
}

export function periodRange(kind: "hoje" | "mes", today: string): { from: string; toExclusive: string } {
  if (kind === "hoje") return { from: today, toExclusive: addDays(today, 1) };
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return { from: `${today.slice(0, 7)}-01`, toExclusive: m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01` };
}

export const formatDateBr = (iso: string) => iso.split("-").reverse().join("/");

// ---------------------------------------------------------------------------
// Comandos
// ---------------------------------------------------------------------------
export function parseCommand(text: string): { cmd: string; arg: string } | null {
  const m = /^\/([a-zA-Z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(text.trim());
  return m ? { cmd: m[1].toLowerCase(), arg: (m[2] ?? "").trim() } : null;
}

/** Segurança de comparação para o segredo do webhook (tempo constante). */
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// O que a IA devolve, já validado
// ---------------------------------------------------------------------------
export const INTENTS = ["venda", "compra_estoque", "despesa", "receita", "ver_estoque", "saldo", "resumo_hoje", "resumo_mes", "desfazer", "troca", "outro"] as const;
export type IntentName = (typeof INTENTS)[number];
export const METHODS = ["pix", "dinheiro", "debito", "credito", "outro"] as const;
export type Method = (typeof METHODS)[number];

export interface Intent {
  intent: IntentName;
  item?: string;
  valueCents?: number;
  costCents?: number;
  askingCents?: number;
  category?: string;
  description?: string;
  customer?: string;
  method?: Method;
  installments?: number;
  date?: string;
  reply?: string;
}

const clean = (v: unknown, max: number): string | undefined => {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
  return t === "" ? undefined : t;
};

/** Nunca confia na IA: confere tipos, limites e categoria. Data no futuro distante vira hoje. */
export function normalizeIntent(raw: unknown, categories: readonly { name: string; direction: string }[], today: string): Intent {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const intent = (INTENTS as readonly string[]).includes(r.intent as string) ? (r.intent as IntentName) : "outro";
  const out: Intent = { intent };
  out.item = clean(r.item, 120);
  const v = reaisToCents(r.valor);
  if (v !== null) out.valueCents = v;
  const c = reaisToCents(r.custo);
  if (c !== null) out.costCents = c;
  const a = reaisToCents(r.preco_previsto);
  if (a !== null) out.askingCents = a;
  out.description = clean(r.descricao, 200);
  out.customer = clean(r.cliente, 120);
  out.reply = clean(r.resposta, 400);
  if ((METHODS as readonly string[]).includes(r.forma_pagamento as string)) out.method = r.forma_pagamento as Method;
  const p = Number(r.parcelas);
  if (Number.isInteger(p) && p >= 1 && p <= 24) out.installments = p;
  if (isValidIsoDate(r.data) && r.data <= addDays(today, 1) && r.data >= addDays(today, -366)) out.date = r.data;
  const wanted = clean(r.categoria, 80)?.toLowerCase();
  if (wanted) {
    const dir = intent === "receita" ? "entrada" : "saida";
    const found = categories.find((x) => x.direction === dir && x.name.toLowerCase() === wanted);
    if (found) out.category = found.name;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Textos (voz da marca: sem travessão, frases curtas, erro com solução)
// ---------------------------------------------------------------------------
export const HELP = [
  "Eu registro suas finanças pelo Telegram.",
  "",
  "Escreva do seu jeito, por exemplo:",
  "• vendi iPhone 11 por 2500 no pix",
  "• comprei Galaxy S21 por 1500, pretendo vender por 2100",
  "• gastei 45 de almoço",
  "• recebi 300 de comissão",
  "",
  "Antes de gravar, eu mostro um resumo e você confirma.",
  "",
  "Você também pode mandar um áudio falando do mesmo jeito.",
  "",
  "Comandos: /saldo, /hoje, /mes, /estoque, /desfazer, /desconectar.",
  "Trocas de aparelho e vendas parceladas ficam no painel.",
].join("\n");

export const NOT_LINKED = [
  "Ainda não sei quem você é.",
  "No painel, abra Contas e toque em Conectar Telegram. Depois envie aqui:",
  "/start SEU_CODIGO",
].join("\n");

export function fmtSaldo(rows: { name: string; balance_cents: number }[]): string {
  if (rows.length === 0) return "Você ainda não tem contas ativas.";
  const total = rows.reduce((s, r) => s + r.balance_cents, 0);
  return ["Seu saldo agora:", ...rows.map((r) => `• ${r.name}: ${formatCents(r.balance_cents)}`), `Total: ${formatCents(total)}`].join("\n");
}

export function fmtResumo(title: string, d: { income_cents: number; expense_cents: number; top: { category: string; total_cents: number }[] }): string {
  const lines = [title, `Entrou: + ${formatCents(d.income_cents)}`, `Saiu: - ${formatCents(d.expense_cents)}`, `Sobrou: ${formatCents(d.income_cents - d.expense_cents)}`];
  if (d.top.length > 0) lines.push("", "Onde mais saiu:", ...d.top.map((t) => `• ${t.category}: ${formatCents(t.total_cents)}`));
  return lines.join("\n");
}

export function fmtEstoque(rows: { name: string; cost_cents: number; asking_cents: number | null }[]): string {
  if (rows.length === 0) return "Seu estoque está vazio.";
  return ["No estoque:", ...rows.map((r) => `• ${r.name}: custo ${formatCents(r.cost_cents)}${r.asking_cents ? `, vende por ${formatCents(r.asking_cents)}` : ""}`)].join("\n");
}

const METHOD_LABEL: Record<string, string> = { pix: "Pix", dinheiro: "dinheiro", debito: "débito", credito: "crédito", outro: "outro" };

export function summaryFor(op: string, a: Record<string, unknown>): string {
  const m = typeof a.method === "string" ? METHOD_LABEL[a.method] ?? a.method : null;
  if (op === "venda") {
    return [`Vou registrar esta venda:`, `• ${a.item_name}`, `• Preço: ${formatCents(Number(a.price_cents))}`, m ? `• Pagamento: ${m}${Number(a.installments) > 1 ? ` em ${a.installments}x` : ""}` : null, a.customer ? `• Cliente: ${a.customer}` : null].filter(Boolean).join("\n");
  }
  if (op === "compra") {
    return [`Vou guardar no estoque:`, `• ${a.name}`, `• Custo: ${formatCents(Number(a.cost_cents))}`, a.asking_cents ? `• Pretende vender por: ${formatCents(Number(a.asking_cents))}` : null, a.pay ? "• A compra sai da sua conta" : null].filter(Boolean).join("\n");
  }
  if (op === "lancamento") {
    const entrada = a.direction === "entrada";
    return [entrada ? "Vou registrar esta entrada:" : "Vou registrar este gasto:", `• ${entrada ? "+" : "-"} ${formatCents(Number(a.amount_cents))}`, a.category ? `• Categoria: ${a.category}` : null, a.description ? `• ${a.description}` : null].filter(Boolean).join("\n");
  }
  return "Vou desfazer o último registro.";
}

// ---------------------------------------------------------------------------
// Áudio
// ---------------------------------------------------------------------------
export const AUDIO_MAX_SECONDS = 60;
export const AUDIO_MAX_BYTES = 2_000_000;
/** Áudios por pessoa por hora: protege o seu bolso se alguém repetir sem parar. */
export const AUDIO_MAX_PER_HOUR = 30;

/** Mensagem de recusa para um áudio grande demais, ou null se pode seguir. */
export function voiceProblem(v: { duration?: number; file_size?: number } | undefined): string | null {
  if (!v) return "Não consegui abrir esse áudio. Mande de novo.";
  if (typeof v.duration === "number" && v.duration > AUDIO_MAX_SECONDS) return `Esse áudio tem mais de ${AUDIO_MAX_SECONDS} segundos. Mande um registro por vez, de forma curta.`;
  if (typeof v.file_size === "number" && v.file_size > AUDIO_MAX_BYTES) return "Esse áudio ficou grande demais. Mande de novo, mais curto.";
  return null;
}

/** Texto transcrito vazio ou só ruído não vale a pena interpretar. */
export function cleanTranscript(t: unknown): string | null {
  if (typeof t !== "string") return null;
  const s = t.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
  return s.length >= 3 ? s : null;
}
