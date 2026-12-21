import { useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useOrg } from '../org/OrgProvider'
import { supabase } from '../lib/supabase'
import { env } from '../lib/env'

export function AssinaturaPagina() {
  const { user } = useAuth()
  const org = useOrg()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [canceling, setCanceling] = useState(false)

  const handleAssinar = async () => {
    setLoading(true)
    setError('')

    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const accessToken = sessionData.session?.access_token ?? env.supabaseAnonKey

      const response = await fetch(`${env.supabaseUrl}/functions/v1/create-subscription`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
          'apikey': env.supabaseAnonKey,
        },
        body: JSON.stringify({
          organizationId: org.activeOrgId,
          userEmail: user?.email,
        }),
      })

      if (!response.ok) {
        const text = await response.text().catch(() => '')
        throw new Error(text || 'Erro ao criar assinatura')
      }

      const data = await response.json()

      if (data.init_point) {
        window.location.href = data.init_point
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro desconhecido')
      setLoading(false)
    }
  }

  const handleCancelar = async () => {
    setCanceling(true)
    setError('')
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const response = await fetch(`${env.supabaseUrl}/functions/v1/cancel-subscription`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${sessionData.session?.access_token ?? ''}`,
          'apikey': env.supabaseAnonKey,
        },
        body: JSON.stringify({ organizationId: org.activeOrgId }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Não consegui cancelar agora. Tente de novo.')
      setConfirmCancel(false)
      org.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui cancelar agora. Tente de novo.')
    } finally {
      setCanceling(false)
    }
  }

  const active = org.active
  const billingDate = active?.next_billing_date
    ? new Date(`${active.next_billing_date}T12:00:00`).toLocaleDateString('pt-BR')
    : null

  if (active?.plan_type === 'modula' && active.subscription_status === 'canceled') {
    return (
      <div className="assinatura-container">
        <div className="card">
          <h1>Assinatura cancelada</h1>
          <p>Você não será cobrado de novo.</p>
          {billingDate ? <p>Você continua com acesso completo até <strong>{billingDate}</strong>.</p> : null}
          <p>Mudou de ideia? É só assinar de novo quando quiser.</p>
          {error && <p className="error">{error}</p>}
          <button className="btn btn-primary" onClick={handleAssinar} disabled={loading}>
            {loading ? 'Redirecionando...' : 'Assinar de novo'}
          </button>
        </div>
      </div>
    )
  }

  if (active?.plan_type === 'modula') {
    return (
      <div className="assinatura-container">
        <div className="card">
          <h1>✅ Assinatura Ativa</h1>
          <p>Você tem acesso a todos os módulos.</p>
          {billingDate ? <p>Próxima cobrança: <strong>{billingDate}</strong></p> : null}
          {error && <p className="error">{error}</p>}
          {confirmCancel ? (
            <>
              <p>Cancelar a assinatura? Você não será cobrado de novo e continua com acesso até {billingDate ?? 'o fim do período pago'}.</p>
              <button className="btn btn-secondary" onClick={handleCancelar} disabled={canceling}>
                {canceling ? 'Cancelando...' : 'Sim, cancelar'}
              </button>
              <button className="btn btn-primary" onClick={() => setConfirmCancel(false)} disabled={canceling}>
                Não, manter assinatura
              </button>
            </>
          ) : (
            <button className="btn btn-secondary" onClick={() => { setError(''); setConfirmCancel(true) }}>
              Cancelar assinatura
            </button>
          )}
        </div>
      </div>
    )
  }

  const trialEnd = active?.trial_ends_at ? new Date(active.trial_ends_at) : null
  const daysLeft = trialEnd ? Math.ceil((trialEnd.getTime() - Date.now()) / (1000 * 60 * 60 * 24)) : 0

  if (active?.plan_type === 'trial' && daysLeft > 0) {

    return (
      <div className="assinatura-container">
        <div className="card">
          <h1>🎁 Trial Ativo</h1>
          <p>Você está usando Modula gratuitamente.</p>
          <p>
            <strong>{daysLeft} dia{daysLeft > 1 ? 's' : ''}</strong> de acesso completo
          </p>

          <div className="plano">
            <h2>💎 Modula</h2>
            <p className="preco">R$ 29,90/mês</p>
            <ul>
              <li>✅ Todos os módulos</li>
              <li>✅ Registros ilimitados</li>
              <li>✅ Convitar usuários</li>
              <li>✅ Suporte prioritário</li>
              <li>✅ Backup automático</li>
            </ul>

            {error && <p className="error">{error}</p>}

            <button
              className="btn btn-primary"
              onClick={handleAssinar}
              disabled={loading}
            >
              {loading ? 'Redirecionando...' : 'Assinar Agora'}
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="assinatura-container">
      <div className="card">
        <h1>⏰ Trial Expirado</h1>
        <p>Sua trial de 7 dias terminou.</p>
        <p>Assine para continuar usando Modula.</p>

        <div className="plano">
          <h2>💎 Modula</h2>
          <p className="preco">R$ 29,90/mês</p>
          <ul>
            <li>✅ Todos os módulos</li>
            <li>✅ Registros ilimitados</li>
            <li>✅ Convitar usuários</li>
            <li>✅ Suporte prioritário</li>
            <li>✅ Backup automático</li>
          </ul>

          {error && <p className="error">{error}</p>}

          <button
            className="btn btn-primary"
            onClick={handleAssinar}
            disabled={loading}
          >
            {loading ? 'Redirecionando...' : 'Assinar Agora'}
          </button>
        </div>
      </div>
    </div>
  )
}
