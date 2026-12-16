// Teste do espaço da casa e da transferência loja -> casa, contra o Supabase local do módulo.
// Uso: node supabase/tests/modules/financas-casa-e2e.mjs   (rodar depois do seed-dev)
import { spawnSync } from "node:child_process";
const API = "http://127.0.0.1:55321";
const r0 = spawnSync("npx", ["supabase", "status", "-o", "env"], { encoding: "utf8", shell: true });
const pick = (n) => new RegExp(`^${n}="?([^"\\r\\n]+)"?`, "m").exec(r0.stdout ?? "")?.[1];
const ANON = pick("ANON_KEY");
if (!ANON) { console.error("Supabase local não está rodando."); process.exit(2); }
const PASSWORD = "Teste!Senha#2026";
let failures = 0, passes = 0;
const check = (name, cond, extra = "") => { if (cond) passes++; else failures++; console.log(`${cond ? "ok  " : "FALHOU"} ${name}${extra ? " | " + extra : ""}`); };
const json = async (r) => { try { return await r.json(); } catch { return null; } };
const call = (path, { token = ANON, method = "GET", body, prefer } = {}) => fetch(`${API}${path}`, {
  method, headers: { apikey: ANON, Authorization: `Bearer ${token}`, "content-type": "application/json", ...(prefer ? { Prefer: prefer } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body) });
const rpc = (n, b, t) => call(`/rest/v1/rpc/${n}`, { method: "POST", body: b, token: t });
const rows = async (r) => { const j = await json(r); return Array.isArray(j) ? j : []; };

const s = await json(await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify({ email: "dono@financas.test", password: PASSWORD }) }));
const token = s?.access_token;
check("dono entra", !!token);
const spaces = await rows(await call("/rest/v1/financas_spaces?select=organization_id,kind", { token }));
const store = spaces.find((x) => x.kind === "loja")?.organization_id;
check("loja encontrada", !!store);
const before = await rows(await call(`/rest/v1/financas_spaces?kind=eq.casa&select=organization_id`, { token }));
const home = before[0]?.organization_id ?? (await json(await rpc("financas_create_home_space", { _name: "Casa" }, token)));
check("espaço da casa existe (criado agora ou já tinha)", typeof home === "string" || !!home, JSON.stringify(home));
const casaRows = await rows(await call(`/rest/v1/financas_spaces?kind=eq.casa&select=organization_id`, { token }));
check("só um espaço da casa para a pessoa", casaRows.length === 1, String(casaRows.length));
const again = await rpc("financas_create_home_space", { _name: "Outra" }, token);
check("não cria um segundo espaço da casa", again.status >= 400);

const storeAcc = (await rows(await call(`/rest/v1/financas_accounts?organization_id=eq.${store}&select=id`, { token })))[0].id;
const homeAcc = (await rows(await call(`/rest/v1/financas_accounts?organization_id=eq.${casaRows[0].organization_id}&select=id`, { token })))[0].id;
const balance = async (org) => (await rows(await call(`/rest/v1/financas_v_account_balances?organization_id=eq.${org}&select=balance_cents`, { token }))).reduce((t, b) => t + b.balance_cents, 0);
const NOTE = "Teste " + Date.now();
const storeBefore = await balance(store), homeBefore = await balance(casaRows[0].organization_id);
const t = await rpc("financas_transfer_to_home", { _store_id: store, _home_id: casaRows[0].organization_id, _amount_cents: 50000, _on: "2026-12-14", _store_account: storeAcc, _home_account: homeAcc, _note: NOTE }, token);
check("transferência registrada", t.status < 300, `status ${t.status}`);
check("loja perde R$ 500,00", (await balance(store)) === storeBefore - 50000);
check("casa ganha R$ 500,00", (await balance(casaRows[0].organization_id)) === homeBefore + 50000);
const saida = await rows(await call(`/rest/v1/financas_transactions?organization_id=eq.${store}&description=eq.${encodeURIComponent(NOTE)}&select=direction,category_id`, { token }));
check("na loja vira saída (não é gasto de operação, é retirada)", saida.length === 1 && saida[0].direction === "saida");
const bad = await rpc("financas_transfer_to_home", { _store_id: store, _home_id: store, _amount_cents: 1, _on: "2026-12-14", _store_account: storeAcc, _home_account: storeAcc }, token);
check("não transfere para a mesma loja", bad.status >= 400);
const zero = await rpc("financas_transfer_to_home", { _store_id: store, _home_id: casaRows[0].organization_id, _amount_cents: 0, _on: "2026-12-14", _store_account: storeAcc, _home_account: homeAcc }, token);
check("não transfere zero", zero.status >= 400);
console.log(`\n${passes} verificações ok, ${failures} falharam.`);
process.exit(failures === 0 ? 0 : 1);
