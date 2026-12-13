import { describe, expect, it } from "vitest";
import {
  fmtEstoque, fmtResumo, fmtSaldo, formatCents, normalizeIntent, parseCommand, periodRange, reaisToCents, safeEqual, summaryFor, todayIso,
} from "./logic";

const cats = [
  { name: "Alimentação", direction: "saida" },
  { name: "Aluguel", direction: "saida" },
  { name: "Salário", direction: "entrada" },
];

describe("dinheiro", () => {
  it("formata centavos", () => {
    expect(formatCents(123456)).toBe("R$ 1.234,56");
    expect(formatCents(5)).toBe("R$ 0,05");
    expect(formatCents(-1050)).toBe("-R$ 10,50");
  });
  it("reais da IA viram centavos sem erro de ponto flutuante", () => {
    expect(reaisToCents(19.99)).toBe(1999);
    expect(reaisToCents(0.1 + 0.2)).toBe(30);
    expect(reaisToCents(2500)).toBe(250000);
  });
  it("recusa o que não é valor", () => {
    for (const v of [-1, NaN, Infinity, "10", null, undefined, 1e12]) expect(reaisToCents(v)).toBeNull();
  });
});

describe("datas e períodos", () => {
  it("hoje no fuso de São Paulo", () => {
    expect(todayIso(new Date("2026-12-12T00:30:00Z"))).toBe("2026-12-11");
    expect(todayIso(new Date("2026-12-12T03:00:00Z"))).toBe("2026-12-12");
  });
  it("intervalos de hoje e do mês", () => {
    expect(periodRange("hoje", "2026-12-31")).toEqual({ from: "2026-12-31", toExclusive: "2027-01-01" });
    expect(periodRange("mes", "2026-12-11")).toEqual({ from: "2026-12-01", toExclusive: "2027-01-01" });
    expect(periodRange("mes", "2026-02-11")).toEqual({ from: "2026-02-01", toExclusive: "2026-03-01" });
  });
});

describe("comandos", () => {
  it("lê comando, argumento e sufixo do bot", () => {
    expect(parseCommand("/start ABC123")).toEqual({ cmd: "start", arg: "ABC123" });
    expect(parseCommand("/saldo@MeuBot")).toEqual({ cmd: "saldo", arg: "" });
    expect(parseCommand("  /HOJE ")).toEqual({ cmd: "hoje", arg: "" });
    expect(parseCommand("vendi um iphone")).toBeNull();
  });
  it("compara o segredo sem vazar o tamanho nem aceitar parecido", () => {
    expect(safeEqual("segredo-longo", "segredo-longo")).toBe(true);
    expect(safeEqual("segredo-longo", "segredo-longo2")).toBe(false);
    expect(safeEqual("", "x")).toBe(false);
    expect(safeEqual("abc", "abd")).toBe(false);
  });
});

