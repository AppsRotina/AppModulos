// Teste ponta a ponta do módulo financas contra o Supabase local do módulo (API real, RLS real).
// Faz as mesmas chamadas que a interface faz, com o JWT de cada usuário.
// Uso (na raiz do projeto; as chaves nunca são impressas):
//   node supabase/tests/modules/financas-e2e.mjs
// O script lê ANON e SERVICE de `supabase status -o env` sozinho, se não vierem no ambiente.
import { spawnSync } from "node:child_process";

const API = process.env.API ?? "http://127.0.0.1:55321";
function keys() {
  if (process.env.ANON && process.env.SERVICE) return { ANON: process.env.ANON, SERVICE: process.env.SERVICE };
  const r = spawnSync("npx", ["supabase", "status", "-o", "env"], { encoding: "utf8", shell: true });
  const pick = (name) => new RegExp(`^${name}="?([^"\\r\\n]+)"?`, "m").exec(r.stdout ?? "")?.[1];
  return { ANON: pick("ANON_KEY"), SERVICE: pick("SERVICE_ROLE_KEY") };
}
const { ANON, SERVICE } = keys();
if (!ANON || !SERVICE) { console.error("Não consegui ler as chaves do Supabase local. Ele está rodando?"); process.exit(2); }

const PASSWORD = "Teste!Senha#2026";
const stamp = Date.now();
const ROLE = { owner: "00000000-0000-0000-0000-000000000001", member: "00000000-0000-0000-0000-000000000003", viewer: "00000000-0000-0000-0000-000000000004" };

