import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const MERCADO_PAGO_ACCESS_TOKEN = Deno.env.get('MERCADO_PAGO_ACCESS_TOKEN') || ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
const APP_URL = Deno.env.get('APP_URL') || 'https://modula-lemon.vercel.app'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey, x-client-info',
}

serve(async (req) => {
  // CORS
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders })
  }

  try {
    const { organizationId, userEmail } = await req.json()

    if (!organizationId || !userEmail) {
      return new Response(
        JSON.stringify({ error: 'Missing organizationId or userEmail' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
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
        success: `${APP_URL}/assinatura?status=sucesso`,
        failure: `${APP_URL}/assinatura?status=falha`,
        pending: `${APP_URL}/assinatura?status=pendente`,
      },
      auto_return: "approved",
      external_reference: organizationId,
      notification_url: `${SUPABASE_URL}/functions/v1/webhooks-mercado-pago`,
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
        JSON.stringify({ error: 'Failed to create preference', details: error }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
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
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  } catch (error) {
    console.error('Error:', error)
    return new Response(
      JSON.stringify({ error: 'Internal server error', details: String(error) }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
