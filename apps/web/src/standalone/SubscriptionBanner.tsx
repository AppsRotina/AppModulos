import { useEffect, useState } from 'react'
import { useOrg } from '../org/OrgProvider'

export function SubscriptionBanner() {
  const org = useOrg()
  const [daysLeft, setDaysLeft] = useState(0)
  const [showBanner, setShowBanner] = useState(false)

  useEffect(() => {
    if (org.active?.plan_type !== 'trial') return
    if (!org.active?.trial_ends_at) return

    const trialEnd = new Date(org.active.trial_ends_at)
    const now = new Date()
    const days = Math.ceil((trialEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))

    setDaysLeft(days)
    setShowBanner(days <= 2 && days >= 0)
  }, [org.active?.plan_type, org.active?.trial_ends_at])

  if (!showBanner) return null

  return (
    <div className="subscription-banner">
      <p>
        ⏰ Sua trial termina em <strong>{daysLeft} dia{daysLeft > 1 ? 's' : ''}</strong>
      </p>
      <a href="/assinatura" className="btn btn-primary">
        Assinar por R$ 29,90/mês
      </a>
    </div>
  )
}
