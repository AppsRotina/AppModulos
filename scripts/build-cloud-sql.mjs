// Junta as migrações em arquivos SQL pequenos (cabem melhor no navegador) para colar no "SQL Editor" do Supabase (alternativa ao `supabase db push`).
// Fica de fora a rotina de cobrança do core (pg_cron/pg_net), que este app não usa, e a migração que a desligaria.
// Uso: node scripts/build-cloud-sql.mjs   ->   supabase/cloud/*.sql
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const SKIP = new Set(["20261124000001_core_reconcile_cron.sql", "20261210000003_standalone_disable_billing_job.sql"]);
const dir = "supabase/migrations";
const files = readdirSync(dir).filter((f) => f.endsWith(".sql") && !SKIP.has(f)).sort();

const GROUPS = [
  ["1-base.sql", "Base: usuários, lojas, papéis, permissões, convites e planos", (f) => f < "20261201"],
  ["2a-financas-modulo.sql", "Módulo de finanças: contas, lançamentos, estoque e vendas", (f) => f.startsWith("20261201")],
  ["2b-taxas-e-trocas.sql", "Taxas da maquininha e trocas", (f) => f.startsWith("20261202")],
  ["2c-parcelas-e-relatorios.sql", "Troca com custo herdado, venda parcelada e relatórios", (f) => f.startsWith("20261203")],
  ["2d-telegram.sql", "Bot do Telegram (tabelas e funções)", (f) => f.startsWith("20261204")],
  ["3-app.sql", "Ajustes do app independente (módulo liberado, acesso rápido)", (f) => f >= "20261210" && f < "20261211"],
  ["4-produtos.sql", "Estoque: produtos, quantidade, edição e resumo por produto", (f) => f >= "20261211" && f < "20261212"],
  ["5-excluir-compra.sql", "Excluir uma compra do estoque devolve o dinheiro à conta", (f) => f >= "20261212" && f < "20261213"],
  ["6-data-compra.sql", "Editar a data de uma compra também ajusta o lançamento na conta", (f) => f >= "20261213" && f < "20261214"],
  ["7-espaco-casa.sql", "Espaço da casa e retirada da loja para a casa", (f) => f >= "20261214" && f < "20261214000002"],
  ["8-padaria.sql", "Categoria Padaria na casa", (f) => f >= "20261214000002" && f < "20261214000003"],
  ["9-repasse-casa.sql", "Repasse automático de cada venda para a casa", (f) => f >= "20261214000003" && f < "20261214000005"],
];
for (const [name, title, pick] of GROUPS) {
  const parts = [
    "-- =============================================================================",
    `-- APP FINANÇAS, parte ${name.replace(".sql", "")}: ${title}`,
    "-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.",
    "-- Rode as partes na ordem: 1, 2a, 2b, 2c, 2d, 3, 4, 5, 6, 7, 8 e 9, uma vez cada, num projeto NOVO e vazio. Projeto que já tem algumas partes: rode só as que faltam, na ordem.",
    "-- =============================================================================",
    "",
  ];
  const mine = files.filter(pick);
  for (const f of mine) {
    parts.push(`-- ---------------------------------------------------------------------------`, `-- ${f}`, `-- ---------------------------------------------------------------------------`);
    parts.push(readFileSync(`${dir}/${f}`, "utf8").replace(/\r\n/g, "\n").trimEnd(), "");
  }
  writeFileSync(`supabase/cloud/${name}`, parts.join("\n"));
  console.log(`${name}: ${mine.length} migrações`);
}
