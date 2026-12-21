import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { admin, corsHeaders, json, mp, RECURRING, requireMember } from "../_shared/subscription.ts"

// Cancelar = parar as próximas cobranças. O acesso continua até next_billing_date.
serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const { organizationId } = await req.json()
    if (!organizationId) return json({ error: 'Espaço não informado.' }, 400)

    const db = admin()
    const auth = await requireMember(req, db, organizationId, ['owner', 'admin'])
    if (auth.error) return auth.error

    const { data: org } = await db
      .from('organizations')
      .select('plan_type, subscription_id, payment_method, next_billing_date')
      .eq('id', organizationId)
      .maybeSingle()
    if (!org || org.plan_type !== 'modula') return json({ error: 'Este espaço não tem assinatura ativa.' }, 400)

    // assinatura recorrente: cancela no Mercado Pago primeiro, senão ele continuaria cobrando
    if (org.payment_method === RECURRING && org.subscription_id) {
      const res = await mp(`/preapproval/${encodeURIComponent(org.subscription_id)}`, {
        method: 'PUT',
        body: JSON.stringify({ status: 'cancelled' }),
      })
      const alreadyCancelled = res.body?.status === 'cancelled'
      if (!res.ok && !alreadyCancelled) {
        console.error('preapproval cancel failed', res.status, res.body)
        return json({ error: 'Não consegui cancelar no Mercado Pago agora. Tente de novo.' }, 502)
      }
    }

    const { error } = await db.from('organizations').update({ subscription_status: 'canceled' }).eq('id', organizationId)
    if (error) return json({ error: 'Não consegui cancelar agora. Tente de novo.' }, 500)

    return json({ ok: true, access_until: org.next_billing_date })
  } catch (error) {
    console.error('cancel-subscription:', error)
    return json({ error: 'Não consegui cancelar agora. Tente de novo.' }, 500)
  }
})
