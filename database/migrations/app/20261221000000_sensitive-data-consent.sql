-- Up Migration
-- Phase 3 Step 7 PR D: sensitive-data (religion-revealing private
-- notes) explicit consent + withdrawal. EU/UK accounts need GDPR
-- Art. 9(2)(a) explicit consent, Brazil LGPD Art. 11 specific
-- highlighted consent, India DPDP notice/consent; US flow unchanged.
-- Accounts with no recorded eligibility country group (pre-existing)
-- fail closed: notes stay off until consent is recorded.
--
-- sensitive_data_consent_state is the live per-account state (one row,
-- cascades on account deletion). legal_consent_evidence is the
-- pseudonymous append-only ledger: subject_ref + country GROUP +
-- action + consent version + notes disposition + timestamp. No name,
-- email, IP, DOB, country code, or note content anywhere. Evidence is
-- written only by the SECURITY DEFINER trigger below (no runtime
-- grant on the evidence table), stamped on account deletion, purged
-- by purge_legal_evidence() 4 years after deletion unless a narrow
-- legal hold (evidence_kind 'consent') blocks that one row.
CREATE TABLE sensitive_data_consent_state (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    subject_ref UUID NOT NULL DEFAULT gen_random_uuid()
        CONSTRAINT sdcs_subject_ref_unique UNIQUE,
    country_group TEXT NOT NULL
        CONSTRAINT sdcs_country_group_check CHECK (country_group IN
            ('US', 'EU_EEA', 'UK', 'BR', 'IN', 'UNKNOWN')),
    status TEXT NOT NULL
        CONSTRAINT sdcs_status_check CHECK (status IN ('granted', 'withdrawn')),
    consent_version TEXT NOT NULL
        CONSTRAINT sdcs_version_check CHECK (length(consent_version) BETWEEN 1 AND 100),
    notes_disposition TEXT
        CONSTRAINT sdcs_disposition_check CHECK (notes_disposition IS NULL
            OR notes_disposition IN ('retain', 'delete')),
    granted_at TIMESTAMPTZ,
    withdrawn_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT sdcs_status_times_check CHECK (
        (status = 'granted' AND granted_at IS NOT NULL)
        OR (status = 'withdrawn' AND withdrawn_at IS NOT NULL
            AND notes_disposition IS NOT NULL))
);
ALTER TABLE sensitive_data_consent_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE sensitive_data_consent_state FORCE ROW LEVEL SECURITY;
CREATE POLICY sensitive_consent_select ON sensitive_data_consent_state
    FOR SELECT USING (user_id = NULLIF(current_setting('app.user_id', true), '')::integer);
CREATE POLICY sensitive_consent_insert ON sensitive_data_consent_state
    FOR INSERT WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::integer);
CREATE POLICY sensitive_consent_update ON sensitive_data_consent_state
    FOR UPDATE USING (user_id = NULLIF(current_setting('app.user_id', true), '')::integer)
    WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::integer);

CREATE TABLE legal_consent_evidence (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    subject_ref UUID NOT NULL,
    country_group TEXT NOT NULL
        CONSTRAINT lce_country_group_check CHECK (country_group IN
            ('US', 'EU_EEA', 'UK', 'BR', 'IN', 'UNKNOWN')),
    action TEXT NOT NULL
        CONSTRAINT lce_action_check CHECK (action IN ('granted', 'withdrawn')),
    consent_version TEXT NOT NULL
        CONSTRAINT lce_version_check CHECK (length(consent_version) BETWEEN 1 AND 100),
    notes_disposition TEXT
        CONSTRAINT lce_disposition_check CHECK (notes_disposition IS NULL
            OR notes_disposition IN ('retain', 'delete')),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    account_deleted_at TIMESTAMPTZ
        CONSTRAINT lce_deleted_check CHECK (account_deleted_at IS NULL
            OR account_deleted_at >= occurred_at)
);
CREATE INDEX legal_consent_evidence_deleted_idx
    ON legal_consent_evidence (account_deleted_at)
    WHERE account_deleted_at IS NOT NULL;
REVOKE ALL ON legal_consent_evidence FROM PUBLIC;
ALTER TABLE legal_consent_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE legal_consent_evidence FORCE ROW LEVEL SECURITY;

CREATE FUNCTION record_legal_consent_evidence()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.status = OLD.status
       AND NEW.consent_version = OLD.consent_version
       AND NEW.country_group = OLD.country_group
       AND NEW.notes_disposition IS NOT DISTINCT FROM OLD.notes_disposition THEN
        RETURN NEW;
    END IF;
    INSERT INTO legal_consent_evidence
        (subject_ref, country_group, action, consent_version, notes_disposition)
    VALUES (NEW.subject_ref, NEW.country_group, NEW.status,
            NEW.consent_version,
            CASE WHEN NEW.status = 'withdrawn' THEN NEW.notes_disposition END);
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION record_legal_consent_evidence() FROM PUBLIC;
CREATE TRIGGER sensitive_consent_record_evidence
    AFTER INSERT OR UPDATE ON sensitive_data_consent_state
    FOR EACH ROW
    EXECUTE FUNCTION record_legal_consent_evidence();

