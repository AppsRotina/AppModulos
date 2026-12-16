-- Revisão das funções SECURITY DEFINER expostas pela API.
-- create_pending_subscription e set_active_organization não são chamadas pelo app: fecha para todos.
REVOKE EXECUTE ON FUNCTION public.create_pending_subscription(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.set_active_organization(uuid)          FROM PUBLIC, anon, authenticated;

-- create_organization, create_invitation e set_organization_module são chamadas só por telas
-- de usuário logado (Onboarding, Pessoas, loja). Visitante anônimo não precisa delas.
REVOKE EXECUTE ON FUNCTION public.create_organization(text, text, public.organization_type) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.create_invitation(uuid, text, uuid)                       FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.set_organization_module(uuid, text, boolean)              FROM PUBLIC, anon;
