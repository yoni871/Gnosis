-- Up Migration
-- Phase 3 Step 7 PR B: minimal pseudonymous registration-eligibility
-- evidence. The acceptance record gains the eligibility decision
-- fields (policy version, geo/declared/effective country GROUP, age
-- band, outcome) and the existing evidence trigger copies them into
-- legal_acceptance_evidence in the registration transaction, so the
-- Step 6 machinery -- 4-year retention after account deletion, daily
-- purge_legal_evidence() sweep, narrowly scoped legal holds, no
-- runtime table grant -- applies to eligibility evidence unchanged.
--
-- Deliberately absent everywhere: country code (group only), date of
-- birth, raw IP address, precise location, name, email. The age band
-- is the self-attested neutral band, recorded as evidence of the
-- eligibility decision; it is not stored on the user row. Blocked
-- attempts create no rows at all (enforced in the register route
-- before validation), so outcome is 'eligible' for every row this
-- schema can hold today; the column exists so the evidence shape is
-- explicit and future outcome categories need a reviewed migration.
-- Columns are nullable: acceptances recorded before this migration
-- (Preview draft records) have no eligibility decision to record.
ALTER TABLE user_terms_acceptances
    ADD COLUMN eligibility_policy_version TEXT
        CONSTRAINT uta_elig_policy_check CHECK (eligibility_policy_version IS NULL
            OR length(eligibility_policy_version) BETWEEN 1 AND 100),
    ADD COLUMN eligibility_geo_country_group TEXT
        CONSTRAINT uta_elig_geo_check CHECK (eligibility_geo_country_group IS NULL
            OR eligibility_geo_country_group IN ('US', 'EU_EEA', 'UK', 'BR', 'IN')),
    ADD COLUMN eligibility_declared_country_group TEXT
        CONSTRAINT uta_elig_declared_check CHECK (eligibility_declared_country_group IS NULL
            OR eligibility_declared_country_group IN ('US', 'EU_EEA', 'UK', 'BR', 'IN')),
    ADD COLUMN eligibility_effective_country_group TEXT
        CONSTRAINT uta_elig_effective_check CHECK (eligibility_effective_country_group IS NULL
            OR eligibility_effective_country_group IN ('US', 'EU_EEA', 'UK', 'BR', 'IN')),
    ADD COLUMN eligibility_age_band TEXT
        CONSTRAINT uta_elig_band_check CHECK (eligibility_age_band IS NULL
            OR eligibility_age_band IN ('13to15', '16to17', '18plus')),
    ADD COLUMN eligibility_outcome TEXT
        CONSTRAINT uta_elig_outcome_check CHECK (eligibility_outcome IS NULL OR eligibility_outcome = 'eligible');
-- The fields are all-or-nothing: a partial eligibility record is a
-- bug, not evidence.
ALTER TABLE user_terms_acceptances
    ADD CONSTRAINT uta_eligibility_complete CHECK (
        (eligibility_policy_version IS NULL
            AND eligibility_geo_country_group IS NULL
            AND eligibility_declared_country_group IS NULL
            AND eligibility_effective_country_group IS NULL
            AND eligibility_age_band IS NULL
            AND eligibility_outcome IS NULL)
        OR (eligibility_policy_version IS NOT NULL
            AND eligibility_geo_country_group IS NOT NULL
            AND eligibility_declared_country_group IS NOT NULL
            AND eligibility_effective_country_group IS NOT NULL
            AND eligibility_age_band IS NOT NULL
            AND eligibility_outcome IS NOT NULL)
    );

