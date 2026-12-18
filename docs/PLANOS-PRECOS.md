# 💰 Planos & Preços - Modula

## 📋 Estrutura de Planos

Modula usa um modelo **Freemium com Trial**:

### 🎁 Plano GRATUITO (Trial de 7 dias)

```
Acesso Completo por 7 dias
├─ ✅ Todos os módulos disponíveis
├─ ✅ Registros ilimitados
├─ ✅ Convitar usuários
├─ ✅ Exportar dados (LGPD)
├─ ✅ Suporte por email
└─ ⏰ Depois dos 7 dias: COBRADO ou BLOQUEADO
```

**Valor:** R$ 0,00  
**Duração:** 7 dias  
**Próximo passo:** Cobrança automática ou aviso para assinar

---

### 💎 Plano MODULA (R$ 29,90/mês)

```
Acesso Completo Permanente
├─ ✅ Todos os módulos
├─ ✅ Registros ilimitados
├─ ✅ Convitar usuários ilimitados
├─ ✅ Exportar dados completo
├─ ✅ Suporte prioritário (24h)
├─ ✅ Backup automático
└─ ✅ Acesso vitalício enquanto pagar
```

**Valor:** R$ 29,90/mês  
**Renovação:** Automática (cartão ou PIX)  
**Cancelamento:** A qualquer hora, sem multa

---

## 📊 Tabela Comparativa

| Funcionalidade | Trial (7 dias) | Modula (R$ 29,90/mês) |
|---|---|---|
| **Módulos** | ✅ Todos | ✅ Todos |
| **Registros** | ✅ Ilimitados | ✅ Ilimitados |
| **Usuários** | ✅ Convitar | ✅ Convitar |
| **Exportar Dados** | ✅ Sim | ✅ Sim |
| **Backup** | ⏳ Diário (7 dias) | ✅ Automático |
| **Suporte** | ✅ Email (demora) | ✅ Prioridade (24h) |
| **Duração** | 7 dias | Indefinido |
| **Preço** | R$ 0 | R$ 29,90/mês |

---

## 🔄 Fluxo de Cobrança

```
1. Usuário cria conta
   ↓
2. Entra na trial (7 dias)
   - Vê um banner: "Trial termina em X dias"
   ↓
3. Faltam 2 dias para vencer
   - Email: "Sua trial termina em 2 dias"
   ↓
4. Trial vence
   - OPÇÃO A: Cobra automaticamente R$ 29,90
   - OPÇÃO B: Bloqueia acesso e pede para assinar
   ↓
5. Usuário no plano pago
   - Cobra todo mês automaticamente
   - Pode cancelar quando quiser
```

---

## 💳 Pagamento

**Gateway recomendado:** 
- [ ] Stripe (melhor para SaaS)
- [ ] Mercado Pago (popular no Brasil)
- [ ] PagSeguro (alternativa)

**Métodos aceitos:**
- Cartão de crédito (mensal)
- PIX (mensal)
- Pagar com boleto (opcional)

---

## 📈 Estratégia

```
Por que funciona:

1. ZERO risco para usuário novo
   └─ Experimenta TUDO sem pagar

2. Alta conversão após trial
   └─ Depois de 7 dias usando, fica difícil parar
   └─ Já criou hábito, já tem dados

3. Preço único
   └─ Sem confusão ("qual plano escolho?")
   └─ R$ 29,90 é acessível para B2C

4. Fácil de implementar
   └─ Só precisa controlar data de criação
   └─ Bloqueia ou cobra automaticamente após 7 dias

5. Reduz churn
   └─ Cobrança automática = menos abandono
   └─ Trial cria compromisso psicológico
```

---

## 🔐 Segurança da Cobrança

- ✅ Nunca guardar dados do cartão (PCI compliance)
- ✅ Usar gateway confiável (Stripe/Mercado Pago)
- ✅ Confirmar pagamento antes de liberar
- ✅ Aviso de cobrança 2 dias antes
- ✅ Facilitar cancelamento (1 clique)

---

## 📋 Implementação (Próximos Passos)

### No Banco (Supabase):

```sql
-- Adicionar colunas na tabela de organizações
ALTER TABLE organizations ADD COLUMN (
  plan_type VARCHAR(50) DEFAULT 'trial',  -- 'trial' ou 'modula'
  trial_started_at TIMESTAMP,
  trial_ends_at TIMESTAMP,
  subscription_id VARCHAR(255),  -- ID do gateway (Stripe/MP)
  subscription_status VARCHAR(50),  -- 'active', 'canceled', 'expired'
  payment_method VARCHAR(50),  -- 'credit_card', 'pix', 'boleto'
  next_billing_date DATE
);

-- Função para verificar trial expirado
CREATE FUNCTION check_trial_expired() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.plan_type = 'trial' AND NOW() > NEW.trial_ends_at THEN
    -- Bloquear acesso ou cobrar
    NEW.subscription_status = 'trial_expired';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
```

### No Frontend (React):

```tsx
// Verificar se trial expirou
if (org.plan_type === 'trial' && new Date() > org.trial_ends_at) {
  return <TrialExpiredScreen onUpgrade={handleUpgrade} />;
}

// Mostrar aviso de trial vencendo em X dias
if (daysUntilTrialEnds <= 2) {
  return <TrialEndingBanner daysLeft={daysUntilTrialEnds} />;
}
```

### Gateway (Stripe/Mercado Pago):

```
1. Integrar SDK do gateway
2. Função para criar assinatura recorrente
3. Webhook para confirmar pagamento
4. Função para cancelar assinatura
5. Função para lidar com pagamento falho
```

---

## 🎯 Próximos Passos

```
HOJE:
  ✅ Definir planos ← FEITO
  
ESSA SEMANA:
  [ ] Escolher gateway (Stripe? Mercado Pago?)
  [ ] Configurar contas no gateway
  [ ] Implementar tabelas no banco
  
PRÓXIMAS 2 SEMANAS:
  [ ] Integrar SDK no frontend
  [ ] Criar telas de pagamento
  [ ] Testar fluxo completo
  [ ] Configurar webhooks
  
ANTES DE LANÇAR:
  [ ] Testar com cartão de teste
  [ ] Testar cancelamento
  [ ] Testar aviso de cobrança
  [ ] Testar trial expirado
```

---

## 💡 Dicas

- **Aviso de cobrança:** Enviar email 2 dias antes com botão "Assinar agora"
- **Trial expirado:** Não deletar dados, só bloquear. Oferece chance de reativar
- **Cancelamento fácil:** 1 clique em Configurações. Resgata usuários
- **Retenção:** Email semana 1 "Aproveite os benefícios!", semana 5 "Faltam 2 dias"

---

**Pronto! Planos definidos. Próximo: Escolher gateway de pagamento!**
