// Chamadas à API do Telegram. A base é configurável (TELEGRAM_API_BASE) para testar com um simulador local.
const BASE = Deno.env.get("TELEGRAM_API_BASE") ?? "https://api.telegram.org";
const TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";

async function call(method: string, body: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${BASE}/bot${TOKEN}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) console.error(`telegram ${method} falhou: ${res.status}`);
}

export type Button = { text: string; data: string };

export function send(chatId: number, text: string, buttons?: Button[]): Promise<void> {
  return call("sendMessage", {
    chat_id: chatId,
    text: text.slice(0, 3500),
    ...(buttons ? { reply_markup: { inline_keyboard: [buttons.map((b) => ({ text: b.text, callback_data: b.data }))] } } : {}),
  });
}

export function editText(chatId: number, messageId: number, text: string): Promise<void> {
  return call("editMessageText", { chat_id: chatId, message_id: messageId, text: text.slice(0, 3500) });
}

export function answerCallback(id: string, text?: string): Promise<void> {
  return call("answerCallbackQuery", { callback_query_id: id, ...(text ? { text } : {}) });
}

/** Baixa o arquivo (áudio) do Telegram. Devolve null se não achar ou passar do limite de tamanho. */
export async function downloadFile(fileId: string, maxBytes: number): Promise<Uint8Array | null> {
  const info = await fetch(`${BASE}/bot${TOKEN}/getFile`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ file_id: fileId }) });
  if (!info.ok) return null;
  const meta = await info.json();
  const path: unknown = meta?.result?.file_path;
  if (typeof path !== "string" || path.includes("..")) return null;
  const res = await fetch(`${BASE}/file/bot${TOKEN}/${path}`);
  if (!res.ok) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.length > 0 && bytes.length <= maxBytes ? bytes : null;
}
