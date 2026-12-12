-- =============================================================================
-- CORE 20261117000007 — audit_logs
-- =============================================================================
-- Histórico append-only de alterações importantes.
--  - Sem FK para organizations/profiles: o histórico sobrevive à exclusão.
--  - action no formato  dominio.acao  (ex.: member.role_changed). Módulos
--    podem registrar novas ações sem migrar o CORE.
--  - Escrita só pela função public.log_audit() e pelos triggers do CORE.
--    O bloqueio de UPDATE/DELETE via RLS é feito na etapa 2.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.audit_logs (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id uuid,
    actor_id        uuid,
    action          text NOT NULL
                    CHECK (action ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_.]*$'),
    target_type     text NOT NULL CHECK (char_length(target_type) BETWEEN 1 AND 60),
    target_id       text,
    metadata        jsonb NOT NULL DEFAULT '{}'::jsonb
                    CHECK (jsonb_typeof(metadata) = 'object'),
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_org_created_idx
    ON public.audit_logs (organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_actor_idx
    ON public.audit_logs (actor_id);

COMMENT ON TABLE public.audit_logs IS
    'Auditoria append-only. Sem FKs de propósito, para preservar o histórico.';
