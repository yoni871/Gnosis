-- Up Migration
-- Phase 3 Step 5: security-event retention enforcement + account-deletion
-- anonymization. Approved policy (docs/SecurityEvents.md): 12 calendar
-- months maximum retention for every security_events row; routine daily
-- cleanup deletes rows older than 11 calendar months (database time,
-- strict < cutoff, so a row exactly 11 months old is kept until the next
-- run and nothing can reach 12 months while the daily job runs).
--
-- Least privilege: the runtime role keeps SELECT/INSERT only on
-- security_events. It receives EXECUTE on exactly one owner-owned
-- SECURITY DEFINER function (operator grant step, documented in
-- docs/SecurityEvents.md; no GRANT statements in migrations by repo
-- convention):
--   purge_security_events()          -- the daily retention sweep
-- It accepts no cutoff, predicate, or table name from the caller, so
-- EXECUTE cannot be turned into arbitrary deletion.
--
-- Account-deletion de-identification is a BEFORE DELETE trigger on
-- users, NOT a callable function: no role receives EXECUTE on the
-- trigger function, so a compromised runtime role cannot anonymize
-- arbitrary user ids. Anonymization happens only as part of deleting
-- that user row, in the same transaction.
CREATE TABLE security_event_retention_runs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    started_at TIMESTAMPTZ NOT NULL,
    finished_at TIMESTAMPTZ NOT NULL,
    deleted_count INTEGER NOT NULL CHECK (deleted_count >= 0),
    overdue_before BOOLEAN NOT NULL
);
REVOKE ALL ON security_event_retention_runs FROM PUBLIC;

CREATE FUNCTION purge_security_events()
RETURNS TABLE (deleted_count INTEGER, overdue_before BOOLEAN, previous_success_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_started TIMESTAMPTZ := clock_timestamp();
    v_purge_before TIMESTAMPTZ;
    v_max_before TIMESTAMPTZ;
    v_deleted INTEGER;
    v_overdue BOOLEAN;
    v_previous TIMESTAMPTZ;
BEGIN
    -- Serialize concurrent sweeps; a second caller waits, then finds
    -- nothing left to delete (idempotent, retry-safe).
    PERFORM pg_advisory_xact_lock(hashtext('security_event_retention'));
    SELECT max(finished_at) INTO v_previous FROM security_event_retention_runs;
    v_purge_before := now() - interval '11 months';
    v_max_before := now() - interval '12 months';
    SELECT EXISTS (SELECT 1 FROM security_events WHERE created_at < v_max_before)
        INTO v_overdue;
    DELETE FROM security_events WHERE created_at < v_purge_before;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    IF EXISTS (SELECT 1 FROM security_events WHERE created_at < v_purge_before) THEN
        RAISE EXCEPTION 'security-event purge left expired rows';
    END IF;
    INSERT INTO security_event_retention_runs (started_at, finished_at, deleted_count, overdue_before)
    VALUES (v_started, clock_timestamp(), v_deleted, v_overdue);
    RETURN QUERY SELECT v_deleted, v_overdue, v_previous;
END;
$$;
REVOKE ALL ON FUNCTION purge_security_events() FROM PUBLIC;

-- Account deletion: strip the direct identifier from the deleted
-- account's audit rows in the same transaction as the user delete.
-- kind + created_at remain for aggregate abuse/security statistics;
-- no row can be tied back to the deleted account afterwards.
CREATE FUNCTION anonymize_deleted_user_security_events()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE security_events SET user_id = NULL WHERE user_id = OLD.id;
    RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION anonymize_deleted_user_security_events() FROM PUBLIC;
CREATE TRIGGER users_anonymize_security_events
    BEFORE DELETE ON users
    FOR EACH ROW
    EXECUTE FUNCTION anonymize_deleted_user_security_events();
-- Down Migration
DROP TRIGGER users_anonymize_security_events ON users;
DROP FUNCTION anonymize_deleted_user_security_events();
DROP FUNCTION purge_security_events();
DROP TABLE security_event_retention_runs;
