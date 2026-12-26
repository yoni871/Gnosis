# Security events (audit logging baseline, T1.16)

`security_events` is the append-only audit log for account-security
events (audit §4 fix gate). One row records that an event happened —
its kind, subject user, and time, plus the actor user id and an
aggregate count when another account performed the action. It exists
so a later monitoring step (roadmap T2.6: suspicious-login and
token-replay alerts) can query recent events instead of scraping
logs.

## The helper contract (stable)

`backend/src/utils/auditLog.js` exports
`audit(db, kind, userId, details = {})`:

- `db` is a pg Pool or Client; the helper uses `db.query` only.
- `kind` must be in `AUDIT_EVENT_KINDS` (below) or `audit()` throws
  before touching the database. Kind strings are stable: never
  rename one, and add new kinds only as new entries with an owner PR.
- `userId` is the subject account's integer user id, or `null` when
  no account is known (for example a login failure for an unknown
  email). Any other value throws.
- `details.actorUserId` is the positive integer id of another account
  that performed the action, and `details.eventCount` is a
  non-negative integer aggregate count. Both default to `null`;
  ordinary self-account events leave them unset. Invalid values
  throw before touching the database.
- `audit()` NEVER throws on a database failure: the failure is logged
  as one safe line (`[audit] insert failed kind=<kind> code=<code>`,
  following the `logAuthFailure` discipline — no messages, stacks,
  tokens, or request data) and the caller continues with its original
  response. Callers await it after their primary transaction commits,
  so an audit row is never written for a rolled-back change and never
  blocks the auth response.

This helper follows the shared safe-logger discipline from PR2 (#80,
merged): it logs route + kind + code only, never messages, stacks,
tokens, or request data. Existing three-argument calls remain valid;
the kind strings do not change.

## Kind allowlist and owners

| Kind | Wired by | Meaning |
| --- | --- | --- |
| `login.success` | This PR (T1.16) | A login issued a session. |
| `login.failure` | This PR (T1.16) | Unknown email, wrong password, or a password changed after login verified it. |
| `password_reset.completed` | This PR (T1.16) | A reset token was consumed and the password changed. PR3 (breached-password checks on the reset flow) must NOT re-emit this kind at the same point; its own event is `breached_password.rejected`. |
| `refresh_token.reused` | This PR (T1.16) | A consumed refresh token was replayed; the session family was revoked. |
| `logout.all` | This PR (T1.16) | The logout-all revocation ran for the account. |
| `login.new_device` | This PR (T2.6) | First login from a device key (HMAC of IP + user-agent) not previously seen for this user. |
| `session.revoked` | PR8 (auth hardening) | A single session was revoked. |
| `operator.sessions_revoked` | Phase 7 operator containment | An authorized operator (`ADMIN_EMAILS`, MFA-verified session) revoked every live session of the target account. `user_id` is the target, `actor_user_id` is the operator, and `event_count` is the number of sessions revoked. |
| `password.changed` | PR8 (auth hardening) | An authenticated password change completed. |
| `mfa.enrolled` | PR7 (auth hardening) | TOTP enrolled. |
| `mfa.verified` | PR7 (auth hardening) | TOTP verification succeeded. |
| `mfa.verification_failed` | PR7 (auth hardening) | TOTP verification failed. |
| `mfa.removed` | PR7 (auth hardening) | TOTP removed. |
| `mfa.enrollment_required` | PR #93 (TOTP MFA) | An admin account without enrolled MFA attempted login; no session was issued and an enrollment-scoped token was returned. |
| `recovery_code.used` | PR7 (auth hardening) | A recovery code was used. |
| `recovery_codes.regenerated` | PR7 (auth hardening) | Recovery codes were regenerated. |
| `account_deletion.requested` | PR5 (auth hardening) | Account deletion was requested. |
| `account_deletion.completed` | PR5 (auth hardening) | Account deletion completed. |
| `passkey.registered` | PR10 (auth hardening) | A passkey was registered. |
| `passkey.login` | PR10 (auth hardening) | A passkey login succeeded. |
| `passkey.removed` | PR10 (auth hardening) | A passkey was removed. |
| `breached_password.rejected` | PR3 (auth hardening) | A breached password was rejected. |
| `secret_strength.boot_failed` | PR3 (auth hardening) | The server refused to boot on a weak secret. |
| `login.step_up_required` | Phase 9 step-up | A password login from an unseen device was challenged with an emailed code (`NEW_DEVICE_STEP_UP_ENABLED`); no session issued yet. Also emitted on code resend. |
| `login.step_up_verified` | Phase 9 step-up | The emailed step-up code was presented correctly and the session issued (followed by `login.success`). |
| `login.step_up_failed` | Phase 9 step-up | A wrong step-up code was presented against a live challenge. |

