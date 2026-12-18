# Phase 3 Step 6: legal and privacy readiness review

This PR prepares review drafts; it is not legal approval or publication of final
Terms. Public registration remains closed by default. `/terms` and `/privacy`
are reachable through public routes, so `noindex` does not make a draft private.
The Privacy Policy remains indexable; its new banner states that registration
launch review is pending. Update the displayed policy date when revised wording
is actually approved for publication.

## Verified repository behavior

- Registration requires server-side `age13OrOlder === true`,
  `acceptTerms === true`, the current server Terms version, and the exact
  backend `PUBLIC_REGISTRATION_ENABLED=true` gate. No birth date is requested
  or stored in the application database.
- The App database stores `user_terms_acceptances(user_id, terms_version,
  accepted_at)` in the account-creation transaction. PostgreSQL generates the
  timestamp; `ON DELETE CASCADE` removes the row with the account.
- Private notes, bookmarks, highlights, and reading position are stored for
  the signed-in user. Notes can contain text that reveals religious beliefs.
- The security-event purge script deletes all events older than 11 calendar
  months and checks for rows older than 12 months. Repository tests cover the
  script. The repository has no scheduler or missed-run alert for it; hosted
  activation has not been verified. Do not describe the maximum as enforced.
- The repository identifies Vercel, Neon, Resend, Have I Been Pwned, and
  licensed Bible providers in the Privacy Policy. Provider configuration,
  contracts, data locations, and log or backup retention need operator review;
  repository code alone cannot establish those facts.

## Counsel and owner decisions still open

1. Determine whether applicable law requires public operator identity or
   address disclosures beyond the approved Gnosis name and public email. The
   owner will use accurate identity in required filings and contracts. Do not
   publish personal details without a legal reason.
2. Review COPPA audience classification and the current 13+ checkbox. FTC
   guidance says a simple over-12 checkbox is not a neutral age screen in its
   general-audience guidance. **Proposal for counsel review, not implemented:**
   ask age neutrally before collecting registration details, offer an under-13
   answer, prevent under-13 account creation server-side, and avoid storing a
   full birth date unless counsel determines it is necessary. Preserve public
   reading without an account. See
   https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions.
3. Assess whether Texas privacy law and GDPR apply, including their treatment
   of data revealing religious beliefs, notice, lawful basis or consent,
   rights requests, and provider processing. No compliance claim is made.
   See https://tcss.legis.texas.gov/resources/bc/htm/bc.541.htm and
   https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng.
4. Approve a method for material Privacy Policy notices. **Proposed wording,
   not published:** “We generally give at least 30 days' advance notice of
   material changes to this Privacy Policy. Urgent security or legal changes
   may take effect sooner, with notice when reasonably possible.” Decide the
   delivery channel and how it will be operated before using this wording.
5. Have qualified counsel review Texas governing law, effective date,
   warranties, liability, consumer rights, dispute resolution, third-party
   content, and whether Terms apply to anonymous readers or only accounts.
   Approve an immutable copy of each effective Terms version and the notice
   record before relying on acceptance evidence.
6. Verify private handling of requests sent to the approved email and confirm
   the operational security-event purge runs daily with owner credentials,
   alerts on failed or missed runs within 24 hours, and is verified on hosted
   Neon. Keep the 12-month maximum described as planned until then.

## Registration launch gate

**NO-GO** until owner/legal approval of final Terms and Privacy wording, an
approved effective date and Terms version, age-screen review, hosted migration
and RLS/grant verification, operational retention and monitoring verification,
email contact readiness, and the other Phase 3 security approvals. None of
these steps is performed by this draft PR.
