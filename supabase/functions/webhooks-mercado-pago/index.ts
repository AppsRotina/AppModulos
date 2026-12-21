import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { admin, mp, RECURRING, syncPreapproval } from "../_shared/subscription.ts"

// Recebe os avisos do Mercado Pago. O aviso só diz "algo mudou": o estado é sempre buscado
// no próprio Mercado Pago, então um aviso falso não ativa nada.
serve(async (req) => {
  if (req.method !== 'POST') return new Response('Not allowed', { status: 405 })

  try {
    const url = new URL(req.url)
    const body = await req.json().catch(() => ({}))
    const topic = body.type || body.topic || url.searchParams.get('type') || url.searchParams.get('topic')
    const resourceId = String(body.data?.id || url.searchParams.get('data.id') || url.searchParams.get('id') || '')
    if (!resourceId) return new Response('OK', { status: 200 })

    const db = admin()
    let preapprovalId: string | null = null

    if (topic === 'subscription_preapproval') {
      preapprovalId = resourceId
    } else if (topic === 'subscription_authorized_payment') {
      // cobrança mensal: descobre de qual assinatura ela é
      const res = await mp(`/authorized_payments/${encodeURIComponent(resourceId)}`)
      if (res.ok) preapprovalId = res.body?.preapproval_id ?? null
      if (!preapprovalId && res.ok && res.body?.external_reference) {
        preapprovalId = await subscriptionOf(db, res.body.external_reference)
      }
    } else if (topic === 'payment') {
      const res = await mp(`/v1/payments/${encodeURIComponent(resourceId)}`)
      if (res.ok) {
        preapprovalId = res.body?.metadata?.preapproval_id ?? null
        if (!preapprovalId && res.body?.external_reference) {
          preapprovalId = await subscriptionOf(db, res.body.external_reference)
        }
      }
    }

    if (preapprovalId) {
      const result = await syncPreapproval(db, preapprovalId)
      console.log('webhook', topic, resourceId, '->', preapprovalId, result)
      // falha ao conferir: pede para o Mercado Pago reenviar mais tarde
      if (!result.ok) return new Response('Retry', { status: 500 })
    }
    return new Response('OK', { status: 200 })
  } catch (error) {
    console.error('Webhook error:', error)
    return new Response('Internal server error', { status: 500 })
  }
})

/** Assinatura recorrente atual do espaço, se houver. */
async function subscriptionOf(db: ReturnType<typeof admin>, organizationId: string) {
  const { data } = await db
    .from('organizations')
    .select('subscription_id, payment_method')
    .eq('id', organizationId)
    .maybeSingle()
  return data?.payment_method === RECURRING ? data.subscription_id : null
}
