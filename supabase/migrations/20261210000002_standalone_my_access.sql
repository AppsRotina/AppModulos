-- APP INDEPENDENTE (não vai para o appBase). Ver 20261210000001.

-- -----------------------------------------------------------------------------
-- Permissões e módulos da organização em UMA chamada (no celular, 30 chamadas
-- seguidas deixavam a primeira tela lenta). Só o app independente usa; o
-- appBase tem o seu próprio jeito de consultar.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.standalone_my_access(_organization_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'permissions', COALESCE((SELECT jsonb_agg(p.key ORDER BY p.key) FROM public.permissions p
                                  WHERE public.has_permission(_organization_id, p.key)), '[]'::jsonb),
        'modules', COALESCE((SELECT jsonb_agg(pm.module_key ORDER BY pm.module_key)
                               FROM public.product_modules pm
                               JOIN public.product_config c ON c.product_id = pm.product_id
                              WHERE public.org_module_enabled(_organization_id, pm.module_key)), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.standalone_my_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.standalone_my_access(uuid) TO authenticated;
