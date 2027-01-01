# Database permissions: Phase 5 findings and fixes

Status: **prepared, not applied hosted.** Nothing in this document has
been run against Preview or Production. Applying the migration or the
operator step below is an owner-approved hosted change.

Source findings: Phase 5 operational verification, requirement 2
(2026-12-20, main `bf74b23`), live on Preview:

1. Q4b sensitive UPDATE pairs were **24, not the expected 17**:
   `gnosis_preview_app_next` held table-level UPDATE on `user_mfa` and
   `mfa_recovery_codes`, expanding to every column. The 7 excess pairs:
   `user_mfa.created_at`, `user_mfa.user_id`,
   `mfa_recovery_codes.id`, `mfa_recovery_codes.user_id`,
   `mfa_recovery_codes.code_hash`, `mfa_recovery_codes.code_salt`,
   `mfa_recovery_codes.created_at`.
2. **PUBLIC EXECUTE by default** on `update_bible_search_vector()` and
   `update_commentary_search_vector()` (null ACLs), present in App,
   Bible, and Commentary.
3. **PostgreSQL-default PUBLIC rights**: database ACL `=Tc` (PUBLIC
   CONNECT + TEMP) and `public` schema ACL `=U` (PUBLIC USAGE) in all
   three databases. Runtime roles also hold explicit CONNECT/USAGE.

## Investigation: which columns the runtime actually updates

Every UPDATE against the two tables in `backend/src` and
`backend/scripts` at `bf74b23`:

`user_mfa` — union of SET columns is exactly the 7 Q4b columns:

| Path | Columns updated |
|---|---|
| `mfaService.js:82` burn TOTP step | `last_totp_step`, `updated_at` |
| `mfaService.js:147-153` begin enrollment (INSERT … ON CONFLICT DO UPDATE) | `secret_encrypted`, `key_version`, `enrolled`, `enrolled_at`, `last_totp_step`, `mfa_generation`, `updated_at` |
| `mfaService.js:214` confirm enrollment | `enrolled`, `enrolled_at`, `updated_at` |
| `mfaService.js:680` disable MFA | `enrolled`, `enrolled_at`, `secret_encrypted`, `updated_at` |
| `rotate-mfa-key.js:205,369` operator key rotation | `secret_encrypted`, `key_version`, `updated_at` |

`mfa_recovery_codes` — `used_at` only
(`mfaService.js:227,414,533,684`). Recovery codes are created by
INSERT (`user_id`, `code_hash`, `code_salt`), which the conversion
does not touch.

**Breakage analysis: no code path breaks.** No statement updates
`user_mfa.created_at`, `user_mfa.user_id`, or any
`mfa_recovery_codes` column other than `used_at`. The
ON CONFLICT DO UPDATE path needs UPDATE on its SET columns only, all
seven of which are granted. `SELECT … FOR UPDATE` needs SELECT, not
UPDATE. Retention and data-integrity paths do not update either table
(data-integrity counts run in a SECURITY DEFINER function as owner).

## Fix 1: Q4b conversion + trigger-function EXECUTE (migration)

`database/migrations/app/20261223000000_permission-findings.sql`,
plus matching Bible/Commentary migrations for their trigger
functions. The App migration:

- For each known runtime role (`gnosis_app`,
  `gnosis_preview_app_next`) **that currently holds a table-level
  UPDATE grant** on `user_mfa` / `mfa_recovery_codes`: revokes the
  table-level grant and grants UPDATE on exactly the Q4b columns
  (7 on `user_mfa`, `used_at` on `mfa_recovery_codes`). Roles holding
  only column grants, or nothing, are untouched, so no role gains
  privilege and the effective union reaches exactly 17 pairs.
- Revokes PUBLIC EXECUTE on the two search-vector trigger functions
  where they exist. Triggers fire regardless of EXECUTE grants; no
  code path calls either function directly (only `EXECUTE FUNCTION`
  in trigger definitions), so nothing breaks.
- Is a no-op where the roles/functions do not exist (local, CI).
- Down migration restores table-level UPDATE and the default PUBLIC
  EXECUTE.

Repo convention is no GRANT statements in migrations (runtime grants
are an operator step because role names differ per environment). This
migration is the deliberate exception, justified in its header: it
only removes privilege and re-grants a subset to the same role, only
where the table-level grant already exists, so it cannot widen access
in any environment — and migrations do not auto-apply hosted, so the
conversion still happens only at an owner-approved apply. If the
owner prefers the operator-step shape, the same statements move to
the runbook unchanged; that choice is flagged in the PR.

Verification after hosted apply (owner, read-only):
`least-privilege-audit.sql` Q4b returns exactly 17 distinct pairs,
Q4c zero, Q10 zero; `npm run db:verify-security` as the runtime role
passes the sensitive-pairs and PUBLIC-EXECUTE checks.

## Fix 2: PUBLIC CONNECT/TEMP + schema USAGE (operator step)

Not in the migration, deliberately: these are database-level ACLs,
the database name varies by environment, and whether Neon permits
revoking them on these branches is unverified — a failure mid-migration
hosted is worse than a documented operator step with pre-checks.

