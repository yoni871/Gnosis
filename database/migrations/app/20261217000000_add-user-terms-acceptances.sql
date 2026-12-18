-- Up Migration
-- One initial Terms acceptance per account. The version is supplied by the
-- server, and the timestamp by PostgreSQL; no client clock or birth date is stored.
CREATE TABLE user_terms_acceptances (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    terms_version TEXT NOT NULL CHECK (length(terms_version) > 0),
    accepted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE user_terms_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_terms_acceptances FORCE ROW LEVEL SECURITY;
CREATE POLICY user_terms_acceptance_insert ON user_terms_acceptances
    FOR INSERT WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::integer);
CREATE POLICY user_terms_acceptance_select ON user_terms_acceptances
    FOR SELECT USING (user_id = NULLIF(current_setting('app.user_id', true), '')::integer);
-- Down Migration
DROP TABLE user_terms_acceptances;