let failures = 0;
let passes = 0;
const check = (name, cond, extra = "") => {
  if (cond) passes++; else failures++;
  console.log(`${cond ? "ok  " : "FALHOU"} ${name}${extra ? " | " + extra : ""}`);
};
const json = async (r) => { try { return await r.json(); } catch { return null; } };
const call = (path, { token = ANON, method = "GET", body, prefer, key = ANON } = {}) =>
  fetch(`${API}${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${token}`, "content-type": "application/json", ...(prefer ? { Prefer: prefer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const rpc = (name, body, token) => call(`/rest/v1/rpc/${name}`, { method: "POST", body, token });
const admin = (path, opts = {}) => call(path, { ...opts, key: SERVICE, token: SERVICE });
const rows = async (r) => { const j = await json(r); return Array.isArray(j) ? j : []; };

async function newUser(label) {
  const email = `financas.${label}.${stamp}@test.dev`;
  await call("/auth/v1/signup", { method: "POST", body: { email, password: PASSWORD } });
  const s = await json(await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: ANON, "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  }));
  const me = await json(await call("/auth/v1/user", { token: s.access_token }));
  return { id: me.id, token: s.access_token };
}

// ---- usuários, organizações e liberação do módulo -------------------------------
const owner = await newUser("owner");
const member = await newUser("member");
const viewer = await newUser("viewer");
const outsider = await newUser("outsider");
check("usuários criados", [owner, member, viewer, outsider].every((u) => !!u.id));

const orgId = await json(await rpc("create_organization", { _name: "Finanças E2E", _slug: `fin-${stamp}`, _type: "team" }, owner.token));
const otherOrgId = await json(await rpc("create_organization", { _name: "Outra org", _slug: `fin-out-${stamp}`, _type: "team" }, outsider.token));
check("duas organizações criadas", typeof orgId === "string" && typeof otherOrgId === "string");

for (const [u, role] of [[member, ROLE.member], [viewer, ROLE.viewer]]) {
  await admin("/rest/v1/organization_members", { method: "POST", prefer: "return=minimal", body: { organization_id: orgId, user_id: u.id, role_id: role } });
}

// Registros que o módulo precisa em product_modules e plan_modules (ver docs/INTEGRACAO.md).
await admin("/rest/v1/product_config?id=eq.true", { method: "PATCH", prefer: "return=minimal", body: { product_id: "base-projetos" } });
await admin("/rest/v1/product_modules", { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal", body: { product_id: "base-projetos", module_key: "financas" } });
await admin("/rest/v1/plan_modules", { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal", body: { plan_id: "pro", module_key: "financas" } });

console.log("\nCenário 1: módulo ainda desligado na organização");
let allowed = await json(await rpc("has_permission", { _organization_id: orgId, _permission_key: "financas.transaction.read" }, owner.token));
check("sem assinatura nem ativação, nem o proprietário tem a permissão", allowed === false, String(allowed));
let r = await call(`/rest/v1/financas_transactions?organization_id=eq.${orgId}&select=id`, { token: owner.token });
check("leitura de lançamentos volta vazia com o módulo desligado", (await rows(r)).length === 0);
r = await rpc("financas_seed_organization", { _organization_id: orgId }, owner.token);
check("preparar a organização é recusado com o módulo desligado", r.status >= 400, `status ${r.status}`);

await admin("/rest/v1/subscriptions", { method: "POST", prefer: "return=minimal", body: { organization_id: orgId, plan_id: "pro", status: "authorized" } });
r = await rpc("set_organization_module", { _organization_id: orgId, _module_key: "financas", _enabled: true }, owner.token);
check("proprietário ativa o módulo", r.status === 204 || r.status === 200, `status ${r.status}`);

console.log("\nCenário 2: permissões por papel");
const perm = async (u, key) => json(await rpc("has_permission", { _organization_id: orgId, _permission_key: key }, u.token));
check("proprietário lê lançamentos", (await perm(owner, "financas.transaction.read")) === true);
check("membro cria lançamentos", (await perm(member, "financas.transaction.create")) === true);
check("membro NÃO exclui lançamentos", (await perm(member, "financas.transaction.delete")) === false);
check("leitor lê vendas", (await perm(viewer, "financas.sale.read")) === true);
check("leitor NÃO cria lançamentos", (await perm(viewer, "financas.transaction.create")) === false);
check("pessoa de fora não tem nenhuma permissão", (await perm(outsider, "financas.transaction.read")) === false);

console.log("\nCenário 3: preparação da organização");
r = await rpc("financas_seed_organization", { _organization_id: orgId }, viewer.token);
check("leitor não prepara a organização", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_seed_organization", { _organization_id: orgId }, owner.token);
check("proprietário prepara a organização", r.status === 204 || r.status === 200, `status ${r.status}`);
await rpc("financas_seed_organization", { _organization_id: orgId }, owner.token);
const accounts = await rows(await call(`/rest/v1/financas_accounts?organization_id=eq.${orgId}&select=id,is_default,initial_balance_cents`, { token: owner.token }));
check("preparar duas vezes não duplica a conta", accounts.length === 1 && accounts[0].is_default === true, `contas: ${accounts.length}`);
const cats = await rows(await call(`/rest/v1/financas_categories?organization_id=eq.${orgId}&select=id,name,direction`, { token: owner.token }));
check("categorias padrão criadas sem duplicar", cats.length === 18, `categorias: ${cats.length}`);
const accId = accounts[0].id;
const catOut = cats.find((c) => c.name === "Alimentação").id;

console.log("\nCenário 4: lançamentos (dinheiro em centavos)");
const tx = (u, extra = {}) => ({ organization_id: orgId, created_by: u.id, account_id: accId, category_id: catOut, direction: "saida", amount_cents: 4590, occurred_on: "2026-12-11", description: "Almoço", ...extra });
r = await call("/rest/v1/financas_transactions", { method: "POST", token: owner.token, prefer: "return=representation", body: tx(owner) });
const [t1] = (await json(r)) ?? [];
check("proprietário cria lançamento", r.status === 201 && t1?.amount_cents === 4590, `status ${r.status}`);
check("valor volta como inteiro em centavos", Number.isInteger(t1?.amount_cents));
r = await call("/rest/v1/financas_transactions", { method: "POST", token: member.token, body: tx(member, { amount_cents: 10000, direction: "entrada", category_id: null }) });
check("membro cria lançamento em seu nome", r.status === 201, `status ${r.status}`);
r = await call("/rest/v1/financas_transactions", { method: "POST", token: member.token, body: tx(owner) });
check("membro não cria lançamento em nome de outra pessoa", r.status >= 400, `status ${r.status}`);
r = await call("/rest/v1/financas_transactions", { method: "POST", token: viewer.token, body: tx(viewer) });
check("leitor não cria lançamento", r.status >= 400, `status ${r.status}`);
r = await call("/rest/v1/financas_transactions", { method: "POST", token: outsider.token, body: tx(outsider) });
check("pessoa de fora não cria lançamento na organização", r.status >= 400, `status ${r.status}`);
r = await call("/rest/v1/financas_transactions", { method: "POST", token: owner.token, body: tx(owner, { amount_cents: 0 }) });
check("valor zero é recusado", r.status >= 400, `status ${r.status}`);
r = await call("/rest/v1/financas_transactions", { method: "POST", token: owner.token, body: tx(owner, { amount_cents: -5 }) });
check("valor negativo é recusado", r.status >= 400, `status ${r.status}`);
r = await call("/rest/v1/financas_transactions", { method: "POST", token: owner.token, body: tx(owner, { amount_cents: 100000000001 }) });
check("valor acima do teto é recusado", r.status >= 400, `status ${r.status}`);
r = await call("/rest/v1/financas_transactions", { method: "POST", token: owner.token, body: tx(owner, { source: "venda" }) });
check("lançamento manual não se passa por venda", r.status >= 400, `status ${r.status}`);

const otherAcc = await rows(await admin("/rest/v1/financas_accounts", { method: "POST", prefer: "return=representation", body: { organization_id: otherOrgId, created_by: outsider.id, name: "Conta alheia" } }));
r = await call("/rest/v1/financas_transactions", { method: "POST", token: owner.token, body: tx(owner, { account_id: otherAcc[0]?.id }) });
check("não liga lançamento a conta de outra organização", r.status >= 400, `status ${r.status}`);

r = await call(`/rest/v1/financas_transactions?id=eq.${t1.id}`, { method: "PATCH", token: member.token, prefer: "return=representation", body: { organization_id: otherOrgId } });
check("membro não muda a organização de um lançamento", r.status >= 400 || (await rows(r)).length === 0, `status ${r.status}`);
r = await call(`/rest/v1/financas_transactions?id=eq.${t1.id}`, { method: "PATCH", token: viewer.token, prefer: "return=representation", body: { description: "x" } });
check("leitor não edita lançamento", r.status >= 400 || (await rows(r)).length === 0, `status ${r.status}`);
r = await call(`/rest/v1/financas_transactions?id=eq.${t1.id}`, { method: "DELETE", token: member.token, prefer: "return=representation" });
check("membro não exclui lançamento", r.status >= 400 || (await rows(r)).length === 0, `status ${r.status}`);
const seenByViewer = await rows(await call(`/rest/v1/financas_transactions?organization_id=eq.${orgId}&select=id`, { token: viewer.token }));
check("leitor vê os lançamentos", seenByViewer.length === 2, `vê ${seenByViewer.length}`);
const seenByOutsider = await rows(await call(`/rest/v1/financas_transactions?organization_id=eq.${orgId}&select=id`, { token: outsider.token }));
check("pessoa de fora não vê lançamentos da organização", seenByOutsider.length === 0);

console.log("\nCenário 5: estoque e venda");
r = await rpc("financas_add_stock", { _organization_id: orgId, _name: "iPhone 11 128GB", _cost_cents: 180000, _asking_cents: 250000, _acquired_on: "2026-12-01", _pay: true }, member.token);
const itemId = await json(r);
check("membro guarda item no estoque pagando a compra", r.status === 200 && typeof itemId === "string", `status ${r.status}`);
r = await rpc("financas_add_stock", { _organization_id: orgId, _name: "Intruso", _cost_cents: 1 }, viewer.token);
check("leitor não guarda item no estoque", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_add_stock", { _organization_id: orgId, _name: "Intruso", _cost_cents: 1 }, outsider.token);
check("pessoa de fora não guarda item no estoque", r.status >= 400, `status ${r.status}`);
r = await call("/rest/v1/financas_stock_items", { method: "POST", token: owner.token, body: { organization_id: orgId, created_by: owner.id, name: "Direto", acquired_on: "2026-12-01", status: "vendido" } });
check("estoque não aceita inserção direta (só pela RPC)", r.status >= 400, `status ${r.status}`);
const buyTx = await rows(await call(`/rest/v1/financas_transactions?stock_item_id=eq.${itemId}&select=direction,amount_cents,source`, { token: owner.token }));
check("compra gerou saída de R$ 1.800,00", buyTx.length === 1 && buyTx[0].direction === "saida" && buyTx[0].amount_cents === 180000 && buyTx[0].source === "estoque");

r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: itemId, _price_cents: 250000, _sold_on: "2026-12-05", _customer: "Maria", _payment_method: "pix" }, viewer.token);
check("leitor não registra venda", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: itemId, _price_cents: -1 }, member.token);
check("venda com valor negativo é recusada", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: itemId, _price_cents: 250000, _sold_on: "2026-12-05", _customer: "Maria", _payment_method: "pix" }, member.token);
const saleId = await json(r);
check("membro registra a venda", r.status === 200 && typeof saleId === "string", `status ${r.status}`);
r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: itemId, _price_cents: 250000 }, member.token);
check("o mesmo item não vende duas vezes", r.status >= 400, `status ${r.status}`);

const profit = await rows(await call(`/rest/v1/financas_v_sales_profit?sale_id=eq.${saleId}&select=sale_price_cents,cost_snapshot_cents,profit_cents`, { token: viewer.token }));
check("lucro da venda: R$ 700,00 (centavos exatos)", profit[0]?.profit_cents === 70000 && profit[0]?.cost_snapshot_cents === 180000, JSON.stringify(profit[0]));
const item = (await rows(await call(`/rest/v1/financas_stock_items?id=eq.${itemId}&select=status,sold_on`, { token: owner.token })))[0];
check("item saiu do estoque", item?.status === "vendido" && item?.sold_on === "2026-12-05");
const saleTx = (await rows(await call(`/rest/v1/financas_transactions?sale_id=eq.${saleId}&select=id,direction,amount_cents`, { token: owner.token })))[0];
check("venda gerou entrada de R$ 2.500,00", saleTx?.direction === "entrada" && saleTx?.amount_cents === 250000);

r = await call(`/rest/v1/financas_transactions?id=eq.${saleTx.id}`, { method: "PATCH", token: owner.token, prefer: "return=representation", body: { amount_cents: 1 } });
check("lançamento de venda não se edita direto", r.status >= 400 || (await rows(r)).length === 0, `status ${r.status}`);
r = await call(`/rest/v1/financas_transactions?id=eq.${saleTx.id}`, { method: "DELETE", token: owner.token, prefer: "return=representation" });
check("lançamento de venda não se exclui direto", r.status >= 400 || (await rows(r)).length === 0, `status ${r.status}`);
r = await call("/rest/v1/financas_sales", { method: "POST", token: owner.token, body: { organization_id: orgId, created_by: owner.id, sold_on: "2026-12-01", total_cents: 1, account_id: accId } });
check("venda não aceita inserção direta", r.status >= 400, `status ${r.status}`);
r = await call(`/rest/v1/financas_stock_items?id=eq.${itemId}`, { method: "PATCH", token: owner.token, prefer: "return=representation", body: { cost_cents: 1 } });
check("item vendido não muda de custo", r.status >= 400 || (await rows(r)).length === 0, `status ${r.status}`);

console.log("\nCenário 6: saldo por conta");
// saldo = 0 inicial - 4590 (almoço) + 10000 (membro) - 180000 (compra) + 250000 (venda) = 75410
const bal = (await rows(await call(`/rest/v1/financas_v_account_balances?account_id=eq.${accId}&select=balance_cents`, { token: owner.token })))[0];
check("saldo em centavos exatos (R$ 754,10)", bal?.balance_cents === 75410, `saldo ${bal?.balance_cents}`);
const month = (await rows(await call(`/rest/v1/financas_v_monthly_summary?organization_id=eq.${orgId}&select=month,income_cents,expense_cents`, { token: owner.token })))[0];
check("resumo mensal soma entradas e saídas", month?.income_cents === 260000 && month?.expense_cents === 184590, JSON.stringify(month));

console.log("\nCenário 7: desfazer venda");
r = await rpc("financas_undo_sale", { _organization_id: orgId, _sale_id: saleId }, member.token);
check("membro não desfaz venda (sem permissão de excluir)", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_undo_sale", { _organization_id: orgId, _sale_id: saleId }, owner.token);
check("proprietário desfaz a venda", r.status === 204 || r.status === 200, `status ${r.status}`);
const back = (await rows(await call(`/rest/v1/financas_stock_items?id=eq.${itemId}&select=status,sold_on,sale_id`, { token: owner.token })))[0];
check("item voltou ao estoque", back?.status === "em_estoque" && back?.sold_on === null && back?.sale_id === null);
const gone = await rows(await call(`/rest/v1/financas_transactions?sale_id=eq.${saleId}&select=id`, { token: owner.token }));
check("entrada da venda foi apagada", gone.length === 0);
const bal2 = (await rows(await call(`/rest/v1/financas_v_account_balances?account_id=eq.${accId}&select=balance_cents`, { token: owner.token })))[0];
check("saldo voltou (R$ -1.745,90)", bal2?.balance_cents === -174590, `saldo ${bal2?.balance_cents}`);

console.log("\nCenário 9: taxas da maquininha");
// (o módulo precisa estar ligado aqui; o cenário 8 o desliga no fim)
r = await rpc("set_organization_module", { _organization_id: orgId, _module_key: "financas", _enabled: true }, owner.token);
check("módulo religado para os próximos cenários", r.status === 204 || r.status === 200, `status ${r.status}`);
const rule = (u, extra = {}) => ({ organization_id: orgId, created_by: u.id, method: "credito", installments: 1, rate_bp: 350, ...extra });
r = await call("/rest/v1/financas_fee_rules", { method: "POST", token: viewer.token, body: rule(viewer) });
check("leitor não cadastra taxa", r.status >= 400, `status ${r.status}`);
r = await call("/rest/v1/financas_fee_rules", { method: "POST", token: member.token, body: rule(member) });
check("membro cadastra taxa de crédito à vista (3,5%)", r.status === 201, `status ${r.status}`);
r = await call("/rest/v1/financas_fee_rules", { method: "POST", token: member.token, body: rule(member) });
check("taxa repetida para a mesma forma e parcelas é recusada", r.status === 409, `status ${r.status}`);
r = await call("/rest/v1/financas_fee_rules", { method: "POST", token: member.token, body: rule(member, { method: "debito", installments: 2, rate_bp: 150 }) });
check("débito parcelado não existe", r.status >= 400, `status ${r.status}`);
r = await call("/rest/v1/financas_fee_rules", { method: "POST", token: member.token, body: rule(member, { rate_bp: 10001, installments: 2 }) });
check("taxa acima de 100% é recusada", r.status >= 400, `status ${r.status}`);
r = await call("/rest/v1/financas_fee_rules", { method: "POST", token: member.token, body: rule(member, { method: "debito", installments: 1, rate_bp: 150 }) });
check("membro cadastra taxa de débito (1,5%)", r.status === 201, `status ${r.status}`);
const feeSeen = await rows(await call(`/rest/v1/financas_fee_rules?organization_id=eq.${orgId}&select=id`, { token: viewer.token }));
const feeOut = await rows(await call(`/rest/v1/financas_fee_rules?organization_id=eq.${orgId}&select=id`, { token: outsider.token }));
check("leitor vê as taxas e pessoa de fora não", feeSeen.length === 2 && feeOut.length === 0, `${feeSeen.length}/${feeOut.length}`);
r = await call(`/rest/v1/financas_fee_rules?id=eq.${(await rows(await call(`/rest/v1/financas_fee_rules?organization_id=eq.${orgId}&method=eq.debito&select=id`, { token: owner.token })))[0].id}`, { method: "DELETE", token: member.token, prefer: "return=representation" });
check("membro não exclui taxa", r.status >= 400 || (await rows(r)).length === 0, `status ${r.status}`);

const mkItem = async (name, cost, asking) => json(await rpc("financas_add_stock", { _organization_id: orgId, _name: name, _cost_cents: cost, _asking_cents: asking, _acquired_on: "2026-12-02", _pay: false }, owner.token));
const itemA = await mkItem("Item com crédito", 100000, 200000);
r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: itemA, _price_cents: 200000, _sold_on: "2026-12-06", _payment_method: "credito", _installments: 1 }, member.token);
const saleA = await json(r);
check("venda no crédito à vista registrada", r.status === 200 && typeof saleA === "string", `status ${r.status}`);
const feeTx = (await rows(await call(`/rest/v1/financas_transactions?sale_id=eq.${saleA}&direction=eq.saida&select=amount_cents,source`, { token: owner.token })))[0];
check("taxa de 3,5% de R$ 2.000,00 = R$ 70,00 lançada como saída", feeTx?.amount_cents === 7000 && feeTx?.source === "venda", JSON.stringify(feeTx));
const profA = (await rows(await call(`/rest/v1/financas_v_sales_profit?sale_id=eq.${saleA}&select=profit_cents,fee_cents`, { token: owner.token })))[0];
check("lucro já desconta a taxa (R$ 930,00)", profA?.profit_cents === 93000 && profA?.fee_cents === 7000, JSON.stringify(profA));

const itemB = await mkItem("Item no débito", 10000, null);
r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: itemB, _price_cents: 33367, _sold_on: "2026-12-06", _payment_method: "debito" }, member.token);
const saleB = await json(r);
const feeB = (await rows(await call(`/rest/v1/financas_sales?id=eq.${saleB}&select=fee_cents`, { token: owner.token })))[0];
check("arredondamento de centavos: 1,5% de R$ 333,67 = R$ 5,01", feeB?.fee_cents === 501, JSON.stringify(feeB));

const itemC = await mkItem("Item sem taxa cadastrada", 5000, null);
r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: itemC, _price_cents: 9000, _payment_method: "credito", _installments: 5 }, member.token);
const saleC = await json(r);
const feeC = (await rows(await call(`/rest/v1/financas_sales?id=eq.${saleC}&select=fee_cents`, { token: owner.token })))[0];
check("sem taxa cadastrada para 5 parcelas, a taxa é zero", feeC?.fee_cents === 0);
r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: await mkItem("x", 1, null), _price_cents: 100, _payment_method: "credito", _installments: 99 }, member.token);
check("parcelas fora do limite são recusadas", r.status >= 400, `status ${r.status}`);

