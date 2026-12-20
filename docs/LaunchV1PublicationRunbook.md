# Launch-v1 Terms/Privacy publication runbook (prepared, NOT executed)

Status as of 2026-12-19: **BLOCKED on separate owner merge/publication
approval.** This runbook prepares the complete transition in advance;
nothing in it has been executed. Do not merge PR #527, publish the
policies, remove the banner/noindex, activate notices, enable
registration, deploy, or modify Production on the basis of this
document.

## Owner decisions already made

- Launch-v1 Terms/Privacy text approved 2026-12-19: Phase 1
  registration for United States residents aged 13+ only; public
  identity is Gnosis + studygnosis.general@gmail.com; no DMCA
  designated agent is registered for Phase 1.
- Printed effective-date field set to **December 19, 2026** (owner
  decision 2026-12-19 9:04 PM CST). The `[EFFECTIVE DATE]`
  placeholder is gone from both pages, both archives, and tests.
- **Operative rule:** the policies become operative only upon
  authorized publication and any required notice/acceptance,
  regardless of the printed date. The printed date alone makes
  nothing effective. Both pages state this next to the date and in
  the not-in-effect banner, which stays until publication.
- Research-based finalization without counsel; no legal clearance is
  claimed.

## Current unpublished state (verified by tests)

- `frontend/src/pages/TermsPage.jsx` / `PrivacyPage.jsx`: dated
  December 19, 2026, not-in-effect banner present,
  `robots="noindex, nofollow"`.
- `legal/archives/launch-v1-terms/TermsPage.jsx` /
  `launch-v1-privacy/PrivacyPage.jsx`: byte-identical to the pages.
- `legal/policy-records.json`: both launch-v1 records `status:
  "draft"`, `effectiveAt: null`, `printedEffectiveDate:
  "2026-12-19"`, SHA-256 matching the archives (4 records verified
  by `legal/check-policy-records.js`, also run in frontend
  `prebuild`).
- `legal/active-notices.json`: empty — no notice active.
- `shared/terms.json`: `launch-v1` (registration acceptance wiring;
  registration itself remains disabled — separate gate below).
- Sitemap: `frontend/public/sitemap.xml` and its generator
  (`frontend/scripts/generate-sitemap.js`) list `/privacy` while the
  page is still noindex, and do not list `/terms`. This
  inconsistency is resolved at publication (step 4), not before.
- `legal/launch-v1-publication-transition.js` encodes the exact
  transition as fail-closed in-memory transforms;
  `legal/launch-v1-publication-transition.test.js` asserts the
  current unpublished state and simulates the full transition
  (including `checkRecords` over a simulated published tree) without
  writing anything. Run:
  `node --test legal/launch-v1-publication-transition.test.js legal/check-policy-records.test.js legal/notice-plan.test.js`

## Publication transition — exact steps, in order

Preconditions (all required; stop if any fails):

1. Owner gives explicit, separate approval to merge PR #527 **and**
   to publish, naming the exact head. Approval to set the date was
   not publication approval.
2. If the actual publication date is no longer December 19, 2026,
   the owner decides first whether the printed date stays
   December 19, 2026 or is updated; if updated, change pages,
   archives, `printedEffectiveDate`, hashes, and tests together and
   re-run the legal tests before proceeding. Never backdate
   `effectiveAt` (step 3) to the printed date.
3. QA PASS on the exact publication head and CI green, per the usual
   merge bar. Production promotion, hosted migrations/grants, and
   registration enablement remain their own separate approvals.

