# Terms of Service draft: launch review checklist

The Terms page reflects the owner's approved policy direction. It remains a draft with `noindex` and no sitemap entry. PR review is not publication approval. This increment does not activate registration acceptance or change the database.

## Approved direction reflected in the draft

- [x] Gnosis is individually operated; the operator's legal name is pending.
- [x] Public Bible reading is open to all ages; registration will be limited to users age 13 or older.
- [x] Public registration will require explicit Terms acceptance recorded by version and timestamp. This is planned for Increment 2 and is not implemented here.
- [x] Standard acceptable-use rules, proportionate restrictions, and notice when reasonably possible.
- [x] Users own their notes. Gnosis receives limited permission to operate and secure the service; notes are not used for advertising or AI training or publicly shared.
- [x] Texas law is the proposed framework, subject to legal review. No mandatory arbitration is proposed by default.
- [x] Terms take effect at public registration launch. Material changes generally receive at least 30 days' notice, except urgent security or legal changes.

## Before approval or publication

- [ ] Confirm the operator's legal name and a suitable private legal-contact address. Do not substitute the public GitHub repository for legal notice.
- [ ] Obtain legal review of Texas governing law, age eligibility, consumer rights, intellectual-property notices, and any appropriate warranty or liability provisions. No unreviewed liability or arbitration language is in this draft.
- [ ] Confirm the public registration launch and effective date. Do not display an invented date.
- [ ] Implement and test explicit, versioned, timestamped acceptance and the age gate in Increment 2 before activating registration under these Terms.
- [ ] Review the final page and Privacy Policy together after PR #476 is resolved; confirm note handling, account deletion, and security-event wording remain accurate.
- [ ] After owner and legal approval, remove the draft label and `noindex`, and decide when to add `/terms` to the sitemap. Keep the PR draft until then.

## Source check

- Current product and account flows: `frontend/src/App.jsx`, `frontend/src/pages/RegisterPage.jsx`, `frontend/src/pages/SettingsPage.jsx`, `backend/src/routes/authRoutes.js`.
- Data practices: `frontend/src/pages/PrivacyPage.jsx`; PR #476 separately updates that page. This PR does not edit it.
- Third-party translations and notices: `docs/LicensedTranslations.md` and the notices rendered with each licensed passage. Publisher permissions vary by translation; the draft does not grant republication rights.
