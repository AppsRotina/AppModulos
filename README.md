# App Finanças (módulo `financas`)

Módulo financeiro no padrão do appBase, com Supabase local próprio (projeto `financas`, portas 55321 a 55324).
Identidade, organizações, papéis e permissões vêm de uma **cópia byte a byte do core do appBase**
(`supabase/migrations/2026111*` a `20261125000002`, conferida por `supabase/CORE_CHECKSUMS.txt`).
A migração do módulo é `supabase/migrations/20261201000001_financas_module.sql`.

- `apps/web`: React + Vite + TypeScript. O módulo está em `src/modules/financas/`. Todo o resto de `src/` (App, auth, org, lib) é um harness local para rodar o módulo sozinho.
- `docs/INTEGRACAO.md`: arquivos, permissões, registros de produto e plano, como testar e o que ficou de fora.

Regras: dinheiro em centavos inteiros; datas de negócio como `AAAA-MM-DD` no fuso America/Sao_Paulo; chaves só em `.env*` (ignorado pelo git).
