# Phase 7 Preview evidence (2026-12-22)

Dated consolidation of existing Preview verification evidence. This page
records tests already run; it does not authorize or describe any new
test, and no destructive test was repeated to produce it. Preview only:
Production was not touched and public registration remained disabled.

## Commit and deployment references

| Reference | Meaning |
|---|---|
| `82fbb57` | main / Preview deployment observed 2026-12-22 afternoon ("Publish Daniel Biblical History to Preview", #596) |
| `cbc9491` | #588 merged — invite-gated registration allowlist |
| `4f53eee` | #597 merged — account-security notification emails |

## Operator session containment — live test, QA PASS

2026-12-22, Preview. Operator accounts user ids 62 and 63
(`ADMIN_EMAILS` set Preview-only); synthetic target user id 52.

- Authorized operator containment call: HTTP 200, target 52,
  `revokedSessions: 2`.
- Repeat call (idempotency): `revokedSessions: 0`.
- Self-target attempt: HTTP 400 (refused).
- Non-operator synthetic attempt: HTTP 403.
- Target refresh after containment: HTTP 401 `SESSION_INVALID`;
  target access rejected (HTTP 403 `TOKEN_INVALID`).
- Independent QA verdict: **PASS**.

Procedure and scripts: `~/workspace/gnosis-phase7-operator-test/PROCEDURE.md`
(operator workspace, outside this repo). See
[IncidentResponse](IncidentResponse.md) §2 for when to use operator
containment instead of user-initiated logout-all.

## Refresh-token replay detection — synthetic test

2026-12-22, Preview, synthetic account user id 52 only. Evidence file:
`~/workspace/gnosis-phase7-monitoring/replay-evidence.json`
(statuses only, no tokens); plan:
`~/workspace/gnosis-phase7-monitoring/REPLAY-TEST-PLAN-20261222.md`;
activation plan:
`~/workspace/gnosis-phase7-monitoring/ACTIVATION-PLAN-PREVIEW-20261222.md`.

| Step | Result | Time (UTC) |
|---|---|---|
| Login | 200 | 20:16:39.651 |
| Profile id check | 200, id 52 | 20:16:40.038 |
| Rotate refresh token A→B | 200 | 20:16:40.423 |
| Replay consumed token A | 401 `SESSION_INVALID` (reuse detected, session family revoked) | 20:16:40.656 |
| Refresh with token B after replay | 401 `SESSION_INVALID` (family dead) | 20:16:40.869 |
| Access after replay | 403 `TOKEN_INVALID` (rejected) | 20:16:41.042 |

- Audit event `refresh_token.reused` recorded for user 52
  (2026-12-22 20:16:41 UTC).
- Monitoring ledger (`refresh_reuse_runs`) recorded the run outcome
  `reuse`, reuse count 1 / affected users 1.
- Authenticated monitoring health endpoint returned HTTP 500
  (expected: latest run outcome `reuse` inside the lookback window).
- External checker (30-minute poll) escalated at 2:20 PM CST
  2026-12-22.
- Alert email receipt at `gnosis.security.primary@gmail.com`
  owner-confirmed 2026-12-22.
- The ~36-hour red health window after a reuse outcome is expected
  behaviour; evidence rows are retained, not deleted to clear it.

## Scope limits of this evidence

- Preview only. Nothing here verifies Production, which remains on its
  prior code until a separately approved promotion.
- Registration remained disabled throughout; operator provisioning used
  the invite gate (#588) with explicitly allowlisted operator accounts.
- No credentials, tokens, or secret values appear in this record or in
  the evidence files it points to.
