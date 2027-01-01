-- Up Migration
-- Phase 5 operational verification, requirement 2 findings
-- (docs/DatabasePermissions.md): tighten two grant shapes found live
-- on Preview 2026-12-20.
--
-- 1. Q4b sensitive UPDATE pairs were 24, not the expected 17:
--    table-level UPDATE on user_mfa and mfa_recovery_codes expands to
--    every column, including mfa_recovery_codes.code_hash/code_salt
--    and user_id columns. The runtime code updates exactly the 7
--    user_mfa columns and the 1 mfa_recovery_codes column granted
--    below (inventory in docs/DatabasePermissions.md); no code path
--    updates the 7 excess columns. This migration converts any
--    table-level UPDATE grant held by a known runtime role into the
--    column-level set, reaching the 17-pair Q4b expectation.
-- 2. The search-vector trigger functions carried the PostgreSQL
--    default PUBLIC EXECUTE. Triggers fire regardless of EXECUTE
--    grants and no code path calls these functions directly, so the
--    grant is revoked where the functions exist (pre-split App
--    copies; the Bible/Commentary databases get matching migrations).
--
-- Repo convention is no GRANT statements in migrations (runtime
-- grants are an operator step, because role names differ per
-- environment). This migration is the deliberate exception: it only
-- removes privilege and re-grants a subset to the same role, and
-- only where that role already holds the table-level grant, so it
-- is a no-op in local/CI databases (roles absent) and cannot widen
-- any role's access in any environment. Applying it hosted is still
-- an owner-approved step; nothing here runs automatically.
--
-- PostgreSQL-default PUBLIC CONNECT/TEMP on the database and PUBLIC
-- USAGE on the public schema are NOT handled here: they are
-- database-level ACLs, the database name varies by environment, and
-- whether Neon permits revoking them is unverified. They are an
-- operator step with pre-checks and rollback in
-- docs/DatabasePermissions.md.
DO $$
DECLARE
    runtime_role TEXT;
    role_oid OID;
BEGIN
    FOREACH runtime_role IN ARRAY ARRAY['gnosis_app', 'gnosis_preview_app_next'] LOOP
        SELECT oid INTO role_oid FROM pg_roles WHERE rolname = runtime_role;
        IF role_oid IS NULL THEN
            CONTINUE;
        END IF;
        IF EXISTS (
            SELECT 1
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            CROSS JOIN LATERAL aclexplode(c.relacl) x
            WHERE n.nspname = 'public' AND c.relname = 'user_mfa'
              AND x.grantee = role_oid AND x.privilege_type = 'UPDATE'
        ) THEN
            EXECUTE format('REVOKE UPDATE ON public.user_mfa FROM %I', runtime_role);
            EXECUTE format(
                'GRANT UPDATE (enrolled, enrolled_at, secret_encrypted, key_version,'
                || ' last_totp_step, mfa_generation, updated_at)'
                || ' ON public.user_mfa TO %I', runtime_role);
        END IF;
        IF EXISTS (
            SELECT 1
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            CROSS JOIN LATERAL aclexplode(c.relacl) x
            WHERE n.nspname = 'public' AND c.relname = 'mfa_recovery_codes'
              AND x.grantee = role_oid AND x.privilege_type = 'UPDATE'
        ) THEN
            EXECUTE format('REVOKE UPDATE ON public.mfa_recovery_codes FROM %I', runtime_role);
            EXECUTE format(
                'GRANT UPDATE (used_at) ON public.mfa_recovery_codes TO %I',
                runtime_role);
        END IF;
    END LOOP;

    IF to_regprocedure('public.update_bible_search_vector()') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION public.update_bible_search_vector() FROM PUBLIC;
    END IF;
    IF to_regprocedure('public.update_commentary_search_vector()') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION public.update_commentary_search_vector() FROM PUBLIC;
    END IF;
END $$;
-- Down Migration
-- Restores the pre-conversion shape: table-level UPDATE for any known
-- runtime role holding the column-level grants, and the default
-- PUBLIC EXECUTE on the search-vector trigger functions. If grants
-- were hand-adjusted between up and down, this restores the
-- documented prior shape, not necessarily the exact prior ACL.
DO $$
DECLARE
    runtime_role TEXT;
    role_oid OID;
BEGIN
    FOREACH runtime_role IN ARRAY ARRAY['gnosis_app', 'gnosis_preview_app_next'] LOOP
        SELECT oid INTO role_oid FROM pg_roles WHERE rolname = runtime_role;
        IF role_oid IS NULL THEN
            CONTINUE;
        END IF;
        IF EXISTS (
            SELECT 1
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            JOIN pg_attribute a ON a.attrelid = c.oid
            CROSS JOIN LATERAL aclexplode(a.attacl) x
            WHERE n.nspname = 'public' AND c.relname = 'user_mfa'
              AND x.grantee = role_oid AND x.privilege_type = 'UPDATE'
        ) THEN
            EXECUTE format(
                'REVOKE UPDATE (enrolled, enrolled_at, secret_encrypted, key_version,'
                || ' last_totp_step, mfa_generation, updated_at)'
                || ' ON public.user_mfa FROM %I', runtime_role);
            EXECUTE format('GRANT UPDATE ON public.user_mfa TO %I', runtime_role);
        END IF;
        IF EXISTS (
            SELECT 1
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            JOIN pg_attribute a ON a.attrelid = c.oid
            CROSS JOIN LATERAL aclexplode(a.attacl) x
            WHERE n.nspname = 'public' AND c.relname = 'mfa_recovery_codes'
              AND x.grantee = role_oid AND x.privilege_type = 'UPDATE'
        ) THEN
            EXECUTE format(
                'REVOKE UPDATE (used_at) ON public.mfa_recovery_codes FROM %I',
                runtime_role);
            EXECUTE format('GRANT UPDATE ON public.mfa_recovery_codes TO %I', runtime_role);
        END IF;
    END LOOP;

    IF to_regprocedure('public.update_bible_search_vector()') IS NOT NULL THEN
        GRANT EXECUTE ON FUNCTION public.update_bible_search_vector() TO PUBLIC;
    END IF;
    IF to_regprocedure('public.update_commentary_search_vector()') IS NOT NULL THEN
        GRANT EXECUTE ON FUNCTION public.update_commentary_search_vector() TO PUBLIC;
    END IF;
END $$;
