// Exporta TODOS os dados financeiros de uma loja (organização) para um arquivo JSON.
// Serve de cópia de segurança e também para levar os dados ao appBase depois (ver import-financas.mjs).
//
// Uso (as chaves vêm do ambiente e nunca são impressas):
//   SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=... node scripts/export-financas.mjs <id-da-organizacao> [arquivo.json]
// Dica: guarde as variáveis num arquivo .env.local e carregue com: node --env-file=.env.local scripts/export-financas.mjs ...
import { writeFileSync } from "node:fs";

export const TABLES = [
  "financas_accounts", "financas_categories", "financas_stock_items", "financas_sales", "financas_sale_items",
  "financas_trades", "financas_trade_items", "financas_transactions", "financas_fee_rules",
  "financas_receivables", "financas_installments",
];

const URL_ = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const org = process.argv[2];
const out = process.argv[3] ?? `backup-financas-${new Date().toISOString().slice(0, 10)}.json`;
if (!URL_ || !KEY || !org) {
  console.error("Uso: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/export-financas.mjs <id-da-organizacao> [arquivo.json]");
  process.exit(2);
}

async function fetchAll(table) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${URL_}/rest/v1/${table}?organization_id=eq.${encodeURIComponent(org)}&select=*&order=id`, {
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Range: `${from}-${from + 999}` },
    });
    if (!res.ok) throw new Error(`${table}: HTTP ${res.status}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

const data = {};
for (const t of TABLES) data[t] = await fetchAll(t);
const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
writeFileSync(out, JSON.stringify({ format: "financas-export", version: 1, exported_at: new Date().toISOString(), organization_id: org, data }, null, 2));
console.log(`Exportado para ${out}`);
console.log(counts);