Transition (one publication commit on the PR branch, or a follow-up
PR if #527 merges unpublished first — owner's choice at approval):

1. **Pages + archives:** apply `publishPolicySource(source, kind)`
   from `legal/launch-v1-publication-transition.js` to both pages
   and both archives (they must stay byte-identical). This removes
   the not-in-effect banner (replaced by "Version launch-v1.
   Effective December 19, 2026."), removes the
   `robots="noindex, nofollow"` prop from both pages, drops the
   operative-upon-publication clause from the version line (satisfied
   by the authorized publication itself), and updates the header
   comment. The printed date is retained verbatim. The transform
   throws if any expected unpublished marker is missing or
   duplicated — treat that as drift and stop, do not hand-edit
   around it.
2. **Tests/fixtures:** update `TermsPage.test.jsx`,
   `PrivacyPage.test.jsx`, and
   `frontend/security/registration-terms.spec.js` to assert the
   published state (effective line present; banner and noindex
   absent; canonicals unchanged), and update the transition test's
   current-state assertions to the published state. No other fixture
   changes: `shared/terms.json` stays `launch-v1`.
3. **Records draft → effective:** apply `publishPolicyRecords` with
   `publishedAtIso` = the actual authorized publication timestamp
   (UTC) and SHA-256 recomputed over the published archives. Both
   launch-v1 records become `status: "effective"` with that
   `effectiveAt`; older draft records are untouched. Verify with
   `node legal/check-policy-records.js` (must print "Verified 4
   legal policy records").
4. **Sitemap fix:** apply `publishSitemapGenerator` to
   `frontend/scripts/generate-sitemap.js` (adds `/terms` after
   `/privacy`), then regenerate — never hand-edit the XML:
   `cd frontend && npm run sitemap`. Confirm `frontend/public/sitemap.xml`
   now lists both `https://studygnosis.com/privacy` and
   `https://studygnosis.com/terms`, matching the now-indexable
   pages. (Pre-publication, `/privacy` listed while noindex is the
   known inconsistency this step resolves.)
5. **Notice/acceptance:** publication of launch-v1 itself is not a
   material change to an effective policy, so no 30-day
   material-change notice is triggered by this transition alone;
   `legal/active-notices.json` stays empty unless the owner directs
   a launch notice. If a notice is directed, follow
   `docs/LegalPolicyVersionsAndNotices.md` (both channels, owner
   approval reference, sender gates) as its own approved step —
   never send from this runbook. New registrants accept launch-v1
   at registration (version + time recorded; pseudonymous evidence
   per `docs/TermsAcceptance.md`). Pre-existing accounts: any
   required fresh acceptance/notice for them is an owner decision
   at publication time, recorded before registration opens.
6. **Merge/deploy:** merge only under the step-1 approval and merge
   bar; deploy/promote only under its own separate approval. After
   deployment, verify the live `/terms` and `/privacy` show the
   effective line, no banner, no noindex meta, and match the
   archived hashes' source; verify sitemap lists both.
7. **Registration enable — separate, last:** enabling public
   registration is NOT part of publication. It requires its own
   owner approval plus its own gates (Production migrations/grants,
   geo secret, eligibility/consent verification, inbox MFA decision;
   see `docs/RegistrationGate.md` and `docs/TermsAcceptance.md`).
   `PUBLIC_REGISTRATION_ENABLED` stays unset/disabled until then.

## Rollback

- Before merge: abandon the publication commit; the dated-but-
  unpublished state above remains correct indefinitely.
- After merge, before deploy: revert the publication commit (pages,
  archives, records, sitemap generator + XML, tests together) —
  records return to `draft`/`effectiveAt: null` with the unpublished
  archive hashes.
- After deploy: revert and redeploy under owner approval; restore
  banner + noindex, draft records, and the pre-publication sitemap.
  If registration was separately enabled in the interim, disable it
  first (its own gate) and treat any acceptances recorded against
  launch-v1 as evidence to retain per `docs/TermsAcceptance.md` —
  do not delete acceptance/evidence rows as part of rollback.
- A rollback does not un-publish notices already sent; if a launch
  notice was sent, the owner decides corrective notice separately.

## What this preparation deliberately did not do

No merge, no publication, no banner/noindex removal, no sitemap
change, no notice activation or sending, no registration change, no
deploy, no Production or hosted-config change. The simulated
transition exists only in tests over in-memory/temp copies.
