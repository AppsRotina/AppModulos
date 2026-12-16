-- Funções de gatilho (trigger) e de auditoria não devem ser chamadas pela API.
-- Gatilhos disparam sem precisar de EXECUTE do usuário, então revogar não quebra nada.
-- Nenhuma delas é chamada pelo app (verificado no código e nas migrações).

REVOKE EXECUTE ON FUNCTION public.audit_invitation_changes()      FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.audit_member_changes()          FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.audit_organization_changes()    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_organization_members()    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_organization_update()     FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_user()               FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_profile_email()            FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.financas_stock_cost_sync()      FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.financas_stock_date_sync()      FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.financas_stock_delete_refund()  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.financas_stock_link_product()   FROM PUBLIC, anon, authenticated;
