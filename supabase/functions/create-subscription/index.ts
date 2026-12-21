import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { admin, APP_URL, corsHeaders, json, mp, requireMember, RECURRING } from "../_shared/subscription.ts"

const PRICE = 29.90

// Cria uma assinatura recorrente (preapproval): o Mercado Pago cobra o cartão todo mês sozinho.
serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const { organizationId } = await req.json()
    if (!organizationId) return json({ error: 'Espaço não informado.' }, 400)

    const db = admin()
    const auth = await requireMember(req, db, organizationId, ['owner', 'admin'])
    if (auth.error) return auth.error
    const email = auth.user.email
    if (!email) return json({ error: 'Sua conta não tem e-mail.' }, 400)

    const created = await mp('/preapproval', {
      method: 'POST',
      body: JSON.stringify({
        reason: 'Modula - plano mensal',
        external_reference: organizationId,
        // o Mercado Pago exige que a conta que paga use este mesmo e-mail
        payer_email: email,
        auto_recurring: {
          frequency: 1,
          frequency_type: 'months',
          transaction_amount: PRICE,
          currency_id: 'BRL',
        },
        back_url: `${APP_URL}/assinatura?status=retorno`,
        status: 'pending',
      }),
    })

    if (!created.ok || !created.body?.init_point) {
      console.error('preapproval create failed', created.status, created.body)
      return json({ error: 'Não consegui abrir o pagamento agora. Tente de novo.', details: created.body }, 502)
    }

    const { error } = await db
      .from('organizations')
      .update({ subscription_id: created.body.id, subscription_status: 'pending', payment_method: RECURRING })
      .eq('id', organizationId)
    if (error) {
      console.error('organization update failed', error)
      return json({ error: 'Não consegui registrar a assinatura. Tente de novo.' }, 500)
    }

    return json({ init_point: created.body.init_point, subscription_id: created.body.id })
  } catch (error) {
    console.error('create-subscription:', error)
    return json({ error: 'Não consegui abrir o pagamento agora. Tente de novo.' }, 500)
  }
})
