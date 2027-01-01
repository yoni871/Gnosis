# Suspicious-login + token-replay alerts (T2.6)

Detection for account-takeover signals, built on the audit log
(`security_events`, T1.16 — see `docs/SecurityEvents.md`). This PR
adds detection and an operator alert record only. It does **not** send
user notification emails (that is a separate PR's job), does not block
or challenge any login, and does not change any auth response.

## The alert rule: refresh-token reuse

A `refresh_token.reused` event means a consumed refresh token was
presented again. Only a leaked or stolen token can do that, and the
session family was already revoked when the event was recorded
(`backend/src/services/sessionService.js`). So the rule has **no count
threshold: one reuse in the window is an alert**.

- Query: `backend/src/utils/securityAlerts.js` —
  `findRecentReuseAlerts(db, { since })` returns every reuse event in
  the window (default 24h), newest first, as `{ user_id, created_at }`
  rows. `findRecentNewDeviceAlerts(db, { since })` does the same for
  `login.new_device` events.
- Operator report: `backend/scripts/security-alerts.js` prints recent
  reuse + new-device events (text, or `--json`). It needs a read
  connection to the App database:
  `GNOSIS_APP_DATABASE_URL=postgresql://... node scripts/security-alerts.js [--hours N] [--since <ISO>] [--json]`
- Exit code: **1 when at least one reuse event falls in the window,
  0 otherwise.** New-device events are listed for review but never
  change the exit code — a new device is expected whenever a user
  signs in from a new phone, browser, or network.
- Acknowledgement: there is **no acknowledgement store** in this PR.
  The window IS the acknowledgement mechanism — a reuse found today
  stays visible to tomorrow's run until the window moves past it (or
  the operator re-runs with a shorter `--since`). A future operator
  step can add an explicit acknowledgement table.

## Scheduled reuse monitor (Phase 7 Req 3)

`GET /api/internal/refresh-reuse` (`backend/src/routes/refreshReuseRoutes.js`)
runs the reuse check on a schedule so detection no longer depends on
an operator remembering the script. It ships **not activated**:
fail-closed unless `REFRESH_REUSE_CRON_ENABLED` is exactly `"true"`
and the request carries `CRON_SECRET` (≥32 chars) as a Bearer token.
The static Vercel schedule entry `refresh-reuse` (daily 04:47 UTC,
`backend/vercel.json`) is inert until an operator enables it and sets
the env gate — activation is a separate owner-approved step; merging
the code activates nothing.

- Aggregate only: `summarizeRecentReuse` returns
  `{ reuseCount, affectedUsers, latestAt }` over a 36-hour lookback
  (daily + 12h grace). No user ids or token material in the response,
  logs, ledger, or alert email. The app role already holds `SELECT`
  on `security_events`; the ledger below needs its own migration and
  grants (activation sequence).
- Outcomes: clean window 200; any reuse 500 + `reuse-detected` alert
  email (counts only); database failure 500 + `run-failed` alert —
  never a silent pass. Alert delivery mirrors data-integrity alerts
  (Resend, `EMAIL_FROM || DEFAULT_EMAIL_FROM`,
  `REFRESH_REUSE_ALERT_EMAIL` override, log-only degradation, never
  throws, never masks the 500). Gate/bearer failure is 403.
- Acknowledgement: window-as-ack, same as the operator script. An
  event alerts on every run while inside the 36h lookback, so
  **duplicate alerts for the same event are possible by design**.

### Run ledger + health (missed-run detection)

Ledger/health parity with data integrity (`docs/DataIntegrity.md`),
so missed runs are no longer a blind gap:

- **Ledger:** every attempted run is recorded in `refresh_reuse_runs`
  (migration `20261225000000_refresh-reuse-runs.sql`) via the
  owner-owned `SECURITY DEFINER` function
  `record_refresh_reuse_run(...)` (`search_path` pins `pg_temp`
  last). One row per attempt: outcome `clean` / `reuse` / `failed`,
  aggregate counts, and start/finish timestamps only. A `failed`
  run stores NULL counts (unknown, never a false zero); a completed
  run is `clean` or `reuse` (the check itself succeeded) and only
  `clean` is ok. No INSERT/UPDATE/DELETE for the runtime role.
- **Missed-run escalation:** if the previous completed run finished
  over 36 hours ago (strictly over; exactly 36h is not missed), the
  run returns 500 and emails a `missed-run` alert — in addition to
  `reuse-detected` when both apply. The first completed run ever is
  not a missed run; before that, health (below) is the detector.
