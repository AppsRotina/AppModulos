// Bot do Telegram do módulo financas (Edge Function).
// - Só aceita chamadas com o segredo do webhook.
// - Só age para quem vinculou o Telegram pelo painel, e sempre com as permissões dessa pessoa (feito no banco).
// - Nada é gravado sem confirmação por botão.
import { aiEnabled, audioEnabled, interpret, transcribe } from "./ai.ts";
import * as db from "./db.ts";
import { answerCallback, downloadFile, editText, send, type Button } from "./telegram.ts";
import {
  AUDIO_MAX_BYTES, AUDIO_MAX_PER_HOUR, HELP, NOT_LINKED, cleanTranscript, voiceProblem, fmtEstoque, fmtResumo, fmtSaldo, formatCents, formatDateBr, normalizeIntent, parseCommand, periodRange,
  safeEqual, summaryFor, todayIso, type Intent,
} from "./logic.ts";

const PENDING_MAX_AGE_MS = 15 * 60 * 1000;
const MSG_FORBIDDEN = "Você não tem permissão para isso. Peça a quem administra a organização.";
const MSG_GENERIC = "Algo deu errado e nada foi salvo. Tente de novo em instantes. Se repetir, avise quem administra o app.";

interface TgUser { id: number }
interface TgVoice { file_id: string; duration?: number; file_size?: number }
interface TgMessage { message_id: number; chat: { id: number; type: string }; from?: TgUser; text?: string; voice?: TgVoice; audio?: TgVoice }
interface TgUpdate { message?: TgMessage; callback_query?: { id: string; from: TgUser; data?: string; message?: TgMessage } }

function explain(r: db.BotResult): string {
  if (r.code === "not_linked") return NOT_LINKED;
  if (r.code === "forbidden") return MSG_FORBIDDEN;
  const m = (r.message ?? "").toLowerCase();
  if (m.includes("item já vendido")) return "Esse aparelho já foi vendido. Use /estoque para ver o que ainda está disponível.";
  if (m.includes("valor inválido")) return "Esse valor não faz sentido. Confira e mande de novo.";
  return MSG_GENERIC;
}

async function ask(chatId: number, tg: number, orgId: string, payload: db.Pending["payload"], sourceText: string): Promise<void> {
  const p = await db.createPending({ telegram_user_id: tg, organization_id: orgId, payload, source_text: sourceText.slice(0, 1000) });
  if (!p) return void (await send(chatId, MSG_GENERIC));
  await send(chatId, payload.summary, [{ text: "Confirmar e gravar", data: `ok:${p.id}` }, { text: "Cancelar", data: `no:${p.id}` }] as Button[]);
}

async function runQuery(chatId: number, tg: number, kind: "saldo" | "hoje" | "mes" | "estoque"): Promise<void> {
  if (kind === "saldo") {
    const r = await db.botCall<{ name: string; balance_cents: number }[]>(tg, "saldo");
    return void (await send(chatId, r.ok ? fmtSaldo(r.data ?? []) : explain(r)));
  }
  if (kind === "estoque") {
    const r = await db.botCall<{ name: string; cost_cents: number; asking_cents: number | null }[]>(tg, "estoque");
    return void (await send(chatId, r.ok ? fmtEstoque(r.data ?? []) : explain(r)));
  }
  const range = periodRange(kind, todayIso());
  const r = await db.botCall<{ income_cents: number; expense_cents: number; top: { category: string; total_cents: number }[] }>(tg, "resumo", { from: range.from, to_exclusive: range.toExclusive });
  const title = kind === "hoje" ? `Hoje, ${formatDateBr(range.from)}:` : "Este mês:";
  await send(chatId, r.ok && r.data ? fmtResumo(title, r.data) : explain(r));
}

async function handleUndo(chatId: number, tg: number, orgId: string): Promise<void> {
  const last = await db.lastUndoable(tg);
  const res = last?.result as { sale_id?: string; transaction_id?: string } | null | undefined;
  const kind = last?.payload.op === "venda" ? "venda" : "lancamento";
  const id = kind === "venda" ? res?.sale_id : res?.transaction_id;
  if (!last || !id) return void (await send(chatId, "Não achei nenhum registro seu para desfazer."));
  await ask(chatId, tg, orgId, { op: "desfazer", args: { kind, id }, undo_of: last.id, summary: `Vou desfazer este registro:\n${last.payload.summary.split("\n").slice(1).join("\n")}` }, "/desfazer");
}

