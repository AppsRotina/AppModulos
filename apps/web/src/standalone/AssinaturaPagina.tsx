import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useOrg } from '../org/OrgProvider'
import { callBilling } from '../lib/billing'

// espaços já conferidos nesta visita: sobrevive à tela ser montada de novo (evita conferir em loop)
const checkedOrgs = new Set<string>()

const BENEFITS =['Todos os módulos', 'Registros ilimitados', 'Convidar pessoas', 'Suporte prioritário', 'Backup automático']

function Plano({ error, loading, onAssinar, label }: { error: string; loading: boolean; onAssinar: () => void; label: string }) {
  return (
    <div className="plano">
      <h2>💎 Modula</h2>
      <p className="preco">R$ 29,90/mês</p>
      <p>Cobrança automática todo mês no cartão. Cancele quando quiser.</p>
      <ul>{BENEFITS.map((b) => <li key={b}>✅ {b}</li>)}</ul>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn btn-primary" onClick={onAssinar} disabled={loading}>
        {loading ? 'Abrindo o pagamento...' : label}
      </button>
    </div>
  )
}

export function AssinaturaPagina() {
  const org = useOrg()
  const location = useLocation()
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [canceling, setCanceling] = useState(false)
  const [checking, setChecking] = useState(false)
  const [info, setInfo] = useState('')

  const active = org.active
  const orgId = org.activeOrgId
  const returning = new URLSearchParams(location.search).get('status') === 'retorno'
  const recurring = active?.payment_method === 'mp_assinatura'

  const conferir = async (manual = false) => {
    if (!orgId) return
    setChecking(true)
    setError('')
    setInfo('')
    try {
      const result = await callBilling<{ synced?: boolean; status?: string }>('sync-subscription', orgId)
      if (manual && result.status === 'pending') {
        setInfo('O Mercado Pago ainda não confirmou nenhum pagamento desta assinatura. Se você não chegou a concluir, clique em "Abrir o pagamento de novo".')
      }
      org.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui conferir a assinatura agora.')
    } finally {
      setChecking(false)
    }
  }

  // ao abrir o Plano (e na volta do Mercado Pago) confere o estado real da assinatura
  useEffect(() => {
    if (!orgId) return
    if (!returning && !recurring) return
    // na volta do pagamento confere sempre; ao só abrir o Plano, uma vez por visita
    if (!returning && checkedOrgs.has(orgId)) return
    checkedOrgs.add(orgId)
    void conferir().then(() => { if (returning) navigate('/assinatura', { replace: true }) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, returning, recurring])

  const handleAssinar = async () => {
    if (!orgId) return
    setLoading(true)
    setError('')
    try {
      const data = await callBilling<{ init_point?: string }>('create-subscription', orgId)
      if (!data.init_point) throw new Error('Não consegui abrir o pagamento agora. Tente de novo.')
      window.location.href = data.init_point
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui abrir o pagamento agora. Tente de novo.')
      setLoading(false)
    }
  }

  const handleCancelar = async () => {
    if (!orgId) return
    setCanceling(true)
    setError('')
    try {
      await callBilling('cancel-subscription', orgId)
      setConfirmCancel(false)
      org.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não consegui cancelar agora. Tente de novo.')
    } finally {
      setCanceling(false)
    }
  }

  const billingDate = active?.next_billing_date
    ? new Date(`${active.next_billing_date}T12:00:00`).toLocaleDateString('pt-BR')
    : null

  if (checking && returning) {
    return (
      <div className="assinatura-container">
        <div className="card"><h1>Conferindo o seu pagamento...</h1><p>Só um instante.</p></div>
      </div>
    )
  }

  if (active?.subscription_status === 'pending' && recurring) {
    return (
      <div className="assinatura-container">
        <div className="card">
          <h1>⏳ Aguardando o pagamento</h1>
          <p>Assim que o Mercado Pago confirmar, a sua assinatura fica ativa. Isso costuma levar alguns minutos.</p>
          <p>Não terminou o pagamento? Você pode abrir de novo.</p>
          {info && <p className="info" role="status">{info}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn btn-primary" onClick={() => conferir(true)} disabled={checking}>
            {checking ? 'Conferindo...' : 'Já paguei, conferir agora'}
          </button>
          <button className="btn btn-secondary" onClick={handleAssinar} disabled={loading}>
            {loading ? 'Abrindo o pagamento...' : 'Abrir o pagamento de novo'}
          </button>
        </div>
      </div>
    )
  }

  if (active?.plan_type === 'modula' && active.subscription_status === 'canceled') {
    return (
      <div className="assinatura-container">
        <div className="card">
          <h1>Assinatura cancelada</h1>
          <p>Você não será cobrado de novo.</p>
          {billingDate ? <p>Você continua com acesso completo até <strong>{billingDate}</strong>.</p> : null}
          <p>Mudou de ideia? É só assinar de novo quando quiser.</p>
          <Plano error={error} loading={loading} onAssinar={handleAssinar} label="Assinar de novo" />
        </div>
      </div>
    )
  }

  if (active?.plan_type === 'modula' && active.subscription_status === 'paused') {
    return (
      <div className="assinatura-container">
        <div className="card">
          <h1>⚠️ Pagamento não aprovado</h1>
          <p>O Mercado Pago não conseguiu cobrar o seu cartão, e a assinatura foi pausada.</p>
          <p>Assine de novo com outro cartão para voltar a registrar.</p>
          <Plano error={error} loading={loading} onAssinar={handleAssinar} label="Assinar de novo" />
        </div>
      </div>
    )
  }

  if (active?.plan_type === 'modula') {
    return (
      <div className="assinatura-container">
        <div className="card">
          <h1>✅ Assinatura ativa</h1>
          <p>Você tem acesso a todos os módulos.</p>
          {billingDate ? <p>Próxima cobrança: <strong>{billingDate}</strong>{recurring ? ', automática no cartão.' : '.'}</p> : null}
          {error && <p className="error" role="alert">{error}</p>}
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
          <h1>🎁 Teste grátis</h1>
          <p>Você está usando o Modula de graça.</p>
          <p>Faltam <strong>{daysLeft} dia{daysLeft > 1 ? 's' : ''}</strong> de acesso completo.</p>
          <Plano error={error} loading={loading} onAssinar={handleAssinar} label="Assinar agora" />
        </div>
      </div>
    )
  }

  return (
    <div className="assinatura-container">
      <div className="card">
        <h1>⏰ O teste grátis terminou</h1>
        <p>Assine para continuar registrando no Modula. Seus dados continuam guardados.</p>
        <Plano error={error} loading={loading} onAssinar={handleAssinar} label="Assinar agora" />
      </div>
    </div>
  )
}
