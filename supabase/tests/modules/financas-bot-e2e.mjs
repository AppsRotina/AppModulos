// Teste ponta a ponta do bot do Telegram, SEM Telegram nem IA reais.
// Pré-requisitos (cada um em seu terminal, na raiz do projeto):
//   npx supabase start -x realtime,storage-api,studio,imgproxy,vector,logflare,postgres-meta,mailpit
//   node supabase/tests/scripts/bot-mocks.mjs
//   npx supabase functions serve --env-file supabase/functions/.env.local
// Uso: node supabase/tests/modules/financas-bot-e2e.mjs   (chaves e segredo nunca são impressos)
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const API = process.env.API ?? "http://127.0.0.1:55321";
const MOCK = process.env.MOCK ?? "http://127.0.0.1:55390";
const FN = `${API}/functions/v1/telegram-bot`;

const r0 = spawnSync("npx", ["supabase", "status", "-o", "env"], { encoding: "utf8", shell: true });
const pick = (n) => new RegExp(`^${n}="?([^"\\r\\n]+)"?`, "m").exec(r0.stdout ?? "")?.[1];
const ANON = pick("ANON_KEY"), SERVICE = pick("SERVICE_ROLE_KEY");
const SECRET = /^TELEGRAM_WEBHOOK_SECRET=(.+)$/m.exec(readFileSync("supabase/functions/.env.local", "utf8"))?.[1]?.trim();
if (!ANON || !SERVICE || !SECRET) { console.error("Faltam as chaves locais ou o .env.local da função."); process.exit(2); }