describe("validação do que a IA devolve", () => {
  const today = "2026-12-12";
  it("aceita uma venda completa", () => {
    const i = normalizeIntent({ intent: "venda", item: "iPhone 11", valor: 2500, forma_pagamento: "pix", cliente: "Maria" }, cats, today);
    expect(i).toMatchObject({ intent: "venda", item: "iPhone 11", valueCents: 250000, method: "pix", customer: "Maria" });
  });
  it("intenção desconhecida ou lixo vira 'outro'", () => {
    expect(normalizeIntent({ intent: "apagar_tudo" }, cats, today).intent).toBe("outro");
    expect(normalizeIntent(null, cats, today).intent).toBe("outro");
    expect(normalizeIntent("texto", cats, today).intent).toBe("outro");
  });
  it("ignora valores inválidos, parcelas fora do limite e forma de pagamento inventada", () => {
    const i = normalizeIntent({ intent: "venda", valor: -5, parcelas: 99, forma_pagamento: "cripto" }, cats, today);
    expect(i.valueCents).toBeUndefined();
    expect(i.installments).toBeUndefined();
    expect(i.method).toBeUndefined();
  });
  it("categoria só vale se existir na direção certa", () => {
    expect(normalizeIntent({ intent: "despesa", categoria: "alimentação" }, cats, today).category).toBe("Alimentação");
    expect(normalizeIntent({ intent: "despesa", categoria: "Salário" }, cats, today).category).toBeUndefined();
    expect(normalizeIntent({ intent: "receita", categoria: "Salário" }, cats, today).category).toBe("Salário");
    expect(normalizeIntent({ intent: "despesa", categoria: "Inventada" }, cats, today).category).toBeUndefined();
  });
  it("data estranha é descartada (futuro distante, passado antigo, formato errado)", () => {
    expect(normalizeIntent({ intent: "despesa", data: "2030-01-01" }, cats, today).date).toBeUndefined();
    expect(normalizeIntent({ intent: "despesa", data: "2020-01-01" }, cats, today).date).toBeUndefined();
    expect(normalizeIntent({ intent: "despesa", data: "ontem" }, cats, today).date).toBeUndefined();
    expect(normalizeIntent({ intent: "despesa", data: "2026-12-10" }, cats, today).date).toBe("2026-12-10");
  });
  it("limpa e limita textos", () => {
    const i = normalizeIntent({ intent: "venda", item: "  Galaxy\u0000S21  " + "x".repeat(500) }, cats, today);
    expect((i.item ?? "").length).toBeLessThanOrEqual(120);
    expect(i.item).not.toMatch(/\u0000/);
  });
});

describe("textos", () => {
  it("resumo de venda e de gasto", () => {
    expect(summaryFor("venda", { item_name: "iPhone 11", price_cents: 250000, method: "pix", installments: 1 })).toContain("Preço: R$ 2.500,00");
    expect(summaryFor("lancamento", { direction: "saida", amount_cents: 4500, category: "Alimentação" })).toContain("- R$ 45,00");
    expect(summaryFor("lancamento", { direction: "entrada", amount_cents: 30000 })).toContain("+ R$ 300,00");
  });
  it("saldo, resumo e estoque", () => {
    expect(fmtSaldo([{ name: "Conta principal", balance_cents: 125420 }])).toContain("Total: R$ 1.254,20");
    expect(fmtSaldo([])).toMatch(/sem contas|não tem contas/);
    expect(fmtResumo("Hoje", { income_cents: 1000, expense_cents: 400, top: [{ category: "Lazer", total_cents: 400 }] })).toContain("Sobrou: R$ 6,00");
    expect(fmtEstoque([])).toBe("Seu estoque está vazio.");
  });
  it("nenhum texto do bot usa travessão", async () => {
    const mod = await import("./logic");
    for (const s of [mod.HELP, mod.NOT_LINKED, summaryFor("compra", { name: "x", cost_cents: 1, pay: true }), summaryFor("desfazer", {})]) expect(s).not.toMatch(/[—–]/);
  });
});

import { AUDIO_MAX_BYTES, AUDIO_MAX_SECONDS, cleanTranscript, voiceProblem } from "./logic";

describe("áudio", () => {
  it("recusa áudio longo, grande ou ausente, aceita um normal", () => {
    expect(voiceProblem({ duration: 8, file_size: 40_000 })).toBeNull();
    expect(voiceProblem({ duration: AUDIO_MAX_SECONDS })).toBeNull();
    expect(voiceProblem({ duration: AUDIO_MAX_SECONDS + 1 })).toMatch(/segundos/);
    expect(voiceProblem({ file_size: AUDIO_MAX_BYTES + 1 })).toMatch(/grande demais/);
    expect(voiceProblem(undefined)).toMatch(/Não consegui/);
  });
  it("limpa o texto transcrito e descarta o vazio", () => {
    expect(cleanTranscript("  vendi   um iPhone\n por 2500 ")).toBe("vendi um iPhone por 2500");
    expect(cleanTranscript("")).toBeNull();
    expect(cleanTranscript("ah")).toBeNull();
    expect(cleanTranscript(null)).toBeNull();
    expect(cleanTranscript("x".repeat(900))?.length).toBe(500);
  });
});
