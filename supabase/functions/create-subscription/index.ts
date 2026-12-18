import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const MERCADO_PAGO_ACCESS_TOKEN = Deno.env.get('MERCADO_PAGO_ACCESS_TOKEN') || ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''

serve(async (req) => {
  // CORS
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    })
  }

  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 })
  }

  try {
    const { organizationId, userEmail } = await req.json()

    if (!organizationId || !userEmail) {
      return new Response(
        JSON.stringify({ error: 'Missing organizationId or userEmail' }),
        { status: 400 }
      )
    }

    // Criar preferência no Mercado Pago
    const preference = {
      items: [
        {
          title: "Assinatura Modula - R$ 29,90/mês",
          quantity: 1,
          currency_id: "BRL",
          unit_price: 29.90,
          description: "Acesso completo a todos os módulos por 30 dias",
        },
      ],
      payer: {
        email: userEmail,
      },
      back_urls: {
        success: `${SUPABASE_URL.replace('.co', '.app')}/sucesso?org=${organizationId}`,
        failure: `${SUPABASE_URL.replace('.co', '.app')}/falha?org=${organizationId}`,
        pending: `${SUPABASE_URL.replace('.co', '.app')}/pendente?org=${organizationId}`,
      },
      auto_return: "approved",
      external_reference: organizationId,
      expires: true,
      expiration_date_from: new Date().toISOString(),
      expiration_date_to: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    }

    const mpResponse = await fetch(
      "https://api.mercadopago.com/checkout/preferences",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${MERCADO_PAGO_ACCESS_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(preference),
      }
    )

    if (!mpResponse.ok) {
      const error = await mpResponse.text()
      console.error('Mercado Pago error:', error)
      return new Response(
        JSON.stringify({ error: 'Failed to create preference' }),
        { status: 500 }
      )
    }

    const mpData = await mpResponse.json()

    // Guardar preferência no banco
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    await supabase
      .from('organizations')
      .update({
        subscription_id: mpData.id,
        subscription_status: 'pending',
      })
      .eq('id', organizationId)

    return new Response(
      JSON.stringify({
        init_point: mpData.init_point,
        preference_id: mpData.id
      }),
      {
        headers: { 'Content-Type': 'application/json' },
      }
    )
  } catch (error) {
    console.error('Error:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500 }
    )
  }
})
