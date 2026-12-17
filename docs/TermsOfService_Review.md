# Terms of Service draft: owner review before publication

This draft reflects the current public reader, account-backed notes, bookmarks, highlights, reading position, account deletion, and licensed Bible translations. It makes no claim of a paid plan, public note sharing, export, guaranteed uptime, or a currently active account-suspension tool. The Terms page is marked draft and `noindex`; it is omitted from the sitemap until approval. PR review is not publication approval.

## Decisions required from the Gnosis owner

1. **Contracting party and legal contact.** Confirm the legal name of the service operator and a private contact for legal notices. A public GitHub issue is the only contact currently described in the Privacy Policy; it may be unsuitable for private notices.
2. **Eligibility.** Decide whether an age minimum, guardian consent, or geographic restriction is needed. The application currently checks none of these; the draft states no age or region rule.
3. **Agreement at registration.** Decide whether registration should include an explicit required acceptance checkbox, a versioned acceptance record, or links only. This PR adds review links only and makes no claim that the user accepted the draft.
4. **Acceptable use and suspension.** Approve or revise the proposed rules against unauthorized access, disruption, evading limits, harmful code, unlawful use, and unlicensed uploads. Confirm whether and when the operator may restrict an account. The repository has no dedicated suspension workflow.
5. **Study content permission.** Approve the narrow permission to store and display a user's notes solely to provide the service. Confirm whether backups, support access, or future sharing features require more detail. No public-sharing permission is proposed.
6. **Legal terms.** Obtain jurisdiction-specific review of governing law, dispute process, warranty and liability language, intellectual-property notices, and any required consumer rights. The draft intentionally omits these rather than inventing them.
7. **Effective date and change process.** Approve an effective date and any notice period for material changes before removing the draft label and `noindex` directive or adding `/terms` to the sitemap.

## Source check

- Current product and account flows: `frontend/src/App.jsx`, `frontend/src/pages/RegisterPage.jsx`, `frontend/src/pages/SettingsPage.jsx`, `backend/src/routes/authRoutes.js`.
- Data practices: `frontend/src/pages/PrivacyPage.jsx`; PR #476 separately updates that page. This PR does not edit it.
- Third-party translations and notices: `docs/LicensedTranslations.md` and the notices rendered with each licensed passage. Publisher permissions vary by translation; the draft does not purport to grant republication rights.
