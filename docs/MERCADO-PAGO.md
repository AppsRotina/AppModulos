# 💳 Integração Mercado Pago - Modula

Guia de integração Mercado Pago para cobrança de assinatura (R$ 29,90/mês).

## 📋 Pré-Requisitos

- Conta Mercado Pago (já tem)
- Access Token de teste e produção
- Webhook configurado
- SDK Mercado Pago instalado

## 🔧 Instalação

```bash
npm install @mercadopago/sdk-nodejs
# ou
npm install mercadopago
```

## 🔑 Variáveis de Ambiente

Adicionar em `.env.local` (desenvolvimento) e Vercel (produção):

```env
VITE_MERCADO_PAGO_PUBLIC_KEY=SEU_PUBLIC_KEY_AQUI
VITE_MERCADO_PAGO_WEBHOOK_SECRET=SEU_WEBHOOK_SECRET
```

**Não adicionar:**
- `MERCADO_PAGO_ACCESS_TOKEN` (jamais no frontend!)
- Guardar só no servidor/edge function

## 🏗️ Arquitetura

### Frontend (React)
```
Usuário clica "Assinar"
  ↓
Chama função do servidor
  ↓
Servidor cria preferência no MP
  ↓
Frontend redireciona para checkout MP
  ↓
Usuário paga
  ↓
MP redireciona para app
  ↓
Webhook confirma pagamento
```

### Backend (Supabase Edge Function ou API)
```
1. Recebe pedido de assinatura
2. Cria preferência no Mercado Pago
3. Retorna URL para checkout
4. Espera webhook de confirmação
5. Ativa assinatura no banco
```

## 📝 Fluxo de Implementação

### 1. Configurar Mercado Pago (Na conta do MP)

```
1. Ir em https://www.mercadopago.com.br/settings/account
2. Anotar:
   - Access Token (produção)
   - Public Key (produção)
   - Access Token (teste)
   - Public Key (teste)

3. Ir em Webhooks:
   - URL: https://seu-dominio.com/api/webhooks/mercado-pago
   - Eventos: payment.created, payment.updated
```

### 2. Criar Edge Function (Supabase)

**Arquivo:** `supabase/functions/create-subscription/index.ts`

```typescript
import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const mercadoPagoAccessToken = Deno.env.get('MERCADO_PAGO_ACCESS_TOKEN')
const supabaseUrl = Deno.env.get('SUPABASE_URL')
const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

serve(async (req) => {
  if (req.method !== 'POST') return new Response('Not allowed', { status: 405 })

  const { organizationId, userId } = await req.json()

  // Criar preferência no Mercado Pago
  const preference = {
    items: [
      {
        title: "Assinatura Modula",
        quantity: 1,
        currency_id: "BRL",
        unit_price: 29.90,
      },
    ],
    payer: {
      email: "usuario@example.com", // pegar do usuário real
    },
    back_urls: {
      success: "https://seu-dominio.com/sucesso",
      failure: "https://seu-dominio.com/falha",
      pending: "https://seu-dominio.com/pendente",
    },
    auto_return: "approved",
    external_reference: organizationId, // para vincular no webhook
    recurring_data: {
      frequency: 1,
      frequency_type: "months",
    },
  }

  const response = await fetch(
    "https://api.mercadopago.com/checkout/preferences",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${mercadoPagoAccessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(preference),
    }
  )

  const data = await response.json()

  // Guardar no banco que iniciou pagamento
  const supabase = createClient(supabaseUrl, supabaseKey)
  await supabase
    .from("organizations")
    .update({
      subscription_id: data.id,
      subscription_status: "pending",
    })
    .eq("id", organizationId)

  return new Response(JSON.stringify({ init_point: data.init_point }), {
    headers: { "Content-Type": "application/json" },
  })
})
```

### 3. Webhook Handler (Supabase Edge Function)

**Arquivo:** `supabase/functions/webhooks/mercado-pago/index.ts`

