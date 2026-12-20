# Disaster recovery runbook: backup integrity, rehearsal, RTO/RPO

Status: **tooling rehearsed locally on synthetic data; off-site backup gate
remains OPEN**. This runbook does not attest to any live backup, schedule,
object storage, or Neon restore window. It provisions nothing, restores
nothing live, and promotes nothing. Companion document:
[EncryptedBackupsAndRecovery.md](EncryptedBackupsAndRecovery.md) (bundle
format, proposed schedule/retention, key custody, activation policy). Where
the two overlap, that document governs policy; this one governs the
verification and rehearsal procedure.

The three databases — App, Bible, Commentary — are restored and verified
as one **set**. Cross-project integer references (App → Bible/Commentary
IDs, Commentary → Bible IDs) cannot be enforced by PostgreSQL foreign keys,
so a single-project restore is never declared recovered on its own.

## Recovery objectives: definitions and measurement

**RPO (recovery point objective).** A bundle's recovery point is the
**oldest** of its three per-project snapshot timestamps (the sealed
manifest's `checkedAt` values): the set is only as fresh as its oldest
snapshot. The spread between the three snapshots is the **cross-project
skew** a restore must reconcile. RPO exposure at any instant is that
instant minus the recovery point. The integrity verifier reports recovery
point, skew, and current exposure on every run, and
`--max-age-hours N` turns an over-age bundle into a finding — this is the
alerting hook for the proposed 6-hour schedule (alert if no complete
verified bundle within 7 hours; see the companion document). Until a
schedule is operating, exposure grows unboundedly and no RPO target is
met, whatever the tooling measures.

**RTO (recovery time objective).** The rehearsal measures elapsed time from
rehearsal start (bundle integrity verification) to **verified-ready**
(post-restore integrity, permission, and RLS checks complete), with
per-phase (integrity / restore / post-restore verify) and per-project
(restore / verify) breakdowns. This measures the bundle-to-verified-
databases path in the rehearsal environment only. Durations use a monotonic
clock; RPO exposure uses wall time at rehearsal start. A project's verify
duration begins when its own count/RLS check starts, and the restore checks
all three targets are empty before writing to any target. It does **not** include
bundle download time or
incident detection, operator approval, infrastructure provisioning, role
and grant recreation, secret re-issue, application cutover, or traffic
restoration — each of those adds real time in an incident and must be
budgeted separately. A hosted-environment RTO is not known until a
rehearsal runs against production-sized data on the target platform.

**Measured values (synthetic local rehearsal, 2026-12-19).** Disposable
PostgreSQL 16 cluster on loopback; synthetic sources (App 10 tables / 205
rows, Bible 3 / 503, Commentary 4 / 304; ~26 KB total plaintext archives);
all 8 App RLS tables enabled, forced, with policies; runtime-role
verification enabled. Result: **PASS**, RTO **0.56 s** total (integrity
0.02 s, restore 0.43 s, post-restore verify 0.12 s; per-project restore
0.06–0.07 s), recovery-point skew under 1 s, RPO exposure at rehearsal
start 0.002 h. These numbers prove the procedure end to end; they are
**not** a production RTO/RPO claim — production data volume, network
transfer, and platform provisioning will dominate a real recovery.

## Procedure 1: verify a bundle without restoring

Run after every backup and every upload/download, and before any restore.
No database is contacted and no plaintext is written: artifacts are
stream-decrypted into a discard sink purely to verify the AES-256-GCM tag.

```sh
GNOSIS_BACKUP_KEY_HEX=<from secret manager> \
  npm --prefix backend run db:verify-backup-integrity -- \
  /protected/bundle --max-age-hours 7
```

Checks: sealed manifest authenticates; format supported; all three
projects present; required tables recorded per project with well-formed
row counts; FORCE RLS inventory present; every artifact's SHA-256 matches
the manifest; every artifact authenticates under the key (tamper,
truncation, or wrong key fails closed); recovery point, skew, and age
reported, with the age gate applied. Exit 0 pass, 1 findings, 2
usage/configuration error. `--json` emits the structured report for
alerting pipelines. For archive-level validation as well, also run
`node backend/scripts/db/encrypted-backup.js verify /protected/bundle`,
which additionally runs `pg_restore --list` over each decrypted archive.
A failed bundle is quarantined, never restored; retain the previous good
bundle and alert.

## Procedure 2: isolated restore rehearsal

Run at least monthly, and after backup-tool, schema, encryption-key, or
PostgreSQL-version changes. Targets are three **new, empty, disposable
loopback** databases on an isolated runner; non-loopback targets are
refused before anything is written. Create the runtime roles
(`gnosis_app`, `gnosis_bible_app`, `gnosis_commentary_app` or rehearsal
equivalents) in the disposable cluster first if full runtime-role
verification is wanted — the bundle carries no ACLs (`--no-owner
--no-acl`), so this also rehearses the grant-recreation boundary.

```sh
GNOSIS_BACKUP_KEY_HEX=<from secret manager> \
GNOSIS_RESTORE_APP_URL=postgresql://<restore-role>@127.0.0.1:<port>/app_target \
GNOSIS_RESTORE_BIBLE_URL=postgresql://<restore-role>@127.0.0.1:<port>/bible_target \
GNOSIS_RESTORE_COMMENTARY_URL=postgresql://<restore-role>@127.0.0.1:<port>/commentary_target \
GNOSIS_REHEARSAL_RUNTIME_APP_URL=postgresql://gnosis_app@127.0.0.1:<port>/app_target \
GNOSIS_REHEARSAL_RUNTIME_BIBLE_URL=postgresql://gnosis_bible_app@127.0.0.1:<port>/bible_target \
GNOSIS_REHEARSAL_RUNTIME_COMMENTARY_URL=postgresql://gnosis_commentary_app@127.0.0.1:<port>/commentary_target \
  npm --prefix backend run db:recovery-rehearsal -- \
  /protected/bundle --max-age-hours 7
```

Passwords belong in the secret manager / runner environment, never in
shell history or logs; the tool never prints connection strings, keys, or
row data. The rehearsal refuses to restore a bundle that fails integrity
verification. Sequence: integrity verification → restore App, Bible,
Commentary (each target must be empty) → row counts and FORCE RLS flags
checked against the sealed manifest → cross-project reference checks →
structural permission/RLS checks (no PUBLIC grants, no default ACLs
beyond the owner, all 8 App RLS tables enabled + forced with policies,
manifest FORCE tables still forced) → full runtime-role verification per
project when runtime URLs are supplied (role attributes, memberships,
PUBLIC/default grants, forbidden and sensitive UPDATE pairs, read-only
Bible/Commentary, RLS ownership/bypass — the `db:verify-security` checks
from PR #539) → RPO/RTO report. Exit 0 pass, 1 findings, 2
usage/configuration error; `--json` for structured evidence.

Record for each rehearsal: date, bundle ID, recovery point and skew, RPO
exposure at start, per-phase and per-project timings, check results, and
PostgreSQL/tool versions. Keep sanitized evidence only; dispose of the
drill databases and temporary artifacts afterwards. Restored personal
data must not be retained outside the protected drill environment.

## Procedure 3: incident recovery (approval-gated)

Nothing in this section is authorized by merging this tooling. Each step
marked **[Yonatan]** requires Yonatan's explicit approval at the time.

1. Declare the incident, freeze application writes/imports where possible,
   and record the timeline. Decide Neon point-in-time recovery (inside its
   **verified** restore window, checked per project in the console) versus
   independent-bundle restore; a coordinated three-project recovery needs
   one consistent recovery point either way. **[Yonatan: recovery path]**
2. Select the newest bundle that passes Procedure 1 with an acceptable
   age; note its recovery point, skew, and the resulting data-loss window.
   **[Yonatan: bundle / recovery point]**
3. Provision isolated recovery targets. Creating or deleting Neon
   branches, any hosted restore, and any infrastructure provisioning are
   operator actions. **[Yonatan: provisioning]**
4. Restore the three projects as a set (Procedure 2 mechanics; hosted
   targets only under the approved plan — the rehearsal tool itself
   refuses non-loopback targets, so a hosted restore uses the approved
   operator procedure, not this script pointed at production).
5. Recreate roles and grants (the bundle carries none), re-issue
   environment secrets, and verify MFA encryption-key versions. Run
   `npm --prefix backend run db:verify-security` as the real runtime
   roles against the recovered databases; all checks must pass before
   traffic. Confirm migration histories and sequence ownership.
6. Reconcile cross-project references and the snapshot skew window;
   revoke restored sessions and recovery credentials as appropriate to
   the incident before accepting traffic.
7. Cut over only on explicit approval. **[Yonatan: cutover / Production]**
   Registration stays closed and Production unchanged until separately
   approved.
8. Preserve the incident timeline, bundle ID, snapshot timestamps,
   verification output, measured RPO/RTO, and the cutover decision;
   dispose of drill artifacts and rotate credentials per the incident
   plan.

## Remaining gate

The Phase 5 launch gate remains **FAIL** until an approved off-site
schedule is operating, an uploaded encrypted bundle from all three
authorized sources is demonstrated, an isolated restore from that
uploaded bundle completes with recorded RPO/RTO, privacy retention is
reconciled, and independent security and QA sign-off is obtained. This
runbook and its tooling are the rehearsal and verification layer, not
evidence that production backups exist.