- **Health (dead-man's switch):** `GET /api/internal/refresh-reuse/health`
  accepts ONLY `REFRESH_REUSE_HEALTH_SECRET` (≥ 32 chars, distinct
  from `CRON_SECRET`; cross-credential calls are 403 both ways) and
  the same enable gate. 200 only when the latest recorded run is
  `clean` and a completed run finished within 36 hours; 500
  otherwise (never ran, latest `reuse`/`failed`, stale, or query
  failure). Sanitized outcome/timestamps/booleans only. An external
  checker polling health on its own schedule therefore alerts even
  if the scheduler never fires, the gate/secret is misconfigured
  (403 is non-200), or an alert email was lost.
- **No silent path:** a ledger-write failure after a completed check
  is a `run-failed` 500, not a pass; a failed check still attempts
  to record its `failed` row, and if the database is down for both,
  the `run-failed` alert and 500 still fire; every alert kind is
  paired with a 500 and a throwing alert sender is caught and
  logged, so alert-delivery failure never masks the failure.

### Operator activation sequence (separate approval, per environment)

Nothing below is done by merging the code; the gate defaults off
and the schedule stays inert until an operator enables it.

1. **Apply the migration** `20261225000000_refresh-reuse-runs.sql`
   to the App project through the normal migration path.
2. **Grants** (runtime role only; no GRANT statements live in the
   migration, by repo convention):

   ```sql
   GRANT EXECUTE ON FUNCTION record_refresh_reuse_run(TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INTEGER, INTEGER, TIMESTAMPTZ) TO gnosis_app;
   GRANT SELECT ON refresh_reuse_runs TO gnosis_app;
   ```
3. **Env vars** (per environment): `REFRESH_REUSE_CRON_ENABLED=true`,
   `CRON_SECRET` (≥ 32 chars, scheduler-only; already set where
   retention runs), `REFRESH_REUSE_HEALTH_SECRET` (≥ 32 chars,
   distinct value, monitor-only), optionally
   `REFRESH_REUSE_ALERT_EMAIL`. Redeploy that environment.
4. **Enable the schedule** for that environment only (Vercel
   Schedules: static `refresh-reuse` in `backend/vercel.json`,
   daily 04:47 UTC, `GET /api/internal/refresh-reuse`).
5. **Wire the external health checker** independent of Vercel
   Schedules to poll `GET /api/internal/refresh-reuse/health` at
   least every 6 hours with `REFRESH_REUSE_HEALTH_SECRET` as the
   Bearer token (never `CRON_SECRET`) and alert the operations
   mailbox on any non-200/timeout, including 403. Without it,
   missed-run monitoring is incomplete.
6. **Verify**: an unauthorized call returns 403; a manual schedule
   invocation records one ledger row; health returns 200 on a clean
   window; the cross-credential calls return 403 both ways;
   registration state is unchanged.
- Rollback/disable: remove or rename the enable/secret env vars
  (endpoints fail closed immediately); schema rollback is the
  migration Down section (drops the function and the ledger).

## The new-device model

On a successful login, the route calls
`recordLoginDevice(pool, user.id, req.ip, req.get("user-agent"))`
(`backend/src/services/loginDevices.js`) — one line in
`backend/src/routes/authRoutes.js`, after `login.success` is audited.
All logic lives in the service module; the route holds no detection
logic.

- First login from an unseen device for that user: the device is
  recorded and `login.new_device` is audited. A repeat login from a
  known device only refreshes `last_seen_at` and emits nothing.
- The insert runs first (`INSERT ... ON CONFLICT DO NOTHING
  RETURNING id`), so concurrent first logins from the same new device
  cannot double-emit: exactly the inserter audits.
- **Best-effort, always.** A missing secret, a database failure, or a
  missing client address is logged as one safe line (code only) and
  the login keeps its original 200 response. Detection never breaks
  login.
- **Step-up MFA is DEFERRED** until Muse 3's TOTP work lands. A new
  device alone is not proof of compromise, so this PR records and
  alerts but does not challenge or block the login.

## What is stored (HMACs only)

`known_login_devices` (migration
`database/migrations/app/20261109200233_add-known-login-devices.sql`):

```sql
CREATE TABLE known_login_devices (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL,
    device_key BYTEA NOT NULL,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, device_key)
);
CREATE INDEX known_login_devices_user_id_idx ON known_login_devices(user_id);
```

- The device key is an HMAC-SHA256 of the IP + user-agent under the
  dedicated `RATE_LIMIT_KEY_SECRET`, using the same length-prefixed
  encoding as `backend/src/utils/rateLimit.js` (`computeKeyHash` with
  the `"known_login_device"` policy namespace). The stored value is
  neither a raw IP nor a raw user-agent, and never a plain hash (which
  is dictionary reversible). No IP, user-agent, email, password, or
  token is ever stored by this module, and the key cannot be reversed
  into an IP or user-agent without the secret.
- There is deliberately NO foreign key from `user_id` to `users(id)`,
  matching `security_events`: deleting an account must neither delete
  its device history nor be blocked by it. (Account-deletion handling
  can delete by `user_id` when that work lands.)
- The migration contains no GRANT statements (repo convention); the
  operator applies them:

```sql
GRANT SELECT, INSERT ON known_login_devices TO gnosis_app;
GRANT UPDATE (last_seen_at) ON known_login_devices TO gnosis_app;
GRANT USAGE ON SEQUENCE known_login_devices_id_seq TO gnosis_app;
```

`SELECT, INSERT` plus a column-level `UPDATE` on `last_seen_at` only
is the full runtime privilege: the application records devices and
refreshes `last_seen_at`; it cannot rewrite a device's owner or key.
There is no `DELETE` grant: device history is append-mostly (rows are
only superseded by account deletion, run as operator). Retention
follows the audit log: 12 months, purged by the operator, not the
application:

```sql
DELETE FROM known_login_devices WHERE last_seen_at < now() - interval '12 months';
```

## What surfaces where

| Signal | Audit event | Operator view |
| --- | --- | --- |
| Refresh-token replay | `refresh_token.reused` (already wired by T1.16) | `security-alerts.js` exit 1 + listed rows; `findRecentReuseAlerts()` |
| First login from a new device | `login.new_device` (this PR) | `security-alerts.js` listed rows; `findRecentNewDeviceAlerts()` |
| Ordinary login | `login.success` | Audit log only; no alert |

## What was NOT tested

- No live verification against preview or production (soak in
  progress; no live database was touched). All verification is on
  disposable PostgreSQL 18.6.
- Step-up MFA: deferred, not implemented, not tested.
- User notification emails: out of scope for this PR (separate PR).
  They landed in the follow-up PR3 — see `docs/AccountNotifications.md`;
  the new-device email is wired into `services/loginDevices.js`.
- No acknowledgement workflow beyond the window semantics above.

## Escalation: email-only (owner decision 2026-12-23)

Operational alert escalation is **email-only**: no Pushover, ntfy,
or other paid/third-party push destination. The durable legs are
the run ledgers, the persisting health-endpoint failure, the
external health checkers, and the operations mailbox record.

All three operational alert senders (data-integrity, refresh-reuse,
retention) deliver fixed, sanitized Resend email via
`backend/src/utils/alertEmail.js`:

- **Severity + routing (owner decision 2026-12-25):** refresh-reuse
  and data-integrity alerts are **CRITICAL**; retention alerts are
  **ROUTINE**. The subject carries the marker —
  `[Gnosis][<environment>][CRITICAL] …` / `[ROUTINE]` — and the
  body a `Severity: CRITICAL|ROUTINE.` line, so Gmail filters can
  star/important-label critical mail and keep routine mail quiet.
  Each sender's `*_ALERT_EMAIL`
  (`DATA_INTEGRITY_ALERT_EMAIL`, `REFRESH_REUSE_ALERT_EMAIL`,
  `SECURITY_EVENT_RETENTION_ALERT_EMAIL`) accepts a
  **comma-separated recipient list**: set the two critical vars to
  `primary,backup` so critical alerts reach both security inboxes
  in one send, and the retention var to the primary inbox only.
  Backward compatible — a single address behaves as before, and an
  unset/blank/invalid value falls back to the operations mailbox
  rather than losing the alert (invalid list entries are dropped,
  duplicates removed, list capped at 5).
- **Environment label:** subject `[Gnosis][<environment>] …` and an
  `Environment: <environment>.` body line, from
  `ALERT_ENVIRONMENT` (`preview`/`production`, allowlisted; unset
  or invalid reads `unknown` — set it per environment so Preview
  and Production mail to the shared mailbox is distinguishable).
  Wording is environment-neutral (no "Preview deployment" text).
- **Bounded retry:** at most 2 attempts, retrying only transient
  failures (network error, HTTP 429/5xx), never other 4xx.
- **Delivery outcome:** on provider acceptance the sanitized
  Resend message id and attempt count are logged on one safe line
  and returned (`{ sent, messageId?, attempts }`); failure logs
  the attempt count. No outbox table — the ledger + health-checker
  legs already cover a lost email.
- Never throws; a failed alert never masks the monitored 500.

The generic HTTPS webhook in `backend/src/utils/escalationAlerts.js`
remains in code but **dormant**: `ALERT_ESCALATION_WEBHOOK_URL`
stays unset (fully inert — one safe log line, no fetch), retained
only as a future option if the email-only decision is revisited.
Activation per environment (separate approval): set
`ALERT_ENVIRONMENT` and the `*_ALERT_EMAIL` routing above,
redeploy, force one alert, confirm receipt in **both** inboxes for
a critical alert (primary only for routine) with the correct
environment/severity labels and the checker leg. Priority phone
notification for critical mail (Gmail notifications + filter,
iOS Focus allowing Gmail / Time Sensitive) is owner device
configuration, not code; routine mail must not be given the same
treatment.

### Acknowledgment deadlines (owner decision 2026-12-25)

- **CRITICAL** (refresh-reuse, data-integrity): acknowledge
  **same day**; escalate immediately on discovery — do not wait
  for the deadline to start investigating.
- **ROUTINE** (retention): acknowledge by the **next business
  day**.
- Acknowledgment is recorded in the private incident log
  (access-restricted, in the security evidence directory; no
  credentials or unnecessary personal data) and, where the alert
  email is answered, in-thread. The window-as-ack behaviour above
  still applies: an unacknowledged condition re-alerts on the
  next run while inside its lookback and health stays 500, so a
  missed deadline surfaces rather than expiring silently.
