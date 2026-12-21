import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { admin, corsHeaders, json, RECURRING, requireMember, syncPreapproval } from "../_shared/subscription.ts"

// Confere a assinatura do espaço direto no Mercado Pago e atualiza o banco.
// Usado na volta do pagamento, ao abrir o Plano e quando a data paga passa (não depende do aviso chegar).
serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const { organizationId } = await req.json()
    if (!organizationId) return json({ error: 'Espaço não informado.' }, 400)

    const db = admin()
    const auth = await requireMember(req, db, organizationId)
    if (auth.error) return auth.error

    const { data: org } = await db
      .from('organizations')
      .select('subscription_id, payment_method')
      .eq('id', organizationId)
      .maybeSingle()
    if (!org?.subscription_id || org.payment_method !== RECURRING) return json({ synced: false })

    const result = await syncPreapproval(db, org.subscription_id)
    if (!result.ok) return json({ error: 'Não consegui conferir a assinatura agora.' }, 502)
    return json({ synced: true, status: result.status })
  } catch (error) {
    console.error('sync-subscription:', error)
    return json({ error: 'Não consegui conferir a assinatura agora.' }, 500)
  }
})
