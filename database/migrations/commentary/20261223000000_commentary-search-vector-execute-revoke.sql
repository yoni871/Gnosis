-- Up Migration
-- Phase 5 operational verification, requirement 2 finding
-- (docs/DatabasePermissions.md): update_commentary_search_vector()
-- carried the PostgreSQL default PUBLIC EXECUTE. Triggers fire
-- regardless of EXECUTE grants and no code path calls this function
-- directly, so the grant is revoked. Guarded on existence so the
-- migration is a no-op in any database where the function is absent.
-- Applying it hosted is an owner-approved step; nothing here runs
-- automatically.
DO $$
BEGIN
    IF to_regprocedure('public.update_commentary_search_vector()') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION public.update_commentary_search_vector() FROM PUBLIC;
    END IF;
END $$;
-- Down Migration
-- Restores the PostgreSQL default PUBLIC EXECUTE.
DO $$
BEGIN
    IF to_regprocedure('public.update_commentary_search_vector()') IS NOT NULL THEN
        GRANT EXECUTE ON FUNCTION public.update_commentary_search_vector() TO PUBLIC;
    END IF;
END $$;