async function handleVoice(msg: TgMessage): Promise<void> {
  const chatId = msg.chat.id;
  const tg = msg.from?.id;
  const voice = msg.voice ?? msg.audio;
  if (!tg) return;
  // só quem vinculou gasta transcrição
  const link = await db.getLink(tg);
  if (!link) return void (await send(chatId, NOT_LINKED));
  if (!audioEnabled() || !aiEnabled()) return void (await send(chatId, "Ainda não consigo ouvir áudios. Escreva a mensagem ou use os comandos: /saldo, /hoje, /mes, /estoque."));
  const problem = voiceProblem(voice);
  if (problem || !voice) return void (await send(chatId, problem ?? "Não consegui abrir esse áudio."));
  if ((await db.countRecent(tg, "transcribe")) >= AUDIO_MAX_PER_HOUR) return void (await send(chatId, "Você mandou muitos áudios nesta hora. Espere um pouco ou escreva a mensagem."));
  await db.logEvent(tg, "transcribe", "áudio recebido");
  let text: string | null = null;
  try {
    const bytes = await downloadFile(voice.file_id, AUDIO_MAX_BYTES);
    if (!bytes) return void (await send(chatId, "Não consegui baixar esse áudio. Mande de novo."));
    text = cleanTranscript(await transcribe(bytes));
  } catch (e) {
    console.error("transcrição falhou:", (e as Error).message);
    await db.logEvent(tg, "transcribe_error", (e as Error).message);
    return void (await send(chatId, "Não consegui entender o áudio agora. Tente de novo ou escreva a mensagem."));
  }
  if (!text) return void (await send(chatId, "Não consegui ouvir nada nesse áudio. Fale mais perto e mande de novo."));
  await send(chatId, `Entendi: "${text}"`);
  await handleText({ ...msg, voice: undefined, audio: undefined, text });
}

async function handleText(msg: TgMessage): Promise<void> {
  const chatId = msg.chat.id;
  const tg = msg.from?.id;
  const text = (msg.text ?? "").trim();
  if (!tg || text === "") return;
  const cmd = parseCommand(text);

  if (cmd?.cmd === "start" && cmd.arg !== "") {
    const r = await db.rpc<never>("financas_bot_link", { _code: cmd.arg, _telegram_user_id: tg, _chat_id: chatId }) as unknown as { ok: boolean; code?: string; organization?: string };
    if (r.ok) return void (await send(chatId, `Pronto! Conectei você à organização ${r.organization}.\n\n${HELP}`));
    if (r.code === "blocked") return void (await send(chatId, "Muitas tentativas com código errado. Espere 15 minutos e gere um código novo no painel."));
    return void (await send(chatId, "Esse código não vale mais. Gere um novo em Contas, no painel, e envie /start com o código novo."));
  }
  if (cmd?.cmd === "ajuda" || cmd?.cmd === "help") return void (await send(chatId, HELP));

  const link = await db.getLink(tg);
  if (!link) return void (await send(chatId, NOT_LINKED));
  if (cmd?.cmd === "start") return void (await send(chatId, HELP));
  if (cmd?.cmd === "desconectar") {
    await db.deleteLink(tg);
    return void (await send(chatId, "Desconectei. Para voltar, gere um código novo no painel."));
  }
  if (cmd?.cmd === "saldo") return runQuery(chatId, tg, "saldo");
  if (cmd?.cmd === "hoje") return runQuery(chatId, tg, "hoje");
  if (cmd?.cmd === "mes") return runQuery(chatId, tg, "mes");
  if (cmd?.cmd === "estoque") return runQuery(chatId, tg, "estoque");
  if (cmd?.cmd === "desfazer") return handleUndo(chatId, tg, link.organization_id);
  if (cmd) return void (await send(chatId, HELP));

  if (!aiEnabled()) return void (await send(chatId, "A leitura de texto livre ainda não está ligada. Use os comandos: /saldo, /hoje, /mes, /estoque."));
  if (text.length > 500) return void (await send(chatId, "Essa mensagem ficou grande demais. Mande de forma mais curta, por exemplo: vendi iPhone 11 por 2500 no pix."));

  const today = todayIso();
  const cats = await db.categories(link.organization_id);
  let intent: Intent;
  try {
    intent = normalizeIntent(await interpret(text, today, cats), cats, today);
  } catch (e) {
    console.error("IA falhou:", (e as Error).message);
    await db.logEvent(tg, "ai_error", (e as Error).message);
    return void (await send(chatId, "Não consegui entender agora. Tente de novo em instantes ou use os comandos: /saldo, /hoje, /mes, /estoque."));
  }
  await handleIntent(chatId, tg, link.organization_id, intent, text);
}

