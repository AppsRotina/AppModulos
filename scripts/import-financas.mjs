// Importa um arquivo gerado por export-financas.mjs para OUTRA loja (outra organização, outro banco).
// Todos os ids são gerados de novo e as ligações entre as tabelas são refeitas, então dá para importar
// no mesmo banco ou no banco do appBase. Quem aparece como autor dos registros passa a ser a pessoa de --user.
//
// Uso:
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/import-financas.mjs <arquivo.json> --org <id-da-organizacao> --user <id-do-usuario>
// A organização de destino já precisa ter o módulo financas ligado e a pessoa precisa ser membro dela.
// O script recusa importar se a organização de destino já tiver contas, para não misturar dados sem querer
// (use --force para importar mesmo assim).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const URL_ = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const args = process.argv.slice(2);
const file = args[0];
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const org = opt("--org");
const user = opt("--user");
const force = args.includes("--force");
if (!URL_ || !KEY || !file || !org || !user) {
  console.error("Uso: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/import-financas.mjs <arquivo.json> --org <id> --user <id> [--force]");
  process.exit(2);
}
const dump = JSON.parse(readFileSync(file, "utf8"));
if (dump.format !== "financas-export" || dump.version !== 1) { console.error("Arquivo não reconhecido."); process.exit(2); }
const d = dump.data;

const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, "content-type": "application/json" };
async function rest(path, init = {}) {
  const res = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`${path.split("?")[0]}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res;
}

const existing = await (await rest(`financas_accounts?organization_id=eq.${org}&select=id&limit=1`)).json();
if (existing.length > 0 && !force) { console.error("A organização de destino já tem contas. Use --force se quiser importar mesmo assim."); process.exit(1); }

// novos ids para toda linha, guardando de-para por tabela
const idMap = {};
for (const [t, rows] of Object.entries(d)) { idMap[t] = new Map(rows.map((r) => [r.id, randomUUID()])); }
// categorias e taxas que a loja de destino já tem (mesmo nome e tipo) não são repetidas: usa-se a que já existe
const skip = { financas_categories: new Set(), financas_fee_rules: new Set() };
if (existing.length > 0) {
  const cats = await (await rest(`financas_categories?organization_id=eq.${org}&select=id,name,direction`)).json();
  const byKey = new Map(cats.map((c) => [`${c.name}|${c.direction}`, c.id]));
  for (const c of d.financas_categories ?? []) { const hit = byKey.get(`${c.name}|${c.direction}`); if (hit) { idMap.financas_categories.set(c.id, hit); skip.financas_categories.add(c.id); } }
  const fees = await (await rest(`financas_fee_rules?organization_id=eq.${org}&select=method,installments`)).json();
  const have = new Set(fees.map((f) => `${f.method}|${f.installments}`));
  for (const f of d.financas_fee_rules ?? []) if (have.has(`${f.method}|${f.installments}`)) skip.financas_fee_rules.add(f.id);
}
const m = (table, old) => (old == null ? null : idMap[table].get(old) ?? null);

// como cada coluna de ligação é refeita: [coluna, tabela de origem]
const LINKS = {
  financas_accounts: [], financas_categories: [], financas_fee_rules: [],
  financas_stock_items: [],                                   // sale_id e trade_id entram depois
  financas_sales: [["account_id", "financas_accounts"]],
  financas_sale_items: [["sale_id", "financas_sales"], ["stock_item_id", "financas_stock_items"]],
  financas_trades: [["account_id", "financas_accounts"]],
  financas_trade_items: [["trade_id", "financas_trades"], ["stock_item_id", "financas_stock_items"]],
  financas_transactions: [["account_id", "financas_accounts"], ["category_id", "financas_categories"], ["sale_id", "financas_sales"], ["stock_item_id", "financas_stock_items"], ["trade_id", "financas_trades"]],
  financas_receivables: [["sale_id", "financas_sales"], ["trade_id", "financas_trades"], ["account_id", "financas_accounts"]],
  financas_installments: [["receivable_id", "financas_receivables"], ["transaction_id", "financas_transactions"]],
};
const ORDER = ["financas_accounts", "financas_categories", "financas_fee_rules", "financas_stock_items", "financas_sales", "financas_sale_items", "financas_trades", "financas_trade_items", "financas_transactions", "financas_receivables", "financas_installments"];
const HAS_CREATED_BY = new Set(["financas_accounts", "financas_categories", "financas_stock_items", "financas_sales", "financas_trades", "financas_transactions", "financas_fee_rules", "financas_receivables"]);

const counts = {};
for (const t of ORDER) {
  const rows = (d[t] ?? []).filter((r) => !(skip[t]?.has(r.id))).map((r) => {
    const n = { ...r, id: idMap[t].get(r.id), organization_id: org };
    if (HAS_CREATED_BY.has(t)) n.created_by = user;
    for (const [col, src] of LINKS[t]) n[col] = m(src, r[col]);
    if (t === "financas_stock_items") { n.sale_id = null; n.trade_id = null; }
    return n;
  });
  // contas: só uma pode ser a principal por organização
  if (t === "financas_accounts" && existing.length > 0) rows.forEach((r) => { r.is_default = false; });
  for (let i = 0; i < rows.length; i += 200) await rest(t, { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(rows.slice(i, i + 200)) });
  counts[t] = rows.length;
}
// ligações dos itens de estoque com a venda e a troca que os movimentaram
for (const r of d.financas_stock_items ?? []) {
  if (r.sale_id || r.trade_id) {
    await rest(`financas_stock_items?id=eq.${idMap.financas_stock_items.get(r.id)}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ sale_id: m("financas_sales", r.sale_id), trade_id: m("financas_trades", r.trade_id) }) });
  }
}
console.log("Importado:");
console.log(counts);
