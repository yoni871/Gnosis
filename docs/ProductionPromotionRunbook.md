# Production Promotion Runbook (reviewed promotion safeguards)

Status: **prepared, not activated.** This runbook defines the safeguards for
a reviewed `main` → `production` promotion. It authorizes nothing by
itself: promotion, Production database/hosted-config changes, ruleset
activation, and opening public registration are each the owner's separate
explicit decision. Registration stays **disabled** through and after
promotion until that separate decision.

Owner decisions already in force (2026-12-21):

- **Item #4:** wait for all nine checks via promotion. No CodeQL-only patch
  to `production`; the Dependency advisory gate and the encrypted
  backup/restore rehearsal arrive with the promotion (they cannot run
  safely/green on production-era code — see Phase 6 Item #4 report).
- **Item #5:** ruleset revision (approvals = 0) is prepared and **held**,
  not activated. Until activation, the gates below are internal policy,
  verified by the EM/QA, not GitHub-enforced.
- **Registration disabled** (`PUBLIC_REGISTRATION_ENABLED` absent / gate
  closed). Promotion must not change that; opening registration is a
  later, separate approval.

## 1. Defined change scope (no "auto all main")

A promotion is never "whatever is on main today" by default. Before the
promotion PR is opened, a **scope manifest** is written into the PR body
and reviewed:

- [ ] Exact source head SHA on `main` and exact `production` head SHA.
- [ ] Commit/PR list in scope (`production..main`), grouped: security
      phases, content/books, dependency/Node changes, migrations.
- [ ] Explicit exclusions: open PRs/branches NOT riding this promotion,
      named. Anything merged to `main` after the manifest is written is
      out of scope until the manifest is re-reviewed at the new head.
- [ ] Migration delta enumerated (every migration in scope, in order,
      with hosted-apply owner and reversibility note).
- [ ] Env/config delta enumerated by **name and scope only** (never
      values): additions, removals, Production-only secrets that must be
      distinct from Preview (e.g. `MFA_ENCRYPTION_KEY`), legacy
      `DATABASE_URL` disposition.
- [ ] Divergence reconciliation: production-only commits named and their
      disposition (kept, superseded, conflict resolution) — never assume
      fast-forward.
- [ ] Deferral triggers firing at promotion named (Req1 backup-role/
      custody and Req5 recovery revisit triggers include promotion).

The manifest is attested by the preparer and reviewed by QA before the
owner approval gate. A head change invalidates the attestation.

## 2. Pre-promotion verification gates (all must pass at exact head)

- [ ] **CI/security:** all nine Item #4 checks green on the promotion PR
      head: Backend tests; Offline Bible importer tests; Encrypted
      three-project backup and restore rehearsal; Frontend tests and
      build; PostgreSQL 14; PostgreSQL 18; Browser CSP headers and proxy
      security; Dependency advisory gate; JavaScript security analysis.
      (The promotion PR head is main code, so it emits all nine today,
      even though `production` itself emits six until promotion lands.)
- [ ] **QA verdict:** independent QA PASS naming the exact promotion PR
      head SHA. Merged-code/CI-green alone is not a PASS.
- [ ] **Preview equivalence:** main Preview on the exact head verified
      (deployment Ready at that commit; registration status
      `{"enabled":false}`; stored + licensed reads; auth/session smoke).
      Disposable deployments never use the `main` ref (alias-seizure
      hazard, 2026-12-19); verify alias owner + registration status after
      any disposable deployment create/delete.
- [ ] **Launch acceptance residuals** explicitly dispositioned: controlled
      simulation was QA PARTIAL — alias-incident window DB check,
      real email-token click proof, browser UI/passkey acceptance are
      either closed or owner-accepted as residuals in the manifest.
- [ ] **Owner approval gate:** explicit owner go-ahead naming the exact
      head SHA and manifest. One approval never carries to a new head,
      a later stage, or registration opening.

## 3. Production carry-over checklist (in the promotion window)

Each item is its own owner-approved step; verify identity (project /
branch / endpoint / role) before every hosted action.

- [ ] Neon identity verification for App/Bible/Commentary Production
      branches and endpoints.
- [ ] Production env/secrets: required names present in Production scope,
      distinct from Preview where required (incl. distinct
      `MFA_ENCRYPTION_KEY`); `REGISTRATION_GEO_ASSERTION_SECRET` and
      eligibility migration in place before any registration enable
      (fail-closed otherwise); legacy `DATABASE_URL` disposition executed
      as manifested.
- [ ] Hosted grant conversion + PUBLIC-default operator step applied to
      Production; Req1/Req2 re-verification on Production branches
      (Q4b=17 / Q4c=0 / Q10=0 / Q11=0, runtime shape, PUBLIC zero).
- [ ] Req3 TLS attestation for Production (deployed Preview PASS does not
      transfer); Req7 isolation re-verification (Production Branch
      `production` both projects, schedules Preview-only, commentary
      serving target).
- [ ] Migrations applied to Production in manifest order by/approved by
      owner; re-grant + smoke-invoke after any drop/recreate of a granted
      function.
- [ ] ESV uncached smoke in the window (licensed read 200; fresh key
      fallback ready). Production TLS/config hygiene attested by name/
      scope, never values in chat/logs.

## 4. Merge and post-promotion verification

- [ ] Merge method: merge commit into `production` (owner merges).
      Confirm both Vercel projects deploy Ready at the intended commit;
      Production Branch tracking remains `production`.
- [ ] Live-verify Production: registration still `{"enabled":false}`;
      stored + licensed (ESV) reads; login/notes/MFA test account;
      two-account isolation; CORS/CSRF/headers/no-store on Production
      origin; zero auth errors in logs; Production traffic wakes
      Production Neon endpoints only (wake-probe pattern).
- [ ] Confirm production now emits all nine checks; only then may Item #5
      Payload B be raised to nine (separate owner approval; Item #5 held).
- [ ] Record outcome: deployed SHA, verification evidence, residuals,
      deferral-trigger revisit outcome (Req1/Req5).

## 5. Rollback

- [ ] Before merge: record current Production deployment IDs/commits for
      both projects and the pre-promotion `production` head.
- [ ] If post-merge verification fails: owner-approved Vercel rollback /
      redeploy of the prior Production deployment first (fastest), then
      decide branch revert PR. Database migrations/grants are **not**
      auto-reversed; any DB rollback is a separate owner-approved step
      using the Neon restore procedure (6-hour window, re-deletion
      checklist mandatory).
- [ ] Registration remains disabled during any rollback; no rollback step
      may enable it.

## Prepared vs activated

Prepared by this runbook: scope-manifest requirement, gate definitions,
carry-over/rollback checklists. **Not activated:** promotion itself,
ruleset changes (Item #5 held), backup activation (Req1/Req5 deferral),
registration opening. Each needs its own owner approval at execution time.
