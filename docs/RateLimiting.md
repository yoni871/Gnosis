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
  `0`/`false` (disabled), a hop count of 1–5, or a comma-separated
  list of IPs, CIDRs, or subnet names (`loopback`, `linklocal`,
  `uniquelocal`). `true` is **rejected** at boot (issue #115): it
  trusts every proxy hop, so any client-supplied `X-Forwarded-For`
  entry becomes the client IP and defeats the per-IP buckets. A hop
  count above 5 is rejected for the same reason. Anything else fails
  fast. The frontend proxy does proxy the backend (browser → frontend
  Vercel project → backend Vercel project), and the backend edge
  overwrites the forwarding headers with the connecting address, so
  the deployed backend value is `1`: direct requests key on the real
  client, proxied requests key on the frontend egress unless the
  signed client-IP assertion below verifies.
- `CLIENT_IP_ASSERTION_SECRET` (Package B): shared HMAC secret for
  the signed client-IP assertion, set to the same strong value
  (canonical hex/base64url, at least 32 bytes, distinct from every
  other secret) on **both** Vercel projects — frontend (proxy mints)
  and backend (limiter verifies). Unset or weak does not fail boot:
  the backend logs a boot warning and per-IP identity on proxied
  traffic degrades to `req.ip`. Provisioning it is an owner step;
  public registration must not open until it is set on both projects
  and the live proxied-path probe passes.

## Signed client-IP assertion (Package B)

Per-IP identity on the proxied auth path cannot come from forwarding
headers: the backend edge overwrites `x-forwarded-for` / `x-real-ip` /
`x-vercel-forwarded-for` with the frontend function's egress address,
so every proxied user would share one bucket (or dilute across
rotating egress). Instead, mirroring the signed geo assertion, the
frontend proxy signs the platform-asserted browser address it sees
at the frontend edge and forwards `x-gnosis-client-ip`,
`x-gnosis-client-timestamp`, and `x-gnosis-client-signature` (hex
HMAC-SHA256 over `v1.<canonical-ip>.<unix-seconds>`). The proxy
strips client-supplied copies of the assertion headers and the raw
platform IP headers on every prefix, and mints only on the auth
prefix. The backend verifies fail-closed with a 300-second freshness
window and keys the limiter on the asserted IP **only** when valid;
forged, expired, replayed, cross-IP, or unverifiable assertions fall
back to `req.ip`, never to the asserted value. No unsigned header is
ever trusted, and direct-to-backend callers cannot forge an assertion
without the secret. Addresses are canonicalized before keying
(IPv4-mapped IPv6 folds to IPv4; IPv6 keys on its /64 prefix so
privacy-extension rotation inside one /64 cannot dilute a bucket).
Non-auth prefixes mint nothing, so proxied search keeps `req.ip`
identity — a documented residual; direct search binds per client.

Direct backend requests (owner decision, 2026-12-25): direct
requests to the backend project are permitted. They are not required
to pass through the frontend proxy, provided the backend itself
enforces authentication, authorization, and rate limiting keyed on
the real client IP (`TRUST_PROXY=1`; see above). Direct callers carry
no valid assertion, so they key on `req.ip` and cannot choose their
bucket.

`register_ip` stays **5/hour** per network (owner decision,
2026-12-25, Package B shared-NAT review): IPv4 shared NAT (campus,
dorm, CGNAT) shares one bucket per public address, and IPv6 shares
one bucket per /64. A shared network can exhaust it legitimately;
that is accepted as the initial launch limit, because raising it
weakens the only pre-account registration bound. Legitimate-user
false positives must be monitored (see the monitoring requirement
below). Any later change to the limit (raise or combo-key) needs
owner approval — not silently here.

Gate discipline: this implementation satisfies condition 1 of the
Package B deferral (2026-12-22, pre-registration gate) and the
regression-test half of condition 2. Registration must not open
until the remaining conditions are recorded as satisfied — secret
provisioned on both projects, live proxied-path probe showing
per-client buckets bind without global lockout (QA-verified at the
exact head), and a registration-opening
approval that explicitly references the deferral — or the owner
explicitly accepts the Medium residual in their place. Silence is
not acceptance.

Registration-block monitoring (owner requirement, 2026-12-25):
public registration must also not open until privacy-safe
monitoring of `register_ip` blocks (429 responses) is in place, so
legitimate-user false positives on shared networks can be detected.
Privacy-safe means the signal records that a block happened (policy
and time) and never a raw IP address, /64 prefix, email address, or
any other value that identifies the person or network. Not yet
implemented: the limiter does not currently log or record a 429.
The mechanism is a separate change that needs its own approval.

## Issue #9 integration

Issue #9 added its resend and verify policies through the same factory
(see the table above and the counting rules under "Issue #9 resend and
verify counting"). A rate limit never invalidates a verification token,
and verification uses cryptographically random, high-entropy,
single-use tokens, not short guessable codes. See `docs/Verification.md`
for the full verification design.
