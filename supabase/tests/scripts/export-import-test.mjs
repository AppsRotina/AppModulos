// Prova que exportar uma loja e importar em outra mantém os números (saldo, lucro, parcelas).
// Usa duas organizações NOVAS criadas aqui. Chaves lidas do `supabase status`, nunca impressas.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const API = "http://127.0.0.1:55321";
const r0 = spawnSync("npx", ["supabase", "status", "-o", "env"], { encoding: "utf8", shell: true });
const pick = (n) => new RegExp(`^${n}="?([^"\\r\\n]+)"?`, "m").exec(r0.stdout ?? "")?.[1];
const ANON = pick("ANON_KEY"), SERVICE = pick("SERVICE_ROLE_KEY");
const env = { ...process.env, SUPABASE_URL: API, SUPABASE_SERVICE_ROLE_KEY: SERVICE };
const stamp = Date.now();
let fails = 0, passes = 0;
const check = (n, c, x = "") => { c ? passes++ : fails++; console.log(`${c ? "ok  " : "FALHOU"} ${n}${x ? " | " + x : ""}`); };
const call = (path, { token = ANON, method = "GET", body, prefer, key = ANON } = {}) => fetch(`${API}${path}`, { method, headers: { apikey: key, Authorization: `Bearer ${token}`, "content-type": "application/json", ...(prefer ? { Prefer: prefer } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const rpc = (n, b, t) => call(`/rest/v1/rpc/${n}`, { method: "POST", body: b, token: t });
const admin = (p, o = {}) => call(p, { ...o, key: SERVICE, token: SERVICE });
const rows = async (r) => { const j = await r.json().catch(() => null); return Array.isArray(j) ? j : []; };

async function user(label) {
  const email = `exp.${label}.${stamp}@test.dev`;
  await call("/auth/v1/signup", { method: "POST", body: { email, password: "Teste!Senha#2026" } });
  const s = await (await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify({ email, password: "Teste!Senha#2026" }) })).json();
  const me = await (await call("/auth/v1/user", { token: s.access_token })).json();
  return { id: me.id, token: s.access_token };
}
async function store(u, name) {
  const org = await (await rpc("create_organization", { _name: name, _slug: `${name.toLowerCase().replace(/\W/g, "")}-${stamp}`, _type: "team" }, u.token)).json();
  await rpc("set_organization_module", { _organization_id: org, _module_key: "financas", _enabled: true }, u.token);
  await rpc("financas_seed_organization", { _organization_id: org }, u.token);
  return org;
}

const owner = await user("a");
const other = await user("b");
const A = await store(owner, "Origem"), B = await store(other, "Destino");

// movimentos variados na origem: compra, venda no cartão com taxa, venda parcelada, troca com 2 aparelhos
await call("/rest/v1/financas_fee_rules", { method: "POST", token: owner.token, prefer: "return=minimal", body: { organization_id: A, created_by: owner.id, method: "credito", installments: 1, rate_bp: 350 } });
const stock = async (n, c, a) => (await (await rpc("financas_add_stock", { _organization_id: A, _name: n, _cost_cents: c, _asking_cents: a, _acquired_on: "2026-12-01", _pay: true }, owner.token)).json());
const i1 = await stock("Aparelho 1", 100000, 200000), i2 = await stock("Aparelho 2", 50000, 90000), i3 = await stock("Aparelho 3", 30000, 60000), i4 = await stock("Aparelho 4", 20000, 40000);
await rpc("financas_register_sale", { _organization_id: A, _stock_item_id: i1, _price_cents: 200000, _sold_on: "2026-12-05", _payment_method: "credito", _installments: 1 }, owner.token);
const sale2 = await (await rpc("financas_register_sale", { _organization_id: A, _stock_item_id: i2, _price_cents: 90000, _sold_on: "2026-12-06", _entry_cents: 10000, _term_installments: 2, _first_due_on: "2026-12-20" }, owner.token)).json();
const inst = await rows(await call(`/rest/v1/financas_v_installments?sale_id=eq.${sale2}&number=eq.1&select=installment_id`, { token: owner.token }));
await rpc("financas_receive_installment", { _organization_id: A, _installment_id: inst[0].installment_id, _paid_on: "2026-12-20" }, owner.token);
await rpc("financas_register_trade", { _organization_id: A, _out_item_ids: [i3, i4], _in_items: [{ name: "Recebido A", ref_value_cents: 3000 }, { name: "Recebido B", ref_value_cents: 1000 }], _cash_cents: 10000, _traded_on: "2026-12-08" }, owner.token);
await call("/rest/v1/financas_transactions", { method: "POST", token: owner.token, prefer: "return=minimal", body: { organization_id: A, created_by: owner.id, account_id: (await rows(await call(`/rest/v1/financas_accounts?organization_id=eq.${A}&select=id`, { token: owner.token })))[0].id, direction: "saida", amount_cents: 4590, occurred_on: "2026-12-09", description: "Almoço", source: "manual" } });

const snapshot = async (org, token) => ({
  saldo: (await rows(await call(`/rest/v1/financas_v_account_balances?organization_id=eq.${org}&select=balance_cents`, { token }))).reduce((s, r) => s + r.balance_cents, 0),
  vendas: (await rows(await call(`/rest/v1/financas_v_sales_profit?organization_id=eq.${org}&select=profit_cents,open_cents`, { token }))).map((r) => [r.profit_cents, r.open_cents]).sort().join("|"),
  parcelas: (await rows(await call(`/rest/v1/financas_v_installments?organization_id=eq.${org}&select=amount_cents,paid_on`, { token }))).map((r) => `${r.amount_cents}:${r.paid_on ? 1 : 0}`).sort().join("|"),
  estoque: (await rows(await call(`/rest/v1/financas_stock_items?organization_id=eq.${org}&select=name,status,cost_cents`, { token }))).map((r) => `${r.name}:${r.status}:${r.cost_cents}`).sort().join("|"),
  trocas: (await rows(await call(`/rest/v1/financas_v_trades?organization_id=eq.${org}&select=out_names,in_names,basis_cents,cash_cents`, { token }))).map((r) => `${r.out_names}>${r.in_names}:${r.basis_cents}:${r.cash_cents}`).join("|"),
  lancamentos: (await rows(await call(`/rest/v1/financas_transactions?organization_id=eq.${org}&select=direction,amount_cents,occurred_on`, { token }))).map((r) => `${r.direction}${r.amount_cents}${r.occurred_on}`).sort().join("|"),
});
const before = await snapshot(A, owner.token);

const dir = mkdtempSync(join(tmpdir(), "fin-"));
const file = join(dir, "export.json");
let r = spawnSync("node", ["scripts/export-financas.mjs", A, file], { env, encoding: "utf8" });
check("exporta a loja de origem", r.status === 0, (r.stdout + r.stderr).split("\n")[0]);
r = spawnSync("node", ["scripts/import-financas.mjs", file, "--org", B, "--user", other.id], { env, encoding: "utf8" });
check("recusa importar sem a organização de destino estar vazia", r.status === 1 && /já tem contas/.test(r.stderr));
r = spawnSync("node", ["scripts/import-financas.mjs", file, "--org", B, "--user", other.id, "--force"], { env, encoding: "utf8" });
check("importa com --force na loja de destino", r.status === 0, (r.stdout + r.stderr).replace(/\s+/g, " ").slice(0, 400));
const after = await snapshot(B, other.token);
// a loja de destino já tinha a conta principal vazia; os números do que veio têm de bater
for (const k of Object.keys(before)) check(`${k} igual depois de importar`, JSON.stringify(before[k]) === JSON.stringify(after[k]), k === "saldo" ? `${before[k]} x ${after[k]}` : "");
const ids = await rows(await call(`/rest/v1/financas_accounts?organization_id=in.(${A},${B})&select=id`, { token: owner.token }));
check("ids novos: nada repetido entre as duas lojas", new Set(ids.map((x) => x.id)).size === ids.length);
check("autor dos registros é a pessoa informada", (await rows(await admin(`/rest/v1/financas_transactions?organization_id=eq.${B}&select=created_by`))).every((x) => x.created_by === other.id));
check("só uma conta principal na loja de destino", (await rows(await admin(`/rest/v1/financas_accounts?organization_id=eq.${B}&is_default=eq.true&select=id`))).length === 1);
rmSync(dir, { recursive: true, force: true });
console.log(`\n${passes} verificações ok, ${fails} falharam.`);
process.exit(fails === 0 ? 0 : 1);
