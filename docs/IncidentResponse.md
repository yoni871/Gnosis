# Gnosis incident-response runbook

One page. Read it before you need it. Source: roadmap §9
(`GnosisEnterpriseSecurityRoadmap.md`, held outside this repo) and the
2026-11-09 user security audit (verdict FAIL — do not open public
registration yet; see [LaunchReadiness](LaunchReadiness.md)).

**Scope:** user accounts and user data on Gnosis (preview and production).
**Who responds:** the operator (Yonatan) plus whoever owns the affected
area. No live database change, credential rotation, deploy, or merge
happens without Yonatan's explicit approval — except the containment
steps in §2, which are the reason this runbook exists. If a containment
step needs a redeploy, say so first: a preview redeploy restarts any
running 24-hour soak from zero (see [Deployments](Deployments.md)).

**First principles**

- Do not guess. Use the logs: the `security_events` audit log
  (live, with Step 5 retention) plus Vercel/Neon logs and the Neon database logs.
- Never claim more than the logs prove — to users or to each other.
- Preserve evidence before you fix anything: copy the relevant log lines
  and note exact times (America/Chicago).

## 1. Detect

An incident starts when any of these fires, or when a report arrives
through the private reporting channel in `SECURITY.md`:

- Refresh-token reuse detection (a rotated refresh token presented again —
  the session service revokes the whole session on replay).
- ≥ 10 failed logins per minute (login rate-limit buckets tripping
  repeatedly; see [RateLimiting](RateLimiting.md)).
- New-device login on an account that did not expect one.
- Account deletion (self-serve or operator) outside a known request.
- Usage spike: Neon/Vercel usage far above the app's normal level, or
  licensed-translation quota burning faster than the budget allows.

Record immediately: the time, the signal, and what is known so far.
Open an incident entry in the private, access-restricted case register
held outside this repository (owner decision 2026-12-18) and keep the
timeline there; never put incident notes or private content in the repo.

## 2. Contain (first hour)

Do these in order; stop the bleeding before diagnosing the cause.

1. **Revoke the affected sessions.** Two distinct mechanisms — do not
   confuse them:

   - **User-initiated logout-all** (`POST /api/auth/logout-all`; see
     [Sessions](Sessions.md)): the account holder, authenticated as
     themselves, revokes every refresh session for their own account.
     Use this when the user can still authenticate and cooperate.
   - **Operator containment**
     (`POST /api/internal/operator/revoke-user-sessions`): an authorized
     operator revokes every live session of a target account when the
     holder cannot authenticate (compromised, locked out, unavailable).
     It needs none of the target's credentials. Authorization is
     layered and fail-closed: a valid operator session with enrolled,
     session-verified MFA, the operator account's email on the
     `ADMIN_EMAILS` allowlist (empty/unset allowlist refuses everyone),
     and an exact confirmation string in an exact-shape body naming the
     target by integer user id. Self-targeting is refused; the call is
     idempotent (a repeat reports zero revoked) and rate-limited. The
     only write is revoking the target's live sessions — no account
     deletion, password reset, MFA change, or data read.

   Either way, revocation is immediate for refresh (rotation/access
   recheck the revoked session row); do not rely on access-token expiry
   as the containment mechanism.

   **Operator containment procedure:** confirm the target user id and
   the authorization basis first; execute once from the operator's own
   MFA-verified session; verify from the response (status and revoked
   count) and, where safe, that the target's refresh is rejected;
   preserve evidence — the `operator.sessions_revoked` audit event
   (`user_id` target, `actor_user_id` operator, `event_count` revoked
   sessions, once the attribution migration is applied in that
   environment), the route's safe log line, exact times, and the
   incident-register entry. Never record or transmit operator
   or target credentials, tokens, or secret values in the incident
   record, logs, or messages. Live Preview verification of this path
   (2026-12-22, QA PASS) is recorded in
   [Phase7PreviewEvidence](Phase7PreviewEvidence.md).
