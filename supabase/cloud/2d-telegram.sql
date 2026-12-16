-- =============================================================================
-- APP FINANÇAS, parte 2d-telegram: Bot do Telegram (tabelas e funções)
-- Gerado por scripts/build-cloud-sql.mjs. Cole TUDO no SQL Editor do Supabase e toque em Run.
-- Rode as partes na ordem: 1, 2a, 2b, 2c, 2d, 3, 4, 5, 6, 7, 8 e 9, uma vez cada, num projeto NOVO e vazio. Projeto que já tem algumas partes: rode só as que faltam, na ordem.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 20261204000001_financas_telegram.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- MÓDULO financas — 20261204000001: bot do Telegram
-- =============================================================================
-- O bot é uma Edge Function (supabase/functions/telegram-bot). Ela NUNCA decide
-- permissão: toda ação passa por financas_bot_call(), que só o service_role
-- executa. Essa função descobre o usuário ligado àquele Telegram, assume a
-- identidade dele só dentro da transação (request.jwt.claim.sub) e chama as
-- mesmas regras do painel, que conferem has_permission() como sempre. Assim um
-- Leitor continua sendo Leitor pelo Telegram.
--
-- Vínculo: o usuário gera um código no painel (15 min, uso único) e manda
-- "/start CODIGO" ao bot. Tentativas erradas são limitadas por Telegram.
-- Nada de chave de API fica no banco.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.financas_telegram_links (
    telegram_user_id bigint PRIMARY KEY,
    user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    organization_id  uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    chat_id          bigint NOT NULL,
    created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.financas_telegram_codes (
    code            text PRIMARY KEY,
    user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    expires_at      timestamptz NOT NULL DEFAULT (now() + interval '15 minutes')
);

-- Ações esperando confirmação e histórico do que o bot gravou (para /desfazer).
CREATE TABLE IF NOT EXISTS public.financas_bot_pending (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    telegram_user_id bigint NOT NULL,
    organization_id  uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    payload          jsonb NOT NULL,
    source_text      text CHECK (source_text IS NULL OR char_length(source_text) <= 1000),
    status           text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'confirmada', 'cancelada', 'expirada')),
    result           jsonb,
    undone_at        timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS financas_bot_pending_user_idx ON public.financas_bot_pending (telegram_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.financas_bot_log (
    id               bigserial PRIMARY KEY,
    telegram_user_id bigint,
    kind             text NOT NULL,
    detail           text CHECK (detail IS NULL OR char_length(detail) <= 500),
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS financas_bot_log_user_idx ON public.financas_bot_log (telegram_user_id, kind, created_at DESC);

ALTER TABLE public.financas_telegram_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financas_telegram_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financas_bot_pending    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financas_bot_log        ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financas_telegram_links, public.financas_telegram_codes,
              public.financas_bot_pending, public.financas_bot_log FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.financas_bot_log_id_seq FROM anon, authenticated;

-- O usuário só enxerga o próprio vínculo (para a tela saber se já está conectado).
GRANT SELECT ON public.financas_telegram_links TO authenticated;
DROP POLICY IF EXISTS financas_telegram_links_select ON public.financas_telegram_links;
CREATE POLICY financas_telegram_links_select ON public.financas_telegram_links FOR SELECT TO authenticated
    USING (user_id = public.auth_uid() AND public.has_permission(organization_id, 'financas.transaction.read'));

-- -----------------------------------------------------------------------------
-- Painel: gerar código e desconectar
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financas_create_telegram_code(_organization_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_code text;
BEGIN
    IF public.auth_uid() IS NULL OR NOT public.has_permission(_organization_id, 'financas.transaction.read') THEN
        RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.financas_telegram_codes WHERE expires_at < now() OR user_id = public.auth_uid();
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
    INSERT INTO public.financas_telegram_codes (code, user_id, organization_id)
    VALUES (v_code, public.auth_uid(), _organization_id);
    RETURN v_code;
END $$;

CREATE OR REPLACE FUNCTION public.financas_unlink_telegram()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF public.auth_uid() IS NULL THEN RAISE EXCEPTION 'sem permissão' USING ERRCODE = '42501'; END IF;
    DELETE FROM public.financas_telegram_links WHERE user_id = public.auth_uid();
    DELETE FROM public.financas_telegram_codes WHERE user_id = public.auth_uid();
END $$;

REVOKE ALL ON FUNCTION public.financas_create_telegram_code(uuid), public.financas_unlink_telegram() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_create_telegram_code(uuid), public.financas_unlink_telegram() TO authenticated;

-- -----------------------------------------------------------------------------
-- Bot (service_role): vincular
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financas_bot_link(_code text, _telegram_user_id bigint, _chat_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_c public.financas_telegram_codes%ROWTYPE;
    v_org text;
BEGIN
    IF (SELECT count(*) FROM public.financas_bot_log
         WHERE telegram_user_id = _telegram_user_id AND kind = 'link_fail' AND created_at > now() - interval '15 minutes') >= 5 THEN
        RETURN jsonb_build_object('ok', false, 'code', 'blocked');
    END IF;

    SELECT * INTO v_c FROM public.financas_telegram_codes
     WHERE code = upper(btrim(_code)) AND expires_at > now() FOR UPDATE;
    IF NOT FOUND THEN
        INSERT INTO public.financas_bot_log (telegram_user_id, kind, detail) VALUES (_telegram_user_id, 'link_fail', 'código inválido ou expirado');
        RETURN jsonb_build_object('ok', false, 'code', 'invalid_code');
    END IF;

    DELETE FROM public.financas_telegram_codes WHERE code = v_c.code;
    INSERT INTO public.financas_telegram_links (telegram_user_id, user_id, organization_id, chat_id)
    VALUES (_telegram_user_id, v_c.user_id, v_c.organization_id, _chat_id)
    ON CONFLICT (telegram_user_id) DO UPDATE
        SET user_id = EXCLUDED.user_id, organization_id = EXCLUDED.organization_id, chat_id = EXCLUDED.chat_id, created_at = now();
    SELECT name INTO v_org FROM public.organizations WHERE id = v_c.organization_id;
    RETURN jsonb_build_object('ok', true, 'organization', v_org);
END $$;

-- -----------------------------------------------------------------------------
-- Bot (service_role): executar uma operação como o usuário ligado
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.financas_bot_call(_telegram_user_id bigint, _op text, _args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_link public.financas_telegram_links%ROWTYPE;
    v_org  uuid;
    v_res  jsonb;
    v_id   uuid;
    v_n    integer;
    v_from date;
    v_to   date;
BEGIN
    SELECT * INTO v_link FROM public.financas_telegram_links WHERE telegram_user_id = _telegram_user_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'not_linked'); END IF;
    v_org := v_link.organization_id;

    -- assume a identidade do usuário só dentro desta transação
    PERFORM set_config('request.jwt.claim.sub', v_link.user_id::text, true);

    IF NOT public.is_member_of(v_org) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
    END IF;

    IF _op = 'whoami' THEN
        RETURN jsonb_build_object('ok', true, 'data', jsonb_build_object(
            'organization', (SELECT name FROM public.organizations WHERE id = v_org)));

    ELSIF _op = 'saldo' THEN
        IF NOT public.has_permission(v_org, 'financas.account.read') OR NOT public.has_permission(v_org, 'financas.transaction.read') THEN
            RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
        END IF;
        SELECT COALESCE(jsonb_agg(jsonb_build_object('name', b.name, 'balance_cents', b.balance_cents) ORDER BY b.name), '[]'::jsonb)
          INTO v_res
          FROM (SELECT a.name,
                       a.initial_balance_cents + COALESCE(sum(CASE WHEN t.direction = 'entrada' THEN t.amount_cents ELSE -t.amount_cents END), 0)::bigint AS balance_cents
                  FROM public.financas_accounts a
                  LEFT JOIN public.financas_transactions t ON t.account_id = a.id
                 WHERE a.organization_id = v_org AND a.active GROUP BY a.id) b;
        RETURN jsonb_build_object('ok', true, 'data', v_res);

    ELSIF _op = 'resumo' THEN
        IF NOT public.has_permission(v_org, 'financas.transaction.read') THEN
            RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
        END IF;
        v_from := (_args->>'from')::date;
        v_to := (_args->>'to_exclusive')::date;
        SELECT jsonb_build_object(
                 'income_cents', COALESCE(sum(amount_cents) FILTER (WHERE direction = 'entrada'), 0)::bigint,
                 'expense_cents', COALESCE(sum(amount_cents) FILTER (WHERE direction = 'saida'), 0)::bigint)
          INTO v_res FROM public.financas_transactions
         WHERE organization_id = v_org AND occurred_on >= v_from AND occurred_on < v_to;
        v_res := v_res || jsonb_build_object('top', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('category', x.cat, 'total_cents', x.total) ORDER BY x.total DESC)
              FROM (SELECT COALESCE(c.name, 'Sem categoria') AS cat, sum(t.amount_cents)::bigint AS total
                      FROM public.financas_transactions t
                      LEFT JOIN public.financas_categories c ON c.id = t.category_id
                     WHERE t.organization_id = v_org AND t.direction = 'saida' AND t.occurred_on >= v_from AND t.occurred_on < v_to
                     GROUP BY c.name ORDER BY 2 DESC LIMIT 5) x), '[]'::jsonb));
        RETURN jsonb_build_object('ok', true, 'data', v_res);

    ELSIF _op = 'estoque' THEN
        IF NOT public.has_permission(v_org, 'financas.stock.read') THEN
            RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
        END IF;
        SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'cost_cents', s.cost_cents,
                        'asking_cents', s.asking_price_cents, 'acquired_on', s.acquired_on) ORDER BY s.acquired_on, s.name), '[]'::jsonb)
          INTO v_res FROM (SELECT * FROM public.financas_stock_items WHERE organization_id = v_org AND status = 'em_estoque'
                            ORDER BY acquired_on, name LIMIT 30) s;
        RETURN jsonb_build_object('ok', true, 'data', v_res);

    ELSIF _op = 'buscar_item' THEN
        IF NOT public.has_permission(v_org, 'financas.stock.read') THEN
            RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
        END IF;
        SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'cost_cents', s.cost_cents,
                        'asking_cents', s.asking_price_cents) ORDER BY s.name), '[]'::jsonb)
          INTO v_res FROM (SELECT * FROM public.financas_stock_items
                            WHERE organization_id = v_org AND status = 'em_estoque'
                              AND lower(name) LIKE '%' || replace(replace(lower(btrim(_args->>'name')), '%', ''), '_', '') || '%'
                            ORDER BY name LIMIT 5) s;
        RETURN jsonb_build_object('ok', true, 'data', v_res);

    ELSIF _op = 'compra' THEN
        v_id := public.financas_add_stock(v_org, _args->>'name', COALESCE((_args->>'cost_cents')::bigint, 0),
                    NULLIF(_args->>'identifier', ''), (_args->>'asking_cents')::bigint, (_args->>'date')::date,
                    NULLIF(_args->>'from', ''), COALESCE((_args->>'pay')::boolean, false), NULL);
        RETURN jsonb_build_object('ok', true, 'data', jsonb_build_object('item_id', v_id));

    ELSIF _op = 'venda' THEN
        v_id := public.financas_register_sale(v_org, (_args->>'item_id')::uuid, (_args->>'price_cents')::bigint,
                    (_args->>'date')::date, NULLIF(_args->>'customer', ''), NULL, NULLIF(_args->>'method', ''),
                    COALESCE((_args->>'installments')::integer, 1));
        SELECT to_jsonb(p) INTO v_res FROM (SELECT sale_id, item_name, sale_price_cents, fee_cents, profit_cents
                                              FROM public.financas_v_sales_profit WHERE sale_id = v_id) p;
        RETURN jsonb_build_object('ok', true, 'data', v_res);

    ELSIF _op = 'lancamento' THEN
        IF NOT public.has_permission(v_org, 'financas.transaction.create') THEN
            RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
        END IF;
        IF _args->>'direction' NOT IN ('entrada', 'saida') OR COALESCE((_args->>'amount_cents')::bigint, 0) <= 0 THEN
            RETURN jsonb_build_object('ok', false, 'code', 'invalid');
        END IF;
        INSERT INTO public.financas_transactions
            (organization_id, created_by, account_id, category_id, direction, amount_cents, occurred_on, description, nature, payment_method, source)
        SELECT v_org, v_link.user_id,
               (SELECT a.id FROM public.financas_accounts a WHERE a.organization_id = v_org AND a.active ORDER BY a.is_default DESC, a.created_at LIMIT 1),
               cat.id, _args->>'direction', (_args->>'amount_cents')::bigint,
               COALESCE((_args->>'date')::date, public.financas_today()), NULLIF(left(_args->>'description', 200), ''),
               COALESCE(cat.nature, 'variavel'), NULLIF(_args->>'method', ''), 'manual'
          FROM (SELECT 1) one
          LEFT JOIN LATERAL (SELECT c.id, c.nature FROM public.financas_categories c
                              WHERE c.organization_id = v_org AND c.direction = _args->>'direction'
                                AND lower(c.name) = lower(btrim(COALESCE(_args->>'category', ''))) LIMIT 1) cat ON true
        RETURNING id INTO v_id;
        IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'no_account'); END IF;
        RETURN jsonb_build_object('ok', true, 'data', jsonb_build_object('transaction_id', v_id));

    ELSIF _op = 'desfazer_venda' THEN
        PERFORM public.financas_undo_sale(v_org, (_args->>'sale_id')::uuid);
        RETURN jsonb_build_object('ok', true, 'data', '{}'::jsonb);

    ELSIF _op = 'desfazer_lancamento' THEN
        IF NOT public.has_permission(v_org, 'financas.transaction.delete') THEN
            RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
        END IF;
        DELETE FROM public.financas_transactions
         WHERE id = (_args->>'transaction_id')::uuid AND organization_id = v_org AND source = 'manual'
           AND sale_id IS NULL AND stock_item_id IS NULL AND trade_id IS NULL;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        IF v_n = 0 THEN RETURN jsonb_build_object('ok', false, 'code', 'not_found'); END IF;
        RETURN jsonb_build_object('ok', true, 'data', '{}'::jsonb);
    END IF;

    RETURN jsonb_build_object('ok', false, 'code', 'unknown_op');
EXCEPTION
    WHEN insufficient_privilege THEN
        RETURN jsonb_build_object('ok', false, 'code', 'forbidden');
    WHEN OTHERS THEN
        INSERT INTO public.financas_bot_log (telegram_user_id, kind, detail) VALUES (_telegram_user_id, 'op_error', left(_op || ': ' || SQLERRM, 480));
        RETURN jsonb_build_object('ok', false, 'code', 'error', 'message', left(SQLERRM, 200));
END $$;

-- Só o service_role (a Edge Function) executa as funções do bot.
REVOKE ALL ON FUNCTION public.financas_bot_link(text, bigint, bigint), public.financas_bot_call(bigint, text, jsonb)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.financas_bot_link(text, bigint, bigint), public.financas_bot_call(bigint, text, jsonb) TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.financas_telegram_links, public.financas_telegram_codes,
    public.financas_bot_pending, public.financas_bot_log TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.financas_bot_log_id_seq TO service_role;
