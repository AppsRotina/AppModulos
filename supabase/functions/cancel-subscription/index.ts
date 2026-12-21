import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey, x-client-info',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

// O pagamento é mensal e avulso: cancelar significa não renovar. O acesso continua até next_billing_date.
serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const token = (req.headers.get('Authorization') || '').replace('Bearer ', '')
    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    const { data: userData, error: userError } = await admin.auth.getUser(token)
    if (userError || !userData.user) return json({ error: 'Faça login de novo para cancelar.' }, 401)

    const { organizationId } = await req.json()
    if (!organizationId) return json({ error: 'Espaço não informado.' }, 400)

    const { data: member } = await admin
      .from('organization_members')
      .select('roles(key)')
      .eq('organization_id', organizationId)
      .eq('user_id', userData.user.id)
      .maybeSingle()
    const roleKey = (member as { roles?: { key?: string } } | null)?.roles?.key
    if (roleKey !== 'owner' && roleKey !== 'admin') {
      return json({ error: 'Só quem administra o espaço pode cancelar a assinatura.' }, 403)
    }

    const { data: org, error } = await admin
      .from('organizations')
      .update({ subscription_status: 'canceled' })
      .eq('id', organizationId)
      .eq('plan_type', 'modula')
      .select('next_billing_date')
      .maybeSingle()
    if (error) return json({ error: 'Não consegui cancelar agora. Tente de novo.' }, 500)
    if (!org) return json({ error: 'Este espaço não tem assinatura ativa.' }, 400)

    return json({ ok: true, access_until: org.next_billing_date })
  } catch (error) {
    console.error('cancel-subscription:', error)
    return json({ error: 'Não consegui cancelar agora. Tente de novo.' }, 500)
  }
})
