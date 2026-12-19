-- Up Migration
-- Phase 3 Step 6: minimal pseudonymous legal evidence with 4-year
-- retention (owner decisions, 2026-12-18). Two evidence kinds:
--   * Terms acceptance: accepted version + timestamp, retained for
--     4 years after account deletion, then automatically deleted.
--   * Legal notice/delivery: policy kind/version, channel, delivery
--     status and time, retained for 4 years after the notice, then
--     automatically deleted.
-- Evidence rows never contain names, raw email addresses, IP
-- addresses, user ids, or study content. The only subject reference
-- is a random UUID (subject_ref). While the account exists the UUID
-- also sits on user_terms_acceptances; account deletion cascades that
-- row away, leaving the evidence row pseudonymous and unlinkable to
-- the deleted account from application data.
--
-- Least privilege (no GRANT statements in migrations by repo
-- convention; operator grant step documented in
-- docs/LegalPolicyVersionsAndNotices.md): the runtime role receives
-- no table privilege on either evidence table or on legal holds. It
-- receives EXECUTE on exactly two owner-owned SECURITY DEFINER
-- functions:
--   record_legal_notice_evidence(...)  -- append one notice record
--   purge_legal_evidence()             -- the daily retention sweep
-- Acceptance evidence is created by a trigger on
-- user_terms_acceptances and the deletion clock is stamped by a
-- BEFORE DELETE trigger on users, so no role can create, backdate,
-- anonymize, or delete evidence for an arbitrary account. Legal
-- holds are operator-only rows (no runtime grant or function) scoped
-- to one specific evidence row, with a reason category and a
-- mandatory review/expiry; an unexpired, unreleased hold blocks the
-- purge for that row only.
ALTER TABLE user_terms_acceptances
    ADD COLUMN subject_ref UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE user_terms_acceptances
    ADD CONSTRAINT user_terms_acceptances_subject_ref_unique UNIQUE (subject_ref);

CREATE TABLE legal_acceptance_evidence (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    subject_ref UUID NOT NULL UNIQUE,
    terms_version TEXT NOT NULL CHECK (length(terms_version) > 0),
    accepted_at TIMESTAMPTZ NOT NULL,
    account_deleted_at TIMESTAMPTZ
        CHECK (account_deleted_at IS NULL OR account_deleted_at >= accepted_at)
);
CREATE INDEX legal_acceptance_evidence_deleted_idx
    ON legal_acceptance_evidence (account_deleted_at)
    WHERE account_deleted_at IS NOT NULL;
REVOKE ALL ON legal_acceptance_evidence FROM PUBLIC;
-- RLS enabled with no policy: the runtime role is default-denied even
-- under a mistaken grant. The table owner (and its SECURITY DEFINER
-- functions/triggers) operates the table; FORCE is deliberately not
-- used because there is no user-scoped policy to apply.
ALTER TABLE legal_acceptance_evidence ENABLE ROW LEVEL SECURITY;

CREATE TABLE legal_notice_evidence (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    policy_kind TEXT NOT NULL CHECK (policy_kind IN ('terms', 'privacy')),
    policy_version TEXT NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 200),
    channel TEXT NOT NULL CHECK (channel IN ('website', 'email')),
    subject_ref UUID,
    delivery_status TEXT NOT NULL
        CHECK (delivery_status IN ('published', 'sent', 'delivered', 'failed')),
    provider_ref_hash TEXT
        CHECK (provider_ref_hash IS NULL OR provider_ref_hash ~ '^[a-f0-9]{64}$'),
    notice_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CHECK (
        (channel = 'website' AND subject_ref IS NULL
            AND delivery_status IN ('published', 'failed'))
        OR (channel = 'email' AND subject_ref IS NOT NULL
            AND delivery_status IN ('sent', 'delivered', 'failed'))
    )
);
CREATE INDEX legal_notice_evidence_notice_idx
    ON legal_notice_evidence (notice_at);
REVOKE ALL ON legal_notice_evidence FROM PUBLIC;
ALTER TABLE legal_notice_evidence ENABLE ROW LEVEL SECURITY;

