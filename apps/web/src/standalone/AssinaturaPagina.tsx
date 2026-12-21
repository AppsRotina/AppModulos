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

  if ((org.active as any)?.plan_type === 'modula') {
    return (
      <div className="assinatura-container">
        <div className="card">
          <h1>✅ Assinatura Ativa</h1>
          <p>Você tem acesso a todos os módulos.</p>
          <p>
            Próxima cobrança: <strong>{(org.active as any).next_billing_date}</strong>
          </p>
          <button className="btn btn-secondary" onClick={() => alert('Cancelar em Configurações')}>
            Cancelar Assinatura
          </button>
        </div>
      </div>
    )
  }

  if ((org.active as any)?.plan_type === 'trial') {
    const trialEnd = new Date((org.active as any).trial_ends_at || '')
    const daysLeft = Math.ceil(
      (trialEnd.getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24)
    )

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
