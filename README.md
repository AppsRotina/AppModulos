# 🎯 Modula

**Plataforma modular para criar apps personalizados.**

Modula é um SaaS genérico que permite criar aplicativos diferentes através de módulos independentes. Cada cliente ativa apenas os módulos que precisa.

## ✨ O Que É Modula?

Modula é uma **base pronta** para criar aplicativos B2C com funcionalidades diferentes:

- 📊 Finanças (vendas, estoque, etc)
- 🏠 Casa (tarefas, refeições, compras)
- 📔 Diário (hábitos, humor, sono, exercício)
- E muitos outros módulos

Cada usuário escolhe quais módulos quer usar. Paga apenas pelo que usa.

## 🚀 Como Funciona

```
Modula (Base Pronta)
  ├── Autenticação de usuários ✅
  ├── Organizações & Convites ✅
  ├── Sistema de módulos ✅
  └── Layout responsivo ✅

Você adiciona:
  ├── Módulo Finanças (ou qualquer outro)
  ├── Customiza conforme precisa
  └── Publica na Vercel
```

## 📋 O Que Já Vem Pronto

- ✅ Login com e-mail e senha
- ✅ Criar organizações
- ✅ Convitar pessoas
- ✅ Exportar dados (LGPD)
- ✅ Deletar conta
- ✅ Sistema de permissões
- ✅ Integração Supabase
- ✅ Deploy Vercel automático

## 🛠️ Stack Técnico

- **Frontend**: React 19 + Vite + TypeScript
- **Backend**: Supabase (PostgreSQL + RLS)
- **Deploy**: Vercel (automático no push)
- **Autenticação**: Supabase Auth
- **Banco**: Supabase Cloud

## 📚 Documentação

- **[INICIO.md](./INICIO.md)** - Leia primeiro! Guia rápido
- **[TEMPLATE-BASE.md](./docs/TEMPLATE-BASE.md)** - Como duplicar para criar novo módulo
- **[SEPARACAO-PROJETOS.md](./docs/SEPARACAO-PROJETOS.md)** - Checklist detalhada de separação
- **[PUBLICAR.md](./docs/PUBLICAR.md)** - Como publicar na Vercel
- **[REVISAO-VENDA.md](./REVISAO-VENDA.md)** - Checklist para vender

## 🎯 Próximos Passos

1. **Criar Supabase na nuvem** (seguir [PUBLICAR.md](./docs/PUBLICAR.md))
2. **Criar Vercel na nuvem** (seguir [PUBLICAR.md](./docs/PUBLICAR.md))
3. **Customizar** (adicionar módulos)
4. **Publicar** (Vercel faz automático no push)

## 💡 Exemplos de Uso

### Exemplo 1: App Finanças
```
Duplicar Modula
  ↓ Customizar para Finanças
  ↓ Publicar na Vercel
  ✅ Vender como "App Finanças"
```

### Exemplo 2: App Casa
```
Duplicar Modula
  ↓ Customizar para Casa
  ↓ Publicar na Vercel
  ✅ Vender como "App Casa"
```

## 🔐 Segurança

- HTTPS em produção (automático Vercel)
- RLS (Row Level Security) no Supabase
- Variáveis sensíveis em `.env` (ignorado pelo git)
- Rate limiting recomendado
- Backup automático no Supabase

## 📦 Estrutura do Projeto

```
modula/
├── apps/web/           # Frontend React
│   ├── src/
│   │   ├── auth/       # Autenticação
│   │   ├── org/        # Organizações
│   │   ├── lib/        # Funções base
│   │   ├── standalone/ # Casca do app
│   │   └── modules/    # Módulos (Finanças, Casa, etc)
│   └── vite.config.ts
├── supabase/           # Backend (SQL)
│   ├── migrations/     # Schema do banco
│   └── config.jsonc    # Config local
├── docs/               # Documentação
└── package.json
```

## 🚀 Começar

```bash
# Clonar
git clone https://github.com/AppsRotina/Modula.git
cd Modula

# Instalar dependências
npm install

# Iniciar banco local
npm run db:start

# Rodar em desenvolvimento
npm run dev
```

Acesse `http://localhost:5174`

## 📄 Licença

Propriedade privada. Não distribua sem autorização.

## 💬 Suporte

Contato: [seu-email@example.com](mailto:seu-email@example.com)

---

**Modula - Crie apps diferentes, do mesmo template.**
