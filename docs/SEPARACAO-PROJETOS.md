# Checklist: Separar um novo App SaaS do App Finanças

Quando duplicar ou criar um novo projeto baseado no App Finanças, siga este checklist para garantir que seja completamente independente.

## 1. Repositório Git

- [ ] Criar novo repositório no GitHub (ex: `github.com/AppsRotina/AppSaaS`)
- [ ] Trocar o remote `origin` para o novo repositório
  ```bash
  git remote rename origin financas-antigo  # guarda a ligação antiga
  git remote add origin <novo-repo>
  ```
- [ ] Bloquear push para o repositório antigo (proteção extra)
  ```bash
  git config remote.financas-antigo.pushurl "BLOQUEADO-nao-enviar"
  ```
- [ ] Verificar que `git remote -v` mostra:
  - `origin` → novo repositório
  - `financas-antigo` → repositório original (fetch apenas)

## 2. Banco de Dados (Supabase)

### Local (desenvolvimento)
- [ ] Parar o Docker do projeto anterior: `npm run db:stop`
- [ ] Mudar o `project_id` em `supabase/config.jsonc`
  ```jsonc
  "project_id": "app-saas",  // era "financas"
  ```
- [ ] Limpar banco local anterior (opcional, mas recomendado)
  ```bash
  rm -rf .supabase/docker_volumes_*
  ```
- [ ] Iniciar novo banco local: `npm run db:start`
- [ ] Atualizar `.env.local` com as credenciais do novo banco (se necessário)

### Nuvem (produção)
- [ ] Criar novo projeto Supabase com nome único (ex: `app-saas-prod`)
- [ ] Copiar as variáveis de ambiente do novo projeto
- [ ] Atualizar `apps/web/.env.production` com:
  - `VITE_SUPABASE_URL` → URL do novo projeto
  - `VITE_SUPABASE_ANON_KEY` → chave anon do novo projeto

## 3. Vercel (Publicação)

- [ ] Criar novo projeto na Vercel (ex: `app-saas-prod`)
- [ ] Ligar ao novo repositório GitHub
- [ ] Configurar variáveis de ambiente no Vercel:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY`
  - Qualquer outra var necessária
- [ ] Testar o build: `npm run build`
- [ ] Deploy inicial (se tudo passar)

## 4. Código (Configuração Interna)

- [ ] Atualizar `apps/web/vercel.json` (se houver ref ao projeto antigo)
- [ ] Atualizar `supabase/config.jsonc` → `project_id`
- [ ] Atualizar `package.json` → nome do projeto (se necessário)
- [ ] Revisar `docs/PUBLICAR.md` → mudar referências ao antigo projeto

## 5. Testes

- [ ] Rodar `npm run build` → sem erros
- [ ] Iniciar `npm run dev` localmente
- [ ] Criar conta de teste
- [ ] Criar loja de teste
- [ ] Testar fluxo básico (login, loja, venda simples)

## 6. Commits e Push

- [ ] Fazer um commit com as mudanças de separação:
  ```bash
  git commit -m "Separado do App Finanças: novo projeto, novo repositório, novo banco"
  ```
- [ ] Push para o novo repositório (não tocar no financas-antigo)
  ```bash
  git push -u origin main
  ```

## 7. Documentação

- [ ] Atualizar este arquivo com qualquer mudança específica
- [ ] Atualizar `docs/PUBLICAR.md` com instruções do novo projeto
- [ ] Adicionar notas em `README.md` sobre o que é diferente

## Resultado Final

Quando tudo estiver pronto:
- [ ] Dois repositórios completamente independentes
- [ ] Dois bancos de dados separados (local e nuvem)
- [ ] Dois sites na Vercel
- [ ] Nenhuma mudança no App Finanças original
- [ ] Novo app pronto para desenvolvimento

---

**Nota:** Se algo der errado em qualquer etapa, o `financas-antigo` guarda a ligação com o App Finanças original. Nunca envie para lá a menos que seja para recuperar código.
