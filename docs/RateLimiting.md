# Authentication rate limiting (issue #4)

## What it does

Login and registration attempts are counted in PostgreSQL, so every
backend instance shares the same buckets. Counting never lives in
process memory, and no new vendor or service is required.

| Endpoint | Policy | Limit | Window | Key |
| --- | --- | --- | --- | --- |
| `POST /api/auth/login` | per (IP + submitted email) | 5 failures | 15 minutes | HMAC of IP + submitted email |
| `POST /api/auth/login` | per IP across accounts | 30 failures | 15 minutes | HMAC of IP |
| `POST /api/auth/register` | per IP | 5 valid attempts | 60 minutes | HMAC of IP |
| `POST /api/auth/resend-verification` | per (IP + submitted email) | 5 requests | 60 minutes | HMAC of IP + submitted email |
| `POST /api/auth/resend-verification` | per IP across accounts | 20 requests | 60 minutes | HMAC of IP |
| `POST /api/auth/verify-email` | per IP | 30 attempts | 15 minutes | HMAC of IP |

There is deliberately no email-only pre-auth limit: one would let anyone
lock out any account by email alone. The per-IP policy caps what a
distributed attacker gets per address instead.

Counting rules:

- Unknown-email and wrong-password failures count.
- Validation failures (400) never create a reservation and never count.
- Internal failures (database, bcrypt, JWT) release their reservation
  and never count.
- Login successes release their reservation: they neither count nor
  reset prior failures. Only window expiry clears a bucket.
- Registration successes and duplicate-email (409) responses both
  count; registration 400s and 500s do not.
- A blocked attempt rolls back its own reservation, so a 429 never
  extends its own window.

### Issue #9 resend and verify counting