r = await rpc("financas_undo_sale", { _organization_id: orgId, _sale_id: saleA }, owner.token);
const feeLeft = await rows(await call(`/rest/v1/financas_transactions?sale_id=eq.${saleA}&select=id`, { token: owner.token }));
check("desfazer a venda apaga também a taxa", (r.status === 204 || r.status === 200) && feeLeft.length === 0, `status ${r.status}`);

console.log("\nCenário 10: trocas de aparelho");
const out1 = await mkItem("Galaxy S21", 150000, 210000);
const tradeArgs = (extra = {}) => ({ _organization_id: orgId, _out_item_id: out1, _in_name: "Moto G", _in_value_cents: 80000, _out_value_cents: 100000, _customer: "João", _traded_on: "2026-12-07", ...extra });
r = await rpc("financas_register_trade", tradeArgs(), viewer.token);
check("leitor não registra troca", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_trade", tradeArgs(), outsider.token);
check("pessoa de fora não registra troca", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_trade", tradeArgs({ _in_value_cents: -1 }), member.token);
check("troca com valor negativo é recusada", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_trade", tradeArgs(), member.token);
const trade1 = await json(r);
check("membro registra a troca", r.status === 200 && typeof trade1 === "string", `status ${r.status}`);
const tr = (await rows(await call(`/rest/v1/financas_v_trades?trade_id=eq.${trade1}&select=cash_diff_cents,profit_cents,out_cost_cents,in_status`, { token: viewer.token })))[0];
check("diferença calculada no banco: o cliente paga R$ 200,00", tr?.cash_diff_cents === 20000, JSON.stringify(tr));
check("resultado da troca: R$ 1.000,00 pelo item que custou R$ 1.500,00 = prejuízo de R$ 500,00", tr?.profit_cents === -50000 && tr?.in_status === "em_estoque", JSON.stringify(tr));
const outAfter = (await rows(await call(`/rest/v1/financas_stock_items?id=eq.${out1}&select=status`, { token: owner.token })))[0];
check("item que saiu ficou como trocado", outAfter?.status === "trocado");
const inItem = (await rows(await call(`/rest/v1/financas_stock_items?name=eq.Moto%20G&organization_id=eq.${orgId}&select=id,cost_cents,acquired_via,status`, { token: owner.token })))[0];
check("item recebido entrou no estoque com custo R$ 800,00 e origem troca", inItem?.cost_cents === 80000 && inItem?.acquired_via === "troca" && inItem?.status === "em_estoque", JSON.stringify(inItem));
const tradeTx = (await rows(await call(`/rest/v1/financas_transactions?trade_id=eq.${trade1}&select=id,direction,amount_cents,source`, { token: owner.token })))[0];
check("diferença entrou na conta (+ R$ 200,00)", tradeTx?.direction === "entrada" && tradeTx?.amount_cents === 20000 && tradeTx?.source === "troca", JSON.stringify(tradeTx));
r = await call(`/rest/v1/financas_transactions?id=eq.${tradeTx.id}`, { method: "DELETE", token: owner.token, prefer: "return=representation" });
check("lançamento de troca não se exclui direto", r.status >= 400 || (await rows(r)).length === 0, `status ${r.status}`);
r = await call("/rest/v1/financas_trades", { method: "POST", token: owner.token, body: { organization_id: orgId, created_by: owner.id, traded_on: "2026-12-01", item_out_id: out1, item_in_id: inItem.id, out_value_cents: 1, in_value_cents: 1, cash_diff_cents: 0, account_id: accId } });
check("troca não aceita inserção direta", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_trade", tradeArgs(), owner.token);
check("o mesmo item não troca duas vezes", r.status >= 400, `status ${r.status}`);
const outsiderTrades = await rows(await call(`/rest/v1/financas_v_trades?organization_id=eq.${orgId}&select=trade_id`, { token: outsider.token }));
check("pessoa de fora não vê trocas", outsiderTrades.length === 0);

r = await rpc("financas_undo_trade", { _organization_id: orgId, _trade_id: trade1 }, member.token);
check("membro não desfaz troca", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_undo_trade", { _organization_id: orgId, _trade_id: trade1 }, owner.token);
check("proprietário desfaz a troca", r.status === 204 || r.status === 200, `status ${r.status}`);
const outBack = (await rows(await call(`/rest/v1/financas_stock_items?id=eq.${out1}&select=status,trade_id`, { token: owner.token })))[0];
const inGone = await rows(await call(`/rest/v1/financas_stock_items?name=eq.Moto%20G&organization_id=eq.${orgId}&select=id`, { token: owner.token }));
const txGone = await rows(await call(`/rest/v1/financas_transactions?trade_id=eq.${trade1}&select=id`, { token: owner.token }));
check("desfazer: item volta ao estoque, recebido some e a diferença sai da conta", outBack?.status === "em_estoque" && outBack?.trade_id === null && inGone.length === 0 && txGone.length === 0);

r = await rpc("financas_register_trade", tradeArgs({ _in_name: "iPhone XR", _in_value_cents: 70000, _out_value_cents: 50000 }), owner.token);
const trade2 = await json(r);
const tx2 = (await rows(await call(`/rest/v1/financas_transactions?trade_id=eq.${trade2}&select=direction,amount_cents`, { token: owner.token })))[0];
check("quando nós pagamos a diferença, ela sai da conta (- R$ 200,00)", tx2?.direction === "saida" && tx2?.amount_cents === 20000, JSON.stringify(tx2));
const xr = (await rows(await call(`/rest/v1/financas_stock_items?name=eq.iPhone%20XR&organization_id=eq.${orgId}&select=id`, { token: owner.token })))[0];
await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: xr.id, _price_cents: 90000 }, owner.token);
r = await rpc("financas_undo_trade", { _organization_id: orgId, _trade_id: trade2 }, owner.token);
check("não desfaz a troca se o item recebido já foi vendido", r.status >= 400, `status ${r.status}`);

console.log("\nCenário 11: módulo desligado de novo");
r = await rpc("set_organization_module", { _organization_id: orgId, _module_key: "financas", _enabled: false }, owner.token);
check("proprietário desativa o módulo", r.status === 204 || r.status === 200, `status ${r.status}`);
check("lançamentos somem para o proprietário", (await rows(await call(`/rest/v1/financas_transactions?organization_id=eq.${orgId}&select=id`, { token: owner.token }))).length === 0);
r = await call("/rest/v1/financas_transactions", { method: "POST", token: owner.token, body: tx(owner) });
check("e ele não grava mais", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_add_stock", { _organization_id: orgId, _name: "Tarde demais", _cost_cents: 1 }, owner.token);
check("nem pelas RPCs", r.status >= 400, `status ${r.status}`);

console.log(`\n${passes} verificações ok, ${failures} falharam.`);
process.exit(failures === 0 ? 0 : 1);
