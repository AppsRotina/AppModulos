# ⚙️ Implementação de Assinatura - Passo a Passo

Guia completo para implementar o sistema de assinatura com trial de 7 dias e Mercado Pago.

## 📋 O que foi criado

```
✅ supabase/migrations/20261218000001_add_subscription_fields.sql
   ├─ Colunas de trial/assinatura
   ├─ Funções SQL
   └─ Triggers

✅ supabase/functions/create-subscription/index.ts
   ├─ Criar preferência no Mercado Pago
   └─ Guardar no banco

✅ supabase/functions/webhooks-mercado-pago/index.ts
   ├─ Receber webhook do MP
   └─ Ativar assinatura

✅ apps/web/src/standalone/SubscriptionBanner.tsx
   ├─ Banner de aviso (faltam X dias)
   └─ Mostrado 2 dias antes de vencer

✅ apps/web/src/standalone/AssinaturaPagina.tsx
   ├─ Página de assinatura
   ├─ Mostrar plano
   └─ Botão para assinar

✅ apps/web/src/standalone/assinatura.css
   └─ Estilos bonitos
```

## 🚀 PASSO 1: Aplicar Migration no Banco

```bash
# Local (desenvolvimento)
npm run db:start

# Depois de iniciar, a migration roda automaticamente
# Verificar no Supabase Studio se criou as colunas
```

## 🔑 PASSO 2: Configurar Variáveis de Ambiente

### Local (.env.local)
```env
VITE_SUPABASE_URL=http://localhost:54321
VITE_SUPABASE_ANON_KEY=seu_anon_key_local
```

### Supabase (Vercel)
```
MERCADO_PAGO_ACCESS_TOKEN=seu_token_de_acesso
SUPABASE_URL=https://seu-projeto.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sua_chave_service_role
```

## 📦 PASSO 3: Integrar no App (React)

### 1. Importar no StandaloneApp.tsx

```tsx
import { SubscriptionBanner } from './SubscriptionBanner'
import { AssinaturaPagina } from './AssinaturaPagina'
import './assinatura.css'

// Adicionar banner no menu
<header>
  <SubscriptionBanner /> {/* Mostra aviso se faltam dias */}
  {/* ... resto do menu ... */}
</header>

// Adicionar rota de assinatura
<Routes>
  <Route path="/assinatura" element={<AssinaturaPagina />} />
  {/* ... outras rotas ... */}
</Routes>
```

### 2. Proteger Acesso se Trial Expirou

```tsx
// No StandaloneInner, após verificar permissões
if (org.active?.plan_type === 'trial' && org.active?.trial_ends_at) {
  const trialEnd = new Date(org.active.trial_ends_at)
  const now = new Date()
  
  if (now > trialEnd) {
    return <AssinaturaPagina /> // Bloqueia e mostra página de assinatura
  }
}
```

## 🌐 PASSO 4: Configurar Webhook no Mercado Pago

### No site do Mercado Pago

1. Ir em Webhooks (account settings)
2. Adicionar URL:
   ```
   https://seu-dominio.supabase.co/functions/v1/webhooks-mercado-pago
   ```
3. Eventos a ativar:
   - `payment.created`
   - `payment.updated`

### Teste Local (usar ngrok)

```bash
# Instalar ngrok
npm install -g ngrok

# Iniciar ngrok
ngrok http 54321

# Copiar URL gerada
# https://seu-ngrok.ngrok.io

# Adicionar webhook temporário:
# https://seu-ngrok.ngrok.io/functions/v1/webhooks-mercado-pago
```

## 🧪 PASSO 5: Testar Completo

### Fluxo de Teste

```
1. Criar nova conta
   └─ Trial inicia automaticamente
   └─ trial_started_at e trial_ends_at são preenchidos

2. Esperar 5 dias (simular)
   └─ UPDATE organizations SET trial_ends_at = NOW() - INTERVAL '1 day'

3. Visitar /assinatura
   └─ Deve mostrar "Trial expirado"

4. Clicar "Assinar Agora"
   └─ Redireciona para Mercado Pago

5. Usar cartão de teste: 5031 7557 3453 0604
   └─ Deve aprovar

6. Voltar para app
   └─ Deve estar com plan_type = 'modula'
   └─ subscription_status = 'active'

7. Verificar webhook chegou
   └─ Ver logs no Supabase
```

