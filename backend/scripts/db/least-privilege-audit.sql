-- Least-privilege audit for one Neon branch (Gnosis, gnosis-bible, or
-- gnosis-commentary; production or preview).
--
-- READ-ONLY. Run as the project owner (neondb_owner) in the Neon console
-- SQL Editor, one branch at a time. Nothing here writes, grants, revokes,
-- or creates anything. Compare the output against the expected grant set
-- for the branch's runtime role(s):
--   * App (Gnosis project): gnosis_app (production) / gnosis_preview_app_next
--     (preview; old role gnosis_preview_app deleted Nov 25, 2026, PR #359) — see NeonInfrastructureSetup.md §5.4/§10.2.
--   * Bible: gnosis_bible_app / gnosis_bible_preview_app — SELECT only.
--   * Commentary: gnosis_commentary_app / gnosis_commentary_preview_app —
--     SELECT only.
-- Any row outside the expected set is a finding: an over-privileged role,
-- a stray membership, a PUBLIC grant, or a default ACL that grants more
-- than the owner.
--
-- Q1 — Role attributes. Runtime roles must be NOLOGIN until enabled, and
-- must never be superuser / CREATEROLE / CREATEDB / REPLICATION. The
-- owner (neondb_owner) legitimately holds CREATEROLE/CREATEDB/REPLICATION.

SELECT rolname, rolsuper, rolinherit, rolcreatedb, rolcreaterole, rolcanlogin,
       rolreplication, rolbypassrls
FROM pg_roles
ORDER BY rolname;

-- Q2 — Role memberships. A runtime role must be a member of at most its
-- own project role (e.g. gnosis_preview_app_next is a member of
-- gnosis_app). Membership in neon_superuser is the known preview finding:
-- it cannot be revoked in place (the owner lacks ADMIN OPTION), which is
-- why the fix is a clean replacement role, not a REVOKE.

SELECT r.rolname AS role, m.rolname AS member_of
FROM pg_roles r
JOIN pg_auth_members am ON am.member = r.oid
JOIN pg_roles m ON m.oid = am.roleid
ORDER BY 1, 2;

-- Q3 — Table-level grants per grantee. Bible/Commentary runtime roles
-- must show SELECT only. The App runtime role shows the staged set from
-- §5.4/§10.2 (SELECT/INSERT/UPDATE/DELETE exactly where the feature docs say).

SELECT grantee, table_schema, table_name,
       string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE grantee <> 'PUBLIC'
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3;

-- Q4 — Column-level UPDATE grants (all tables). Postgres expands a
-- table-level UPDATE grant into one role_column_grants row per column,
-- so this unfiltered list mixes the deliberate column pairs on the
-- sensitive tables (Q4b) with every column of every table where the
-- runtime role legitimately holds table-level UPDATE (e.g. notes,
-- bookmarks, highlights, user_reading_state, rate_limit_sweep_state;
-- auth_sessions/auth_refresh_tokens were converted to column grants on
-- Preview 2026-12-16, production conversion is promotion-gated). Its row count is
-- therefore far above seventeen and is NOT itself a finding; use it as
-- the full inventory and judge it against the staged grant set
-- (NeonInfrastructureSetup.md §5.4/§10.2). The binding expectations are
-- Q4b (exactly twenty sensitive pairs) and Q4c (zero forbidden
-- pairs). Note role_column_grants lists direct grants per grantee:
-- gnosis_preview_app_next also inherits gnosis_app's grants, so count
-- distinct (table, column) pairs across both grantees.

SELECT grantee, table_schema, table_name, column_name
FROM information_schema.role_column_grants
WHERE privilege_type = 'UPDATE'
ORDER BY 1, 2, 3, 4;

-- Q4b — Sensitive-table UPDATE pairs. Expect exactly twenty distinct
-- (table, column) pairs for the App runtime role (direct plus inherited
-- via gnosis_app): users email_verified_at + password_hash;
-- email_verification_tokens, password_reset_tokens and mfa_challenges
-- used_at + consumed_reason; login_step_up_challenges used_at +
-- consumed_reason + attempts; user_mfa enrolled, enrolled_at,
-- secret_encrypted, key_version, last_totp_step, mfa_generation,
-- updated_at; mfa_recovery_codes used_at; known_login_devices
-- last_seen_at. Any other pair here is a finding. (Preview showed 24
-- pairs on 2026-12-20: table-level UPDATE on user_mfa and
-- mfa_recovery_codes. Migration 20261223000000_permission-findings
-- converts those to the column set above; see
-- docs/DatabasePermissions.md. Until it is applied hosted, expect
-- the 7 excess pairs there and treat them as the known finding.)

SELECT grantee, table_schema, table_name, column_name
FROM information_schema.role_column_grants
WHERE privilege_type = 'UPDATE'
  AND table_name IN ('users', 'email_verification_tokens',
    'password_reset_tokens', 'mfa_challenges', 'login_step_up_challenges',
    'user_mfa',
    'mfa_recovery_codes', 'known_login_devices')
ORDER BY 1, 2, 3, 4;

-- Q4c — Forbidden UPDATE pairs. Expect zero rows: the runtime role must
-- NOT hold UPDATE on token_hash, expires_at, or password_hash on the
-- token/challenge tables, nor on users.email — directly or via
-- inheritance. (Table-level UPDATE on auth_refresh_tokens would surface
-- here as its token_hash row; that is the 2026-12-16 Control 8 finding,
-- fixed by converting to column grants.)

SELECT grantee, table_schema, table_name, column_name
FROM information_schema.role_column_grants
WHERE privilege_type = 'UPDATE'
  AND ((table_name IN ('mfa_challenges', 'login_step_up_challenges',
        'auth_refresh_tokens',
        'email_verification_tokens', 'password_reset_tokens')
        AND column_name IN ('token_hash', 'expires_at', 'password_hash'))
       OR (table_name = 'users' AND column_name = 'email'))
ORDER BY 1, 2, 3, 4;

-- Q5 — USAGE grants (schemas, sequences, types). Runtime roles need USAGE
-- on the public schema and on the sequences their INSERTs use. Anything
-- else is a finding.

SELECT grantee, object_schema, object_name, object_type,
       string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_usage_grants
GROUP BY 1, 2, 3, 4
ORDER BY 1, 2, 3;

-- Q6 — PUBLIC grants. Expect zero rows. Any PUBLIC grant on a table or
-- column is a finding.

SELECT grantee, table_name FROM information_schema.role_table_grants
WHERE grantee = 'PUBLIC'
UNION ALL
SELECT grantee, table_name FROM information_schema.role_column_grants
WHERE grantee = 'PUBLIC'
ORDER BY 1, 2;

-- Q7 — Default privileges. Expect zero rows (or owner-only entries).
-- A default ACL that grants to a runtime role or PUBLIC would silently
-- widen every future table.

SELECT defaclrole::regrole AS role, defaclnamespace::regnamespace AS schema,
       defaclobjtype AS objtype, defaclacl AS acl
FROM pg_default_acl
ORDER BY 1, 2, 3;

-- Q8 — Public table count (sanity: 0 on the empty Bible/Commentary
-- production branches; 19 on Gnosis with the current App migrations
-- applied — 15 at the 1853b92 baseline).

SELECT count(*) AS public_table_count
FROM information_schema.tables
WHERE table_schema = 'public';

-- Q9 — App RLS deployment gate. Run on the App database before deploying
-- RLS and after the migration. For the current runtime role, verify
-- rolsuper=false and rolbypassrls=false above, no superuser membership in
-- Q2, and that it differs from every table owner below. Migration/backup
-- role must own the tables (or be a member of the owning role) to toggle
-- FORCE for owner-context copies; the runtime role must not.

SELECT c.relname AS table_name, pg_get_userbyid(c.relowner) AS table_owner,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('notes', 'bookmarks', 'highlights', 'user_reading_state',
    'user_mfa', 'mfa_recovery_codes', 'known_login_devices',
    'user_terms_acceptances')
ORDER BY c.relname;

-- Q10 — PUBLIC EXECUTE on public-schema functions. Expect zero rows.
-- PostgreSQL grants EXECUTE to PUBLIC by default (null proacl); the
-- posture is explicit ACLs only. The search-vector trigger functions
-- carried the default in all three databases (2026-12-20 finding);
-- migrations 20261223000000_* revoke it. Triggers fire regardless of
-- EXECUTE grants, so a row here is never load-bearing.

SELECT p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS arguments
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.prokind IN ('f', 'p')
  AND (p.proacl IS NULL OR EXISTS (
      SELECT 1 FROM aclexplode(p.proacl) x
      WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'))
ORDER BY 1, 2;

-- Q11 — PostgreSQL-default PUBLIC rights at database/schema level.
-- Expect zero rows once the operator step in
-- docs/DatabasePermissions.md has run. Until then expect PUBLIC
-- CONNECT + TEMPORARY on the database and PUBLIC USAGE on the public
-- schema (the 2026-12-20 finding in all three databases). Runtime
-- roles hold explicit CONNECT/USAGE, so the PUBLIC entries are
-- redundant; whether Neon permits revoking them is verified as part
-- of that operator step, not assumed here.

SELECT 'database' AS object_kind, current_database() AS object_name,
       x.privilege_type
FROM pg_database d
CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl, acldefault('d', d.datdba))) x
WHERE d.datname = current_database()
  AND x.grantee = 0
UNION ALL
SELECT 'schema', n.nspname, x.privilege_type
FROM pg_namespace n
CROSS JOIN LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) x
WHERE n.nspname = 'public'
  AND x.grantee = 0
ORDER BY 1, 2, 3;
