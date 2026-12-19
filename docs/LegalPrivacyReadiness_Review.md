# Phase 3 Step 6: legal and privacy readiness

Status: **NO-GO for public registration**. Step 6 implementation merged in
PR #502 (`32086d9`; runtime-denial runbook correction PR #508, `388f6bd`),
independent QA PASS at head `fdad64e`, and Preview activation plus
automated-run verification completed 2026-12-18. This does not make the
Terms effective, activate registration, alter Production, or certify legal
compliance; Production activation remains a separate owner-approved step.
`/terms` and `/privacy` are publicly reachable; `noindex` does not hide either route. Update public
dates only when the owner approves final publication.

## Evidence and completion checklist

| Item | Status | Evidence / next action |
| --- | --- | --- |
| Public identity and private contact | Owner decision recorded; operation pending | Public identity is Gnosis and `studygnosis.general@gmail.com`. The operator's real legal identity is provided privately only where a filing or process requires it; it is never published in code, docs, or the website. Verify inbox MFA, privacy, monitoring, and any law-specific identity disclosures. |
| Neutral 13+ registration | Implemented in PR #502; QA PASS (`fdad64e`) | Three unselected age ranges precede name/email/password. Backend accepts only eligible enum values, stores no DOB/range, and registration remains disabled/default closed. Review self-reported age-screen risk; it is not proof of age. [FTC guidance](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions). |
| Versioned Terms acceptance | Repository implemented; Preview hosted check complete, Production pending | `shared/terms.json`, validation, and `user_terms_acceptances` store server version and DB timestamp atomically; account deletion cascades the row. Preview migration/grants/RLS applied and re-audited 2026-12-18 (Step 4). Production activation and a final legal version remain pending. |
| Legal evidence retention | Preview verified complete (2026-12-18); Production separate/pending | Owner decisions 2026-12-18: minimal pseudonymous acceptance evidence (version + timestamp, no names/raw emails/IPs/study content) retained 4 years after account deletion; minimal notice/delivery evidence retained 4 years from notice. Access-restricted tables (no runtime table grant), daily automated expiration with ledger/health/alerts, narrowly scoped operator-only legal holds. See `LegalPolicyVersionsAndNotices.md`. Preview: migration `20261219000000` applied (history 21 rows), exact grants with zero PUBLIC privileges, daily 03:47 UTC schedule Active, automated run verified (ledger row 2, deleted 0/0, health 200, cross-credential 403 both ways), registration disabled. Production migration, grants, gate, and schedule activation remain separate owner-approved steps; do not claim Production enforcement until they pass. |
| Effective Terms and Privacy versions | Blocked on owner approval | Current Terms explicitly non-effective and `noindex`; final effective dates, stable IDs, exact text archives, and publication evidence remain pending. Existing draft acceptance records are not final legal acceptance. |
| Material-change notices | Sender and banner prepared; delivery pending | Owner chose generally 30 days, website plus registered-user email, with urgent exceptions. Drafts disclose the proposal as inactive. The pseudonymous ledger and 4-year retention are implemented. An operator-only sender and accessible banner are present, but there are no effective policy versions or active notices; hosted publication, recipient reconciliation, actual delivery, and owner approval remain pending before a firm promise. |
| Security-event retention | Preview verified complete (Step 5, 2026-12-18); Production separate/pending | PR #503 mechanism activated and verified in Preview only: migration/grants applied, daily 03:17 UTC schedule Active, automated execution + ledger verified, health/monitor/alerts checked, registration closed. Production activation and verification remain separate owner-approved steps; do not claim an enforced Production maximum until they pass. |
| Hosted access controls | Preview verified; Production unverified | Preview passkeys/RLS/Terms migrations applied and re-audited 2026-12-18 (19 history rows, 8 tables RLS+FORCE, 17 policies). Before registration, verify Production App role, grants, FORCE RLS, cross-user behavior and acceptance records separately. |
| Provider and backup claims | Evidence register prepared; operator verification pending | See `ProviderPrivacyEvidence.md`. Repository code does not prove provider contracts, regions, subprocessors, logs, backups, or deletion timing. |
| Privacy requests and breach response | Procedures drafted; operation pending | See `PrivacyRequestProcedure.md` and `IncidentResponse.md`. Verify private case log, inbox, escalation, and clock ownership. |
| Texas assumed-name determination | Conditional, pending final legal review | See `TexasAssumedNameDetermination.md`. Gnosis currently operates free and non-revenue-generating; planned social-media monetization is documented there. The filing determination is conditional on operating facts and final legal review; file with real legal details privately if required. |
| Licensed-content terms | Operator verification pending | Confirm ESV, API.Bible, NLT, and any other provider agreements permit the actual cache, attribution, links, and display behavior. |

## Applicable law versus safeguards

- [Texas Chapter 71](https://tcss.legis.texas.gov/Docs/BC/htm/BC.71.htm)
  applies when its assumed-name and regular-business facts are met. It does
  not itself require a residential address in every website footer.
- [COPPA guidance](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions)
  supports a neutral screen for a general-audience service excluding under-13
  accounts. Whether the service is child-directed or has actual knowledge of
  an under-13 account is a separate factual assessment.
- [Texas Chapter 541](https://tcss.legis.texas.gov/Docs/BC/htm/BC.541.htm)
  treats religious-belief data as sensitive and has a small-business exemption
  with a separate sensitive-data sale restriction. Determine size/status and
  actual data practices; do not assert blanket exemption without evidence.
- [Texas breach law](https://tcss.legis.texas.gov/Docs/BC/htm/BC.521.htm)
  has conditional individual and Attorney General notification clocks; its
  sensitive-personal-information definition differs from Chapter 541.
- [GDPR territorial scope](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng)
  is not established by worldwide website accessibility alone. Intentional
  EU offering or monitoring requires a new analysis, especially for notes
  revealing religion. UK and California applicability also depends on facts.
- The 30-day notice period, immutable legal archives, private request workflow,
  and provider inventory are owner-approved or prudent project controls. They
  are not represented as universal statutory requirements.

The owner should document whether Gnosis is marketed specifically to EU/UK
users, whether it is commercial for California policy rules, and its SBA size
status. Reopen that analysis before localized marketing, subscriptions,
advertising, public study content, behavioral analytics, or international
account campaigns. Avoid unsupported claims of full compliance.

## Remaining owner approvals and risk review

1. Approve the final Terms and Privacy wording, stable versions, effective
   dates, and publication/notice plan after a documented legal and risk review.
   Qualified counsel is recommended for material unresolved interpretations;
   a lawyer's signature is **not automatically a statutory prerequisite**.
2. Record the assumed-name, SBA size, California commercial-status, COPPA
   audience, and EU/UK targeting determinations using actual operating facts.
   File or add jurisdiction-specific notices only when the applicable trigger
   is met.
3. Approve Production hosted activation of the legal-evidence migration,
   grants, gate, and schedule, and verify the ledger, health endpoint, and
   runtime denial there. Preview activation and automated-run verification
   completed 2026-12-18; Production remains a separate step.
4. Verify provider contracts/settings and private inbox operation, then approve
   hosted RLS/grant and retention checks through the normal release process.

Registration remains **NO-GO** until these decisions and operational checks
are resolved, the final documents are approved, and the server gate is
explicitly opened by the operator in a separate launch action.
