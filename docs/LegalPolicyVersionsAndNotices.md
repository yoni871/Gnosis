# Legal versions and material-change notice preparation

`legal/policy-records.json` records separately versioned Terms and Privacy
source snapshots, a SHA-256 digest, status, and effective time. The two
launch-v1 records are **effective** (printed effective date December 19,
2026; `effectiveAt: 2026-12-20T03:11:43.638Z`; published upon merge of
PR #527 to main under owner approval 2026-12-19 9:11 PM CST, main/Preview,
registration disabled); the two older records remain draft archives with
no claim of legal effect.
`node --test legal/check-policy-records.test.js` checks hashes and requires the
registration Terms ID to have an archive. Git review must treat archived files
as append-only: a new approved text receives a new ID and snapshot; changing
an older snapshot or its hash requires explicit investigation. Hash checking
detects accidental changes, but is not an external timestamp or signature.

For any future version, the operator must approve the exact final Terms
and Privacy text, ID, effective time and source commit before public
registration relies on it. Create new archived copies, mark them effective
only after approval, and verify that the deployed pages display those exact
versions. The current registration ID is the approved `launch-v1` (above);
`draft-launch-v1` is a superseded draft archive. Publication does not
enable registration: the existing `PUBLIC_REGISTRATION_ENABLED` flag must
remain unset until registration enablement is separately approved with its
own gates.

## Material-change notice mechanism: prepared workflow, not active delivery

The owner approved a proposed default of **at least 30 days** of advance
notice through both a website notice and email to registered users. An urgent
security or legal change may use a shorter period with notice when reasonably
possible. The operator-only sender and website banner are implemented in
the repository, but no notice is active. The durable notice/delivery
evidence ledger below is implemented but not Production-activated. Draft
policy text calls this a proposal, not an active guarantee. Do not send
notices or set an effective date from this document.
`legal/notice-plan.js` validates an approved effective policy ID, both
channels, owner approval reference, and the 30-day window or a named urgent
exception. Its tests use synthetic future dates; it sends nothing.

For an approved future change, the operator should keep a private notice
plan record with policy kind, old and new version IDs/digests, approval and
planned effective times, whether an urgent exception is invoked and why,
website publication time and URL, recipient snapshot criteria and count, and
final reconciliation. Delivery evidence itself goes in the pseudonymous
ledger below (hashed provider references only). Exclude note text,
passwords, names, and raw email addresses from evidence. Test with synthetic
users, verify website and email match the archived policy, and only then
publish the approved notice. A missed email must be visible to the operator;
do not silently treat queued mail as delivered.

The repository now contains an operator-only sender
(`backend/scripts/send-legal-notice.js`) and an accessible site banner.
`legal/active-notices.json` is empty, so neither displays nor sends a
notice today. The banner appears only for a matching **effective** archive
and only between the approved notice and effective times. A future notice
entry must contain `kind`, `version`, `noticeAt`, `effectiveAt`,
`ownerApprovalRef`, `website: true`, and `email: true`; it must be reviewed
with the exact archived text. The registration flag remains independent
and disabled.

For a future owner-approved change, add the reviewed notice entry, build
and deploy the site through the normal separately approved process, then
verify the banner and policy content at the actual hosted URL. Prepare a
private plan JSON with the same fields plus `channels: ["website",
"email"]`; do not commit the approval record or recipient addresses.
The manual sender requires `LEGAL_NOTICE_SEND_ENABLED=true`,
`LEGAL_NOTICE_WEBSITE_VERIFIED=true`,
`LEGAL_NOTICE_OWNER_APPROVAL_REF` equal to the plan's approval reference,
`LEGAL_NOTICE_OPERATOR_DATABASE_URL` (table-owner credential),
`LEGAL_NOTICE_SUBJECT_KEY` (stable, randomly generated 64-hex secret),
`FRONTEND_URL` (approved HTTPS site), and the existing Resend email
configuration. Run `node backend/scripts/send-legal-notice.js
<private-plan.json>` from the repository root only after those checks.
No API route or schedule invokes it. Missing or malformed settings fail
closed. Do not put the operator credential or subject key in the web
runtime environment.