-- Account deletion stamps consent evidence too (same trigger function,
-- extended; acceptance stamping unchanged).
CREATE OR REPLACE FUNCTION stamp_legal_evidence_account_deletion()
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
    UPDATE legal_consent_evidence
    SET account_deleted_at = clock_timestamp()
    WHERE subject_ref IN (
        SELECT subject_ref FROM sensitive_data_consent_state WHERE user_id = OLD.id
    ) AND account_deleted_at IS NULL;
    RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION stamp_legal_evidence_account_deletion() FROM PUBLIC;

-- Legal holds may now target consent evidence rows.
ALTER TABLE legal_evidence_holds
    DROP CONSTRAINT legal_evidence_holds_evidence_kind_check;
ALTER TABLE legal_evidence_holds
    ADD CONSTRAINT legal_evidence_holds_evidence_kind_check
    CHECK (evidence_kind IN ('acceptance', 'notice', 'consent'));

ALTER TABLE legal_evidence_retention_runs
    ADD COLUMN consent_deleted_count INTEGER NOT NULL DEFAULT 0
        CONSTRAINT lerr_consent_deleted_check CHECK (consent_deleted_count >= 0);

-- Purge extended with consent evidence (4 years after account
-- deletion, hold-aware, overdue-aware). Return shape gains
-- consent_deleted_count; the retention route reads it explicitly.
DROP FUNCTION purge_legal_evidence();
CREATE FUNCTION purge_legal_evidence()
RETURNS TABLE (acceptance_deleted_count INTEGER, notice_deleted_count INTEGER,
               consent_deleted_count INTEGER,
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
    v_consent_deleted INTEGER;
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
    ) OR EXISTS (
        SELECT 1 FROM legal_consent_evidence e
        WHERE e.account_deleted_at < v_overdue_before
          AND NOT EXISTS (SELECT 1 FROM legal_evidence_holds h
                          WHERE h.evidence_kind = 'consent'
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
    DELETE FROM legal_consent_evidence e
    WHERE e.account_deleted_at < v_cutoff
      AND NOT EXISTS (SELECT 1 FROM legal_evidence_holds h
                      WHERE h.evidence_kind = 'consent'
                        AND h.evidence_id = e.id
                        AND h.released_at IS NULL
                        AND h.expires_at > now());
    GET DIAGNOSTICS v_consent_deleted = ROW_COUNT;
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
    ) OR EXISTS (
        SELECT 1 FROM legal_consent_evidence e
        WHERE e.account_deleted_at < v_cutoff
          AND NOT EXISTS (SELECT 1 FROM legal_evidence_holds h
                          WHERE h.evidence_kind = 'consent'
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
    ) OR EXISTS (
        SELECT 1 FROM legal_consent_evidence e
        WHERE e.account_deleted_at < v_overdue_before
          AND NOT EXISTS (SELECT 1 FROM legal_evidence_holds h
                          WHERE h.evidence_kind = 'consent'
                            AND h.evidence_id = e.id
                            AND h.released_at IS NULL
                            AND h.expires_at > now())
    ) INTO v_overdue_after;
    INSERT INTO legal_evidence_retention_runs
        (started_at, finished_at, acceptance_deleted_count,
         notice_deleted_count, consent_deleted_count,
         overdue_before, overdue_after)
    VALUES (v_started, clock_timestamp(), v_acceptance_deleted,
            v_notice_deleted, v_consent_deleted, v_overdue, v_overdue_after);
    RETURN QUERY SELECT v_acceptance_deleted, v_notice_deleted,
                        v_consent_deleted, v_overdue, v_overdue_after,
                        v_previous;
END;
$$;
REVOKE ALL ON FUNCTION purge_legal_evidence() FROM PUBLIC;
-- Down Migration
-- Restores the Step 6 purge/stamp/hold shapes and drops the consent
-- state + evidence (destroying recorded consent evidence; operator
-- use only, like the Step 6 down migration).
DROP TRIGGER sensitive_consent_record_evidence ON sensitive_data_consent_state;
DROP FUNCTION record_legal_consent_evidence();
DROP TABLE legal_consent_evidence;
DROP TABLE sensitive_data_consent_state;
CREATE OR REPLACE FUNCTION stamp_legal_evidence_account_deletion()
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
DELETE FROM legal_evidence_holds WHERE evidence_kind = 'consent';
ALTER TABLE legal_evidence_holds
    DROP CONSTRAINT legal_evidence_holds_evidence_kind_check;
ALTER TABLE legal_evidence_holds
    ADD CONSTRAINT legal_evidence_holds_evidence_kind_check
    CHECK (evidence_kind IN ('acceptance', 'notice'));
DROP FUNCTION purge_legal_evidence();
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
ALTER TABLE legal_evidence_retention_runs DROP COLUMN consent_deleted_count;
