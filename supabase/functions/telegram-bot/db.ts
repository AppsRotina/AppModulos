// Acesso ao banco com a chave de serviço (que só existe aqui, dentro da Edge Function).
// Permissão NUNCA é decidida aqui: todas as ações passam por financas_bot_call no banco.
const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const headers = (extra: Record<string, string> = {}) => ({ apikey: KEY, Authorization: `Bearer ${KEY}`, "content-type": "application/json", ...extra });

export interface BotResult<T = unknown> { ok: boolean; code?: string; message?: string; data?: T }

export async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<BotResult<T>> {
  const res = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args) });
  if (!res.ok) {
    console.error(`rpc ${fn} falhou: ${res.status}`);
    return { ok: false, code: "error" };
  }
  return (await res.json()) as BotResult<T>;
}

export const botCall = <T = unknown>(telegramUserId: number, op: string, args: Record<string, unknown> = {}) =>
  rpc<T>("financas_bot_call", { _telegram_user_id: telegramUserId, _op: op, _args: args });

export interface Link { telegram_user_id: number; user_id: string; organization_id: string; chat_id: number }

export async function getLink(telegramUserId: number): Promise<Link | null> {
  const res = await fetch(`${URL_}/rest/v1/financas_telegram_links?telegram_user_id=eq.${telegramUserId}&select=*`, { headers: headers() });
  if (!res.ok) return null;
  return ((await res.json()) as Link[])[0] ?? null;
}

export async function deleteLink(telegramUserId: number): Promise<void> {
  await fetch(`${URL_}/rest/v1/financas_telegram_links?telegram_user_id=eq.${telegramUserId}`, { method: "DELETE", headers: headers() });
}

export async function categories(orgId: string): Promise<{ name: string; direction: string }[]> {
  const res = await fetch(`${URL_}/rest/v1/financas_categories?organization_id=eq.${orgId}&select=name,direction&order=name`, { headers: headers() });
  return res.ok ? await res.json() : [];
}

export interface Pending { id: string; telegram_user_id: number; organization_id: string; payload: { op: string; args: Record<string, unknown>; summary: string; undo_of?: string }; status: string; result: Record<string, unknown> | null; created_at: string }

export async function createPending(row: { telegram_user_id: number; organization_id: string; payload: Pending["payload"]; source_text: string | null }): Promise<Pending | null> {
  const res = await fetch(`${URL_}/rest/v1/financas_bot_pending`, { method: "POST", headers: headers({ Prefer: "return=representation" }), body: JSON.stringify(row) });
  return res.ok ? ((await res.json()) as Pending[])[0] ?? null : null;
}

export async function getPending(id: string): Promise<Pending | null> {
  const res = await fetch(`${URL_}/rest/v1/financas_bot_pending?id=eq.${encodeURIComponent(id)}&select=*`, { headers: headers() });
  return res.ok ? ((await res.json()) as Pending[])[0] ?? null : null;
}

/** Troca o status só se ainda estiver pendente (evita confirmar duas vezes o mesmo botão). */
export async function claimPending(id: string, status: "confirmada" | "cancelada"): Promise<Pending | null> {
  const res = await fetch(`${URL_}/rest/v1/financas_bot_pending?id=eq.${encodeURIComponent(id)}&status=eq.pendente`, {
    method: "PATCH", headers: headers({ Prefer: "return=representation" }), body: JSON.stringify({ status }),
  });
  return res.ok ? ((await res.json()) as Pending[])[0] ?? null : null;
}

export async function setPendingResult(id: string, result: Record<string, unknown>): Promise<void> {
  await fetch(`${URL_}/rest/v1/financas_bot_pending?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: headers(), body: JSON.stringify({ result }) });
}

export async function markUndone(id: string): Promise<void> {
  await fetch(`${URL_}/rest/v1/financas_bot_pending?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: headers(), body: JSON.stringify({ undone_at: new Date().toISOString() }) });
}

export async function lastUndoable(telegramUserId: number): Promise<Pending | null> {
  const res = await fetch(
    `${URL_}/rest/v1/financas_bot_pending?telegram_user_id=eq.${telegramUserId}&status=eq.confirmada&undone_at=is.null&payload->>op=in.(venda,lancamento)&order=created_at.desc&limit=1&select=*`,
    { headers: headers() },
  );
  return res.ok ? ((await res.json()) as Pending[])[0] ?? null : null;
}

export async function logEvent(telegramUserId: number | null, kind: string, detail: string): Promise<void> {
  await fetch(`${URL_}/rest/v1/financas_bot_log`, { method: "POST", headers: headers(), body: JSON.stringify({ telegram_user_id: telegramUserId, kind, detail: detail.slice(0, 480) }) });
}

/** Quantos eventos daquele tipo a pessoa teve na última hora (para limitar o uso de áudio). */
export async function countRecent(telegramUserId: number, kind: string, minutes = 60): Promise<number> {
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  const res = await fetch(`${URL_}/rest/v1/financas_bot_log?telegram_user_id=eq.${telegramUserId}&kind=eq.${kind}&created_at=gte.${encodeURIComponent(since)}&select=id`, { headers: headers() });
  return res.ok ? ((await res.json()) as unknown[]).length : 0;
}
