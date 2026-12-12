// Dados de teste do módulo financas no Supabase LOCAL do módulo (organização de teste própria).
// Cria 3 usuários (proprietário, membro, leitor), uma organização com o módulo ligado e movimentos de exemplo.
// Também grava apps/web/.env.local (ignorado pelo git) com a URL e a chave pública. Nada de chave é impresso.
// Uso: node supabase/tests/scripts/seed-dev.mjs
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const API = "http://127.0.0.1:55321";
const r0 = spawnSync("npx", ["supabase", "status", "-o", "env"], { encoding: "utf8", shell: true });
const pick = (n) => new RegExp(`^${n}="?([^"\\r\\n]+)"?`, "m").exec(r0.stdout ?? "")?.[1];
const ANON = pick("ANON_KEY"), SERVICE = pick("SERVICE_ROLE_KEY");
if (!ANON || !SERVICE) { console.error("Supabase local do módulo não está rodando."); process.exit(2); }

const PASSWORD = "Teste!Senha#2026"; // senha de TESTE, só no banco local
const call = (path, { token = ANON, method = "GET", body, prefer, key = ANON } = {}) =>
  fetch(`${API}${path}`, { method, headers: { apikey: key, Authorization: `Bearer ${token}`, "content-type": "application/json", ...(prefer ? { Prefer: prefer } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const admin = (p, o = {}) => call(p, { ...o, key: SERVICE, token: SERVICE });
const rpc = (n, b, t) => call(`/rest/v1/rpc/${n}`, { method: "POST", body: b, token: t });
const j = async (r) => { try { return await r.json(); } catch { return null; } };

async function user(email) {
  await call("/auth/v1/signup", { method: "POST", body: { email, password: PASSWORD } });
  const s = await j(await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) }));
  const me = await j(await call("/auth/v1/user", { token: s.access_token }));
  return { id: me.id, token: s.access_token, email };
}
const owner = await user("dono@financas.test");
const member = await user("membro@financas.test");
const viewer = await user("leitor@financas.test");

const existing = await j(await call("/rest/v1/organizations?name=eq.Loja%20de%20Teste&select=id&limit=1", { token: owner.token }));
let org = existing?.[0]?.id;
if (!org) {
  org = await j(await rpc("create_organization", { _name: "Loja de Teste", _slug: `loja-teste-${Date.now()}`, _type: "team" }, owner.token));
  for (const [u, role] of [[member, "00000000-0000-0000-0000-000000000003"], [viewer, "00000000-0000-0000-0000-000000000004"]])
    await admin("/rest/v1/organization_members", { method: "POST", prefer: "return=minimal", body: { organization_id: org, user_id: u.id, role_id: role } });
  await admin("/rest/v1/product_config?id=eq.true", { method: "PATCH", prefer: "return=minimal", body: { product_id: "base-projetos" } });
  await admin("/rest/v1/product_modules", { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal", body: { product_id: "base-projetos", module_key: "financas" } });
  await admin("/rest/v1/plan_modules", { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal", body: { plan_id: "pro", module_key: "financas" } });
  await admin("/rest/v1/subscriptions", { method: "POST", prefer: "return=minimal", body: { organization_id: org, plan_id: "pro", status: "authorized" } });
  await rpc("set_organization_module", { _organization_id: org, _module_key: "financas", _enabled: true }, owner.token);
  await rpc("financas_seed_organization", { _organization_id: org }, owner.token);
  const acc = (await j(await call(`/rest/v1/financas_accounts?organization_id=eq.${org}&select=id`, { token: owner.token })))[0].id;
  const cats = await j(await call(`/rest/v1/financas_categories?organization_id=eq.${org}&select=id,name`, { token: owner.token }));
  const cat = (n) => cats.find((c) => c.name === n)?.id ?? null;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const ym = today.slice(0, 7);
  const tx = (d, amount, direction, c, description) => ({ organization_id: org, created_by: owner.id, account_id: acc, category_id: cat(c), direction, amount_cents: amount, occurred_on: `${ym}-${d}`, description, source: "manual" });
  await call("/rest/v1/financas_transactions", { method: "POST", token: owner.token, prefer: "return=minimal", body: [
    tx("02", 350000, "entrada", "Outras receitas", "Saldo de abertura"), tx("03", 120000, "saida", "Aluguel", "Aluguel da loja"),
    tx("04", 4590, "saida", "Alimentação", "Almoço"), tx("05", 19990, "saida", "Internet e telefone", "Internet"),
  ] });
  const item = await j(await rpc("financas_add_stock", { _organization_id: org, _name: "iPhone 11 128GB preto", _cost_cents: 180000, _asking_cents: 250000, _acquired_on: `${ym}-01`, _pay: true }, owner.token));
  await rpc("financas_add_stock", { _organization_id: org, _name: "Galaxy S21 128GB", _cost_cents: 150000, _asking_cents: 210000, _acquired_on: `${ym}-02`, _pay: true }, owner.token);
  await rpc("financas_register_sale", { _organization_id: org, _stock_item_id: item, _price_cents: 250000, _customer: "Maria", _payment_method: "pix" }, owner.token);
}
// taxas de exemplo (idempotente)
await admin("/rest/v1/financas_fee_rules", { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal", body: [
  { organization_id: org, created_by: owner.id, method: "debito", installments: 1, rate_bp: 150 },
  { organization_id: org, created_by: owner.id, method: "credito", installments: 1, rate_bp: 350 },
  { organization_id: org, created_by: owner.id, method: "credito", installments: 6, rate_bp: 650 },
] });
writeFileSync("apps/web/.env.local", `VITE_SUPABASE_URL=${API}\nVITE_SUPABASE_ANON_KEY=${ANON}\nVITE_PRODUCT_ID=base-projetos\n`);
console.log("Pronto. Usuários de teste: dono@financas.test, membro@financas.test, leitor@financas.test (senha de teste no próprio script).");
