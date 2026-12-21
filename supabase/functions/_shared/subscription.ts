// Regras de assinatura compartilhadas entre as Edge Functions.
// A fonte da verdade é sempre o Mercado Pago: o banco só guarda uma cópia do estado da assinatura.
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2"

export const MP_TOKEN = Deno.env.get('MERCADO_PAGO_ACCESS_TOKEN') || ''
export const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
export const APP_URL = Deno.env.get('APP_URL') || 'https://modula-lemon.vercel.app'

/** Assinaturas recorrentes (preapproval) ficam marcadas assim em payment_method. */
export const RECURRING = 'mp_assinatura'

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey, x-client-info',
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

export const admin = (): SupabaseClient => createClient(SUPABASE_URL, SERVICE_ROLE)

export async function mp(path: string, init: RequestInit = {}) {
  const res = await fetch(`https://api.mercadopago.com${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${MP_TOKEN}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  })
  const text = await res.text()
  let body: any = null
  try { body = text ? JSON.parse(text) : null } catch { body = text }
  return { ok: res.ok, status: res.status, body }
}

/** Confere o login e o papel da pessoa no espaço. Devolve o id da pessoa ou uma resposta de erro. */
export async function requireMember(req: Request, db: SupabaseClient, organizationId: string, roles?: string[]) {
  const token = (req.headers.get('Authorization') || '').replace('Bearer ', '')
  const { data, error } = await db.auth.getUser(token)
  if (error || !data.user) return { error: json({ error: 'Faça login de novo para continuar.' }, 401) }
  const { data: member } = await db
    .from('organization_members')
    .select('roles(key)')
    .eq('organization_id', organizationId)
    .eq('user_id', data.user.id)
    .maybeSingle()
  if (!member) return { error: json({ error: 'Você não faz parte deste espaço.' }, 403) }
  const roleKey = (member as { roles?: { key?: string } }).roles?.key ?? ''
  if (roles && !roles.includes(roleKey)) {
    return { error: json({ error: 'Só quem administra o espaço pode mexer na assinatura.' }, 403) }
  }
  return { user: data.user }
}

/** Busca a assinatura no Mercado Pago e copia o estado para o espaço. */
export async function syncPreapproval(db: SupabaseClient, preapprovalId: string) {
  const res = await mp(`/preapproval/${encodeURIComponent(preapprovalId)}`)
  if (!res.ok) {
    console.error('preapproval fetch failed', res.status, res.body)
    return { ok: false as const, status: res.status }
  }
  const p = res.body
  const organizationId: string | undefined = p.external_reference
  if (!organizationId) return { ok: false as const, status: 422 }

  // só aplica se a assinatura ainda é a do espaço (uma assinatura antiga não sobrescreve a nova)
  const { data: org } = await db.from('organizations').select('subscription_id').eq('id', organizationId).maybeSingle()
  if (!org || org.subscription_id !== p.id) return { ok: true as const, organizationId, status: p.status, ignored: true }

  const next = typeof p.next_payment_date === 'string' ? p.next_payment_date.slice(0, 10) : null
  const update: Record<string, unknown> = {}
  if (p.status === 'authorized') {
    Object.assign(update, { plan_type: 'modula', subscription_status: 'active', payment_method: RECURRING })
    if (next) update.next_billing_date = next
  } else if (p.status === 'paused') {
    Object.assign(update, { subscription_status: 'paused' })
  } else if (p.status === 'cancelled') {
    // o período já pago continua valendo até next_billing_date
    Object.assign(update, { subscription_status: 'canceled' })
  } else {
    Object.assign(update, { subscription_status: 'pending' })
  }

  const { error } = await db.from('organizations').update(update).eq('id', organizationId)
  if (error) {
    console.error('organization update failed', error)
    return { ok: false as const, status: 500 }
  }
  return { ok: true as const, organizationId, status: p.status }
}
