// Simuladores locais do Telegram e da API da Anthropic, só para testar o bot SEM chaves reais.
// Telegram: registra cada chamada em memória; consulta em GET /_calls e limpa em POST /_reset.
// Anthropic: devolve uma "interpretação" por palavras-chave (sem IA de verdade).
// Uso: node supabase/tests/scripts/bot-mocks.mjs   (porta 55390)
import http from "node:http";

const calls = [];
const audios = new Map(); // id do arquivo -> frase "falada"
const PORT = Number(process.env.MOCK_PORT ?? 55390);

function interpret(text) {
  const t = text.toLowerCase();
  const num = (re) => { const m = re.exec(t); return m ? Number(m[1].replace(",", ".")) : undefined; };
  if (/^vendi /.test(t)) {
    const item = /vendi (.+?)(?: por|$)/.exec(t)?.[1];
    const pay = /(pix|dinheiro|débito|debito|crédito|credito)/.exec(t)?.[1]?.replace("é", "e");
    return { intent: "venda", item, valor: num(/por (\d+(?:[.,]\d+)?)/), forma_pagamento: pay, parcelas: num(/(\d+)x/) };
  }
  if (/^comprei /.test(t)) return { intent: "compra_estoque", item: /comprei (.+?) por/.exec(t)?.[1], custo: num(/por (\d+(?:[.,]\d+)?)/), preco_previsto: num(/vender por (\d+(?:[.,]\d+)?)/) };
  if (/^gastei /.test(t)) return { intent: "despesa", valor: num(/gastei (\d+(?:[.,]\d+)?)/), descricao: /de (.+)$/.exec(t)?.[1], categoria: /almo|comida/.test(t) ? "Alimentação" : undefined };
  if (/^recebi /.test(t)) return { intent: "receita", valor: num(/recebi (\d+(?:[.,]\d+)?)/), descricao: /de (.+)$/.exec(t)?.[1] };
  if (/troquei|troca/.test(t)) return { intent: "troca" };
  if (/saldo/.test(t)) return { intent: "saldo" };
  if (/desfaz/.test(t)) return { intent: "desfazer" };
  return { intent: "outro", resposta: "Eu cuido só das suas finanças." };
}

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const json = (o, s = 200) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (req.method === "GET" && req.url === "/_calls") return json(calls);
    if (req.method === "POST" && req.url === "/_reset") { calls.length = 0; return json({ ok: true }); }
    if (req.method === "POST" && req.url === "/_audio") { const a = JSON.parse(body); audios.set(a.id, a.text); return json({ ok: true }); }
    // download do arquivo de áudio: devolve a frase como se fossem os bytes do áudio
    const f = /^\/file\/bot[^/]+\/voice\/([\w-]+)\.oga$/.exec(req.url);
    if (req.method === "GET" && f) { calls.push({ api: "telegram", method: "downloadFile", id: f[1] }); res.writeHead(200, { "content-type": "audio/ogg" }); return res.end(Buffer.from(audios.get(f[1]) ?? "", "utf8")); }
    // transcrição: lê o arquivo enviado (aqui, a própria frase) e devolve como texto
    if (req.method === "POST" && req.url.startsWith("/v1/audio/transcriptions")) {
      const part = /name="file"[^\r\n]*\r\n(?:[^\r\n]+\r\n)*\r\n([\s\S]*?)\r\n--/.exec(body);
      calls.push({ api: "openai", hasKey: Boolean(req.headers.authorization), bytes: part?.[1]?.length ?? 0 });
      return json({ text: part?.[1] ?? "" });
    }
    // OpenAI (chat com ferramenta): mesma interpretação por palavras-chave
    if (req.method === "POST" && req.url.startsWith("/v1/chat/completions")) {
      const b = JSON.parse(body || "{}");
      const text = b.messages?.find((m) => m.role === "user")?.content ?? "";
      calls.push({ api: "openai-chat", text, hasKey: Boolean(req.headers.authorization), model: b.model });
      return json({ choices: [{ message: { tool_calls: [{ type: "function", function: { name: "interpretar", arguments: JSON.stringify(interpret(String(text))) } }] } }] });
    }
    if (req.url.startsWith("/v1/messages")) {
      const b = JSON.parse(body || "{}");
      const text = b.messages?.[0]?.content ?? "";
      calls.push({ api: "anthropic", text, hasKey: Boolean(req.headers["x-api-key"]) });
      return json({ content: [{ type: "tool_use", name: "interpretar", input: interpret(String(text)) }] });
    }
    const m = /^\/bot[^/]+\/(\w+)$/.exec(req.url);
    if (m) {
      const payload = JSON.parse(body || "{}");
      calls.push({ api: "telegram", method: m[1], ...payload });
      if (m[1] === "getFile") return json({ ok: true, result: { file_path: `voice/${payload.file_id}.oga` } });
      return json({ ok: true, result: {} });
    }
    json({ ok: false }, 404);
  });
});
server.listen(PORT, "0.0.0.0", () => console.log(`simuladores em http://127.0.0.1:${PORT}`));