What revoking breaks, by analysis:

- **PUBLIC CONNECT**: nothing for the runtime roles (explicit CONNECT
  verified live 2026-12-20). A PUBLIC CONNECT still requires a valid
  login role, so severity is low; the risk is a future login role
  silently inheriting connect access. Neon platform roles
  (`cloud_admin`, `neon_service`, `neon_superuser`) hold their own
  rights; whether any Neon-internal process connects as a role relying
  on PUBLIC CONNECT is unknown — that is the main thing to verify.
- **PUBLIC TEMP**: no code creates temp tables (searched
  `backend/src`, `backend/scripts`). `pg_dump` does not create temp
  tables in the source. Nothing identified breaks.
- **PUBLIC USAGE on `public`**: runtime roles hold explicit USAGE.
  Revoking means every future role needs an explicit grant — the
  intended posture. Object creation in `public` already requires
  CREATE, which PUBLIC does not hold (PG 15+ default).

Operator step (per database, owner-approved, Preview first; record
output; never print connection strings):

```sql
-- Pre-checks (read-only): explicit rights for every login role that
-- must keep working, and current PUBLIC entries (audit Q11).
SELECT rolname FROM pg_roles WHERE rolcanlogin ORDER BY 1;
-- For each: has_database_privilege(rolname, current_database(), 'CONNECT'),
-- has_schema_privilege(rolname, 'public', 'USAGE') must be true via
-- explicit grants before revoking PUBLIC. Grant explicitly first
-- where missing:
--   GRANT CONNECT ON DATABASE <db> TO <role>;
--   GRANT USAGE ON SCHEMA public TO <role>;

-- The revokes (database name is neondb on Neon; confirm first):
REVOKE CONNECT ON DATABASE neondb FROM PUBLIC;
REVOKE TEMPORARY ON DATABASE neondb FROM PUBLIC;
REVOKE USAGE ON SCHEMA public FROM PUBLIC;

-- Post-checks: audit Q11 returns zero rows; runtime smoke test
-- (login + one read) as the runtime role; Neon console still opens
-- the branch SQL editor.
```

Rollback, if anything breaks:

```sql
GRANT CONNECT ON DATABASE neondb TO PUBLIC;
GRANT TEMPORARY ON DATABASE neondb TO PUBLIC;
GRANT USAGE ON SCHEMA public TO PUBLIC;
```

If Neon refuses any revoke (insufficient privilege as
`neondb_owner`), stop, record the exact error, and leave the finding
open — do not escalate to platform roles. The verifier
(`db:verify-security`) reports these as FAIL findings until the step
runs, so the state is never silently assumed fixed.

## Production carry-over

Production grant state was not inspected (no Production connection).
The Production activation runbook must include, before traffic:
audit Q4b = 17 pairs (20 once the step-up grants below land),
Q4c = 0, Q10 = 0, Q11 = 0 (or the operator
step scheduled), so Production does not inherit the table-level
UPDATE shape. The conversion migration is environment-conditional and
covers `gnosis_app` there.

## Step-up challenge grants (Phase 9)

Migration `20261226000000_login-step-up-challenges` adds
`login_step_up_challenges` (RLS exclusion, like `mfa_challenges`).
Operator grant step per environment, after the migration and before
enabling `NEW_DEVICE_STEP_UP_ENABLED` there:

```sql
GRANT SELECT, INSERT, DELETE ON login_step_up_challenges TO <runtime role>;
GRANT UPDATE (used_at, consumed_reason, attempts)
  ON login_step_up_challenges TO <runtime role>;
```

No UPDATE on `token_hash`, `code_hash`, `password_hash`, or
`expires_at` (resend supersedes and re-inserts). Once these grants
land, the Q4b expectation is **20 pairs** (17 + used_at +
consumed_reason + attempts on the new table); the audit SQL and
`db:verify-security` in this change already encode 20, so an
environment without the migration/grants yet reports the three
missing pairs as a subset, not a finding.

Activation sequence per environment (each step its own approval):
1. Apply migration `20261226000000_login-step-up-challenges`.
2. Apply the grants above to the verified runtime role.
3. Verify: audit Q4b = 20 pairs, Q4c = 0, `db:verify-security`
   clean for the new table.
4. Only then set `NEW_DEVICE_STEP_UP_ENABLED=true` and redeploy.
5. Synthetic proof: unseen-device password login is challenged,
   emailed code completes, wrong code is the generic 401.
Rollback is flag-first: unset `NEW_DEVICE_STEP_UP_ENABLED` (login
returns to detection-only and the verify/resend endpoints fail
closed with the generic 401, no database access); the table and
grants may remain. Enabling the flag before steps 1-2 is safe but
useless: login challenges would fail, and verify/resend return the
generic counted 401 pre-migration rather than a 500.

## Owner decisions

1. Approve applying migration `20261223000000_permission-findings`
   (and the Bible/Commentary pair) hosted on Preview, then Production
   at activation — or direct the operator-step shape instead.
2. Approve the PUBLIC CONNECT/TEMP/USAGE operator step on Preview
   (with the Neon-permission unknown above), and its Production
   equivalent at activation.
