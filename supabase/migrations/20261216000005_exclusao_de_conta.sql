-- Exclusão de conta (LGPD), com prazo de 7 dias para desistir.
--
-- Regras:
--   * a pessoa pede a exclusão; ela só acontece depois de 7 dias, e pode ser cancelada antes;
--   * loja com outra pessoa continua: se a pessoa que sai era dona, outra vira dona;
--     a autoria dos lançamentos dela passa para quem continua (não some nada da loja);
--   * loja que só tinha essa pessoa é marcada como apagada (some do app);
--   * a conta de login e o perfil são apagados no fim.
-- A execução roda pelo pg_cron, todo dia às 03:00 (horário do servidor).

CREATE TABLE IF NOT EXISTS public.conta_exclusoes (
    user_id       uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    requested_at  timestamptz NOT NULL DEFAULT now(),
    scheduled_for timestamptz NOT NULL,
    cancelled_at  timestamptz
);

ALTER TABLE public.conta_exclusoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY conta_exclusoes_select_self ON public.conta_exclusoes
    FOR SELECT TO authenticated USING (user_id = public.auth_uid());

-- Pedir (ou repedir) a exclusão. Devolve a data em que acontece.
CREATE OR REPLACE FUNCTION public.solicitar_exclusao_conta()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := public.auth_uid();
    v_when timestamptz;
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
    INSERT INTO public.conta_exclusoes (user_id, scheduled_for)
    VALUES (v_uid, now() + interval '7 days')
    ON CONFLICT (user_id) DO UPDATE
        SET requested_at = now(), scheduled_for = now() + interval '7 days', cancelled_at = NULL
    RETURNING scheduled_for INTO v_when;
    RETURN v_when;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancelar_exclusao_conta()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF public.auth_uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
    UPDATE public.conta_exclusoes SET cancelled_at = now()
     WHERE user_id = public.auth_uid() AND cancelled_at IS NULL;
END;
$$;

-- Executa as exclusões vencidas. Só o agendador chama (ninguém pela API).
CREATE OR REPLACE FUNCTION public.financas_executar_exclusoes()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user record;
    v_org record;
    v_other uuid;
    v_done integer := 0;
    v_tabelas text[] := ARRAY[
        'financas_accounts', 'financas_categories', 'financas_fee_rules', 'financas_products',
        'financas_receivables', 'financas_sales', 'financas_stock_items', 'financas_trades',
        'financas_transactions'
    ];
    v_t text;
BEGIN
    FOR v_user IN
        SELECT user_id FROM public.conta_exclusoes
         WHERE scheduled_for <= now() AND cancelled_at IS NULL
    LOOP
        FOR v_org IN
            SELECT m.organization_id, m.role_id, o.type
              FROM public.organization_members m
              JOIN public.organizations o ON o.id = m.organization_id
             WHERE m.user_id = v_user.user_id
        LOOP
            -- quem continua na loja (sem a pessoa que sai)
            SELECT m2.user_id INTO v_other
              FROM public.organization_members m2
              JOIN public.roles r ON r.id = m2.role_id
             WHERE m2.organization_id = v_org.organization_id
               AND m2.user_id <> v_user.user_id
             ORDER BY (r.key = 'owner') DESC, (r.key = 'admin') DESC, m2.user_id
             LIMIT 1;

            IF v_other IS NULL THEN
                -- só essa pessoa tinha acesso. Conta pessoal sai em cascata com o login;
                -- loja de equipe some do app (marcada como apagada).
                IF v_org.type <> 'personal' THEN
                    UPDATE public.organizations SET deleted_at = now()
                     WHERE id = v_org.organization_id AND deleted_at IS NULL;
                END IF;
            ELSE
                -- garante um dono: se a pessoa que sai era a única dona, outra passa a ser
                IF EXISTS (SELECT 1 FROM public.roles r JOIN public.organization_members m
                             ON m.role_id = r.id
                           WHERE r.key = 'owner' AND m.organization_id = v_org.organization_id
                             AND m.user_id = v_user.user_id)
                   AND NOT EXISTS (SELECT 1 FROM public.roles r JOIN public.organization_members m
                             ON m.role_id = r.id
                           WHERE r.key = 'owner' AND m.organization_id = v_org.organization_id
                             AND m.user_id <> v_user.user_id) THEN
                    UPDATE public.organization_members
                       SET role_id = (SELECT id FROM public.roles WHERE key = 'owner')
                     WHERE organization_id = v_org.organization_id AND user_id = v_other;
                END IF;
                -- os lançamentos que ela criou passam a ser de quem continua
                FOREACH v_t IN ARRAY v_tabelas LOOP
                    EXECUTE format('UPDATE public.%I SET created_by = $1 WHERE organization_id = $2 AND created_by = $3', v_t)
                        USING v_other, v_org.organization_id, v_user.user_id;
                END LOOP;
                UPDATE public.organizations SET created_by = v_other
                 WHERE id = v_org.organization_id AND created_by = v_user.user_id;
            END IF;
        END LOOP;

        -- apaga a conta de login; o perfil e as ligações saem em cascata
        DELETE FROM auth.users WHERE id = v_user.user_id;
        v_done := v_done + 1;
    END LOOP;
    RETURN v_done;
END;
$$;

REVOKE ALL ON FUNCTION public.solicitar_exclusao_conta() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancelar_exclusao_conta() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.solicitar_exclusao_conta() TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancelar_exclusao_conta() TO authenticated;
REVOKE ALL ON FUNCTION public.financas_executar_exclusoes() FROM PUBLIC, anon, authenticated;

-- agendador diário (pg_cron já existe no projeto)
DO $$
BEGIN
    IF to_regclass('cron.job') IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'exclusao-contas') THEN
            PERFORM cron.unschedule('exclusao-contas');
        END IF;
        PERFORM cron.schedule('exclusao-contas', '0 3 * * *', 'select public.financas_executar_exclusoes()');
    END IF;
END $$;
