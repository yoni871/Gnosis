# Registration eligibility and Terms acceptance (Increment 2)

PR #480 prepares registration for the draft Terms merged in PR #477. It does not approve or publish those Terms or activate public registration. `shared/terms.json` is the single version identifier used by the registration form and API; its `draft-launch-v1` value must be reviewed and replaced with the approved launch version before registration opens. The server accepts only that exact version, and records the version from server configuration, not a caller-supplied database value.

A visitor must choose a neutral age range before the registration form displays personal fields. The server accepts only `ageRange: "13to17"` or `"18plus"`; `"under13"`, missing, malformed, and the old `age13OrOlder` boolean alone fail validation before password work or account creation. Terms acceptance must be JSON `true`. This is a self-reported screen, not identity or age verification. The range and birth date are not persisted. Public Bible reading remains independent of registration.

The App migration creates `user_terms_acceptances` with one row per user, a user foreign key with `ON DELETE CASCADE`, and a PostgreSQL-generated `accepted_at` timestamp. The table has FORCE RLS with SELECT and INSERT scoped to transaction-local `app.user_id`. The runtime role must receive only `SELECT, INSERT` on this new table; it must not receive UPDATE or DELETE. The disposable and local role setup scripts include those grants. The migration and runtime-role grants were applied and verified in Preview on 2026-12-18; Production application is a separate operator step requiring launch approval. Verify the Production grant, policy, FORCE flag, and runtime role before enabling registration. The account, acceptance row, and initial email-verification token are inserted in one transaction; any persistence failure rolls them all back.

PR #477 supplies the merged `/terms` route and draft content. Documented legal/risk review and explicit owner approval remain necessary before relying on the registration link for public launch. This is an internal launch gate, not a claim that a lawyer's signature is legally mandatory. The public effective date and final version remain pending. The draft Terms stay `noindex` and outside the sitemap.

## Pseudonymous acceptance evidence (Step 6 owner decision, 2026-12-18)

Migration `20261219000000_legal-evidence-retention.sql` implements the
owner-approved retention: minimal pseudonymous Terms-acceptance evidence
(accepted version + database timestamp + random `subject_ref` UUID) is
retained for **4 years after account deletion**, then automatically
deleted by the daily `purge_legal_evidence()` sweep. Evidence contains no
names, raw email addresses, IP addresses, user ids, or study content.
While the account exists, `subject_ref` also sits on
`user_terms_acceptances`; account deletion cascades that mapping away and
a BEFORE DELETE trigger stamps `account_deleted_at`, starting the clock
in the deletion transaction. Acceptance evidence is created by an AFTER
INSERT trigger in the registration transaction, so no caller can insert,
backdate, or delete evidence directly. The runtime role has no table
privilege on the evidence tables; see
`docs/LegalPolicyVersionsAndNotices.md` for the operator grant step,
legal holds, and hosted activation. This migration was applied and
verified in Preview on 2026-12-18 (history 21 rows, exact grants, daily
03:47 UTC schedule Active, automated run verified); registration remains
closed/disabled and Production application and verification remain
separate owner-approved steps.

Launch-v1 update (2026-12-19): owner approved the Phase 1 US-only
launch-v1 Terms/Privacy text and, 2026-12-19 9:11 PM CST, approved
merge/publication of PR #527 (head `e65d7cc6`, main/Preview,
registration disabled). `shared/terms.json` is wired to `launch-v1`;
the printed effective date is December 19, 2026. The publication
transition was executed in PR #527: banner/`noindex` removed, both
launch-v1 records `effective` with
`effectiveAt: 2026-12-20T03:11:43.638Z` (actual publication
timestamp, not backdated), sitemap lists `/privacy` and `/terms`,
and no notice was activated or sent (initial publication triggers
no material-change notice). The policies are published upon merge
to main; Production promotion and registration enablement remain
separate owner approvals, and registration remains disabled. See
`docs/LaunchV1PublicationRunbook.md`; the published state is tested
by `legal/launch-v1-publication-transition.test.js`.
Research-based finalization without counsel; no legal clearance is
claimed. (The PR #477/#480 draft descriptions above are historical;
the current registration Terms version is `launch-v1`.)
