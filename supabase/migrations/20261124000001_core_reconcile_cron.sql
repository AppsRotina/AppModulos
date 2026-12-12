-- =============================================================================
-- CORE 20261124000001 — conferência agendada das assinaturas
-- =============================================================================
-- A cada 10 minutos o pg_cron chama a função reconcile-subscriptions, que
-- confere no Mercado Pago as assinaturas pendentes, autorizadas e pausadas.
-- Assim a base fica certa mesmo quando uma notificação do webhook não chega.
--
-- Segredos NÃO ficam nesta migração. Criados uma vez por ambiente no Vault:
--   reconcile_function_url  -> https://<projeto>.supabase.co/functions/v1/reconcile-subscriptions
--   reconcile_cron_secret   -> mesmo valor do segredo CRON_SECRET da função
-- Sem eles o job roda, mas a chamada falha (registrada em cron.job_run_details).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- Reagendar sem duplicar se a migração rodar de novo.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'reconcile-subscriptions') THEN
        PERFORM cron.unschedule('reconcile-subscriptions');
    END IF;
END
$$;

SELECT cron.schedule(
    'reconcile-subscriptions',
    '*/10 * * * *',
    $job$
    SELECT net.http_post(
        url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'reconcile_function_url'),
        headers := jsonb_build_object(
            'content-type', 'application/json',
            'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'reconcile_cron_secret')
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 60000
    );
    $job$
);
