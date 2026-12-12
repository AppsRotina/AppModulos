-- =============================================================================
-- CORE 20261117000001 — Extensões e tipos enumerados
-- =============================================================================
-- Objetivo: instalar extensões e criar os ENUMs estáveis do CORE.
--
-- Decisão: ações de auditoria e chaves de permissão NÃO são ENUM. Módulos
-- precisam registrar novos valores sem migrar o CORE; por isso são TEXT com
-- CHECK de formato (ver 20261117000004 e 20261117000007).
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS extensions;

-- pgcrypto: gen_random_uuid() e digest() (hash de tokens de convite)
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- citext: e-mails case-insensitive
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA extensions;

-- Tipo de organização. 'personal' = espaço individual criado no cadastro.
DO $$ BEGIN
    CREATE TYPE public.organization_type AS ENUM ('personal', 'team', 'family');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- Estado do convite.
DO $$ BEGIN
    CREATE TYPE public.invitation_status AS ENUM ('pending', 'accepted', 'revoked', 'expired');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- Efeito de uma permissão individual: concede (allow) ou nega (deny).
-- Regra: deny sempre vence allow.
DO $$ BEGIN
    CREATE TYPE public.permission_effect AS ENUM ('allow', 'deny');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- auth.uid() encapsulado. Todas as políticas e funções usam public.auth_uid().
-- SECURITY DEFINER: o role authenticated não precisa de USAGE no schema auth.
CREATE OR REPLACE FUNCTION public.auth_uid()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid();
$$;