The sender queries every account with an email address, including unverified
accounts and accounts predating Terms acceptance, and derives a stable pseudonymous UUID using the
operator-held HMAC key. Keep that key stable for retries; do not rotate
it during an open campaign. It records website publication and each email
attempt through the existing append-only evidence function. A successful
provider response is recorded as **sent**, not delivered; delivery must be
reconciled separately from provider evidence. Failed attempts remain
visible and are skipped by default on reruns; an operator can set
`LEGAL_NOTICE_RETRY_FAILURES=true` after reviewing them. [Resend idempotency
keys](https://resend.com/blog/engineering-idempotency-keys) reduce duplicate
sends on short retries, but provider deduplication lasts only 24 hours. If
the script stops after provider acceptance but before ledger
write, the delivery state is uncertain: reconcile provider records before
rerunning, especially after 24 hours. Inspect counts and failures before
claiming completion. The sender refuses ordinary delivery with less than
30 days remaining; urgent security/legal exceptions require an approved
reason in the plan. The ledger and its retention remain separate from
`security_events` and are unchanged here.

## Legal evidence retention (owner decisions, 2026-12-18)

Migration `20261219000000_legal-evidence-retention.sql` implements the
approved 4-year retention for two minimal, pseudonymous evidence kinds:

- **Terms acceptance** (`legal_acceptance_evidence`): accepted version,
  acceptance timestamp, random `subject_ref` UUID, and the
  account-deletion timestamp that starts the 4-year clock. Created by
  trigger in the registration transaction; existing acceptances are
  backfilled. Account deletion removes the only subject-to-account
  mapping (`user_terms_acceptances` cascade) and stamps the clock.
- **Legal notice/delivery** (`legal_notice_evidence`): policy
  kind/version, channel (`website`/`email`), delivery status
  (`published`/`sent`/`delivered`/`failed`), database timestamp,
  pseudonymous `subject_ref` for email notices, and a SHA-256 hash of
  any provider message reference. Appended only through
  `record_legal_notice_evidence(...)` (backend helper
  `backend/src/utils/legalEvidence.js`, which rejects identifying
  fields). Retained 4 years from the notice timestamp.

Neither table has columns for names, raw email addresses, IP addresses,
user ids, or study content. Access is restricted: the runtime role
receives **no table privilege** on either evidence table or on
`legal_evidence_holds` (RLS enabled with no policy, so even a mistaken
grant is default-denied), and exactly two EXECUTE grants. There is no
runtime read, update, delete, anonymize, or hold-placement path.

Automated expiration mirrors the Step 5 security-event sweep: Vercel
Schedule `legal-evidence-retention` (daily 03:47 UTC) calls
`GET /api/internal/legal-evidence-retention`, which runs the
owner-owned `purge_legal_evidence()` (no caller-supplied predicate;
strict 4-year cutoff on database time; run ledger in
`legal_evidence_retention_runs`; sanitized alerts). It is fail-closed
behind its own gate, `LEGAL_EVIDENCE_RETENTION_CRON_ENABLED` exactly
`true`, plus `CRON_SECRET`; the read-only health endpoint
`GET /api/internal/legal-evidence-retention/health` uses the separate
health secret. Unheld evidence more than 30 days past its 4-year point
before a sweep is reported as overdue for that sweep (`overdue_before`,
a missed-run signal that also alerts); held rows are never overdue.
The health endpoint instead reads `overdue_after` — the same check
computed by the purge after its deletions and stored in the run
ledger — so a sweep that cleaned up a breach reports healthy
immediately, not at the next daily run. Health is 200 only when a
sweep succeeded within 36 hours and the latest sweep's `overdue_after`
is false.

### Legal holds (narrowly scoped, operator-only)

`legal_evidence_holds` rows are placed and released only by the
operator as table owner — never by the runtime role. Each hold covers
exactly one evidence row (`evidence_kind` + `evidence_id`), carries a
reason category (`litigation`, `regulatory`, `dispute`,
`investigation`; no free text), a mandatory review date, and an expiry
at most one year out. One active (unreleased, unexpired) hold per
evidence row. An
unexpired, unreleased hold blocks the purge for that row only;
releasing (`released_at`) or expiry makes it purgeable on the next
run. Renewal after release **or expiry** is a new operator decision:
inserting a fresh hold succeeds once the previous hold has expired,
without first stamping `released_at` on the lapsed row (a trigger,
not a partial unique index, enforces one active — unreleased and
unexpired — hold per evidence row, since an index predicate cannot
use `now()`; concurrent placements for the same row are serialized
with an advisory lock). Hold records themselves expire 4 years after release/expiry. Keep the
underlying legal matter details in the private operator record, not
in this repository or the database.

### Operator activation per environment (Preview complete 2026-12-18; Production pending)

Preview activation completed 2026-12-18: migration `20261219000000`
applied (history 21 rows), exact grants with zero PUBLIC privileges, daily
03:47 UTC `legal-evidence-retention` schedule Active, automated run
verified (ledger row 2, deleted 0/0, health 200, cross-credential 403 both
ways), registration disabled. Production activation has not been performed
and remains a separate owner-approved step; for Production (and any future
environment), in order: apply the migration, apply exactly
these grants to that environment's runtime role, verify the runtime
role still has no evidence-table privilege, set
`LEGAL_EVIDENCE_RETENTION_CRON_ENABLED=true` with the existing
`CRON_SECRET`/health secret, enable the `legal-evidence-retention`
schedule for that environment, invoke once, and verify the ledger row
and health endpoint. Wire the external health checker to poll the
legal-evidence health endpoint **every 6 hours** (the same cadence as
the security-event health check; it may poll both). All four retention
endpoints (both sweeps, both health checks) share one DB-backed
`retention_ip` rate-limit bucket of **10 requests/hour/source IP**, and
every request — successful or not — spends from it, so the checker
must not poll aggressively: every 6 hours per endpoint spends at most
2 of the 10 hourly slots in the worst hour (one poll of each health
endpoint from the same checker IP, plus the daily sweeps when they
coincide), leaving headroom for manual verification retries. Do not
poll either health endpoint more often than every 30 minutes from one
IP (that alone would spend 4/hour combined); a 5-minute cadence would
exhaust the bucket and return 429s that look like outages.
Preview activation is complete (2026-12-18, above); Production activation
and verification remain separate owner-approved steps and pending, and
registration stays closed/disabled meanwhile.

```sql
GRANT EXECUTE ON FUNCTION purge_legal_evidence() TO gnosis_app;
GRANT EXECUTE ON FUNCTION record_legal_notice_evidence(TEXT,TEXT,TEXT,UUID,TEXT,TEXT) TO gnosis_app;
GRANT SELECT ON legal_evidence_retention_runs TO gnosis_app;
-- No grants on legal_acceptance_evidence, legal_notice_evidence,
-- or legal_evidence_holds.
```

#### Verifying runtime denial (required; do not use a SET ROLE write probe)

Verify denial from the privilege catalog, as the table owner, with
`has_table_privilege` / `has_function_privilege`. This is
non-mutating, does not depend on the owner being a member of the
runtime role, and cannot false-pass. Substitute that environment's
runtime role name(s) (Production: `gnosis_app`; Preview also
`gnosis_preview_app_next`) and require **every** value below to match
exactly; any mismatch stops activation. The `*_any` probes cover
**all seven** table privileges
(`SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER`) — a
four-privilege probe could false-pass a mistaken
`TRUNCATE`/`REFERENCES`/`TRIGGER` grant — and the PUBLIC checks
cover table, column-level, and function `EXECUTE` privileges
(counting only `information_schema.table_privileges` misses column
grants and PUBLIC `EXECUTE` on the `SECURITY DEFINER` functions):

```sql
SELECT r AS runtime_role,
  has_table_privilege(r, 'public.legal_acceptance_evidence',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AS acceptance_any,                                  -- must be false
  has_table_privilege(r, 'public.legal_notice_evidence',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AS notice_any,                                      -- must be false
  has_table_privilege(r, 'public.legal_evidence_holds',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AS holds_any,                                       -- must be false
  has_table_privilege(r, 'public.legal_evidence_retention_runs',
    'SELECT') AS ledger_select,                         -- must be true
  has_table_privilege(r, 'public.legal_evidence_retention_runs',
    'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AS ledger_write_any,                                -- must be false
  has_function_privilege(r, 'public.purge_legal_evidence()',
    'EXECUTE') AS purge_execute,                        -- must be true
  has_function_privilege(r,
    'public.record_legal_notice_evidence(text,text,text,uuid,text,text)',
    'EXECUTE') AS record_execute                        -- must be true
FROM unnest(ARRAY['gnosis_app']) AS r;
-- Zero PUBLIC table privileges on all four legal_* tables:
SELECT count(*) AS public_table_privileges  -- must be 0
FROM information_schema.table_privileges
WHERE table_schema = 'public' AND grantee = 'PUBLIC'
  AND table_name LIKE 'legal\_%';
-- Zero PUBLIC column-level privileges (not covered above):
SELECT count(*) AS public_column_privileges  -- must be 0
FROM information_schema.column_privileges
WHERE table_schema = 'public' AND grantee = 'PUBLIC'
  AND table_name LIKE 'legal\_%';
-- Zero PUBLIC EXECUTE on the SECURITY DEFINER functions. A NULL
-- proacl means default PUBLIC EXECUTE and must also fail:
SELECT count(*) AS public_function_privileges  -- must be 0
FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
WHERE ns.nspname = 'public'
  AND p.proname IN ('purge_legal_evidence',
                    'record_legal_notice_evidence')
  AND (p.proacl IS NULL OR EXISTS (
    SELECT 1 FROM aclexplode(p.proacl) a
    WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'));
-- Exact runtime grants: the ONLY runtime table privilege on any
-- legal_* table is SELECT on the ledger, per runtime role, and
-- there are no runtime column-level privileges:
SELECT grantee, table_name, privilege_type
FROM information_schema.table_privileges
WHERE table_schema = 'public' AND table_name LIKE 'legal\_%'
  AND grantee IN ('gnosis_app')  -- add Preview role where applicable
ORDER BY 1, 2, 3;
-- must return exactly one row per runtime role:
--   <role> | legal_evidence_retention_runs | SELECT
SELECT count(*) AS runtime_column_privileges  -- must be 0
FROM information_schema.column_privileges
WHERE table_schema = 'public' AND table_name LIKE 'legal\_%'
  AND grantee IN ('gnosis_app');  -- add Preview role where applicable
-- RLS flags exactly as built: ENABLED (no FORCE, no policy) on
-- acceptance/notice/holds; no RLS on the ledger table:
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class
WHERE relname LIKE 'legal\_%' AND relkind = 'r'
ORDER BY 1;
--   legal_acceptance_evidence    | true  | false
--   legal_evidence_holds         | true  | false
--   legal_evidence_retention_runs| false | false
--   legal_notice_evidence        | true  | false
-- Function ACL: both functions SECURITY DEFINER, owned by the
-- table owner, proacl present (NULL = default PUBLIC EXECUTE),
-- no PUBLIC entry ('=X/...'), EXECUTE granted to each runtime
-- role ('<role>=X/...') and to no one else:
SELECT p.proname, p.prosecdef,
       pg_get_userbyid(p.proowner) AS owner, p.proacl::text AS acl
FROM pg_proc p
WHERE p.proname IN ('purge_legal_evidence',
                    'record_legal_notice_evidence')
ORDER BY 1;
```

A verification script must **assert** every expected outcome above
(including migration-history count/last migration and object
existence for that environment) and **exit nonzero on any
mismatch**; printing values without asserting them is not
verification.

Do **not** verify denial by `SET ROLE <runtime_role>` followed by a
write probe such as `INSERT INTO legal_evidence_holds DEFAULT
VALUES`. That probe is defective in both directions: if an `INSERT`
grant were mistakenly present, the statement still fails — on the
holds table's `NOT NULL` columns (SQLSTATE 23502), not on privilege
(42501) — so a script that prints "DENIED" for any error reports a
false pass exactly when the grant is wrong; and if the columns ever
gained defaults, the "verification" would insert a real hold row
into the environment being verified. `SET ROLE` also only works
while the operator role happens to be a member of the runtime role,
so it breaks (or tempts a membership grant) if that membership is
ever tightened. The same applies to read probes under `SET ROLE`:
a `SELECT` that returns zero rows may be RLS default-deny masking a
present grant, not proof the grant is absent. If a live denial
demonstration is wanted in addition to the catalog check, connect
as the runtime role itself (its own credential, not `SET ROLE`
from the owner), run only `SELECT count(*)` against the three
evidence/hold tables, require SQLSTATE 42501 for each, and require
the ledger `SELECT` to succeed; never issue a write as a probe, and
treat any other outcome — including success with zero rows — as a
failed verification. A verification script must assert these
expected outcomes and exit nonzero on any mismatch; printing
ALLOWED/DENIED lines without asserting them is not verification.
