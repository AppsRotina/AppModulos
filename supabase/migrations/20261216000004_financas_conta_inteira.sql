-- Assinatura vale para a conta inteira: a loja e a casa dela.
--
-- A casa guarda a loja a que pertence (loja_id). Uma casa escreve só se a própria
-- organização E a loja estiverem em dia. Casa sem loja_id (cadastros antigos) segue
-- só a própria regra, até ser vinculada.

ALTER TABLE public.financas_spaces
    ADD COLUMN IF NOT EXISTS loja_id uuid REFERENCES public.organizations (id) ON DELETE SET NULL;

-- Regra da própria organização (a que já existia).
CREATE OR REPLACE FUNCTION public.financas_escrita_propria(_organization_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT
        NOT EXISTS (
            SELECT 1 FROM public.subscriptions s
             WHERE s.organization_id = _organization_id AND s.plan_id <> 'free'
        )
        OR EXISTS (
            SELECT 1 FROM public.subscriptions s
             WHERE s.organization_id = _organization_id
               AND s.plan_id <> 'free'
               AND s.status = 'authorized'
               AND (s.current_period_end IS NULL OR s.current_period_end >= now())
        );
$$;

-- Regra final: a própria organização e, se for casa vinculada, também a loja.
CREATE OR REPLACE FUNCTION public.financas_escrita_liberada(_organization_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT public.financas_escrita_propria(_organization_id)
       AND COALESCE(
           (SELECT public.financas_escrita_propria(sp.loja_id)
              FROM public.financas_spaces sp
             WHERE sp.organization_id = _organization_id
               AND sp.kind = 'casa'
               AND sp.loja_id IS NOT NULL
             LIMIT 1),
           true);
$$;

REVOKE ALL ON FUNCTION public.financas_escrita_propria(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.financas_escrita_liberada(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financas_escrita_liberada(uuid) TO authenticated;
