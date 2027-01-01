-- Up Migration
-- Req #6 defect fix (D3): pg_temp shadowing of the data-integrity
-- SECURITY DEFINER functions. SET search_path = public still searches
-- pg_temp first for tables, so a session holding EXECUTE could create
-- temporary tables named notes / data_integrity_runs and shadow the
-- real ones inside the definer functions (false-pass orphan counts,
-- faked previous_success_at, swallowed ledger insert). Pinning
-- pg_temp last (public, pg_temp) makes public win. Verified on a
-- disposable PostgreSQL cluster. 20261222000000 is already applied
-- on Preview, so this ships as a new migration; not applied hosted
-- by this change. The other definer functions with
-- SET search_path = public share the pattern and are a separate
-- follow-up decision, not changed here.
ALTER FUNCTION data_integrity_app_checks(INTEGER[])
    SET search_path = public, pg_temp;
ALTER FUNCTION record_data_integrity_run(TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER, JSONB)
    SET search_path = public, pg_temp;
-- Down Migration
ALTER FUNCTION record_data_integrity_run(TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER, JSONB)
    SET search_path = public;
ALTER FUNCTION data_integrity_app_checks(INTEGER[])
    SET search_path = public;
