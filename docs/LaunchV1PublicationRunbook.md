# Launch-v1 Terms/Privacy publication runbook (transition executed; published on merge)

Status as of 2026-12-19: **publication transition executed in the
publication commit on PR #527 under owner merge/publication approval
given 2026-12-19 9:11 PM CST** (approved head `e65d7cc6`,
main/Preview, registration disabled). The policies are published —
banner/noindex removed, records `effective` — **upon merge of PR
#527 to main** (Preview), subject to QA PASS on the exact
publication head and green CI per the merge bar. This document does
not authorize Production promotion/deploy, hosted
migrations/grants, notice sending, or registration enablement;
each remains its own separate owner approval.

## Owner decisions

- Launch-v1 Terms/Privacy text approved 2026-12-19: Phase 1
  registration for United States residents aged 13+ only; public
  identity is Gnosis + studygnosis.general@gmail.com; no DMCA
  designated agent is registered for Phase 1.
- Printed effective-date field: **December 19, 2026** (owner
  decision 2026-12-19 9:04 PM CST), retained verbatim on both
  pages and archives.
- Merge/publication approved 2026-12-19 9:11 PM CST at head
  `e65d7cc6`, main/Preview only, registration disabled.
- Research-based finalization without counsel; no legal clearance
  is claimed.

## Published state (verified by tests)

- `frontend/src/pages/TermsPage.jsx` / `PrivacyPage.jsx`: "Version
  launch-v1. Effective December 19, 2026."; not-in-effect banner
  removed; no `robots="noindex, nofollow"` prop (indexable,
  canonicals unchanged).
- `legal/archives/launch-v1-terms/TermsPage.jsx` /
  `launch-v1-privacy/PrivacyPage.jsx`: byte-identical to the pages.
- `legal/policy-records.json`: both launch-v1 records
  `status: "effective"`, `effectiveAt:
  "2026-12-20T03:11:43.638Z"` (the actual authorized publication
  timestamp, 2026-12-19 9:11 PM CST — not backdated to the printed
  date), `printedEffectiveDate: "2026-12-19"`, SHA-256 recomputed
  over the published archives (terms
  `8df6a5b516361fcc99f97d2b3430561d820c01218c629aaa754c48e71d597150`,
  privacy
  `e1acee427af9300a3ee51d500113717aaff852aa594fb34f7884b9b5fee53da5`;
  4 records verified by `legal/check-policy-records.js`, also run
  in frontend `prebuild`). Older draft records untouched.
- `legal/active-notices.json`: empty — no notice active or sent.
  Initial publication of launch-v1 is not a material change to an
  effective policy, so no 30-day material-change notice was
  triggered or sent.
- `shared/terms.json`: `launch-v1` (registration acceptance wiring;
  registration itself remains disabled — separate gate below).
- Sitemap: `frontend/scripts/generate-sitemap.js` lists `/terms`
  after `/privacy`; `frontend/public/sitemap.xml` regenerated via
  `npm run sitemap` and lists both
  `https://studygnosis.com/privacy` and
  `https://studygnosis.com/terms`, matching the now-indexable
  pages.
- `legal/launch-v1-publication-transition.js` retains the exact
  fail-closed transforms that were executed;
  `legal/launch-v1-publication-transition.test.js` asserts the
  published state and that the transforms fail closed on it. Run:
  `node --test legal/launch-v1-publication-transition.test.js legal/check-policy-records.test.js legal/notice-plan.test.js`

## Transition as executed (one publication commit on the PR branch)

1. **Pages + archives:** `publishPolicySource(source, kind)` applied
   to both pages and both archives (byte-identical). Banner
   replaced by the effective line, noindex prop removed,
   operative-upon-publication clause dropped from the version line
   (satisfied by the authorized publication), header comment
   updated, printed date retained.
2. **Tests/fixtures:** `TermsPage.test.jsx`, `PrivacyPage.test.jsx`,
   and `frontend/security/registration-terms.spec.js` assert the
   published state (effective line present; banner and noindex
   absent; canonicals unchanged); the transition test's
   current-state assertions assert the published state.
   `shared/terms.json` stays `launch-v1`.
3. **Records draft → effective:** `publishPolicyRecords` applied
   with `publishedAtIso = 2026-12-20T03:11:43.638Z` and recomputed
   archive hashes; `node legal/check-policy-records.js` prints
   "Verified 4 legal policy records".
4. **Sitemap fix:** `publishSitemapGenerator` applied to
   `frontend/scripts/generate-sitemap.js`, then regenerated with
   `cd frontend && npm run sitemap` (never hand-edited); both
   `/privacy` and `/terms` listed.
5. **Notice/acceptance:** no material-change notice triggered by
   initial publication; `legal/active-notices.json` stays empty and
   no notice was sent. New registrants accept launch-v1 at
   registration (version + time recorded; pseudonymous evidence
   per `docs/TermsAcceptance.md`) once registration is separately
   enabled. Any fresh acceptance/notice for pre-existing accounts
   is an owner decision recorded before registration opens.
6. **Merge/deploy:** merge only under the 2026-12-19 9:11 PM CST
   approval and the merge bar (QA PASS on the exact publication
   head, CI green). Merge to main publishes on Preview.
   Production promotion/deploy requires its own separate approval.
   After merge (and again after any Production deploy), verify the
   live `/terms` and `/privacy` show the effective line, no
   banner, no noindex meta, and match the archived source; verify
   the sitemap lists both.
7. **Registration enable — separate, last:** enabling public
   registration is NOT part of publication. It requires its own
   owner approval plus its own gates (Production migrations/grants,
   geo secret, eligibility/consent verification, inbox MFA decision;
   see `docs/RegistrationGate.md` and `docs/TermsAcceptance.md`).
   `PUBLIC_REGISTRATION_ENABLED` stays unset/disabled until then.

## Rollback

- Before merge: abandon/revert the publication commit; the
  dated-but-unpublished state at `e65d7cc6` remains correct.
- After merge, before any Production deploy: revert the
  publication commit (pages, archives, records, sitemap generator
  + XML, tests together) under owner approval — records return to
  `draft`/`effectiveAt: null` with the unpublished archive hashes,
  banner + noindex restored.
- After Production deploy: revert and redeploy under owner
  approval. If registration was separately enabled in the interim,
  disable it first (its own gate) and treat any acceptances
  recorded against launch-v1 as evidence to retain per
  `docs/TermsAcceptance.md` — do not delete acceptance/evidence
  rows as part of rollback.
- No notice was sent for this publication, so no corrective notice
  arises from rolling it back.

## What publication did not do

No Production promotion/deploy, no hosted migration/grant, no
notice activation or sending, no registration change, no hosted
config change. Registration remains disabled.
