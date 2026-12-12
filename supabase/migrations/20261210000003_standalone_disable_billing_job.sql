-- APP INDEPENDENTE (não vai para o appBase). Ver 20261210000001.
-- O core traz uma rotina agendada que confere assinaturas do Mercado Pago. Este app não cobra
-- ninguém, então a rotina só ficaria falhando todo dia por falta de configuração. Desliga.
DO $$
BEGIN
    IF to_regclass('cron.job') IS NOT NULL AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'reconcile-subscriptions') THEN
        PERFORM cron.unschedule('reconcile-subscriptions');
    END IF;
END $$;
