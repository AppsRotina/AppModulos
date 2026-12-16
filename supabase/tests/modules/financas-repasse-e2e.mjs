// Repasse automático de 25% de cada venda recebida na hora para a casa, e desfazer a venda.
// Uso: node supabase/tests/modules/financas-repasse-e2e.mjs  (depois do seed e do financas-casa-e2e)
import { spawnSync } from "node:child_process";
const API = "http://127.0.0.1:55321";
const r0 = spawnSync("npx", ["supabase", "status", "-o", "env"], { encoding: "utf8", shell: true });
const pick = (n) => new RegExp(`^${n}="?([^"\\r\\n]+)"?`, "m").exec(r0.stdout ?? "")?.[1];
const ANON = pick("ANON_KEY");
let failures = 0, passes = 0;
const check = (name, cond, extra = "") => { if (cond) passes++; else failures++; console.log(`${cond ? "ok  " : "FALHOU"} ${name}${extra ? " | " + extra : ""}`); };
const json = async (r) => { try { return await r.json(); } catch { return null; } };
const call = (path, { token, method = "GET", body } = {}) => fetch(`${API}${path}`, { method, headers: { apikey: ANON, Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const rpc = (n, b, t) => call(`/rest/v1/rpc/${n}`, { method: "POST", body: b, token: t });
const rows = async (r) => { const j = await json(r); return Array.isArray(j) ? j : []; };

const s = await json(await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify({ email: "dono@financas.test", password: "Teste!Senha#2026" }) }));
const token = s?.access_token;
const spaces = await rows(await call("/rest/v1/financas_spaces?select=organization_id,kind", { token }));
const store = spaces.find((x) => x.kind === "loja")?.organization_id;
const home = spaces.find((x) => x.kind === "casa")?.organization_id;
check("loja e casa existem", !!store && !!home);
const storeAcc = (await rows(await call(`/rest/v1/financas_accounts?organization_id=eq.${store}&select=id`, { token })))[0].id;
const balance = async (org) => (await rows(await call(`/rest/v1/financas_v_account_balances?organization_id=eq.${org}&select=balance_cents`, { token }))).reduce((t, b) => t + b.balance_cents, 0);

const item = await json(await rpc("financas_add_stock", { _organization_id: store, _name: "Repasse teste " + Date.now(), _cost_cents: 10000, _acquired_on: "2026-12-14", _pay: false }, token));
const sBefore = await balance(store), hBefore = await balance(home);
const sale = await json(await rpc("financas_register_sale", { _organization_id: store, _stock_item_id: item, _price_cents: 20000, _sold_on: "2026-12-14", _account_id: storeAcc, _payment_method: "pix" }, token));
check("venda registrada", typeof sale === "string", JSON.stringify(sale));
check("casa recebe 25% do lucro (lucro R$ 100,00, repasse R$ 25,00)", (await balance(home)) === hBefore + 2500, String((await balance(home)) - hBefore));
check("loja recebe R$ 200,00 e repassa R$ 25,00", (await balance(store)) === sBefore + 17500);
const u = await rpc("financas_undo_sale", { _organization_id: store, _sale_id: sale }, token);
check("desfazer a venda funciona", u.status < 300, `status ${u.status}`);
check("desfazer devolve o repasse da casa", (await balance(home)) === hBefore);
check("e a loja volta ao saldo anterior", (await balance(store)) === sBefore);

const set10 = await rpc("financas_set_home_share", { _organization_id: store, _share_bp: 1000 }, token);
check("percentual muda para 10%", set10.status < 300);
const item2 = await json(await rpc("financas_add_stock", { _organization_id: store, _name: "Repasse 10 " + Date.now(), _cost_cents: 10000, _acquired_on: "2026-12-14", _pay: false }, token));
const h2 = await balance(home);
await rpc("financas_register_sale", { _organization_id: store, _stock_item_id: item2, _price_cents: 20000, _sold_on: "2026-12-14", _account_id: storeAcc, _payment_method: "pix" }, token);
check("com 10%, a casa recebe R$ 10,00 (10% do lucro)", (await balance(home)) === h2 + 1000);
await rpc("financas_set_home_share", { _organization_id: store, _share_bp: 2500 }, token);
const pct = await rows(await call(`/rest/v1/financas_spaces?organization_id=eq.${store}&select=home_share_bp`, { token }));
check("percentual volta para 25%", pct[0]?.home_share_bp === 2500);
console.log(`\n${passes} verificações ok, ${failures} falharam.`);
process.exit(failures === 0 ? 0 : 1);
