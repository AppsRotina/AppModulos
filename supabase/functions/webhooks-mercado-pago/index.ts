import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const MERCADO_PAGO_ACCESS_TOKEN = Deno.env.get('MERCADO_PAGO_ACCESS_TOKEN') || ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''

serve(async (req) => {
  // Aceitar POST apenas
  if (req.method !== 'POST') {
    return new Response('Not allowed', { status: 405 })
  }

  try {
    const url = new URL(req.url)
    const body = await req.json().catch(() => ({}))

    // Mercado Pago avisa em dois formatos: webhook (body.type + body.data.id) ou IPN (?topic=payment&id=...)
    const topic = body.type || body.topic || url.searchParams.get('type') || url.searchParams.get('topic')
    const resourceId = body.data?.id || url.searchParams.get('data.id') || url.searchParams.get('id')

    // Avisos sem pagamento (ex.: merchant_order) são confirmados para o Mercado Pago não reenviar
    if (!resourceId || topic !== 'payment') {
      return new Response('OK', { status: 200 })
    }

    // Se for pagamento (não assinatura)
    if (topic === 'payment') {
      // Buscar dados do pagamento
      const paymentResponse = await fetch(
        `https://api.mercadopago.com/v1/payments/${resourceId}`,
        {
          headers: {
            Authorization: `Bearer ${MERCADO_PAGO_ACCESS_TOKEN}`,
          },
        }
      )

      if (!paymentResponse.ok) {
        console.error('Failed to fetch payment:', paymentResponse.status)
        return new Response('Failed to fetch payment', { status: 500 })
      }

      const payment = await paymentResponse.json()
      const organizationId = payment.external_reference

      // Verificar se foi aprovado
      if (payment.status === 'approved') {
        const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

        // Ativar assinatura
        const { error } = await supabase
          .from('organizations')
          .update({
            plan_type: 'modula',
            subscription_id: resourceId,
            subscription_status: 'active',
            payment_method: 'mercado_pago',
            next_billing_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
              .toISOString()
              .split('T')[0],
          })
          .eq('id', organizationId)

        if (error) {
          console.error('Database error:', error)
          return new Response('Database error', { status: 500 })
        }

        // Enviar email de confirmação (implementar depois)
        console.log(`Subscription activated for org: ${organizationId}`)
      }

      // Se foi rejeitado
      if (payment.status === 'rejected') {
        console.log(`Payment rejected for org: ${organizationId}`)
        // Enviar email de falha (implementar depois)
      }
    }

    return new Response('OK', { status: 200 })
  } catch (error) {
    console.error('Webhook error:', error)
    return new Response('Internal server error', { status: 500 })
  }
})