async function handleIntent(chatId: number, tg: number, orgId: string, i: Intent, source: string): Promise<void> {
  switch (i.intent) {
    case "saldo": return runQuery(chatId, tg, "saldo");
    case "resumo_hoje": return runQuery(chatId, tg, "hoje");
    case "resumo_mes": return runQuery(chatId, tg, "mes");
    case "ver_estoque": return runQuery(chatId, tg, "estoque");
    case "desfazer": return handleUndo(chatId, tg, orgId);
    case "troca": return void (await send(chatId, "Trocas de aparelho ficam no painel, onde dá para marcar vários aparelhos e conferir o custo. Aqui eu registro vendas, compras, gastos e entradas."));
    case "venda": {
      if (!i.item) return void (await send(chatId, "Qual aparelho você vendeu? Exemplo: vendi iPhone 11 por 2500 no pix."));
      if (i.valueCents === undefined) return void (await send(chatId, "Por quanto foi a venda? Exemplo: vendi iPhone 11 por 2500 no pix."));
      const found = await db.botCall<{ id: string; name: string }[]>(tg, "buscar_item", { name: i.item });
      if (!found.ok) return void (await send(chatId, explain(found)));
      const items = found.data ?? [];
      if (items.length === 0) return void (await send(chatId, `Não achei "${i.item}" no estoque. Use /estoque para ver os nomes.`));
      if (items.length > 1) return void (await send(chatId, `Achei mais de um aparelho:\n${items.map((x) => `• ${x.name}`).join("\n")}\n\nMande de novo com o nome completo.`));
      const args = { item_id: items[0].id, item_name: items[0].name, price_cents: i.valueCents, date: i.date ?? null, customer: i.customer ?? null, method: i.method ?? null, installments: i.method === "credito" ? i.installments ?? 1 : 1 };
      return ask(chatId, tg, orgId, { op: "venda", args, summary: summaryFor("venda", args) }, source);
    }
    case "compra_estoque": {
      const cost = i.costCents ?? i.valueCents;
      if (!i.item) return void (await send(chatId, "Qual aparelho você comprou? Exemplo: comprei Galaxy S21 por 1500."));
      if (cost === undefined) return void (await send(chatId, "Quanto você pagou? Exemplo: comprei Galaxy S21 por 1500."));
      const args = { name: i.item, cost_cents: cost, asking_cents: i.askingCents ?? null, pay: true, date: i.date ?? null };
      return ask(chatId, tg, orgId, { op: "compra", args, summary: summaryFor("compra", args) }, source);
    }
    case "despesa":
    case "receita": {
      if (i.valueCents === undefined || i.valueCents <= 0) return void (await send(chatId, "Qual o valor? Exemplo: gastei 45 de almoço."));
      const args = { direction: i.intent === "receita" ? "entrada" : "saida", amount_cents: i.valueCents, category: i.category ?? null, description: i.description ?? i.item ?? null, date: i.date ?? null, method: i.method ?? null };
      return ask(chatId, tg, orgId, { op: "lancamento", args, summary: summaryFor("lancamento", args) }, source);
    }
    default:
      return void (await send(chatId, i.reply ?? HELP));
  }
}

