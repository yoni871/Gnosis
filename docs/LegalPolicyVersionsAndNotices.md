# Legal versions and material-change notice preparation

`legal/policy-records.json` records separately versioned Terms and Privacy
source snapshots, a SHA-256 digest, status, and effective time. The two initial
records are **draft archives**, with no effective date or claim of legal effect.
`node --test legal/check-policy-records.test.js` checks hashes and requires the
registration Terms ID to have an archive. Git review must treat archived files
as append-only: a new approved text receives a new ID and snapshot; changing
an older snapshot or its hash requires explicit investigation. Hash checking
detects accidental changes, but is not an external timestamp or signature.

Before public registration, the operator must approve the exact final Terms
and Privacy text, ID, effective time and source commit. Create new archived
copies, mark them effective only after approval, and verify that the deployed
pages display those exact versions. The current `draft-launch-v1` registration
ID is not an approved launch version. A runtime guard tying activation to the
approved deployed text remains to be designed and verified; the existing
`PUBLIC_REGISTRATION_ENABLED` flag must remain unset meanwhile.

## Material-change notice mechanism: prepared workflow, not active delivery

The owner approved a proposed default of **at least 30 days** of advance
notice through both a website notice and email to registered users. An urgent
security or legal change may use a shorter period with notice when reasonably
possible. No automated bulk legal email, website banner, or durable delivery
ledger exists yet. Draft policy text calls this a proposal, not an active
guarantee. Do not send notices or set an effective date from this document.
`legal/notice-plan.js` validates an approved effective policy ID, both
channels, owner approval reference, and the 30-day window or a named urgent
exception. Its tests use synthetic future dates; it sends nothing.

For an approved future change, the operator should create a private notice
record with policy kind, old and new version IDs/digests, approval and planned
effective times, whether an urgent exception is invoked and why, website
publication time and URL, recipient snapshot criteria and count, send attempts,
provider message IDs, failures/retries, and final reconciliation. Exclude note
text and passwords. Test with synthetic users, verify website and email match
the archived policy, and only then publish the approved notice. A missed email
must be visible to the operator; do not silently treat queued mail as delivered.

The outstanding engineering work is a durable, idempotent notice ledger and
sender plus an accessible website notice. Its exact database and delivery
design should be reviewed alongside the final policy text and hosted role
permissions. Do not reuse the `security_events` retention table for legal
notices without deciding an appropriate legal-record retention policy.