-- Narrowly scoped legal holds: one specific evidence row, a reason
-- category (never free text, so no personal data can be filed here),
-- and a mandatory review date and expiry at most one year out.
-- Renewal is a new operator decision after release or expiry: an
-- expired-but-unreleased hold does not block a renewal (the trigger
-- below, not a partial unique index, enforces one ACTIVE hold per
-- evidence row, because an index predicate cannot use now()).
CREATE TABLE legal_evidence_holds (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    evidence_kind TEXT NOT NULL CHECK (evidence_kind IN ('acceptance', 'notice')),
    evidence_id BIGINT NOT NULL,
    reason_category TEXT NOT NULL CHECK (reason_category IN
        ('litigation', 'regulatory', 'dispute', 'investigation')),
    placed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    review_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    released_at TIMESTAMPTZ,
    CHECK (review_at >= placed_at),
    CHECK (expires_at > placed_at),
    CHECK (review_at <= expires_at),
    CHECK (expires_at <= placed_at + interval '1 year'),
    CHECK (released_at IS NULL OR released_at >= placed_at)
);
CREATE INDEX legal_evidence_holds_evidence_idx
    ON legal_evidence_holds (evidence_kind, evidence_id)
    WHERE released_at IS NULL;

-- One active (unreleased, unexpired) hold per evidence row. A
-- partial unique index cannot express "unexpired" (now() is not
-- immutable), so a trigger enforces it instead: it serializes
-- concurrent placements for the same evidence row with a
-- transaction advisory lock, then rejects a second active hold.
-- Renewal after the previous hold expires or is released therefore
-- succeeds without first stamping released_at on the lapsed hold.
CREATE FUNCTION enforce_single_active_legal_hold()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.released_at IS NOT NULL OR NEW.expires_at <= now() THEN
        RETURN NEW;
    END IF;
    PERFORM pg_advisory_xact_lock(
        hashtext('legal_evidence_hold'), hashtext(NEW.evidence_kind || ':' || NEW.evidence_id));
    IF EXISTS (SELECT 1 FROM legal_evidence_holds h
               WHERE h.evidence_kind = NEW.evidence_kind
                 AND h.evidence_id = NEW.evidence_id
                 AND h.id <> NEW.id
                 AND h.released_at IS NULL
                 AND h.expires_at > now()) THEN
        RAISE EXCEPTION 'an active legal hold already exists for this evidence row'
            USING ERRCODE = 'unique_violation';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION enforce_single_active_legal_hold() FROM PUBLIC;
CREATE TRIGGER legal_evidence_holds_single_active
    BEFORE INSERT OR UPDATE OF evidence_kind, evidence_id, expires_at, released_at
    ON legal_evidence_holds
    FOR EACH ROW
    EXECUTE FUNCTION enforce_single_active_legal_hold();
REVOKE ALL ON legal_evidence_holds FROM PUBLIC;
ALTER TABLE legal_evidence_holds ENABLE ROW LEVEL SECURITY;

CREATE TABLE legal_evidence_retention_runs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    started_at TIMESTAMPTZ NOT NULL,
    finished_at TIMESTAMPTZ NOT NULL,
    acceptance_deleted_count INTEGER NOT NULL CHECK (acceptance_deleted_count >= 0),
    notice_deleted_count INTEGER NOT NULL CHECK (notice_deleted_count >= 0),
    overdue_before BOOLEAN NOT NULL,
    -- Unheld rows still more than 30 days past the 4-year point
    -- AFTER this sweep. The health endpoint reads this (not
    -- overdue_before), so a sweep that cleaned up a breach reports
    -- healthy immediately instead of staying overdue until the next
    -- daily run.
    overdue_after BOOLEAN NOT NULL
);
REVOKE ALL ON legal_evidence_retention_runs FROM PUBLIC;

-- Backfill evidence for acceptances recorded before this migration
-- (Preview draft records). Each existing acceptance already received
-- a fresh random subject_ref above.
INSERT INTO legal_acceptance_evidence (subject_ref, terms_version, accepted_at)
SELECT subject_ref, terms_version, accepted_at FROM user_terms_acceptances;

-- Acceptance evidence is created in the same transaction as the
-- acceptance itself; a registration that rolls back leaves no
-- evidence, and no caller can insert evidence directly.
CREATE FUNCTION record_legal_acceptance_evidence()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO legal_acceptance_evidence (subject_ref, terms_version, accepted_at)
    VALUES (NEW.subject_ref, NEW.terms_version, NEW.accepted_at);
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION record_legal_acceptance_evidence() FROM PUBLIC;
CREATE TRIGGER user_terms_acceptances_record_evidence
    AFTER INSERT ON user_terms_acceptances
    FOR EACH ROW
    EXECUTE FUNCTION record_legal_acceptance_evidence();

