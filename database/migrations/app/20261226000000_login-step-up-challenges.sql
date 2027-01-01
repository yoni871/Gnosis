-- Up Migration
-- Phase 9 suspicious-login step-up: the single-use, 10-minute
-- email-code challenge issued by password login for a non-MFA
-- account signing in from an unseen device, when
-- NEW_DEVICE_STEP_UP_ENABLED is exactly "true" (default off; this
-- migration alone changes no behaviour). Same shape as mfa_challenges
-- by design: 32 random bytes, base64url, SHA-256 hash only,
-- consumed_reason single-use tracking, password_hash binding the
-- challenge to the credential login verified (a password change or
-- reset before the code is used invalidates it). The emailed
-- 6-digit code is stored only as a challenge-bound SHA-256 hash
-- (code_hash); attempts counts wrong codes and the challenge is
-- consumed at 5. Resend supersedes the row and issues a fresh one,
-- so the runtime role needs no UPDATE on code_hash or expires_at.
--
-- RLS: documented exclusion, like mfa_challenges — verification
-- looks the owner up by token_hash before any user context can
-- exist. Runtime grants are an operator step (no GRANT statements in
-- migrations by repo convention), documented in
-- docs/DatabasePermissions.md: SELECT, INSERT, DELETE plus
-- UPDATE(used_at, consumed_reason, attempts) only.
CREATE TABLE login_step_up_challenges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash BYTEA NOT NULL UNIQUE,
    code_hash BYTEA NOT NULL,
    password_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 5),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    consumed_reason TEXT CHECK (consumed_reason IN ('used', 'superseded', 'attempts_exceeded')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX login_step_up_challenges_user_id_idx ON login_step_up_challenges(user_id);
REVOKE ALL ON login_step_up_challenges FROM PUBLIC;
-- Down Migration
DROP TABLE login_step_up_challenges;
