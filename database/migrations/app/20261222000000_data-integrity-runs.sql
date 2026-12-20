-- Up Migration
-- Phase 5 PR 3: scheduled cross-database data-integrity checks
-- (docs/DataIntegrity.md). Read-only checks with sanitized reporting:
-- counts and fixed check ids only, never row data.
--
-- Least privilege, mirroring the retention migrations: the runtime
-- role receives EXECUTE on exactly two owner-owned SECURITY DEFINER
-- functions plus SELECT on the runs ledger (operator grant step,
-- documented in docs/DataIntegrity.md; no GRANT statements in
-- migrations by repo convention):
--   data_integrity_app_checks(integer[])  -- fixed App check catalogue
--   record_data_integrity_run(...)        -- append one sanitized run
--
-- Why the App checks live in a definer function: notes, bookmarks,
-- highlights, user_reading_state, user_mfa and mfa_recovery_codes
-- sit behind FORCE row-level security scoped to app.user_id, so a
-- context-free count as the runtime role would silently see zero
-- rows and report a false pass. The function runs the fixed
-- catalogue as its owner and fail-closed raises unless the owner
-- effectively bypasses RLS (rolbypassrls or superuser): a
-- mis-provisioned owner produces check errors and alerts, never a
-- silent pass. The runtime role stays NOBYPASSRLS and cannot read
-- other users' rows through this path; the function returns counts
-- only and accepts no table name or predicate — its single argument
-- is the Bible book-id catalogue (reference ids) for the
-- cross-database user-passage check.
CREATE TABLE data_integrity_runs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    started_at TIMESTAMPTZ NOT NULL,
    finished_at TIMESTAMPTZ NOT NULL,
    ok BOOLEAN NOT NULL,
    checks_total INTEGER NOT NULL CHECK (checks_total >= 0),
    checks_failed INTEGER NOT NULL CHECK (checks_failed >= 0),
    report JSONB NOT NULL CHECK (jsonb_typeof(report) = 'array')
);
REVOKE ALL ON data_integrity_runs FROM PUBLIC;

CREATE FUNCTION data_integrity_app_checks(p_bible_book_ids INTEGER[])
RETURNS TABLE (check_id TEXT, violations BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- Fail closed: without effective RLS bypass the FORCE-RLS tables
    -- below would count zero rows with no user context and every
    -- check would falsely pass.
    IF NOT EXISTS (
        SELECT 1 FROM pg_roles
        WHERE rolname = current_user AND (rolbypassrls OR rolsuper)
    ) THEN
        RAISE EXCEPTION 'data integrity checks require an owner with effective BYPASSRLS';
    END IF;

    RETURN QUERY
    SELECT 'app.orphan_notes', count(*) FROM notes n
        WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = n.user_id)
    UNION ALL
    SELECT 'app.orphan_bookmarks', count(*) FROM bookmarks b
        WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = b.user_id)
    UNION ALL
    SELECT 'app.orphan_highlights', count(*) FROM highlights h
        WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = h.user_id)
    UNION ALL
    SELECT 'app.orphan_reading_state', count(*) FROM user_reading_state r
        WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = r.user_id)
    UNION ALL
    SELECT 'app.orphan_sessions', count(*) FROM auth_sessions s
        WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = s.user_id)
    UNION ALL
    SELECT 'app.orphan_refresh_tokens', count(*) FROM auth_refresh_tokens t
        WHERE NOT EXISTS (SELECT 1 FROM auth_sessions s WHERE s.id = t.session_id)
    UNION ALL
    -- Duplicate lower(email) groups (email is UNIQUE as stored, so
    -- this catches case-variant duplicates the constraint allows).
    SELECT 'app.duplicate_emails', count(*) FROM (
        SELECT lower(email) FROM users
        WHERE email IS NOT NULL
        GROUP BY lower(email) HAVING count(*) > 1
    ) dup
    UNION ALL
    -- One combined MFA orphan check: TOTP enrolments, passkeys and
    -- recovery codes without a user row.
    SELECT 'app.orphan_mfa',
        (SELECT count(*) FROM user_mfa m
          WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id))
        + (SELECT count(*) FROM user_passkeys p
            WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p.user_id))
        + (SELECT count(*) FROM mfa_recovery_codes c
            WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = c.user_id))
    UNION ALL
    -- Distinct book references in user passage data that do not
    -- exist in the Bible project's bible_books. book_id is a plain
    -- integer in all four tables (no cross-project foreign key is
    -- possible); the caller supplies the Bible catalogue ids.
    SELECT 'cross.user_passage_books', count(*) FROM (
        SELECT book_id FROM notes
        UNION SELECT book_id FROM bookmarks
        UNION SELECT book_id FROM highlights
        UNION SELECT book_id FROM user_reading_state
    ) refs
    WHERE refs.book_id IS NOT NULL
      AND NOT (refs.book_id = ANY (COALESCE(p_bible_book_ids, ARRAY[]::integer[])));
END;
$$;
REVOKE ALL ON FUNCTION data_integrity_app_checks(INTEGER[]) FROM PUBLIC;

-- Append one sanitized run and report the previous successful run's
-- finish time (for missed-run detection). Accepts only the summary
-- values and the sanitized per-check report (id/status/violations);
-- no table name, predicate, or row data can be supplied.
CREATE FUNCTION record_data_integrity_run(
    p_started_at TIMESTAMPTZ,
    p_finished_at TIMESTAMPTZ,
    p_ok BOOLEAN,
    p_checks_total INTEGER,
    p_checks_failed INTEGER,
    p_report JSONB
)
RETURNS TABLE (previous_success_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_previous TIMESTAMPTZ;
BEGIN
    -- Serialize concurrent runs; a second caller waits, then records
    -- its own run (idempotent, retry-safe).
    PERFORM pg_advisory_xact_lock(hashtext('data_integrity_runs'));
    SELECT max(finished_at) INTO v_previous
        FROM data_integrity_runs WHERE ok;
    INSERT INTO data_integrity_runs
        (started_at, finished_at, ok, checks_total, checks_failed, report)
    VALUES
        (p_started_at, p_finished_at, p_ok, p_checks_total, p_checks_failed, p_report);
    RETURN QUERY SELECT v_previous;
END;
$$;
REVOKE ALL ON FUNCTION record_data_integrity_run(TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER, JSONB) FROM PUBLIC;
-- Down Migration
DROP FUNCTION record_data_integrity_run(TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER, JSONB);
DROP FUNCTION data_integrity_app_checks(INTEGER[]);
DROP TABLE data_integrity_runs;