async function handleCallback(cb: NonNullable<TgUpdate["callback_query"]>): Promise<void> {
  const chatId = cb.message?.chat.id;
  const messageId = cb.message?.message_id;
  const m = /^(ok|no):([0-9a-f-]{36})$/.exec(cb.data ?? "");
  if (!m || !chatId || !messageId) return void (await answerCallback(cb.id));
  const pending = await db.getPending(m[2]);
  if (!pending || pending.telegram_user_id !== cb.from.id) return void (await answerCallback(cb.id, "Esse pedido não é seu ou já venceu."));
  if (Date.now() - new Date(pending.created_at).getTime() > PENDING_MAX_AGE_MS) {
    await db.claimPending(pending.id, "cancelada");
    await answerCallback(cb.id);
    return void (await editText(chatId, messageId, "Esse pedido passou de 15 minutos e foi cancelado. Mande a mensagem de novo."));
  }
  if (m[1] === "no") {
    const c = await db.claimPending(pending.id, "cancelada");
    await answerCallback(cb.id);
    return void (c ? await editText(chatId, messageId, "Cancelado. Nada foi gravado.") : undefined);
  }
  const claimed = await db.claimPending(pending.id, "confirmada");
  if (!claimed) return void (await answerCallback(cb.id, "Esse pedido já foi respondido."));
  await answerCallback(cb.id);

  const { op, args } = claimed.payload;
  let r: db.BotResult<Record<string, unknown>>;
  if (op === "desfazer") {
    const a = args as { kind: string; id: string };
    r = await db.botCall(cb.from.id, a.kind === "venda" ? "desfazer_venda" : "desfazer_lancamento", a.kind === "venda" ? { sale_id: a.id } : { transaction_id: a.id });
    if (r.ok && claimed.payload.undo_of) await db.markUndone(claimed.payload.undo_of);
  } else {
    r = await db.botCall(cb.from.id, op, args);
  }
  if (!r.ok) {
    await db.logEvent(cb.from.id, "op_failed", `${op}: ${r.code ?? ""} ${r.message ?? ""}`);
    return void (await editText(chatId, messageId, explain(r)));
  }
  await db.setPendingResult(claimed.id, (r.data ?? {}) as Record<string, unknown>);

  if (op === "venda") {
    const d = r.data as { item_name?: string; sale_price_cents?: number; fee_cents?: number; profit_cents?: number };
    const lines = [`Venda registrada: ${d.item_name}.`, `Entrou ${formatCents(Number(d.sale_price_cents))}.`];
    if (Number(d.fee_cents) > 0) lines.push(`Taxa da maquininha: ${formatCents(Number(d.fee_cents))}.`);
    const profit = Number(d.profit_cents);
    lines.push(profit < 0 ? `Prejuízo: ${formatCents(Math.abs(profit))}.` : `Lucro: ${formatCents(profit)}.`);
    return void (await editText(chatId, messageId, lines.join("\n")));
  }
  if (op === "compra") return void (await editText(chatId, messageId, "Guardei no estoque. Use /estoque para conferir."));
  if (op === "lancamento") return void (await editText(chatId, messageId, args.direction === "entrada" ? "Entrada registrada." : "Gasto registrado."));
  await editText(chatId, messageId, "Pronto, desfiz esse registro.");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const secret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
  // sem segredo configurado, recusa tudo (falha fechada)
  if (secret === "" || !safeEqual(req.headers.get("x-telegram-bot-api-secret-token") ?? "", secret)) return new Response("unauthorized", { status: 401 });
  if (Number(req.headers.get("content-length") ?? 0) > 100_000) return new Response("too large", { status: 413 });
  let update: TgUpdate;
  try {
    update = await req.json();
  } catch {
    return new Response("bad request", { status: 400 });
  }
  try {
    if (update.callback_query) await handleCallback(update.callback_query);
    else if (update.message?.chat.type === "private" && (update.message.voice || update.message.audio)) await handleVoice(update.message);
    else if (update.message?.text && update.message.chat.type === "private") await handleText(update.message);
  } catch (e) {
    console.error("erro no bot:", (e as Error).message);
  }
  // sempre 200: o Telegram reenvia a mensagem se receber erro
  return new Response("ok");
});