-- Account deletion starts the 4-year clock in the same transaction
-- as the user delete. The acceptance row (the only subject_ref ->
-- account mapping) is then removed by its ON DELETE CASCADE.
CREATE FUNCTION stamp_legal_evidence_account_deletion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE legal_acceptance_evidence
    SET account_deleted_at = clock_timestamp()
    WHERE subject_ref IN (
        SELECT subject_ref FROM user_terms_acceptances WHERE user_id = OLD.id
    ) AND account_deleted_at IS NULL;
    RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION stamp_legal_evidence_account_deletion() FROM PUBLIC;
CREATE TRIGGER users_stamp_legal_evidence_deletion
    BEFORE DELETE ON users
    FOR EACH ROW
    EXECUTE FUNCTION stamp_legal_evidence_account_deletion();

-- Append one notice/delivery evidence record. The timestamp is
-- database-generated; the caller supplies no raw email, name, or IP
-- (the schema has nowhere to put them) and the provider reference
-- arrives pre-hashed. There is no read, update, or delete path.
CREATE FUNCTION record_legal_notice_evidence(
    p_policy_kind TEXT,
    p_policy_version TEXT,
    p_channel TEXT,
    p_subject_ref UUID,
    p_delivery_status TEXT,
    p_provider_ref_hash TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO legal_notice_evidence
        (policy_kind, policy_version, channel, subject_ref,
         delivery_status, provider_ref_hash)
    VALUES (p_policy_kind, p_policy_version, p_channel, p_subject_ref,
            p_delivery_status, p_provider_ref_hash);
END;
$$;
REVOKE ALL ON FUNCTION record_legal_notice_evidence(TEXT, TEXT, TEXT, UUID, TEXT, TEXT) FROM PUBLIC;

-- Daily expiration sweep. Acceptance evidence is deleted once the
-- account has been deleted for more than 4 years (strict <, database
-- time, so a row exactly 4 years past deletion is kept until the
-- next run); notice evidence once the notice is more than 4 years
-- old. An unexpired, unreleased legal hold blocks deletion of its
-- one row. overdue_before flags unheld rows more than 30 days past
-- the 4-year point before the sweep (a missed-run signal, mirroring
-- the security-event buffer); held rows are never overdue.
-- overdue_after repeats that check after the deletions and is what
-- the health endpoint reports, so a successful cleanup sweep is
-- healthy at once rather than at the next daily run.
CREATE FUNCTION purge_legal_evidence()
RETURNS TABLE (acceptance_deleted_count INTEGER, notice_deleted_count INTEGER,
               overdue_before BOOLEAN, overdue_after BOOLEAN,
               previous_success_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_started TIMESTAMPTZ := clock_timestamp();
    v_cutoff TIMESTAMPTZ := now() - interval '4 years';
    v_overdue_before TIMESTAMPTZ := now() - interval '4 years' - interval '30 days';
    v_acceptance_deleted INTEGER;
    v_notice_deleted INTEGER;
    v_overdue BOOLEAN;
    v_overdue_after BOOLEAN;
    v_previous TIMESTAMPTZ;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('legal_evidence_retention'));
    SELECT max(finished_at) INTO v_previous FROM legal_evidence_retention_runs;
    SELECT EXISTS (
        SELECT 1 FROM legal_acceptance_evidence e
        WHERE e.account_deleted_at < v_overdue_before
          AND NOT EXISTS (SELECT 1 FROM legal_evidence_holds h
                          WHERE h.evidence_kind = 'acceptance'
                            AND h.evidence_id = e.id
                            AND h.released_at IS NULL
                            AND h.expires_at > now())
    ) OR EXISTS (
        SELECT 1 FROM legal_notice_evidence e
        WHERE e.notice_at < v_overdue_before
          AND NOT EXISTS (SELECT 1 FROM legal_evidence_holds h
                          WHERE h.evidence_kind = 'notice'
                            AND h.evidence_id = e.id
                            AND h.released_at IS NULL
                            AND h.expires_at > now())
    ) INTO v_overdue;
    DELETE FROM legal_acceptance_evidence e
    WHERE e.account_deleted_at < v_cutoff
      AND NOT EXISTS (SELECT 1 FROM legal_evidence_holds h
                      WHERE h.evidence_kind = 'acceptance'
                        AND h.evidence_id = e.id
                        AND h.released_at IS NULL
                        AND h.expires_at > now());
    GET DIAGNOSTICS v_acceptance_deleted = ROW_COUNT;
    DELETE FROM legal_notice_evidence e
    WHERE e.notice_at < v_cutoff
      AND NOT EXISTS (SELECT 1 FROM legal_evidence_holds h
                      WHERE h.evidence_kind = 'notice'
                        AND h.evidence_id = e.id
                        AND h.released_at IS NULL
                        AND h.expires_at > now());
    GET DIAGNOSTICS v_notice_deleted = ROW_COUNT;
    -- Hold records themselves expire 4 years after release/expiry.
    DELETE FROM legal_evidence_holds
    WHERE COALESCE(released_at, expires_at) < v_cutoff
      AND (released_at IS NOT NULL OR expires_at <= now());
    IF EXISTS (
        SELECT 1 FROM legal_acceptance_evidence e
        WHERE e.account_deleted_at < v_cutoff
          AND NOT EXISTS (SELECT 1 FROM legal_evidence_holds h
                          WHERE h.evidence_kind = 'acceptance'
                            AND h.evidence_id = e.id
                            AND h.released_at IS NULL
                            AND h.expires_at > now())
    ) OR EXISTS (
        SELECT 1 FROM legal_notice_evidence e
        WHERE e.notice_at < v_cutoff
          AND NOT EXISTS (SELECT 1 FROM legal_evidence_holds h
                          WHERE h.evidence_kind = 'notice'
                            AND h.evidence_id = e.id
                            AND h.released_at IS NULL
                            AND h.expires_at > now())
    ) THEN
        RAISE EXCEPTION 'legal-evidence purge left expired rows';
    END IF;
    SELECT EXISTS (
        SELECT 1 FROM legal_acceptance_evidence e
        WHERE e.account_deleted_at < v_overdue_before
          AND NOT EXISTS (SELECT 1 FROM legal_evidence_holds h
                          WHERE h.evidence_kind = 'acceptance'
                            AND h.evidence_id = e.id
                            AND h.released_at IS NULL
                            AND h.expires_at > now())
    ) OR EXISTS (
        SELECT 1 FROM legal_notice_evidence e
        WHERE e.notice_at < v_overdue_before
          AND NOT EXISTS (SELECT 1 FROM legal_evidence_holds h
                          WHERE h.evidence_kind = 'notice'
                            AND h.evidence_id = e.id
                            AND h.released_at IS NULL
                            AND h.expires_at > now())
    ) INTO v_overdue_after;
    INSERT INTO legal_evidence_retention_runs
        (started_at, finished_at, acceptance_deleted_count,
         notice_deleted_count, overdue_before, overdue_after)
    VALUES (v_started, clock_timestamp(), v_acceptance_deleted,
            v_notice_deleted, v_overdue, v_overdue_after);
    RETURN QUERY SELECT v_acceptance_deleted, v_notice_deleted,
                        v_overdue, v_overdue_after, v_previous;
END;
$$;
REVOKE ALL ON FUNCTION purge_legal_evidence() FROM PUBLIC;
-- Down Migration
-- Destroys all retained legal evidence; operator use only.
DROP TRIGGER users_stamp_legal_evidence_deletion ON users;
DROP FUNCTION stamp_legal_evidence_account_deletion();
DROP TRIGGER user_terms_acceptances_record_evidence ON user_terms_acceptances;
DROP FUNCTION record_legal_acceptance_evidence();
DROP FUNCTION purge_legal_evidence();
DROP TRIGGER legal_evidence_holds_single_active ON legal_evidence_holds;
DROP FUNCTION enforce_single_active_legal_hold();
DROP FUNCTION record_legal_notice_evidence(TEXT, TEXT, TEXT, UUID, TEXT, TEXT);
DROP TABLE legal_evidence_retention_runs;
DROP TABLE legal_evidence_holds;
DROP TABLE legal_notice_evidence;
DROP TABLE legal_acceptance_evidence;
ALTER TABLE user_terms_acceptances
    DROP CONSTRAINT user_terms_acceptances_subject_ref_unique;
ALTER TABLE user_terms_acceptances DROP COLUMN subject_ref;
