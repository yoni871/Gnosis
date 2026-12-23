# Account-security notifications (roadmap PR3)

User notification emails for security events that change what can sign
in to an account. Built on the audit log (`security_events`, T1.16 —
see `docs/SecurityEvents.md`) and on the new-device detection from
PR #82 (`backend/src/services/loginDevices.js` — see
`docs/SecurityAlerts.md`). This PR sends the emails; it does not
block or challenge any login and does not change any auth response.

## Which event triggers which email

| Audit kind | Email | When it is sent |
| --- | --- | --- |
| `login.new_device` | "New sign-in to your Gnosis account" | **Live in this PR.** First login from a device key not previously seen for that user. |
| `password.changed` | "Your Gnosis password was changed" | **Live.** Authenticated password change completes (`routes/authRoutes.js`, after the `password.changed` audit). |
| `password_reset.completed` | "Your Gnosis password was reset" | **Live.** A password reset succeeds (`routes/authRoutes.js` reset-password, after the reset transaction commits and the `password_reset.completed` audit; dispatched after the response). Invalid/expired/used tokens send nothing. |
| `mfa.enrolled` | "Two-factor authentication was turned on for your Gnosis account" | **Live.** TOTP enrolment confirms (`services/mfaService.js`, after commit + audit). |
| `mfa.removed` | "Two-factor authentication was turned off for your Gnosis account" | **Live.** MFA disable completes (`services/mfaService.js`, after commit + audit). |
| `recovery_code.used` | "A recovery code was used on your Gnosis account" | **Live.** A recovery code completes an MFA login (`services/mfaService.js`, after commit + audit). |
| `recovery_codes.regenerated` | "New recovery codes were created for your Gnosis account" | **Live.** Recovery codes are regenerated (`services/mfaService.js`, after commit + audit). |
| `passkey.registered` | "A passkey was added to your Gnosis account" | **Live.** A passkey registration verifies (`routes/passkeyRoutes.js`, after audit). |
| `passkey.removed` | "A passkey was removed from your Gnosis account" | **Live.** A passkey is removed (`routes/passkeyRoutes.js`, after the removal transaction commits + audit). Removal also revokes every other session, current kept — see `docs/Passkeys.md`. |

Kind strings are the audit contract (`backend/src/utils/auditLog.js`)
— this PR uses them as-is and renames nothing.

Deliberately **not** notified by email here:

- `mfa.verified` / `mfa.verification_failed` — verifying a code is
  routine, not a change to what can sign in; only enrolment and
  removal notify.