2. **Rotating `JWT_SECRET` alone does not revoke sessions.** Sessions
   live in the database, not in the token. If you rotate the secret,
   pair it with a session-revocation step (logout-all for the affected
   users, or all users if the scope is unclear) — otherwise old
   sessions keep working.
3. **Disable the affected account** if takeover is suspected. There is
   no self-serve disable yet: do it by operator action on the database
   (approved step), and record exactly what was changed.
4. **Leaked secret → revoke it and rotate it.** Revoke first where the
   provider allows it (e.g. Resend key), then rotate the Vercel
   environment variable and redeploy.
5. **Leaked database credential → rotate that project's role password,
   re-point the Vercel env vars, redeploy.** Preview and production are
   separate projects with separate credentials — rotate only the
   affected project's role, and never reuse a password across projects.

## 3. Assess

Answer from the logs, not from intuition:

- What data was accessed? Check the `security_events` audit log and the
  Neon logs for the affected users and time window.
- Which users are affected? List them by user id — never by guessing
  from a pattern.
- Is the cause code, configuration, or credentials? A code bug is fixed
  by a PR; a wrong `TRUST_PROXY` or env var is a dashboard fix; a
  leaked credential is a rotation. If the logs do not settle it, say so
  and keep the incident open — do not pick a cause to close the ticket.

## 4. Eradicate and recover

- Fix the cause: code fix via PR (reviewed, CI green), config fix via
  the dashboard, credential rotation as in §2.
- Verify with the backend test suite (`npm test` in `backend/`) and,
  for auth/session changes, the live preview checks before any
  production promotion.
- Restore from the encrypted backup **only if data was corrupted or
  lost**. Check the actual Neon restore window and point-in-time
  recovery capability for each project in the console; the older
  six-hour restore-window claim is unverified — do not rely on it.
  Outside the verified window, the data is gone, which is why the off-site
  backup routine (T1.15) exists. After any restore, verify row counts
  and hashes against the pre-incident state before serving traffic.

## 5. Notify

Tell affected users what happened, what data was involved, and what
they should do (change password, review sessions). Be specific and
honest: name the data the logs show was accessed, and say plainly what
is still unknown. Never claim more than the logs prove, and never say
"no data was accessed" unless the logs establish it.

### Privacy-breach decision record (prelaunch update)

Record the discovery time, determination time, affected data categories,
known or likely jurisdictions, number of Texas residents, and evidence for
each conclusion in the private incident note. Escalate promptly to the
operator and affected providers. Preserve provider notices and logs without
copying private study content into a public issue or this repository.

For a qualifying incident, check the current law before issuing notices.
[Texas Business & Commerce Code § 521.053](https://tcss.legis.texas.gov/Docs/BC/htm/BC.521.htm)
generally requires affected-individual notice without unreasonable delay and
no later than 60 days after determination, subject to statutory exceptions;
when at least 250 Texas residents are involved, it generally requires notice
to the Attorney General as soon as practicable and no later than 30 days.
These clocks are conditional on the statute's actual breach and data triggers.
Religious-belief data is sensitive in some laws but does not automatically
meet § 521.053's different definition of sensitive personal information.
Check other applicable jurisdictions and provider contracts separately.

The operator owns the clock and the decision log. The response checklist is:
contain; establish facts and resident counts; assess statutory triggers and
exceptions; document counsel or research input where used; approve accurate
notices; send through verified private channels; retain proof and follow-up.
No draft notice is sent merely because this runbook exists.

## 6. Learn

Write the incident note within a week: timeline, root cause, what
detected it, what failed, and action items with owners. Then update
this runbook, the roadmap, and the test suite so the same failure is
caught next time. If the incident exposed a launch-gate item, update
[LaunchReadiness](LaunchReadiness.md) too — a failed gate is the gate
working, not a failure of the project.

## 7. Exercise

Run this runbook as a tabletop exercise twice a year. The first
exercise happens within a month of public launch. Each exercise ends
with a short note: what was practised, what was slow or unclear, and
what changed as a result.
