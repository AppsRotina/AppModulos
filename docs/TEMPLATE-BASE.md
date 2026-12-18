# Modula - Template Base para Duplicação

Este documento explica como usar Modula como base para criar novos aplicativos.

## O que é Modula?

**Modula** é um template base pronto para duplicação. Contém:
- ✅ Autenticação de usuários
- ✅ Sistema de organizações
- ✅ Estrutura de módulos
- ✅ Layout responsivo
- ✅ Integração Supabase
- ✅ Deploy Vercel pronto

**Use Modula como ponto de partida para criar:**
- App Casa
- App Diário
- App Finanças (versão completa)
- Qualquer outro aplicativo personalizado

---

## Como Duplicar AppSaas

### **Passo 1: No GitHub**

1. Acesse `https://github.com/AppsRotina/AppSaaS`
2. Clique em **Use this template > Create a new repository**
3. Escolha:
   - Owner: `AppsRotina`
   - Repository name: `AppCasa` (ou o nome do novo app)
   - Visibility: `Public`
4. Clique **Create repository from template**

### **Passo 2: Clonar Localmente**

```bash
git clone https://github.com/AppsRotina/AppCasa.git
cd AppCasa
```

### **Passo 3: Renomear o Projeto**

Siga o checklist em `docs/SEPARACAO-PROJETOS.md`:

**Arquivo: `supabase/config.jsonc`**
```jsonc
"project_id": "app-casa",  // era "app-saas"
```

**Arquivo: `package.json`**
```json
"name": "app-casa",
"description": "App Casa - Organização completa da casa"
```

**Arquivo: `apps/web/package.json`**
```json
"name": "@app-casa/web"
```

### **Passo 4: Criar Supabase Novo**

1. Acesse `https://supabase.com/dashboard`
2. Clique **New project**
3. Nome: `AppCasa` (ou o nome do seu app)
4. Crie e copie:
   - **Project URL**
   - **Anon public key**

### **Passo 5: Criar Vercel Novo**

1. Acesse `https://vercel.com/dashboard`
2. Clique **Add new... > Project**
3. Selecione o repositório novo (`AppCasa`)
4. Configurar variáveis de ambiente:
   ```
   VITE_SUPABASE_URL = (URL do Supabase)
   VITE_SUPABASE_ANON_KEY = (Chave anon)
   ```

### **Passo 6: Testar Localmente**

```bash
npm install
npm run db:start
npm run dev
```

Acesse `http://localhost:5174`

### **Passo 7: Remover Dados de Teste**

Limpe o banco local:
```bash
npm run db:stop
rm -rf .supabase/docker_volumes_*
npm run db:start
```

### **Passo 8: Customizar Funcionalidades**

Modifique conforme o novo app:
- `apps/web/src/modules/` - Adicione módulos novos
- `supabase/migrations/` - Crie tabelas novas
- `apps/web/src/pages/` - Crie páginas novas

---

## Estrutura Para Customizar

Cada novo app segue a mesma estrutura:

```
apps/web/src/
├── pages/
│   ├── Home.tsx (dashboard)
│   ├── Page1.tsx (funcionalidade 1)
│   └── Page2.tsx (funcionalidade 2)
├── components/
│   └── (componentes reutilizáveis)
└── lib/
    └── api.ts (chamadas ao Supabase)
```

---

## Checklist Rápido (Resumido)

- [ ] GitHub: duplicar repositório
- [ ] Git local: renomear projeto
- [ ] Supabase: criar novo projeto
- [ ] Vercel: criar novo projeto e configurar env vars
- [ ] Código: atualizar `config.jsonc` e `package.json`
- [ ] Testar: `npm run dev`
- [ ] Customizar: adicionar funcionalidades novas

---

## Próximas Etapas

**Para cada novo app:**
1. Duplicar AppSaas
2. Renomear conforme checklist
3. Customizar funcionalidades
4. Publicar na Vercel
5. Começar a vender

---

## Dúvidas?

Consulte:
- `docs/SEPARACAO-PROJETOS.md` - Checklist completo
- `docs/PUBLICAR.md` - Como publicar
- `README.md` - Instruções gerais