Resend and verify limits were added through the same factory (issue #9);
the engine itself did not change. Two rules are specific to resend:

- The limiter runs before any account lookup, so every structurally
  valid resend request counts — unknown, verified, and unverified
  addresses alike. Nothing about the account's state can bypass
  counting, and the public response is the same generic message in
  every state, so counting reveals nothing about whether an account
  exists or is already verified.
- A rate limit never invalidates a verification token. A 429 on
  resend or verify leaves every outstanding token exactly as it was;
  only a successful resend supersedes the previous token, and only a
  successful verify consumes one.

Responses: a blocked request gets exactly
`{ "error": "Too many attempts. Please try again later.", "code": "RATE_LIMITED" }`
with a `Retry-After` header in whole seconds (the maximum over the
blocking policies). The body is identical regardless of policy or
account.

### Authenticated private-data aggregates

The authenticated private-data routes share three aggregate per-user
buckets (one reservation per request, every request counts, including
malformed ones that reach the limiter):

| Routes | Policy | Limit | Window | Key |
| --- | --- | --- | --- | --- |
| Notes/bookmarks/highlights and reading-state GETs, `GET /api/auth/profile`, `GET /api/auth/mfa/status` | per user, aggregate across all of them | 300 requests | 1 minute | HMAC of user id |
| `PUT /api/reading-state` | per user | 120 requests | 1 minute | HMAC of user id |
| Notes/bookmarks/highlights create/update/delete, `POST /api/auth/logout-all` | per user, aggregate across all of them | 60 requests | 1 minute | HMAC of user id |

Authentication runs first, then the limiter, then the controller, so
unauthenticated requests keep answering 401/403 and never touch the
limiter store. There is deliberately no per-IP bucket for these
routes: the account is known, so the per-user key is the precise
bound, IP rotation cannot evade it, and shared-NAT users never spend
each other's quota. Rotating across endpoints in the same class
spends the same bucket. The reading-state PUT has its own bucket so
position saves neither spend nor are starved by the mutation budget.
Profile reads joining the read aggregate reverses the earlier
intentionally-unthrottled exception. Notes consent routes keep their
own per-user bucket (30/15 minutes) and are not double-counted. A
store failure fails closed with a generic 500, never a bypass, and a
blocked request gets the same generic 429 body and `Retry-After`
header as every other policy.

## Keys and storage

Buckets are keyed by HMAC-SHA256, never by a raw IP or email address
and never by a plain hash (which is dictionary reversible). Inputs use
an unambiguous length-prefixed encoding, not delimiter joins. The
secret is a dedicated `RATE_LIMIT_KEY_SECRET`, injected through the
environment like `JWT_SECRET`. The server refuses to start without it,
and the limiter fails closed (generic 500) if it is missing at request
time. Rotating the secret orphans all buckets; limits loosen for at
most one window while old rows drain through the sweep.

Reservations use a short transaction with a per-key advisory lock:
lock, insert a provisional row, count, commit or roll back. The lock is
never held across bcrypt, database, or network work, and the
provisional row counts while the attempt is in flight, so a burst is
strict: exactly N of M concurrent attempts pass. After the attempt, a
counted failure keeps its row; a success or internal error deletes it.
A crash leaves at most in-flight phantom rows, which expire with the
window.

## Cleanup

Expired rows are swept by the portable in-response approach: before the
response is returned, a bounded sweep (at most 1000 rows, older than
the longest window) may run, gated by a per-instance throttle (once per
minute), a non-blocking advisory try-lock (exactly one instance
sweeps), and a shared `rate_limit_sweep_state` row enforcing the
global interval. Sweep failure rolls back only the sweep, never active
counters, and never affects the response. The winning request once per
interval takes a small latency hit; this is measured by the sweep tests
and accepted as the portable default until the backend host offers an
approved background mechanism (a waitUntil-style API or a scheduled
job), at which point the trigger — not the sweep itself — changes.

Honest limitation: database storage can still grow during an extreme
distributed attack, because counting inherently stores one row per
distinct attacker key per window. Edge-level protection or Redis may
eventually be necessary.

## Database objects

Added by migration `20261103010729_add-auth-rate-limiting.sql`:

- `rate_limit_attempts` (`id` UUID primary key, `key_hash` BYTEA,
  `policy` TEXT, `attempted_at` TIMESTAMPTZ): one row per counted
  attempt, with indexes on `(key_hash, policy, attempted_at)` for
  counting and on `(attempted_at)` for the sweep.
- `rate_limit_sweep_state` (single row, `id = 1`): the last sweep time
  shared by all instances.

No role name is hardcoded in the migration. Privileges are granted by
a separate operator step with the role name injected from the secure
release environment:

```sql
GRANT SELECT, INSERT, DELETE ON rate_limit_attempts TO <app_role>;
GRANT SELECT, UPDATE ON rate_limit_sweep_state TO <app_role>;
```

The application role must have no other privileges on these tables:
no UPDATE on attempts, no INSERT or DELETE on the sweep state, and no
sequence grants (both primary keys are UUIDs). The disposable test
role gets exactly these grants; see
`backend/scripts/testing/application-database.js`.

## Configuration

- `RATE_LIMIT_KEY_SECRET` (required): a long random secret, distinct
  from `JWT_SECRET`. Missing at startup or at request time fails
  closed with a generic 500.
- `TRUST_PROXY` (optional, disabled by default): the Express trust
  proxy setting, validated at startup. Accepted values: unset/empty,
  `0`/`false` (disabled), `true`, a hop count, or a comma-separated
  list of IPs, CIDRs, or subnet names (`loopback`, `linklocal`,
  `uniquelocal`). Anything else fails fast. No production value is
  guessed: the operator sets the value that matches the real proxy
  chain when the backend host is chosen, and verifies it with
  spoofed-header tests against staging on that host. Until then the
  default (disabled, `req.ip` from the socket) is correct, because
  nothing proxies the backend today.

## Issue #9 integration

Issue #9 added its resend and verify policies through the same factory
(see the table above and the counting rules under "Issue #9 resend and
verify counting"). A rate limit never invalidates a verification token,
and verification uses cryptographically random, high-entropy,
single-use tokens, not short guessable codes. See `docs/Verification.md`
for the full verification design.