```typescript
import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import crypto from "https://deno.land/std@0.149.0/node/crypto.ts"

serve(async (req) => {
  if (req.method !== 'POST') return new Response('Not allowed', { status: 405 })

  const body = await req.text()
  const signature = req.headers.get('x-signature')
  const timestamp = req.headers.get('x-timestamp')
  const webhookSecret = Deno.env.get('MERCADO_PAGO_WEBHOOK_SECRET')

  // Validar assinatura
  const hash = crypto
    .createHmac('sha256', webhookSecret)
    .update(timestamp + body)
    .digest('hex')

  if (hash !== signature) {
    return new Response('Invalid signature', { status: 401 })
  }

  const data = JSON.parse(body)

  if (data.action === 'payment.created') {
    const paymentId = data.data.id
    const externalRef = data.data.external_reference

    // Buscar dados do pagamento
    const paymentResponse = await fetch(
      `https://api.mercadopago.com/v1/payments/${paymentId}`,
      {
        headers: {
          Authorization: `Bearer ${Deno.env.get('MERCADO_PAGO_ACCESS_TOKEN')}`,
        },
      }
    )

    const payment = await paymentResponse.json()

    if (payment.status === 'approved') {
      // Ativar assinatura
      const supabase = createClient(
        Deno.env.get('SUPABASE_URL'),
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
      )

      await supabase
        .from('organizations')
        .update({
          plan_type: 'modula',
          subscription_status: 'active',
          next_billing_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        })
        .eq('id', externalRef)

      // Enviar email de confirmação
      // await sendEmail(...)
    }
  }

  return new Response('OK', { status: 200 })
})
```

### 4. Frontend (React)

**Componente:** `AssinaturaBotao.tsx`

```tsx
import { useState } from 'react'
import { useOrg } from '../org/OrgProvider'

export function AssinaturaBotao() {
  const org = useOrg()
  const [loading, setLoading] = useState(false)

  const handleAssinar = async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/create-subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          organizationId: org.activeOrgId 
        }),
      })

      const data = await response.json()
      
      // Redireciona para Mercado Pago
      window.location.href = data.init_point
    } catch (error) {
      console.error('Erro ao criar assinatura:', error)
    } finally {
      setLoading(false)
    }
  }

  if (org.active?.plan_type === 'modula') {
    return <div>✅ Assinatura ativa</div>
  }

  return (
    <button onClick={handleAssinar} disabled={loading}>
      {loading ? 'Processando...' : 'Assinar por R$ 29,90/mês'}
    </button>
  )
}
```

## 🧪 Testes

### Dados de Teste Mercado Pago

**Cartão aprovado:**
```
Número: 5031 7557 3453 0604
Validade: 11/25
CVV: 123
Titular: TEST USER
```

**Cartão recusado:**
```
Número: 4111 1111 1111 1111
Validade: 11/25
CVV: 123
```

**CPF para teste:** 12345678900

### Checklist de Testes

- [ ] Trial começa ao criar conta
- [ ] Botão "Assinar" aparece antes de vencer
- [ ] Redireciona para Mercado Pago corretamente
- [ ] Pagamento aprovado ativa assinatura
- [ ] Webhook atualiza banco
- [ ] Usuário pago não vê aviso de trial
- [ ] Cancelamento funciona
- [ ] Cobrança recorrente (simular próximo mês)

## 🔒 Segurança

- ✅ Access Token nunca no frontend
- ✅ Validar webhook com assinatura
- ✅ Usar HTTPS em produção
- ✅ Guardas RLS no banco
- ✅ Verificar permissões antes de ativar/cancelar

## 📊 Monitoramento

Adicionar logs em:
- Criação de preferência
- Recebimento de webhook
- Falha de pagamento
- Cancelamento de assinatura

## 🚨 Problemas Comuns

| Problema | Solução |
|---|---|
| Webhook não chega | Verificar URL e IP whitelist |
| Assinatura não ativa | Verificar external_reference |
| Webhook duplicado | Implementar idempotência |
| Sandbox vs Produção | Verificar tokens certos |

## 📋 Próximos Passos

```
1. ✅ Planos definidos
2. ⏳ Implementar Mercado Pago
   [ ] Criar Edge Functions
   [ ] Implementar webhook
   [ ] Frontend de assinatura
   [ ] Testar completo
3. [ ] Deploy em produção
4. [ ] Configurar email de confirmação
5. [ ] Configurar renovação automática
```

---

**Pronto para implementar!** Você quer que eu comece por qual parte?
