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

console.log("\nCenário 10: trocas com custo herdado e vários aparelhos");
const outA = await mkItem("Galaxy S21", 150000, 210000);
const outB = await mkItem("Cooler", 30000, null);
const inJson = [{ name: "Notebook Acer", ref_value_cents: 200000 }, { name: "SSD 200", ref_value_cents: 50000, identifier: "SSD-1" }];
const tradeArgs = (extra = {}) => ({ _organization_id: orgId, _out_item_ids: [outA, outB], _in_items: inJson, _cash_cents: 20000, _customer: "João", _traded_on: "2026-12-07", ...extra });
r = await rpc("financas_register_trade", tradeArgs(), viewer.token);
check("leitor não registra troca", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_trade", tradeArgs(), outsider.token);
check("pessoa de fora não registra troca", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_trade", tradeArgs({ _out_item_ids: [] }), member.token);
check("troca sem aparelho que sai é recusada", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_trade", tradeArgs({ _out_item_ids: [outA, outA] }), member.token);
check("aparelho repetido na troca é recusado", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_trade", tradeArgs({ _in_items: [{ name: "X", ref_value_cents: -5 }] }), member.token);
check("valor negativo no aparelho recebido é recusado", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_trade", tradeArgs({ _in_items: [] }), member.token);
check("troca sem aparelho recebido é recusada", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_trade", tradeArgs(), member.token);
const trade1 = await json(r);
check("membro registra a troca (2 saem, 2 entram)", r.status === 200 && typeof trade1 === "string", `status ${r.status}`);
const tr = (await rows(await call(`/rest/v1/financas_v_trades?trade_id=eq.${trade1}&select=*`, { token: viewer.token })))[0];
check("custo herdado: R$ 1.800,00 dos que saíram menos R$ 200,00 do cliente = R$ 1.600,00", tr?.out_cost_cents === 180000 && tr?.basis_cents === 160000 && tr?.cash_cents === 20000 && tr?.realized_cents === 0, JSON.stringify(tr));
check("nomes e contagem da troca", tr?.out_names === "Cooler + Galaxy S21" && tr?.in_names === "Notebook Acer + SSD 200" && tr?.in_in_stock === 2, JSON.stringify(tr));
const ins = await rows(await call(`/rest/v1/financas_stock_items?trade_id=eq.${trade1}&acquired_via=eq.troca&select=name,cost_cents,status&order=name`, { token: owner.token }));
check("custo rateado pelo valor de referência (R$ 1.280,00 e R$ 320,00, soma fecha)", ins.length === 2 && ins[0].cost_cents === 128000 && ins[1].cost_cents === 32000, JSON.stringify(ins));
const outs = await rows(await call(`/rest/v1/financas_stock_items?id=in.(${outA},${outB})&select=status`, { token: owner.token }));
check("os dois aparelhos que saíram ficaram como trocados", outs.length === 2 && outs.every((o) => o.status === "trocado"));
const tradeTx = await rows(await call(`/rest/v1/financas_transactions?trade_id=eq.${trade1}&select=id,direction,amount_cents,source`, { token: owner.token }));
check("dinheiro do cliente entrou na conta (+ R$ 200,00)", tradeTx.length === 1 && tradeTx[0].direction === "entrada" && tradeTx[0].amount_cents === 20000 && tradeTx[0].source === "troca", JSON.stringify(tradeTx));
const res = (await rows(await call(`/rest/v1/financas_v_item_results?name=eq.Notebook%20Acer&organization_id=eq.${orgId}&select=origin_names,cost_cents,acquired_via`, { token: viewer.token })))[0];
check("resultado por aparelho mostra a origem da troca", res?.origin_names === "Cooler + Galaxy S21" && res?.acquired_via === "troca", JSON.stringify(res));
r = await call(`/rest/v1/financas_transactions?id=eq.${tradeTx[0].id}`, { method: "DELETE", token: owner.token, prefer: "return=representation" });
check("lançamento de troca não se exclui direto", r.status >= 400 || (await rows(r)).length === 0, `status ${r.status}`);
r = await call("/rest/v1/financas_trades", { method: "POST", token: owner.token, body: { organization_id: orgId, created_by: owner.id, traded_on: "2026-12-01", account_id: accId, cash_cents: 0, basis_cents: 0 } });
check("troca não aceita inserção direta", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_trade", tradeArgs({ _out_item_ids: [outA] }), owner.token);
check("o mesmo aparelho não troca duas vezes", r.status >= 400, `status ${r.status}`);
check("pessoa de fora não vê trocas nem seus itens", (await rows(await call(`/rest/v1/financas_v_trades?organization_id=eq.${orgId}&select=trade_id`, { token: outsider.token }))).length === 0
  && (await rows(await call(`/rest/v1/financas_trade_items?organization_id=eq.${orgId}&select=id`, { token: outsider.token }))).length === 0);

r = await rpc("financas_undo_trade", { _organization_id: orgId, _trade_id: trade1 }, member.token);
check("membro não desfaz troca", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_undo_trade", { _organization_id: orgId, _trade_id: trade1 }, owner.token);
check("proprietário desfaz a troca", r.status === 204 || r.status === 200, `status ${r.status}`);
const outsBack = await rows(await call(`/rest/v1/financas_stock_items?id=in.(${outA},${outB})&select=status,trade_id`, { token: owner.token }));
const insGone = await rows(await call(`/rest/v1/financas_stock_items?acquired_via=eq.troca&organization_id=eq.${orgId}&select=id`, { token: owner.token }));
const txGone = await rows(await call(`/rest/v1/financas_transactions?trade_id=eq.${trade1}&select=id`, { token: owner.token }));
check("desfazer: os dois voltam ao estoque, os recebidos somem e o dinheiro sai da conta", outsBack.length === 2 && outsBack.every((o) => o.status === "em_estoque" && o.trade_id === null) && insGone.length === 0 && txGone.length === 0);

// nós pagamos a diferença; depois vendemos o recebido: o lucro vem de toda a cadeia
r = await rpc("financas_register_trade", { _organization_id: orgId, _out_item_ids: [outA], _in_items: [{ name: "iPhone XR" }], _cash_cents: -20000, _traded_on: "2026-12-08" }, owner.token);
const trade2 = await json(r);
const tr2 = (await rows(await call(`/rest/v1/financas_v_trades?trade_id=eq.${trade2}&select=basis_cents,cash_cents`, { token: owner.token })))[0];
const tx2 = (await rows(await call(`/rest/v1/financas_transactions?trade_id=eq.${trade2}&select=direction,amount_cents`, { token: owner.token })))[0];
check("quando nós pagamos R$ 200,00, o custo sobe para R$ 1.700,00 e a diferença sai da conta", tr2?.basis_cents === 170000 && tx2?.direction === "saida" && tx2?.amount_cents === 20000, JSON.stringify([tr2, tx2]));
const xr = (await rows(await call(`/rest/v1/financas_stock_items?name=eq.iPhone%20XR&organization_id=eq.${orgId}&select=id,cost_cents`, { token: owner.token })))[0];
check("aparelho com peso zero recebe o custo todo", xr?.cost_cents === 170000);
r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: xr.id, _price_cents: 250000, _sold_on: "2026-12-09" }, owner.token);
const saleXr = await json(r);
const pXr = (await rows(await call(`/rest/v1/financas_v_sales_profit?sale_id=eq.${saleXr}&select=profit_cents`, { token: owner.token })))[0];
check("lucro na venda final: R$ 2.500,00 menos o custo herdado de R$ 1.700,00 = R$ 800,00", pXr?.profit_cents === 80000, JSON.stringify(pXr));
r = await rpc("financas_undo_trade", { _organization_id: orgId, _trade_id: trade2 }, owner.token);
check("não desfaz a troca se o aparelho recebido já foi vendido", r.status >= 400, `status ${r.status}`);

// cliente paga mais do que os aparelhos custaram: o excedente é ganho da troca
const cheap = await mkItem("Capinha", 10000, null);
r = await rpc("financas_register_trade", { _organization_id: orgId, _out_item_ids: [cheap], _in_items: [{ name: "Brinde" }], _cash_cents: 25000 }, owner.token);
const trade3 = await json(r);
const tr3 = (await rows(await call(`/rest/v1/financas_v_trades?trade_id=eq.${trade3}&select=basis_cents,realized_cents`, { token: owner.token })))[0];
check("dinheiro maior que o custo: custo herdado zero e ganho de R$ 150,00", tr3?.basis_cents === 0 && tr3?.realized_cents === 15000, JSON.stringify(tr3));

// dinheiro da troca parcelado
const parc = await mkItem("Item para troca parcelada", 50000, null);
r = await rpc("financas_register_trade", { _organization_id: orgId, _out_item_ids: [parc], _in_items: [{ name: "Recebido parcelado" }], _cash_cents: 30000, _entry_cents: 10000, _term_installments: 2, _first_due_on: "2027-01-10", _traded_on: "2026-12-08" }, owner.token);
const trade4 = await json(r);
const inst4 = await rows(await call(`/rest/v1/financas_v_installments?trade_id=eq.${trade4}&select=number,amount_cents,due_on&order=number`, { token: owner.token }));
check("troca com dinheiro parcelado: entrada na hora e 2 parcelas de R$ 100,00", inst4.length === 2 && inst4[0].amount_cents === 10000 && inst4[1].due_on === "2027-02-10", JSON.stringify(inst4));
r = await rpc("financas_register_trade", { _organization_id: orgId, _out_item_ids: [await mkItem("Outro", 1, null)], _in_items: [{ name: "Y" }], _cash_cents: -100, _term_installments: 2 }, owner.token);
check("não parcela dinheiro que nós pagamos", r.status >= 400, `status ${r.status}`);

console.log("\nCenário 12: venda parcelada e relatórios");
const base = await mkItem("Item parcelado", 40000, null);
const sellArgs = (item, extra = {}) => ({ _organization_id: orgId, _stock_item_id: item, _price_cents: 100000, _sold_on: "2026-12-10", _customer: "Ana", _entry_cents: 10000, _term_installments: 3, _first_due_on: "2026-12-20", ...extra });
r = await rpc("financas_register_sale", sellArgs(base, { _entry_cents: 100000 }), member.token);
check("entrada igual ao preço com parcelas é recusada", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_sale", sellArgs(base, { _term_installments: 99 }), member.token);
check("mais de 24 parcelas é recusado", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_register_sale", sellArgs(base), member.token);
const saleP = await json(r);
check("membro registra venda parcelada (entrada R$ 100,00 + 3 parcelas)", r.status === 200 && typeof saleP === "string", `status ${r.status}`);
const entryTx = await rows(await call(`/rest/v1/financas_transactions?sale_id=eq.${saleP}&select=direction,amount_cents`, { token: owner.token }));
check("só a entrada entrou na conta agora (R$ 100,00)", entryTx.length === 1 && entryTx[0].direction === "entrada" && entryTx[0].amount_cents === 10000, JSON.stringify(entryTx));
const insts = await rows(await call(`/rest/v1/financas_v_installments?sale_id=eq.${saleP}&select=installment_id,number,amount_cents,due_on,paid_on,total_count,title&order=number`, { token: viewer.token }));
check("3 parcelas de R$ 300,00 vencendo todo dia 20", insts.length === 3 && insts.every((i) => i.amount_cents === 30000 && i.total_count === 3) && insts.map((i) => i.due_on).join() === "2026-12-20,2027-01-20,2027-02-20", JSON.stringify(insts.map((i) => [i.amount_cents, i.due_on])));
const openProfit = (await rows(await call(`/rest/v1/financas_v_sales_profit?sale_id=eq.${saleP}&select=open_cents,profit_cents`, { token: owner.token })))[0];
check("a receber: R$ 900,00; lucro pela venda inteira: R$ 600,00", openProfit?.open_cents === 90000 && openProfit?.profit_cents === 60000, JSON.stringify(openProfit));

const inst1 = insts[0].installment_id;
r = await rpc("financas_receive_installment", { _organization_id: orgId, _installment_id: inst1, _paid_on: "2026-12-20" }, viewer.token);
check("leitor não recebe parcela", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_receive_installment", { _organization_id: orgId, _installment_id: inst1, _paid_on: "2026-12-20" }, outsider.token);
check("pessoa de fora não recebe parcela", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_receive_installment", { _organization_id: orgId, _installment_id: inst1, _paid_on: "2026-12-20" }, member.token);
check("membro recebe a 1ª parcela", r.status === 200, `status ${r.status}`);
r = await rpc("financas_receive_installment", { _organization_id: orgId, _installment_id: inst1 }, member.token);
check("a mesma parcela não se recebe duas vezes", r.status >= 400, `status ${r.status}`);
const parcelaTx = await rows(await call(`/rest/v1/financas_transactions?sale_id=eq.${saleP}&source=eq.parcela&select=amount_cents,occurred_on,direction`, { token: owner.token }));
check("recebimento virou entrada de R$ 300,00 no dia 20", parcelaTx.length === 1 && parcelaTx[0].amount_cents === 30000 && parcelaTx[0].occurred_on === "2026-12-20" && parcelaTx[0].direction === "entrada");
check("a receber caiu para R$ 600,00", (await rows(await call(`/rest/v1/financas_v_sales_profit?sale_id=eq.${saleP}&select=open_cents`, { token: owner.token })))[0]?.open_cents === 60000);
r = await rpc("financas_undo_sale", { _organization_id: orgId, _sale_id: saleP }, owner.token);
check("não desfaz venda com parcela já recebida", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_unreceive_installment", { _organization_id: orgId, _installment_id: inst1 }, member.token);
check("membro não desfaz recebimento", r.status >= 400, `status ${r.status}`);
r = await rpc("financas_unreceive_installment", { _organization_id: orgId, _installment_id: inst1 }, owner.token);
check("proprietário desfaz o recebimento", r.status === 204 || r.status === 200, `status ${r.status}`);
check("recebimento desfeito apaga a entrada", (await rows(await call(`/rest/v1/financas_transactions?sale_id=eq.${saleP}&source=eq.parcela&select=id`, { token: owner.token }))).length === 0);
r = await rpc("financas_undo_sale", { _organization_id: orgId, _sale_id: saleP }, owner.token);
check("agora a venda parcelada pode ser desfeita", r.status === 204 || r.status === 200, `status ${r.status}`);
check("desfazer apaga as parcelas", (await rows(await call(`/rest/v1/financas_v_installments?sale_id=eq.${saleP}&select=installment_id`, { token: owner.token }))).length === 0);

const odd = await mkItem("Item centavos", 1000, null);
r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: odd, _price_cents: 100001, _sold_on: "2026-12-10", _entry_cents: 0, _term_installments: 3 }, owner.token);
const saleOdd = await json(r);
const oddInst = await rows(await call(`/rest/v1/financas_v_installments?sale_id=eq.${saleOdd}&select=amount_cents&order=number`, { token: owner.token }));
check("R$ 1.000,01 em 3 parcelas: 333,34 + 333,34 + 333,33 (soma fecha)", oddInst.map((i) => i.amount_cents).join() === "33334,33334,33333", oddInst.map((i) => i.amount_cents).join());
check("a data do primeiro vencimento é um mês depois da venda quando não informada", (await rows(await call(`/rest/v1/financas_v_installments?sale_id=eq.${saleOdd}&number=eq.1&select=due_on`, { token: owner.token })))[0]?.due_on === "2027-01-10");

const once = await mkItem("Fiado em 1 data", 20000, null);
r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: once, _price_cents: 50000, _sold_on: "2026-12-11", _entry_cents: 0, _term_installments: 1, _first_due_on: "2026-12-30" }, member.token);
const saleOnce = await json(r);
const onceInst = await rows(await call(`/rest/v1/financas_v_installments?sale_id=eq.${saleOnce}&select=amount_cents,due_on,total_count`, { token: owner.token }));
check("venda a prazo em 1 parcela (fiado): R$ 500,00 vencendo no dia 30, nada entra na hora", onceInst.length === 1 && onceInst[0].amount_cents === 50000 && onceInst[0].due_on === "2026-12-30" && (await rows(await call(`/rest/v1/financas_transactions?sale_id=eq.${saleOnce}&select=id`, { token: owner.token }))).length === 0, JSON.stringify(onceInst));

const daily = (await rows(await call(`/rest/v1/financas_v_daily_sales?organization_id=eq.${orgId}&day=eq.2026-12-06&select=items_count,gross_cents,fee_cents,profit_cents`, { token: viewer.token })))[0];
check("vendas por dia: 1 aparelho, R$ 333,67, taxa R$ 5,01, lucro R$ 228,66", daily?.items_count === 1 && daily?.gross_cents === 33367 && daily?.fee_cents === 501 && daily?.profit_cents === 22866, JSON.stringify(daily));
check("pessoa de fora não vê vendas por dia", (await rows(await call(`/rest/v1/financas_v_daily_sales?organization_id=eq.${orgId}&select=day`, { token: outsider.token }))).length === 0);
const resB = (await rows(await call(`/rest/v1/financas_v_item_results?id=eq.${itemB}&select=item_id`, { token: owner.token })));
const resB2 = (await rows(await call(`/rest/v1/financas_v_item_results?item_id=eq.${itemB}&select=status,cost_cents,sale_price_cents,fee_cents,profit_cents`, { token: owner.token })))[0];
check("resultado por aparelho vendido: custo, preço, taxa e lucro", resB2?.status === "vendido" && resB2?.cost_cents === 10000 && resB2?.sale_price_cents === 33367 && resB2?.fee_cents === 501 && resB2?.profit_cents === 22866, JSON.stringify(resB2) + resB.length);

console.log("\nCenário 10b: produtos, quantidade e resumo por produto");
const many = (body, token = owner.token) => rpc("financas_add_stock_many", { _organization_id: orgId, _acquired_on: "2026-12-03", ...body }, token);
const prodRows = async (token = owner.token) => rows(await call(`/rest/v1/financas_v_product_summary?organization_id=eq.${orgId}&select=*`, { token }));
const prodByName = async (n) => (await prodRows()).find((p) => p.name.toLowerCase() === n.toLowerCase());
r = await many({ _name: "Controle PlayStation", _quantity: 5, _cost_cents: 15000, _asking_cents: 22000, _pay: true });
check("5 controles entram de uma vez", r.status === 200 && (await json(r)) === 5, `status ${r.status}`);
let ctl = await prodByName("Controle PlayStation");
check("resumo do produto: 5 em estoque, R$ 750,00 parados, nada vendido", ctl?.units_total === 5 && ctl?.in_stock === 5 && ctl?.stock_cost_cents === 75000 && ctl?.sold_count === 0, JSON.stringify(ctl));
const ctlTx = await rows(await call(`/rest/v1/financas_transactions?description=eq.${encodeURIComponent("Compra: Controle PlayStation")}&select=amount_cents,direction`, { token: owner.token }));
check("cada controle gerou a sua saída de R$ 150,00 (total R$ 750,00)", ctlTx.length === 5 && ctlTx.every((t) => t.amount_cents === 15000 && t.direction === "saida"), String(ctlTx.length));
r = await many({ _name: "  controle playstation ", _quantity: 2, _cost_cents: 16000, _pay: false });
const allCtl = (await prodRows()).filter((p) => p.name.toLowerCase().includes("controle playstation"));
check("nome igual (maiúsculas e espaços diferentes) soma no mesmo produto", r.status === 200 && allCtl.length === 1 && allCtl[0].in_stock === 7, JSON.stringify(allCtl.map((p) => p.in_stock)));
check("custo médio fica possível: R$ 750,00 + R$ 320,00 = R$ 1.070,00 em estoque", allCtl[0].stock_cost_cents === 107000, String(allCtl[0].stock_cost_cents));
check("quantidade 0 é recusada", (await many({ _name: "X", _quantity: 0 })).status >= 400);
check("quantidade 201 é recusada", (await many({ _name: "X", _quantity: 201 })).status >= 400);
check("IMEI com quantidade 2 é recusado", (await many({ _name: "Celular", _quantity: 2, _identifier: "IMEI-QTD-1" })).status >= 400);
check("IMEI com quantidade 1 funciona", (await many({ _name: "Celular", _quantity: 1, _identifier: "IMEI-QTD-1", _cost_cents: 100000 })).status === 200);
check("leitor não cadastra estoque", (await many({ _name: "Intruso 2", _quantity: 1 }, viewer.token)).status >= 400);
check("pessoa de fora não cadastra estoque", (await many({ _name: "Intruso 3", _quantity: 1 }, outsider.token)).status >= 400);
check("leitor vê o resumo por produto e a pessoa de fora não", (await prodRows(viewer.token)).length > 0 && (await prodRows(outsider.token)).length === 0);

const ctlItems = await rows(await call(`/rest/v1/financas_stock_items?product_id=eq.${ctl.product_id}&status=eq.em_estoque&cost_cents=eq.15000&select=id&limit=2`, { token: owner.token }));
r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: ctlItems[0].id, _price_cents: 22000, _sold_on: "2026-12-07", _payment_method: "pix" }, member.token);
check("vende 1 controle", r.status === 200, `status ${r.status}`);
r = await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: ctlItems[1].id, _price_cents: 21000, _sold_on: "2026-12-10", _payment_method: "pix" }, member.token);
ctl = await prodByName("Controle PlayStation");
check("resumo: 2 vendidos, 5 em estoque, faturou R$ 430,00, lucro R$ 130,00", ctl?.sold_count === 2 && ctl?.in_stock === 5 && ctl?.revenue_cents === 43000 && ctl?.profit_cents === 13000, JSON.stringify(ctl));
check("tempo médio para vender: 6 dias (4 e 7 dias, arredondado)", ctl?.avg_days_to_sell === 6, String(ctl?.avg_days_to_sell));
check("produto mais antigo parado e último dia de venda", ctl?.oldest_stock_on === "2026-12-03" && ctl?.last_sold_on === "2026-12-10", `${ctl?.oldest_stock_on} ${ctl?.last_sold_on}`);

r = await rpc("financas_update_product", { _organization_id: orgId, _product_id: ctl.product_id, _name: "Controle PS5", _min_stock: 3, _asking_cents: 23000 }, owner.token);
const ps5 = await prodByName("Controle PS5");
const namesLeft = await rows(await call(`/rest/v1/financas_stock_items?product_id=eq.${ctl.product_id}&select=name`, { token: owner.token }));
check("renomear o produto renomeia todas as unidades (inclusive vendidas) e guarda o mínimo", r.status < 300 && ps5?.min_stock === 3 && ps5?.asking_price_cents === 23000 && namesLeft.length === 7 && namesLeft.every((n) => n.name === "Controle PS5"), JSON.stringify(namesLeft.length));
r = await rpc("financas_update_product", { _organization_id: orgId, _product_id: ctl.product_id, _name: "celular", _min_stock: 0 }, owner.token);
check("não deixa dois produtos com o mesmo nome", r.status >= 400);
check("leitor não edita produto", (await rpc("financas_update_product", { _organization_id: orgId, _product_id: ctl.product_id, _name: "Hack", _min_stock: 0 }, viewer.token)).status >= 400);
r = await call(`/rest/v1/financas_stock_items?id=eq.${ctlItems[0].id}`, { method: "PATCH", token: owner.token, body: { name: "Outro nome" }, prefer: "return=representation" });
check("nome da unidade não muda direto (só pelo produto)", r.status >= 400);

const emptyId = await json(await rpc("financas_create_product", { _organization_id: orgId, _name: "Produto vazio", _min_stock: 2, _asking_cents: 5000 }, member.token));
check("membro cadastra produto sem unidades", typeof emptyId === "string");
check("produto repetido é recusado", (await rpc("financas_create_product", { _organization_id: orgId, _name: "PRODUTO VAZIO" }, member.token)).status >= 400);
check("produto com unidades não pode ser apagado", (await rpc("financas_delete_product", { _organization_id: orgId, _product_id: ctl.product_id }, owner.token)).status >= 400);
check("produto sem unidades pode ser apagado", (await rpc("financas_delete_product", { _organization_id: orgId, _product_id: emptyId }, owner.token)).status < 300 && !(await prodByName("Produto vazio")));

const one = (await rows(await call(`/rest/v1/financas_stock_items?product_id=eq.${ctl.product_id}&status=eq.em_estoque&cost_cents=eq.15000&select=id&limit=1`, { token: owner.token })))[0];
r = await call(`/rest/v1/financas_stock_items?id=eq.${one.id}`, { method: "PATCH", token: member.token, body: { cost_cents: 14000, asking_price_cents: 24000 }, prefer: "return=representation" });
const oneTx = (await rows(await call(`/rest/v1/financas_transactions?stock_item_id=eq.${one.id}&select=amount_cents`, { token: owner.token })))[0];
check("corrigir o custo de uma unidade acerta a saída da compra na conta (R$ 140,00)", r.status === 200 && oneTx?.amount_cents === 14000, JSON.stringify(oneTx));
await call(`/rest/v1/financas_stock_items?id=eq.${one.id}`, { method: "PATCH", token: member.token, body: { cost_cents: 0 } });
check("custo zerado remove a saída da compra", (await rows(await call(`/rest/v1/financas_transactions?stock_item_id=eq.${one.id}&select=id`, { token: owner.token }))).length === 0);
check("leitor não edita unidade", (await call(`/rest/v1/financas_stock_items?id=eq.${one.id}`, { method: "PATCH", token: viewer.token, body: { cost_cents: 1 }, prefer: "return=representation" }).then(rows)).length === 0);

console.log("\nCenário 10c: excluir compra lançada errada devolve o dinheiro à conta");
const balanceOf = async () => (await rows(await call(`/rest/v1/financas_v_account_balances?organization_id=eq.${orgId}&select=balance_cents`, { token: owner.token }))).reduce((s, b) => s + b.balance_cents, 0);
const before = await balanceOf();
const wrongId = await json(await rpc("financas_add_stock", { _organization_id: orgId, _name: "Compra errada", _cost_cents: 7777, _acquired_on: "2026-12-08", _pay: true }, owner.token));
check("a compra errada tirou R$ 77,77 da conta", (await balanceOf()) === before - 7777);
r = await call(`/rest/v1/financas_stock_items?id=eq.${wrongId}`, { method: "DELETE", token: member.token, prefer: "return=representation" });
check("membro não exclui item (só quem tem permissão de excluir)", (await rows(r)).length === 0 && (await balanceOf()) === before - 7777);
r = await call(`/rest/v1/financas_stock_items?id=eq.${wrongId}`, { method: "DELETE", token: owner.token, prefer: "return=representation" });
check("proprietário exclui a compra errada", r.status === 200 && (await rows(r)).length === 1, `status ${r.status}`);
check("o gasto sai junto e o saldo volta ao que era", (await balanceOf()) === before && (await rows(await call(`/rest/v1/financas_transactions?description=eq.${encodeURIComponent("Compra: Compra errada")}&select=id`, { token: owner.token }))).length === 0);
const soldBuy = await json(await rpc("financas_add_stock", { _organization_id: orgId, _name: "Compra já vendida", _cost_cents: 3000, _acquired_on: "2026-12-08", _pay: true }, owner.token));
await rpc("financas_register_sale", { _organization_id: orgId, _stock_item_id: soldBuy, _price_cents: 5000, _sold_on: "2026-12-09", _payment_method: "pix" }, owner.token);
const mid = await balanceOf();
r = await call(`/rest/v1/financas_stock_items?id=eq.${soldBuy}`, { method: "DELETE", token: owner.token, prefer: "return=representation" });
check("item já vendido não pode ser excluído e o saldo não muda", (await rows(r)).length === 0 && (await balanceOf()) === mid);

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