- `refresh_token.reused` — operator alert only (PR #82); a replay
  revokes the session family, and the user is not emailed from this
  module.

## What the emails say

Every template is plain language: what happened, when (UTC), and what
to do if it was not you. Each one ends with the same guidance: if it
was you, no action is needed; if it was not you, reset your password
right away via the forgot-password link.

- New device: "A new device signed in to your Gnosis account at
  \<time\>."
- Password change: "Your Gnosis password was changed at \<time\>."
- Password reset: "Your Gnosis password was reset at \<time\>. All
  signed-in sessions were signed out." The reset-link email is not a
  completion notice — it is sent when a reset is requested, whether
  or not one ever succeeds — so a completed reset notifies
  separately, with no token, code, or password in the message.
- MFA enrolled: "Two-factor authentication was turned on for your
  Gnosis account at \<time\>."
- MFA removed: "Two-factor authentication was turned off for your
  Gnosis account at \<time\>. Your account no longer asks for a second
  step when you sign in."

The only link in any template is the frontend forgot-password page
(`${FRONTEND_URL}/forgot-password`, the real page from issue #10),
built from `FRONTEND_URL` like the verification and reset links. No
other URL is invented.

## Content policy: no PII beyond the recipient

The only personal data in an email is the recipient address itself
(the `To` field, never repeated in the body). Templates never render
a token, a password, a raw IP, a user-agent, or a device fingerprint:
the new-device email says only that a new device signed in, never
which one. The recipient address is resolved from the `users` table
by id at send time; nothing about the device is stored in or read
from the email path (device keys stay HMACs in `known_login_devices`,
per PR #82).

## How it is built

- Policy layer: `backend/src/services/accountNotifications.js` —
  kind-to-template mapping (`NOTIFICATION_KINDS`), pure template
  rendering (`renderAccountSecurityEmail`), the sending helper
  (`sendAccountSecurityEmail`), and the best-effort entry point
  (`notifyAccountSecurityEvent(db, userId, kind)`, plus the
  `notifyNewDeviceLogin` wrapper). It is a new module rather than a
  method on the Resend client: `resendClient.js` stays the transport
  layer (one method per provider call), and this file owns the
  notification rules. The one transport addition is a generic
  `sendEmail({ to, subject, html, text })` method on the client,
  mirroring `sendPasswordResetEmail`'s contract (config validation,
  `RESEND_API_BASE_URL` honored only under `GNOSIS_TEST_ISOLATION=1`,
  5 s timeout, throws on non-2xx with `.status` attached).
- Wiring, new device: `services/loginDevices.js` calls
  `notifyNewDeviceLogin(db, userId)` after the `login.new_device`
  audit insert. `backend/src/routes/authRoutes.js` is **untouched** —
  it still calls `recordLoginDevice()` and nothing else. The sender
  is injectable (`recordLoginDevice(..., { notifyNewDevice })`) so
  unit tests never touch the provider.
- Sender: the existing Resend configuration (`RESEND_API_KEY`,
  `EMAIL_FROM`, `FRONTEND_URL`); no new environment variables.

## Failure discipline: best-effort, always

Sending failure must never break auth. `notifyAccountSecurityEvent`
never throws: a missing user row, a bad stored address, bad email
configuration, or a provider failure logs exactly one safe line —
`[account-notifications] send failed kind=<kind> code=<code>` — and
returns `{ sent: false }`. The login path guards the call a second
time, so even a misbehaving injected sender cannot flip the `isNew`
result: a notification failure is one `[login-devices] notify failed
kind=login.new_device code=<code>` line and the login keeps its
original 200 response. No log line ever carries an address, a
message, or a stack (authErrors.js discipline).

## Wiring points

Every notifiable kind is wired at the call site that audits it,
immediately after the audit call and after the transaction commits:
`await notifyAccountSecurityEvent(db, userId, kind)`. The helper
resolves the recipient from the database by user id, so call sites
need only `db` and `userId`. The call never throws, so it cannot
change any auth response. The one exception to the awaited shape is
password-reset completion: it is dispatched after the response
(`dispatchEmailAfterResponse`, the forgot-password pattern) so
provider latency or failure can neither materially delay nor fail
the reset. That point is reached only after a committed successful
reset; every invalid/expired/used-token path returns before it,
sends nothing, and keeps its exact generic response, so the notice
adds no enumeration or timing signal to the failure paths.

## Tests

- Unit: `backend/test/auth/accountNotifications.test.js` — the nine
  kinds and their subjects/wording, the content policy (no IP,
  user-agent, token, or password in any template; the forgot-password
  link is the only URL), unknown-kind / bad-time / bad-URL rejection,
  the Resend send with an injected fetch (including provider failure
  with status and bad config throwing before any fetch), and the
  best-effort notifier (unknown user, bad stored address, provider
  failure, database failure — each one safe log line, never a throw).
- Unit: `backend/test/auth/loginDevices.test.js` — the notifier is
  called exactly once per new device and never for a known device,
  and a throwing notifier never flips `isNew`.
- Unit: `backend/test/auth/passwordResetRoutes.test.js` — a
  successful reset sends exactly one completion email to the account
  owner (no token or password in it) with the unchanged
  `{ reset: true }` response; unknown/superseded/expired/used,
  replayed, and breached-password resets send none with their exact
  generic bodies; a provider failure and a slow provider (response
  held open 4 s) neither fail nor materially delay the reset.
- Application: `backend/test/application/accountNotifications.test.js`
  — against a disposable PostgreSQL 18.6 database and a loopback
  Resend stub (the issue #9 pattern): a synthetic new-device login
  delivers exactly one new-device email to the user, a known-device
  login delivers nothing further, a second new device delivers a
  second email, and a stub provider failure keeps the login at 200
  with nothing delivered. A successful password reset delivers
  exactly one completion email to the owner; replayed and unknown
  tokens deliver none; and a provider failure keeps the reset at
  200 with the new password working.

## What was NOT tested

- No live Resend send: delivery is verified only against the
  loopback stub. No live verification against preview or production
  (soak in progress; no live database was touched).
- Live delivery on Preview/Production is verified only against the
  loopback stub in application tests until a synthetic Preview send
  is separately approved.