## Schema

Migration `database/migrations/app/20261109194138_add-security-events.sql`
(App project) creates the table, and
`20261227000000_operator-attribution.sql` adds durable actor/count
attribution:

```sql
CREATE TABLE security_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind TEXT NOT NULL,
    user_id INTEGER NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor_user_id INTEGER NULL
        CHECK (actor_user_id IS NULL OR actor_user_id > 0),
    event_count INTEGER NULL
        CHECK (event_count IS NULL OR event_count >= 0)
);
```

Indexes on `(kind, created_at)`, `(user_id, created_at)`, and
`(actor_user_id, created_at)` for attributed rows cover the
monitoring queries (recent events of a kind; events for a subject or
actor). There are deliberately NO foreign keys from `user_id` or
`actor_user_id` to `users(id)`: audit rows are evidence independent
of either account, so deleting an account (including after
`account_deletion.completed`) must neither delete its audit trail
nor be blocked by it. The migrations contain no GRANT statements
(repo convention); the operator applies them. The existing
table-level `SELECT, INSERT` grant covers the attribution columns,
so no grant change is needed when the migration is applied.

Deployment compatibility: if code reaches an environment before the
attribution migration, an attributed insert that fails with
undefined-column (`42703`) retries once with the prior subject-only
shape and logs `[audit] attribution unavailable ... code=42703`.
That preserves the event and the route's safe log line, but durable
attribution begins only after the migration is applied in that
environment.

## Operator grants (apply once, per environment)

```sql
GRANT SELECT, INSERT ON security_events TO gnosis_app;
GRANT USAGE ON SEQUENCE security_events_id_seq TO gnosis_app;
REVOKE UPDATE, DELETE ON security_events FROM gnosis_app;
-- Phase 3 Step 5 (migration 20261218000000), per runtime role:
GRANT EXECUTE ON FUNCTION purge_security_events() TO gnosis_app;
GRANT SELECT ON security_event_retention_runs TO gnosis_app;
-- NO grant for anonymization: it is a BEFORE DELETE trigger on users
-- (users_anonymize_security_events), not a callable function, so the
-- runtime role cannot anonymize arbitrary user ids.
```

`SELECT, INSERT` is the full runtime privilege: the application
writes rows and monitoring reads them; nothing in the application
updates or deletes them. (The `REVOKE` is belt-and-braces for
append-only: a fresh role holds no `UPDATE`/`DELETE` by default, but
the revoke makes the intent explicit and survives a future broad
grant.) The disposable-database test harness applies the same grants
to its generated app role (`backend/scripts/testing/application-database.js`).

## Retention (Phase 3 Step 5)

The approved maximum is **12 calendar months from `created_at` for every
event**, including rows with `user_id = NULL` and rows for deleted
accounts. There are no investigation holds beyond that maximum.
Routine cleanup deletes rows **older than 11 calendar months**
(strict `< now() - interval '11 months'`, database time), leaving a
one-month safety buffer. Semantics are timezone-independent: cutoffs
are `timestamptz` arithmetic in PostgreSQL.

Mechanism: migration `20261218000000_security-event-retention.sql`
creates the owner-owned `SECURITY DEFINER` function
`purge_security_events()` (no caller-supplied predicate; advisory-lock
serialized; idempotent and retry-safe) and the
`security_event_retention_runs` ledger recording every successful run
(start/finish, deleted count, whether the 12-month maximum was already
breached). The runtime role holds `EXECUTE` only — still no
`UPDATE`/`DELETE` on the table. `backend/scripts/purge-security-events.js`
remains as a manual owner-run fallback with identical cutoffs.

Scheduler: Vercel **Schedules** (public beta; legacy Cron Jobs run on
Production deployments only and cannot drive Preview). Static schedule
`security-event-retention` in `backend/vercel.json` (path target,
`GET /api/internal/security-event-retention`, daily 03:17 UTC, jitter
1-15 min by plan). Schedules are per-environment: a new static
schedule starts **inactive on Preview branches** and active in
Production, and its enabled state persists across deployments.
Activation (Preview only, operator): set Preview-scope
`SECURITY_EVENT_RETENTION_CRON_ENABLED=true`, `CRON_SECRET`
(>= 32 chars; Vercel sends it as the Bearer token on path-target
invocations; scheduler-only credential), and
`SECURITY_EVENT_RETENTION_HEALTH_SECRET` (>= 32 chars, distinct
value; external-monitor-only credential), redeploy Preview, then enable the schedule for the
Preview branch (`vercel schedules enable security-event-retention
--git-branch main` or dashboard Observability > Schedules > Preview >
main > Enable; no `--for`, so it stays active). Verify with Run
Schedule / `vercel schedules invoke security-event-retention
--git-branch main`, an unauthorized call returning 403, a ledger row,
and registration still closed. Production stays inert behind the env
gate even though its schedule instance is active by default; enabling
there is a separate promotion decision. Beta risk: Schedules
behavior/APIs/limits may change before GA — the env gate + health
check below bound the blast radius, and disabling is one dashboard
action with no redeploy.

