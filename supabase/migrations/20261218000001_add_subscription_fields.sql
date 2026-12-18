-- Adicionar campos de assinatura/trial nas organizações

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS plan_type VARCHAR(50) DEFAULT 'trial';
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS subscription_id VARCHAR(255);
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS subscription_status VARCHAR(50) DEFAULT 'trial';
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS payment_method VARCHAR(50);
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS next_billing_date DATE;

-- Função para verificar se trial expirou
CREATE OR REPLACE FUNCTION is_trial_expired(org_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM organizations
    WHERE id = org_id
    AND plan_type = 'trial'
    AND trial_ends_at IS NOT NULL
    AND trial_ends_at < NOW()
  );
END;
$$ LANGUAGE plpgsql;

-- Função para ativar assinatura paga
CREATE OR REPLACE FUNCTION activate_subscription(
  org_id UUID,
  subscription_id_mp VARCHAR,
  method VARCHAR
)
RETURNS VOID AS $$
BEGIN
  UPDATE organizations
  SET
    plan_type = 'modula',
    subscription_id = subscription_id_mp,
    subscription_status = 'active',
    payment_method = method,
    next_billing_date = CURRENT_DATE + INTERVAL '30 days'
  WHERE id = org_id;
END;
$$ LANGUAGE plpgsql;

-- Função para cancelar assinatura
CREATE OR REPLACE FUNCTION cancel_subscription(org_id UUID)
RETURNS VOID AS $$
BEGIN
  UPDATE organizations
  SET
    plan_type = 'canceled',
    subscription_status = 'canceled'
  WHERE id = org_id;
END;
$$ LANGUAGE plpgsql;

-- Trigger para registrar quando trial foi criado
CREATE OR REPLACE FUNCTION set_trial_dates()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.plan_type = 'trial' AND NEW.trial_started_at IS NULL THEN
    NEW.trial_started_at = NOW();
    NEW.trial_ends_at = NOW() + INTERVAL '7 days';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trigger_set_trial_dates ON organizations;

CREATE TRIGGER trigger_set_trial_dates
BEFORE INSERT ON organizations
FOR EACH ROW
EXECUTE FUNCTION set_trial_dates();

-- Índices para performance
CREATE INDEX IF NOT EXISTS idx_organizations_plan_type ON organizations(plan_type);
CREATE INDEX IF NOT EXISTS idx_organizations_trial_ends_at ON organizations(trial_ends_at);
CREATE INDEX IF NOT EXISTS idx_organizations_subscription_status ON organizations(subscription_status);