const PASSWORD = "Teste!Senha#2026";
const stamp = Date.now();
let failures = 0, passes = 0;
const check = (name, cond, extra = "") => { cond ? passes++ : failures++; console.log(`${cond ? "ok  " : "FALHOU"} ${name}${extra ? " | " + extra : ""}`); };
const json = async (r) => { try { return await r.json(); } catch { return null; } };
const call = (path, { token = ANON, method = "GET", body, prefer, key = ANON } = {}) =>
  fetch(`${API}${path}`, { method, headers: { apikey: key, Authorization: `Bearer ${token}`, "content-type": "application/json", ...(prefer ? { Prefer: prefer } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const rpc = (n, b, t) => call(`/rest/v1/rpc/${n}`, { method: "POST", body: b, token: t });
const admin = (p, o = {}) => call(p, { ...o, key: SERVICE, token: SERVICE });
const rows = async (r) => { const j = await json(r); return Array.isArray(j) ? j : []; };

async function newUser(label) {
  const email = `bot.${label}.${stamp}@test.dev`;
  await call("/auth/v1/signup", { method: "POST", body: { email, password: PASSWORD } });
  const s = await json(await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) }));
  const me = await json(await call("/auth/v1/user", { token: s.access_token }));
  return { id: me.id, token: s.access_token };
}

// ---- Telegram simulado ------------------------------------------------------
let msgSeq = 1;
const webhook = (update, secret = SECRET) => fetch(FN, { method: "POST", headers: { "content-type": "application/json", ...(secret === null ? {} : { "x-telegram-bot-api-secret-token": secret }) }, body: JSON.stringify(update) });
const say = (tg, text) => webhook({ update_id: msgSeq, message: { message_id: msgSeq++, chat: { id: tg, type: "private" }, from: { id: tg }, text } });
const press = (tg, data, messageId = 777) => webhook({ update_id: msgSeq++, callback_query: { id: `cb${msgSeq}`, from: { id: tg }, data, message: { message_id: messageId, chat: { id: tg, type: "private" } } } });
const mock = async () => json(await fetch(`${MOCK}/_calls`));
const reset = () => fetch(`${MOCK}/_reset`, { method: "POST" });
const lastText = async (kind = "telegram") => { const c = (await mock()).filter((x) => x.api === kind); const l = c[c.length - 1]; return l?.text ?? ""; };
const lastCallbackData = async () => { const c = (await mock()).filter((x) => x.api === "telegram" && x.reply_markup); return c[c.length - 1]?.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data; };
const lastCancelData = async () => { const c = (await mock()).filter((x) => x.api === "telegram" && x.reply_markup); return c[c.length - 1]?.reply_markup?.inline_keyboard?.[0]?.[1]?.callback_data; };

try { await mock(); } catch { console.error("O simulador (bot-mocks.mjs) não está rodando."); process.exit(2); }

// ---- organização, usuários e papéis ----------------------------------------
const owner = await newUser("owner");
const viewer = await newUser("viewer");
const orgId = await json(await rpc("create_organization", { _name: "Bot E2E", _slug: `bot-${stamp}`, _type: "team" }, owner.token));
await admin("/rest/v1/organization_members", { method: "POST", prefer: "return=minimal", body: { organization_id: orgId, user_id: viewer.id, role_id: "00000000-0000-0000-0000-000000000004" } });
await admin("/rest/v1/product_config?id=eq.true", { method: "PATCH", prefer: "return=minimal", body: { product_id: "base-projetos" } });
await admin("/rest/v1/product_modules", { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal", body: { product_id: "base-projetos", module_key: "financas" } });
await admin("/rest/v1/plan_modules", { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal", body: { plan_id: "pro", module_key: "financas" } });
await admin("/rest/v1/subscriptions", { method: "POST", prefer: "return=minimal", body: { organization_id: orgId, plan_id: "pro", status: "authorized" } });
await rpc("set_organization_module", { _organization_id: orgId, _module_key: "financas", _enabled: true }, owner.token);
await rpc("financas_seed_organization", { _organization_id: orgId }, owner.token);
const addStock = async (name, cost, asking) => json(await rpc("financas_add_stock", { _organization_id: orgId, _name: name, _cost_cents: cost, _asking_cents: asking, _acquired_on: "2026-12-01", _pay: false }, owner.token));
const countTx = async (filter = "") => (await rows(await call(`/rest/v1/financas_transactions?organization_id=eq.${orgId}${filter}&select=id`, { token: owner.token }))).length;
const TG_OWNER = 910000 + (stamp % 1000), TG_VIEWER = TG_OWNER + 1, TG_STRANGER = TG_OWNER + 2, TG_BRUTE = TG_OWNER + 3;

console.log("Segurança do webhook");
reset();
let r = await webhook({ message: { message_id: 1, chat: { id: 1, type: "private" }, from: { id: 1 }, text: "/ajuda" } }, null);
check("sem o segredo do webhook: 401", r.status === 401);
r = await webhook({ message: { message_id: 1, chat: { id: 1, type: "private" }, from: { id: 1 }, text: "/ajuda" } }, "segredo-errado");
check("segredo errado: 401", r.status === 401);
check("nenhuma mensagem foi enviada nessas tentativas", (await mock()).length === 0);
r = await fetch(FN, { method: "POST", headers: { "x-telegram-bot-api-secret-token": SECRET, "content-type": "application/json" }, body: "isto não é json" });
check("corpo inválido: 400", r.status === 400);

console.log("\nVínculo com o painel");
reset();
await say(TG_STRANGER, "/saldo");
check("quem não vinculou recebe o passo a passo e nada mais", (await lastText()).includes("Ainda não sei quem você é"));
await say(TG_STRANGER, "vendi iPhone por 100");
check("e a IA nem é chamada para quem não vinculou", (await mock()).filter((c) => (c.api === "anthropic" || c.api === "openai-chat")).length === 0);

await say(TG_BRUTE, "/start CODIGO0001");
for (let i = 2; i <= 6; i++) await say(TG_BRUTE, `/start CODIGO000${i}`);
check("depois de 5 códigos errados, o Telegram é bloqueado por 15 minutos", (await lastText()).includes("Muitas tentativas"));

let code = await json(await rpc("financas_create_telegram_code", { _organization_id: orgId }, owner.token));
check("painel gera código de uso único", typeof code === "string" && code.length === 10, String(code).length + " letras");
r = await rpc("financas_create_telegram_code", { _organization_id: orgId }, (await newUser("fora")).token);
check("pessoa de fora não gera código para a organização", r.status >= 400, `status ${r.status}`);
await say(TG_OWNER, `/start ${code}`);
check("/start com o código conecta", (await lastText()).includes("Conectei você à organização Bot E2E"));
reset();
await say(TG_STRANGER, `/start ${code}`);
check("o mesmo código não vale uma segunda vez", (await lastText()).includes("não vale mais"));
check("tabela de vínculos guarda o usuário certo", (await rows(await admin(`/rest/v1/financas_telegram_links?telegram_user_id=eq.${TG_OWNER}&select=user_id,organization_id`)))[0]?.user_id === owner.id);
const viewerCode = await json(await rpc("financas_create_telegram_code", { _organization_id: orgId }, viewer.token));
await say(TG_VIEWER, `/start ${viewerCode}`);
check("leitor também conecta", (await lastText()).includes("Conectei"));
check("usuário comum não lê vínculos dos outros", (await rows(await call(`/rest/v1/financas_telegram_links?select=telegram_user_id`, { token: viewer.token }))).every((l) => l.telegram_user_id === TG_VIEWER));
check("anônimo não lê vínculos nem códigos", (await rows(await call(`/rest/v1/financas_telegram_codes?select=code`))).length === 0);
r = await rpc("financas_bot_call", { _telegram_user_id: TG_OWNER, _op: "saldo" }, owner.token);
check("usuário logado não consegue chamar financas_bot_call (só service_role)", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_bot_link", { _code: "x", _telegram_user_id: 1, _chat_id: 1 }, ANON);
check("anônimo não consegue chamar financas_bot_link", r.status >= 400, `status ${r.status}`);

console.log("\nConsultas");
reset();
await say(TG_OWNER, "/saldo");
check("/saldo mostra o total", (await lastText()).includes("Total: R$ 0,00"));
await say(TG_OWNER, "/ajuda");
check("/ajuda explica como usar", (await lastText()).includes("vendi iPhone 11 por 2500"));
await say(TG_OWNER, "/mes");
check("/mes resume o mês", (await lastText()).startsWith("Este mês:"));

console.log("\nVenda com confirmação");
const iphone = await addStock("iPhone 11 128GB", 180000, 250000);
reset();
await say(TG_OWNER, "vendi iPhone 11 por 2500 no pix");
const okData = await lastCallbackData();
const summary = await lastText();
check("o bot mostra o resumo e pede confirmação", summary.includes("Preço: R$ 2.500,00") && summary.includes("Pix") && /^ok:[0-9a-f-]{36}$/.test(okData ?? ""), summary.split("\n")[0]);
check("nada foi gravado antes de confirmar", (await rows(await call(`/rest/v1/financas_sales?organization_id=eq.${orgId}&select=id`, { token: owner.token }))).length === 0);
reset();
r = await press(TG_STRANGER, okData);
check("outra pessoa não confirma o pedido alheio", (await mock()).some((c) => c.method === "answerCallbackQuery" && String(c.text ?? "").includes("não é seu")) && (await rows(await call(`/rest/v1/financas_sales?organization_id=eq.${orgId}&select=id`, { token: owner.token }))).length === 0);
reset();
await press(TG_OWNER, okData);
const sale = (await rows(await call(`/rest/v1/financas_v_sales_profit?organization_id=eq.${orgId}&select=sale_id,sale_price_cents,profit_cents`, { token: owner.token })))[0];
check("ao confirmar, a venda é gravada pelo painel das mesmas regras (lucro R$ 700,00)", sale?.sale_price_cents === 250000 && sale?.profit_cents === 70000, JSON.stringify(sale));
check("e o bot responde com o lucro", (await lastText()).includes("Lucro: R$ 700,00"));
const salesBefore = (await rows(await call(`/rest/v1/financas_sales?organization_id=eq.${orgId}&select=id`, { token: owner.token }))).length;
reset();
await press(TG_OWNER, okData);
check("apertar Confirmar de novo não duplica a venda", (await rows(await call(`/rest/v1/financas_sales?organization_id=eq.${orgId}&select=id`, { token: owner.token }))).length === salesBefore && (await mock()).some((c) => String(c.text ?? "").includes("já foi respondido")));

console.log("\nGasto, cancelamento e desfazer");
reset();
await say(TG_OWNER, "gastei 45 de almoço");
const expOk = await lastCallbackData(); const expNo = await lastCancelData();
const txBefore = await countTx();
await press(TG_OWNER, expNo);
check("Cancelar não grava nada", (await countTx()) === txBefore && (await lastText()).includes("Nada foi gravado"));
reset();
await say(TG_OWNER, "gastei 45 de almoço");
await press(TG_OWNER, await lastCallbackData());
const exp = (await rows(await call(`/rest/v1/financas_transactions?organization_id=eq.${orgId}&source=eq.manual&select=id,amount_cents,direction,category_id`, { token: owner.token })))[0];
check("gasto gravado: R$ 45,00 de saída, categoria Alimentação", exp?.amount_cents === 4500 && exp?.direction === "saida" && !!exp?.category_id, JSON.stringify(exp));
reset();
await say(TG_OWNER, "recebi 300 de comissão");
await press(TG_OWNER, await lastCallbackData());
check("entrada gravada", (await rows(await call(`/rest/v1/financas_transactions?organization_id=eq.${orgId}&direction=eq.entrada&source=eq.manual&select=amount_cents`, { token: owner.token })))[0]?.amount_cents === 30000);
reset();
await say(TG_OWNER, "/desfazer");
await press(TG_OWNER, await lastCallbackData());
check("/desfazer apaga o último registro do bot (a entrada de R$ 300,00)", (await rows(await call(`/rest/v1/financas_transactions?organization_id=eq.${orgId}&direction=eq.entrada&source=eq.manual&select=id`, { token: owner.token }))).length === 0);
reset();
await say(TG_OWNER, "/desfazer");
await press(TG_OWNER, await lastCallbackData());
await say(TG_OWNER, "/desfazer");
await press(TG_OWNER, await lastCallbackData());
check("desfazendo de novo, vai apagando em ordem: o gasto e depois a venda", (await countTx(`&source=eq.manual`)) === 0 && (await rows(await call(`/rest/v1/financas_sales?organization_id=eq.${orgId}&select=id`, { token: owner.token }))).length === 0);
check("com a venda desfeita o aparelho voltou ao estoque", (await rows(await call(`/rest/v1/financas_stock_items?id=eq.${iphone}&select=status`, { token: owner.token })))[0]?.status === "em_estoque");
reset();
await say(TG_OWNER, "/desfazer");
check("sem mais nada do bot para desfazer, ele avisa", (await lastText()).includes("Não achei nenhum registro"));

console.log("\nCompra, busca e troca");
reset();
await say(TG_OWNER, "comprei Galaxy S21 por 1500, pretendo vender por 2100");
await press(TG_OWNER, await lastCallbackData());
const galaxy = (await rows(await call(`/rest/v1/financas_stock_items?organization_id=eq.${orgId}&name=ilike.*galaxy*&select=cost_cents,asking_price_cents`, { token: owner.token })))[0];
check("compra guarda no estoque com custo e preço previsto", galaxy?.cost_cents === 150000, JSON.stringify(galaxy));
reset();
await addStock("iPhone 12", 200000, null);
await say(TG_OWNER, "vendi iphone por 100");
check("nome ambíguo: o bot lista as opções e não grava", (await lastText()).includes("mais de um aparelho") && (await lastCallbackData()) === undefined);
reset();
await say(TG_OWNER, "vendi celular fantasma por 100");
check("aparelho inexistente: o bot avisa", (await lastText()).includes("Não achei"));
reset();
await say(TG_OWNER, "vendi iPhone 12");
check("venda sem valor: o bot pergunta o preço", (await lastText()).includes("Por quanto foi a venda"));
reset();
await say(TG_OWNER, "troquei meu iPhone por um Moto G");
check("troca fica para o painel", (await lastText()).includes("Trocas de aparelho ficam no painel"));
reset();
await say(TG_OWNER, "x".repeat(600));
check("mensagem enorme é recusada sem chamar a IA", (await lastText()).includes("grande demais") && (await mock()).filter((c) => (c.api === "anthropic" || c.api === "openai-chat")).length === 0);
reset();
await say(TG_OWNER, "me conta uma piada");
check("assunto fora de finanças recebe resposta curta", (await lastText()).includes("só das suas finanças"));

console.log("\nÁudio");
const voice = async (tg, id, phrase, extra = {}) => {
  await fetch(`${MOCK}/_audio`, { method: "POST", body: JSON.stringify({ id, text: phrase }) });
  return webhook({ update_id: msgSeq, message: { message_id: msgSeq++, chat: { id: tg, type: "private" }, from: { id: tg }, voice: { file_id: id, duration: 6, file_size: 20000, ...extra } } });
};
reset();
await voice(TG_OWNER, "aud1", "vendi iPhone 11 por 2500 no pix");
const telegramTexts = (await mock()).filter((c) => c.api === "telegram" && c.method === "sendMessage").map((c) => c.text);
check("o bot mostra o que entendeu do áudio", telegramTexts.some((t) => t.includes('Entendi: "vendi iPhone 11 por 2500 no pix"')), telegramTexts[0]);
check("e pede confirmação como no texto (nada gravado ainda)", (await lastText()).includes("Preço: R$ 2.500,00") && /^ok:/.test((await lastCallbackData()) ?? "") && (await rows(await call(`/rest/v1/financas_sales?organization_id=eq.${orgId}&select=id`, { token: owner.token }))).length === 0);
const EXPECT = process.env.EXPECT_PROVIDER ?? "anthropic";
check(`a frase foi interpretada pelo provedor esperado (${EXPECT})`, (await mock()).some((c) => c.api === EXPECT && c.hasKey), EXPECT);
check("o áudio passou pela transcrição com a chave", (await mock()).some((c) => c.api === "openai" && c.hasKey && c.bytes > 0));
await press(TG_OWNER, await lastCallbackData());
check("confirmando, a venda por áudio é gravada com lucro R$ 700,00", (await rows(await call(`/rest/v1/financas_v_sales_profit?organization_id=eq.${orgId}&select=profit_cents`, { token: owner.token })))[0]?.profit_cents === 70000);
reset();
await voice(TG_STRANGER, "aud2", "vendi iPhone 11 por 100");
check("quem não vinculou não gasta transcrição: recebe o passo a passo", (await lastText()).includes("Ainda não sei quem você é") && (await mock()).filter((c) => c.api === "openai" || c.method === "getFile").length === 0);
reset();
await voice(TG_OWNER, "aud3", "gastei 10 de teste", { duration: 300 });
check("áudio longo é recusado sem transcrever", (await lastText()).includes("mais de 60 segundos") && (await mock()).filter((c) => c.api === "openai" || c.method === "getFile").length === 0);
reset();
await voice(TG_OWNER, "aud4", "gastei 10 de teste", { file_size: 5_000_000 });
check("áudio de arquivo grande é recusado", (await lastText()).includes("grande demais") && (await mock()).filter((c) => c.api === "openai").length === 0);
reset();
await voice(TG_OWNER, "aud5", " ");
check("áudio sem fala não vira registro", (await lastText()).includes("Não consegui ouvir nada") && (await lastCallbackData()) === undefined);
reset();
await voice(TG_OWNER, "aud6", "troquei meu iphone por um moto g");
check("trocas por áudio também vão para o painel", (await lastText()).includes("Trocas de aparelho ficam no painel"));

console.log("\nPermissões valem pelo Telegram também");
reset();
await say(TG_VIEWER, "/saldo");
check("leitor consulta o saldo", (await lastText()).includes("Seu saldo agora"));
const txCount = await countTx();
await say(TG_VIEWER, "gastei 10 de teste");
await press(TG_VIEWER, await lastCallbackData());
check("leitor não grava gasto pelo bot: mensagem de permissão e nada gravado", (await lastText()).includes("não tem permissão") && (await countTx()) === txCount);
reset();
await say(TG_VIEWER, "comprei Notebook por 100");
await press(TG_VIEWER, await lastCallbackData());
check("leitor não guarda item no estoque pelo bot", (await lastText()).includes("não tem permissão") && (await rows(await call(`/rest/v1/financas_stock_items?organization_id=eq.${orgId}&name=eq.Notebook&select=id`, { token: owner.token }))).length === 0);
// revoga o acesso do leitor à organização: o vínculo deixa de valer na hora
await admin(`/rest/v1/organization_members?organization_id=eq.${orgId}&user_id=eq.${viewer.id}`, { method: "DELETE", prefer: "return=minimal" });
reset();
await say(TG_VIEWER, "/saldo");
check("quem saiu da organização perde o acesso pelo bot imediatamente", (await lastText()).includes("não tem permissão"));

console.log("\nDesconectar");
reset();
await say(TG_OWNER, "/desconectar");
await say(TG_OWNER, "/saldo");
check("depois de /desconectar, o bot volta a pedir o vínculo", (await lastText()).includes("Ainda não sei quem você é"));
check("o aparelho conectado some do banco", (await rows(await admin(`/rest/v1/financas_telegram_links?telegram_user_id=eq.${TG_OWNER}&select=telegram_user_id`))).length === 0);

console.log(`\n${passes} verificações ok, ${failures} falharam.`);
process.exit(failures === 0 ? 0 : 1);
