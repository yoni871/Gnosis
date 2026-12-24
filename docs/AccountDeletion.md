# Account deletion and expired-auth purge

## Self-serve account deletion

`DELETE /api/auth/account` (authenticated, current password in the
body as confirmation) deletes the account irreversibly:

1. The password is checked with the password-hash verifier **before** any lock or
   transaction, then rechecked against the locked user row inside the
   transaction, so a concurrent password change cannot delete an
   account on a stale credential.
2. Every session for the account is revoked, then the user row is
   deleted in the same transaction. The user-owned rows — notes,
   bookmarks, highlights, reading state, MFA enrollment and recovery
   codes, MFA challenges, passkeys and WebAuthn challenges, known login
   devices, email-verification tokens, password-reset tokens, sessions,
   and refresh tokens (via their session) — are removed by the schema's
   `ON DELETE CASCADE` rules, not by explicit child `DELETE`s.
3. The refresh cookie is cleared and the response is
   `{ deleted: true }`. The deleted access token stops working
   immediately because its session row is gone.

A wrong password returns the same `401 INVALID_CREDENTIALS` body as
login and deletes nothing. A database failure rolls the transaction
back and returns the generic `500 INTERNAL_ERROR` body.

### Operator grant (deploy step)

The runtime role deliberately holds no `DELETE` grant on the child
tables. Deletion requires the operator to verify this grant on each
App database before enabling the endpoint:

```sql
GRANT DELETE ON users TO gnosis_app;
```

Local development gets the same grant from
`backend/scripts/local/prepare.js` (`GRANT DELETE ON users TO
gnosis_reader`). Without the grant, deletion fails closed with a
500 and nothing is removed. There is no migration for grants in
this repo: migrations contain no `GRANT` statements, and the
operator applies runtime grants at deploy time (see
docs/PasswordReset.md).

### Security events

After commit, the endpoint writes an `account_deletion.completed` event
through the allowlisted `audit()` helper with `user_id = NULL`. During
the deletion transaction, the `users_anonymize_security_events` trigger
sets `user_id = NULL` where that account was the subject and
`actor_user_id = NULL` where it was the actor. Event kinds,
timestamps, and aggregate counts remain until the scheduled retention
purge; the runtime role cannot update or delete those rows. The
schedule has been
verified in Preview, but Production activation and verification remain
separate. See `docs/SecurityEvents.md`.

## Expired-auth purge

`backend/scripts/purge-expired.js` deletes auth rows that are
already dead. Run it as the **owner**, never as the application
role (the runtime role has no `DELETE` grant on these tables):

```sh
DATABASE_URL=<owner connection string> node backend/scripts/purge-expired.js
```

Run it on a regular operator cadence (weekly is enough at current
scale). No cron, hook, or scheduled job is set up by this repo.
Only per-table counts are logged, never user data.

What it deletes:

| Table | Rows deleted |
| --- | --- |
| `email_verification_tokens` | Expired only. Consumed-but-unexpired rows are kept: the verify endpoint answers an already-verified link with success while the row is inside its TTL. |
| `password_reset_tokens` | Expired or consumed (used/superseded). A replayed reset link gets the same generic 400 whether its row exists or not. |
| `auth_refresh_tokens` | Tokens whose session is revoked or expired. Used-but-live tokens are kept: rotation detects a replayed token by finding its `used_at` row and revoking the whole session family. |
| `auth_sessions` | Revoked or expired. |

The script is idempotent and safe to run while the app is live:
every `DELETE` only matches already-dead rows, takes row locks
only, and a re-run finds nothing left to delete.

## Retention

- Sessions live 7 days from creation; refresh tokens are
  single-use and rotate on each refresh.
- Email-verification tokens live 24 hours; password-reset tokens
  live 1 hour. Both are single-use.
- Rate-limit attempt rows are swept by the application itself
  (see docs/RateLimiting.md); licensed-translation cache rows
  expire after 30 days (see docs/LicensedTranslations.md).
- Deleted data may remain in provider backups or operational logs.
  Their actual retention and deletion timing cannot be verified from
  this repository; see `docs/EncryptedBackupsAndRecovery.md`.

### Phase 9 Production verification and recovery risk

The application deletion and retention tests from Phases 3–8 are reusable;
they do not prove the deployed Production database grants, triggers, or
schedules. Before closing Phase 9 item #12, obtain independent QA review
of sanitized Production evidence for:

1. The deployed frontend/backend revisions and published Terms and Privacy
   versions. Confirm the Privacy Policy still accurately describes active
   deletion, security-event anonymization, pseudonymous legal evidence,
   and the limits of provider backup/log deletion. Obtain the actual Neon
   recovery-window and retention facts for each Production project and
   branch from the operator; do not substitute an older six-hour claim or
   the proposed independent-backup retention schedule.
2. The App runtime role's `DELETE ON users` grant, user-data cascade
   relationships, `users_anonymize_security_events` trigger, and legal
   evidence deletion-stamp trigger. Verify the role cannot directly alter
   security or legal evidence. These checks follow the separately approved
   Production migration and environment verification.
3. One separately authorized synthetic-account deletion in Production:
   correct password succeeds; a wrong password changes nothing; owned
   active rows and sessions disappear; another synthetic account remains;
   earlier security events and the completion event have no user ID; and
   pseudonymous legal evidence remains with its deletion timestamp. Record
   counts and booleans only, never private content or credentials.
4. Successful Production security-event and legal-evidence retention
   schedule runs, ledger rows, health checks, and external failure alerts.
   Preview activation is not Production evidence. Do not repeat the full
   local integration suites without a specific code or schema change.

Owner decision for Phase 9: recovery uses Neon point-in-time recovery;
independent off-site backups remain dormant and item #10 is deferred, not
passed. The external deletion ledger and post-restore re-deletion system
are deferred until independent backups are implemented. A Neon restore
to a point before an account deletion can reintroduce that account's data.
Therefore a recovered branch must not serve users until the owner approves
its privacy impact and a case-specific reconciliation plan. Registration
remains closed during recovery. This deferral is a residual recovery risk,
not evidence that restored deletions are automatically replayed.

### Legal evidence after deletion

Account deletion removes the account-linked Terms acceptance and sensitive
data consent state rows, but minimal pseudonymous acceptance and consent
evidence remains for 4 years after deletion. Notice evidence remains for
4 years from the notice. The daily legal-evidence sweep then deletes
unheld expired records; a narrowly scoped legal hold may retain a specific
record longer. These evidence tables contain no name, email, IP address,
or study content. See
`docs/LegalPolicyVersionsAndNotices.md`.
