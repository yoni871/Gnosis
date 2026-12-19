# Terms of Service draft: launch review checklist

The Terms page reflects the owner's approved policy direction. It remains a draft with `noindex` and no sitemap entry. PR review is not publication approval. Increment 2 (PR #480) added registration acceptance and its database record; public registration remains closed pending launch approval.

## Approved direction reflected in the draft

- [x] Gnosis is individually operated and uses Gnosis as its public service name, with studygnosis.general@gmail.com as the public contact. The operator's real legal identity is provided privately only where required and is not published.
- [x] The owner approved studygnosis.general@gmail.com as the public legal, privacy, and support contact.
- [x] Public Bible reading is open to all ages; registration will be limited to users age 13 or older.
- [x] Registration requires explicit Terms acceptance recorded by version and timestamp in the merged Increment 2 implementation. Public registration remains closed.
- [x] Standard acceptable-use rules, proportionate restrictions, and notice when reasonably possible.
- [x] Users own their notes. Gnosis receives limited permission to operate and secure the service; notes are not used for advertising or AI training or publicly shared.
- [x] Texas law is the proposed framework, subject to legal review. No mandatory arbitration is proposed by default.
- [x] Terms take effect at public registration launch. Material changes generally receive at least 30 days' notice, except urgent security or legal changes.

## Before approval or publication

- [ ] Document a research/risk review of operator identity and address rules, including Texas assumed-name status. Seek qualified counsel where interpretation remains material; do not publish personal details unnecessarily.
- [ ] Complete documented research/risk review and explicit owner approval of Texas law, age screening, consumer rights, intellectual-property notices, dispute resolution, warranty and liability language. Qualified counsel is recommended for unresolved interpretations, but a lawyer signature is not automatically a statutory prerequisite.
- [ ] Confirm the public registration launch and effective date. Do not display an invented date.
- [x] Implement and test explicit, versioned, timestamped acceptance and the age gate (PR #480).
- [ ] Verify the hosted App migration, restricted-role grants, and public registration gate before activating registration under approved Terms.
- [ ] Review the final page and Privacy Policy together; confirm note handling, account deletion, security-event wording, and Terms acceptance records remain accurate. See `docs/LegalPrivacyReadiness_Review.md`.
- [ ] Build and verify website plus registered-user email notice delivery before promising or sending material-change notices. The owner approved this proposed channel and 30-day period; it is not operational yet. The version archive and pseudonymous notice/acceptance evidence ledger with 4-year retention, access restrictions, automated expiration, and narrowly scoped legal holds are implemented in the repository (owner decisions 2026-12-18); hosted activation is a separate step.
- [ ] Verify the approved email inbox can privately receive and answer legal, privacy, and account-deletion requests.
- [ ] After documented risk review and explicit owner approval, remove the draft label and `noindex`, and decide when to add `/terms` to the sitemap. Until then, the publicly reachable page remains a non-effective review draft.

## Source check

- Current product and account flows: `frontend/src/App.jsx`, `frontend/src/pages/RegisterPage.jsx`, `frontend/src/pages/SettingsPage.jsx`, `backend/src/routes/authRoutes.js`.
- Data practices: `frontend/src/pages/PrivacyPage.jsx`; merged PR #476 updated that page. This increment does not edit it.
- Third-party translations and notices: `docs/LicensedTranslations.md` and the notices rendered with each licensed passage. Publisher permissions vary by translation; the draft does not grant republication rights.