ALTER TABLE legal_acceptance_evidence
    ADD COLUMN eligibility_policy_version TEXT
        CONSTRAINT lae_elig_policy_check CHECK (eligibility_policy_version IS NULL
            OR length(eligibility_policy_version) BETWEEN 1 AND 100),
    ADD COLUMN eligibility_geo_country_group TEXT
        CONSTRAINT lae_elig_geo_check CHECK (eligibility_geo_country_group IS NULL
            OR eligibility_geo_country_group IN ('US', 'EU_EEA', 'UK', 'BR', 'IN')),
    ADD COLUMN eligibility_declared_country_group TEXT
        CONSTRAINT lae_elig_declared_check CHECK (eligibility_declared_country_group IS NULL
            OR eligibility_declared_country_group IN ('US', 'EU_EEA', 'UK', 'BR', 'IN')),
    ADD COLUMN eligibility_effective_country_group TEXT
        CONSTRAINT lae_elig_effective_check CHECK (eligibility_effective_country_group IS NULL
            OR eligibility_effective_country_group IN ('US', 'EU_EEA', 'UK', 'BR', 'IN')),
    ADD COLUMN eligibility_age_band TEXT
        CONSTRAINT lae_elig_band_check CHECK (eligibility_age_band IS NULL
            OR eligibility_age_band IN ('13to15', '16to17', '18plus')),
    ADD COLUMN eligibility_outcome TEXT
        CONSTRAINT lae_elig_outcome_check CHECK (eligibility_outcome IS NULL OR eligibility_outcome = 'eligible');
ALTER TABLE legal_acceptance_evidence
    ADD CONSTRAINT lae_eligibility_complete CHECK (
        (eligibility_policy_version IS NULL
            AND eligibility_geo_country_group IS NULL
            AND eligibility_declared_country_group IS NULL
            AND eligibility_effective_country_group IS NULL
            AND eligibility_age_band IS NULL
            AND eligibility_outcome IS NULL)
        OR (eligibility_policy_version IS NOT NULL
            AND eligibility_geo_country_group IS NOT NULL
            AND eligibility_declared_country_group IS NOT NULL
            AND eligibility_effective_country_group IS NOT NULL
            AND eligibility_age_band IS NOT NULL
            AND eligibility_outcome IS NOT NULL)
    );

-- The evidence trigger now copies the eligibility fields with the
-- acceptance. Same SECURITY DEFINER owner, same transaction: a
-- rolled-back registration leaves no evidence, and no caller can
-- insert or alter evidence directly (still no runtime table grant).
CREATE OR REPLACE FUNCTION record_legal_acceptance_evidence()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO legal_acceptance_evidence (
        subject_ref, terms_version, accepted_at,
        eligibility_policy_version, eligibility_geo_country_group,
        eligibility_declared_country_group,
        eligibility_effective_country_group, eligibility_age_band,
        eligibility_outcome)
    VALUES (
        NEW.subject_ref, NEW.terms_version, NEW.accepted_at,
        NEW.eligibility_policy_version, NEW.eligibility_geo_country_group,
        NEW.eligibility_declared_country_group,
        NEW.eligibility_effective_country_group, NEW.eligibility_age_band,
        NEW.eligibility_outcome);
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION record_legal_acceptance_evidence() FROM PUBLIC;
-- Down Migration
-- Restores the Step 6 trigger and drops the eligibility evidence
-- fields (destroying recorded eligibility evidence; operator use
-- only, like the Step 6 down migration).
CREATE OR REPLACE FUNCTION record_legal_acceptance_evidence()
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
ALTER TABLE legal_acceptance_evidence
    DROP CONSTRAINT lae_eligibility_complete,
    DROP COLUMN eligibility_policy_version,
    DROP COLUMN eligibility_geo_country_group,
    DROP COLUMN eligibility_declared_country_group,
    DROP COLUMN eligibility_effective_country_group,
    DROP COLUMN eligibility_age_band,
    DROP COLUMN eligibility_outcome;
ALTER TABLE user_terms_acceptances
    DROP CONSTRAINT uta_eligibility_complete,
    DROP COLUMN eligibility_policy_version,
    DROP COLUMN eligibility_geo_country_group,
    DROP COLUMN eligibility_declared_country_group,
    DROP COLUMN eligibility_effective_country_group,
    DROP COLUMN eligibility_age_band,
    DROP COLUMN eligibility_outcome;