### Dados de Teste Mercado Pago

**Cartão Aprovado:**
```
Número: 5031 7557 3453 0604
Validade: 11/25
CVV: 123
Titular: TEST USER
CPF: 12345678900
```

**Cartão Recusado:**
```
Número: 4111 1111 1111 1111
Validade: 11/25
CVV: 123
```

## 📊 Checklist de Implementação

```
BANCO:
  [ ] Migration executada
  [ ] Colunas existem
  [ ] Triggers funcionando
  [ ] Funções SQL criadas

EDGE FUNCTIONS:
  [ ] create-subscription deployada
  [ ] webhooks-mercado-pago deployada
  [ ] Variáveis de ambiente configuradas

FRONTEND:
  [ ] SubscriptionBanner importado
  [ ] AssinaturaPagina importado
  [ ] assinatura.css importado
  [ ] Rota /assinatura criada
  [ ] Proteção de acesso adicionada

MERCADO PAGO:
  [ ] Token configurado
  [ ] Webhook adicionado
  [ ] Testado com cartão

TESTES:
  [ ] Criar conta → trial inicia
  [ ] Banner de aviso aparece (2 dias antes)
  [ ] Pagar → assinatura ativa
  [ ] Webhook chegou
  [ ] Bloqueia acesso após trial
```

## 🔄 Fluxo Completo

```
1. NOVO USUÁRIO
   ├─ Cria conta
   ├─ Trigger executa
   │  └─ trial_started_at = NOW()
   │  └─ trial_ends_at = NOW() + 7 dias
   └─ plan_type = 'trial'

2. DIA 1-5 (Usando)
   ├─ Acesso completo
   └─ Banner não aparece

3. DIA 6-7 (Aviso)
   ├─ Banner: "Faltam X dias"
   ├─ Link para /assinatura
   └─ Botão "Assinar"

4. DIA 7 (Venceu)
   ├─ Acesso bloqueado
   ├─ Redireciona para /assinatura
   └─ Mostra "Trial expirado"

5. CLICA "ASSINAR"
   ├─ Chama create-subscription
   ├─ Cria preferência no MP
   └─ Redireciona para checkout

6. PAGA NO MERCADO PAGO
   ├─ Volta para app
   └─ MP envia webhook

7. WEBHOOK RECEBIDO
   ├─ webhooks-mercado-pago executa
   ├─ Valida pagamento
   └─ activate_subscription()

8. ASSINATURA ATIVA
   ├─ plan_type = 'modula'
   ├─ subscription_status = 'active'
   ├─ next_billing_date = data + 30 dias
   └─ Acesso completo
```

## 🐛 Troubleshooting

| Problema | Solução |
|---|---|
| Edge Function não existe | Fazer deploy: `supabase functions deploy` |
| Webhook não chega | Verificar URL no MP, testar com ngrok |
| Assinatura não ativa | Ver logs do webhook no Supabase |
| Cartão recusado | Usar dados de teste corretos |
| Trial não inicia | Verificar trigger no banco |

## 📝 Próximos Passos

```
DEPOIS DE IMPLEMENTAR:

1. Enviar email quando trial vence (Resend ou SendGrid)
2. Email de bem-vindo quando assina
3. Email de pagamento confirmado
4. Sistema de cancelamento (button em Settings)
5. Reativação de assinatura cancelada
6. Atualizar método de pagamento
7. Suporte a PIX (além de cartão)
8. Cobrança recorrente automática (cada 30 dias)
```

## ✅ Pronto!

Todos os arquivos foram criados. Agora é só:

1. Aplicar migration
2. Configurar variáveis
3. Integrar no React
4. Testar
5. Publicar na Vercel + Supabase

**Tempo estimado: 2-4 horas**
