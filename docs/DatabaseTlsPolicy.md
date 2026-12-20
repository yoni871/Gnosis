# Database TLS policy

Every code path that connects to PostgreSQL with a configured URL
goes through one shared policy: `backend/src/db/tlsOptions.js`.
Remote hosts always use verified TLS (certificate chain **and**
hostname, `rejectUnauthorized: true`). Loopback hosts
(`127.0.0.1`, `::1`, `localhost`) stay plain for local development
and disposable test databases. The `DB_*` fallback (no URL) follows
the same rule: a remote `DB_HOST` gets verified TLS, never a
plaintext pool.

## Why URLs are parsed and rebuilt

`pg` parses the connection string after explicit client options, so
anything in the string wins over code. Demonstrated on pg 8.23.1 /
pg-connection-string 2.14.1:

- Any non-empty `sslmode` discards an explicit
  `ssl: { rejectUnauthorized: true }`.
- Duplicate parameters diverge: `URLSearchParams.get()` returns the
  first value, `pg` acts on the last —
  `?sslmode=verify-full&sslmode=no-verify` connected unverified.
- Override parameters (`host`, `hostaddr`, `port`, `user`,
  `password`, `options`, `ssl`, `sslnegotiation`, `sslrootcert`,
  `sslcert`, `sslkey`, `replication`, …) redirect the connection or
  replace the trust anchor after validation, including redirecting
  a loopback-only helper to a remote host via `?host=`.

The policy therefore validates the raw parameter list itself and
callers connect with explicit fields from
`secureConnectionConfig(url)`. The original connection string never
reaches `pg`.

## Parameter rules

Allowed query parameters (each at most once; duplicates are
refused):

| Parameter | Rule |
|---|---|
| `sslmode` | See below. |
| `uselibpqcompat` | `true` or `false` only. |
| `channel_binding` | `prefer` or `require` only (node-postgres ignores it; validated, then dropped). |
| `connect_timeout` | Digits only; mapped to `connectionTimeoutMillis`. |
| `application_name` | Preserved; max 128 chars, no control characters. |

Everything else is refused, including unknown parameters, so a
future `pg` parameter cannot silently become a bypass. Errors name
the parameter or mode only, never the URL.

## sslmode rules (remote hosts)

| Value | Behavior |
|---|---|
| absent, `verify-full` | Verified TLS. |
| `require`, `verify-ca` | Accepted **only by normalization**: the parameter is stripped and verified TLS (chain + hostname) is forced by code. |
| `disable`, `no-verify`, `allow`, `prefer` | Refused. |
| `uselibpqcompat=true` + `prefer`/`require`/`verify-ca` | Refused (libpq semantics do not fully verify). |
| Unknown or case-variant (`NO-VERIFY`, `Disable`, …) | Refused. |

### Bare `sslmode=require`: owner direction, path (a)

Owner direction (2026-12-20): bare `sslmode=prefer`/`require` are
unacceptable unless certificate verification is explicitly
guaranteed; current-`pg` alias behavior is not a basis (pg v9
weakening is disqualifying). This implementation takes path (a)
for `require` and refusal for `prefer`:

- `prefer` is refused outright (plaintext-fallback semantics).
- `require` (and `verify-ca`) are accepted only in normalized
  form: the parameter is stripped before `pg` sees it and
  `rejectUnauthorized: true` is forced in explicit client fields.
  Empirical proof on pg 8.23.1 / pg-connection-string 2.14.1: any
  non-empty `sslmode` in the string discards an explicit
  `ssl: { rejectUnauthorized: true }`, so the guarantee comes from
  never passing the string to `pg` at all — the constructed client
  configuration contains only the forced verified-TLS option.
  Regression tests assert the explicit config for every mode.
- Neon-style deployed URLs carrying `sslmode=require` therefore
  keep booting, upgraded to verify-full semantics; boot is not
  silently broken.

Path (b) remains available if the owner later wants bare modes
refused outright: first normalize deployed env URLs to
`sslmode=verify-full` (Preview, verify boot/endpoints, then
Production at promotion; `channel_binding=require` may stay),
then move `require`/`verify-ca` to the refused set in
`tlsOptions.js`. `sslmode=verify-full` is the recommended form
for all new configuration. Migration production targets already
require exactly `sslmode=verify-full`; encrypted backups likewise.

## Verifier semantics (`pg_stat_ssl`)

`scripts/db/verify-database-security.js` treats `pg_stat_ssl` as
bounded evidence (INFO) for remote hosts, never as proof of TLS
and never as proof of plaintext. Behind a TLS-terminating proxy
(Neon), it describes the proxy-to-backend leg: `false` is
inconclusive about client-to-proxy transport, and `true` does not
prove certificate identity validation. The configuration
assessment (this policy) governs; duplicate/override parameters
are FAIL findings and no connection is attempted.
