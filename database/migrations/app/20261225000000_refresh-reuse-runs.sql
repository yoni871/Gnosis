-- Up Migration
-- Phase 7 monitoring reliability: run ledger for the scheduled
-- refresh-token reuse monitor (docs/SecurityAlerts.md), mirroring
-- the data-integrity ledger (20261222000000). The monitor previously
-- had no ledger or health endpoint, so two consecutive missed runs
-- left a blind gap no external checker could see.
--
-- Sanitized by construction: one row per attempted run holding only
-- the outcome ('clean' | 'reuse' | 'failed'), aggregate counts, and
-- timestamps — never user ids or token material. A 'failed' run
-- stores NULL counts (unknown, never a false zero); a 'clean' run
-- stores zeros; a 'reuse' run stores the positive aggregate. A
-- completed run is 'clean' or 'reuse' (the check itself succeeded);
-- only 'clean' is ok. Missed-run detection keys off the previous
-- completed run, so a reuse run still proves the monitor ran.
--
-- Least privilege, mirroring data integrity: the runtime role
-- receives EXECUTE on exactly one owner-owned SECURITY DEFINER
-- function plus SELECT on the ledger (operator grant step,
-- documented in docs/SecurityAlerts.md; no GRANT statements in
-- migrations by repo convention):
--   record_refresh_reuse_run(...)  -- append one sanitized run
-- No INSERT/UPDATE/DELETE on the ledger for the runtime role: runs
-- are appended only through the definer function, whose fixed
-- signature accepts no table name, predicate, or row data.
-- search_path pins pg_temp last (public, pg_temp) from the start,
-- per the data-integrity D3 fix (20261224000000): a session holding
-- EXECUTE cannot shadow refresh_reuse_runs with a temporary table.
CREATE TABLE refresh_reuse_runs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    started_at TIMESTAMPTZ NOT NULL,
    finished_at TIMESTAMPTZ NOT NULL CHECK (finished_at >= started_at),
    outcome TEXT NOT NULL CHECK (outcome IN ('clean', 'reuse', 'failed')),
    reuse_count INTEGER CHECK (reuse_count >= 0),
    affected_users INTEGER CHECK (affected_users >= 0),
    latest_reuse_at TIMESTAMPTZ,
    CHECK (
        (outcome = 'failed' AND reuse_count IS NULL
            AND affected_users IS NULL AND latest_reuse_at IS NULL)
        OR (outcome = 'clean' AND reuse_count = 0
            AND affected_users = 0 AND latest_reuse_at IS NULL)
        OR (outcome = 'reuse' AND reuse_count > 0
            AND affected_users IS NOT NULL AND latest_reuse_at IS NOT NULL)
    )
);
REVOKE ALL ON refresh_reuse_runs FROM PUBLIC;

-- Append one sanitized run and report the previous completed
-- ('clean' or 'reuse') run's finish time, for missed-run detection.
CREATE FUNCTION record_refresh_reuse_run(
    p_started_at TIMESTAMPTZ,
    p_finished_at TIMESTAMPTZ,
    p_outcome TEXT,
    p_reuse_count INTEGER,
    p_affected_users INTEGER,
    p_latest_reuse_at TIMESTAMPTZ
)
RETURNS TABLE (previous_success_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_previous TIMESTAMPTZ;
BEGIN
    -- Serialize concurrent runs; a second caller waits, then records
    -- its own run (idempotent, retry-safe).
    PERFORM pg_advisory_xact_lock(hashtext('refresh_reuse_runs'));
    SELECT max(finished_at) INTO v_previous
        FROM refresh_reuse_runs WHERE outcome IN ('clean', 'reuse');
    INSERT INTO refresh_reuse_runs
        (started_at, finished_at, outcome, reuse_count, affected_users, latest_reuse_at)
    VALUES
        (p_started_at, p_finished_at, p_outcome, p_reuse_count, p_affected_users, p_latest_reuse_at);
    RETURN QUERY SELECT v_previous;
END;
$$;
REVOKE ALL ON FUNCTION record_refresh_reuse_run(TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INTEGER, INTEGER, TIMESTAMPTZ) FROM PUBLIC;
-- Down Migration
DROP FUNCTION record_refresh_reuse_run(TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INTEGER, INTEGER, TIMESTAMPTZ);
DROP TABLE refresh_reuse_runs;