Both endpoints fail closed unless
`SECURITY_EVENT_RETENTION_CRON_ENABLED` is exactly `true` AND the
route's own Bearer secret matches (timing-safe). Credential
separation: the sweep accepts ONLY `CRON_SECRET` (held by Vercel
Schedules); the health check accepts ONLY
`SECURITY_EVENT_RETENTION_HEALTH_SECRET` (held by the external
monitor). Cross-credential calls return 403 both ways, so the
monitor credential is read-only in effect and cannot invoke the
purge. Missing/short (< 32 chars)/wrong secrets fail closed. Both
routes sit behind the DB-backed `retention_ip` rate limit
(10/hour/IP) before the bearer check.

Monitoring (two layers):
1. Endpoint-observed failures: previous-success gap > 36 hours,
   pre-existing 12-month breach, or sweep failure returns HTTP 500,
   logs one safe `[retention] alert ...` line, and emails a sanitized
   alert (fixed text, no event data) via Resend to
   `SECURITY_EVENT_RETENTION_ALERT_EMAIL` (default
   studygnosis.general@gmail.com) when `RESEND_API_KEY`/`EMAIL_FROM`
   are configured in that environment.
2. Dead-man's switch: `GET /api/internal/security-event-retention/health`
   (same enable gate + rate limit, separate health secret) returns
   200 only if a sweep succeeded
   within 36 hours and no row exceeds 12 months; 500 otherwise
   (never ran, stale, overdue). An external checker independent of
   Vercel Schedules (e.g. healthchecks.io / UptimeRobot / scheduled
   GitHub Action, operator's choice) must poll it at least every
   6 hours with `SECURITY_EVENT_RETENTION_HEALTH_SECRET` as the
   Bearer token (never `CRON_SECRET` — the checker must not hold a
   credential capable of invoking the sweep) and email
   studygnosis.general@gmail.com on non-200/timeout, so a scheduler
   that never fires still alerts within the 36-hour window. Checker
   account/secret wiring is an operator activation step; without it
   monitoring is incomplete and Step 5 is not PASS.

Account deletion de-identifies audit rows via the
`users_anonymize_security_events` BEFORE DELETE trigger on `users`
(SECURITY DEFINER, EXECUTE revoked from PUBLIC, no runtime grant):
inside the deletion transaction it sets `user_id = NULL` where the
deleted account was the subject and `actor_user_id = NULL` where it
was the actor, independently. `account_deletion.completed` is
recorded with `user_id = NULL`. Kind, timestamp, and any aggregate
`event_count` remain for abuse statistics until the retention sweep
removes them. A compromised
runtime role cannot anonymize arbitrary ids: there is no callable
anonymize function, and direct UPDATE/DELETE on `security_events`
remain denied. (Owner-approved 2026-12-18.)

Existing orphan rows (one-time, owner approval required, not part of
activation): Preview dry run 2026-12-18 — 319 total rows, 16 already
anonymous, 16 orphans across 3 deleted user ids (kinds:
login.success 7, login.new_device 6, account_deletion.completed 2,
refresh_token.reused 1). Approved procedure, exact-count guarded:
`BEGIN; UPDATE security_events SET user_id=NULL WHERE user_id IS NOT
NULL AND NOT EXISTS (SELECT 1 FROM users WHERE users.id =
security_events.user_id);` verify UPDATE 16, total still 319,
anonymous 32, orphans 0, then COMMIT (else ROLLBACK). Records are
retained; only identifiers are removed. Rollback after commit is
snapshot restore only, which is why the count guard matters.

Rollback: disable by removing/renaming the enable/secret env vars
(endpoints fail closed immediately); schema rollback is the migration Down
section (drops trigger, functions + runs ledger; deleted rows are not
restored — restore from the pre-activation snapshot if ever needed).

## What is NEVER stored

Only `kind`, `user_id`, `created_at`, `actor_user_id`, and
`event_count` are stored. The table never holds passwords, password
hashes, tokens, token hashes, email addresses, IP addresses, user
agents, request bodies, error messages, or stack traces. A
`login.failure` for an unknown email records `user_id = NULL`, never
the submitted address. Nothing in this table can be used to log in,
reset a password, or identify a person beyond the subject/actor user
ids already known to the account system.
