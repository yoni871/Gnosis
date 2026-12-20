# Dedicated backup identity: design

Status: **design only, inactive.** No role has been created, no grant
applied, no schedule enabled. Every hosted step below is an
owner-approval gate. This document specifies the identity that
`docs/EncryptedBackupsAndRecovery.md` requires ("dedicated backup
identity with SELECT on all project tables and effective BYPASSRLS on
the App project's FORCE RLS tables") and that the Phase 5 operational
verification (requirement 1, 2026-12-20) found missing: today the
only role that can run `encrypted-backup.js` against App is
`neondb_owner`, because the tool refuses a source role that cannot
bypass FORCE RLS (`encrypted-backup.js` inventory check). Running
scheduled backups as the owner would put a credential that can alter
schema, grants, and RLS on the backup host. This design avoids that.

## Shape: one role per project database

Three separate roles, one in each Neon project, so a leaked backup
credential reaches one database, read-only:

| Database | Role name | BYPASSRLS |
|---|---|---|
| App | `gnosis_backup_app` | yes (FORCE RLS tables) |
| Bible | `gnosis_backup_bible` | no |
| Commentary | `gnosis_backup_commentary` | no |

Preview and Production get distinct roles with distinct passwords
(same names, different branches/projects); a Preview backup
credential must never authenticate to Production.

Role attributes (all three):

```sql
CREATE ROLE gnosis_backup_app
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS
  CONNECTION LIMIT 2;
-- Bible/Commentary: same, with NOBYPASSRLS.
```

- `LOGIN` — the runner connects directly (direct endpoint, not the
  pooler; `encrypted-backup.js` already refuses pooler hosts).
- No superuser/CREATEDB/CREATEROLE/REPLICATION; no memberships in any
  other role; no ADMIN OPTION anywhere.
- `CONNECTION LIMIT 2` — the runner holds one snapshot connection
  plus the `pg_dump` connection per project.
- Statement timeout is set by the tool client-side; optionally also
  `ALTER ROLE ... SET statement_timeout` as a backstop, sized above
  the longest table dump.

## Exact grants per database

The backup reads every public table (`pg_dump --format=custom
--no-owner --no-acl`) and counts rows for the manifest. It needs
SELECT on all current tables and on tables created later, plus
schema USAGE and database CONNECT (explicit, so the PUBLIC-rights
operator step in `docs/DatabasePermissions.md` cannot break it).
It needs nothing else: no INSERT/UPDATE/DELETE, no sequence rights
(`pg_dump` reads sequence state via SELECT on the sequence — include
sequences), no function EXECUTE, no ownership.

```sql
-- Per database, as owner (role name varies by project):
GRANT CONNECT ON DATABASE neondb TO gnosis_backup_app;
GRANT USAGE ON SCHEMA public TO gnosis_backup_app;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO gnosis_backup_app;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO gnosis_backup_app;
-- Future tables/sequences created by the owner:
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
  GRANT SELECT ON TABLES TO gnosis_backup_app;
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
  GRANT SELECT ON SEQUENCES TO gnosis_backup_app;
```

Notes:

- Default privileges are keyed to the creating role. Migrations run
  as `neondb_owner`, so `FOR ROLE neondb_owner` covers future tables.
  If a table is ever created by another role, the backup manifest
  count check fails closed (missing SELECT → dump error), which is
  the desired behaviour; re-run the `GRANT SELECT ON ALL TABLES`
  line after any such change.
- The `gnosis_archive` schema (App) is owner-only today and is not
  part of the backup set; no grant there. If archived data ever needs
  backup coverage, that is a separate owner decision.
- Migration-history tables are included by `ALL TABLES`, which the
  restore verification wants (pgmigrations comparison).

## BYPASSRLS: necessity and scope

App has 8 FORCE-RLS tables. `pg_dump` runs with `row_security=off`
by default and **fails** rather than silently omitting rows it cannot
see; the tool additionally refuses up front. The alternatives are all
worse: `--enable-row-security` produces an incomplete backup that
looks successful; a temporary NO FORCE window on the live source
changes production security posture during the backup; owner-run
backups put the owner credential on the backup host.

So the App backup role holds BYPASSRLS. Scope honestly: BYPASSRLS is
database-wide, not per-table — the role can read every row of every
table it has SELECT on, which is the whole App database. That is
inherent to a complete backup. The containment is everything else:
SELECT-only, no write, no DDL, no role administration, one database,
connection limit, credential only on the backup host, encrypted
output. Bible/Commentary have no RLS tables and get NOBYPASSRLS.

The runtime roles remain NOBYPASSRLS; nothing here changes them.
`db:verify-security` run as a backup role would (correctly) FAIL its
runtime checks — it verifies runtime posture, not backup posture.
Backup-role verification is the audit SQL Q1/Q2/Q3 read as owner:
attributes as above, no memberships, SELECT-only grants.

## How the tooling uses it

No code change is required. `encrypted-backup.js` already:

- accepts a non-superuser source role with BYPASSRLS (the inventory
  check is `rolsuper OR rolbypassrls`);
- reads per-project URLs from `GNOSIS_BACKUP_APP_URL`,
  `GNOSIS_BACKUP_BIBLE_URL`, `GNOSIS_BACKUP_COMMENTARY_URL` — these
  become the backup-role URLs, distinct from every runtime URL;
- requires `GNOSIS_BACKUP_ALLOW_REMOTE=1`, direct endpoint, and
  `sslmode=verify-full` for remote sources;
- never prints URLs or passwords.

`run-independent-backup.js` (inactive runner) consumes the same env
shape. Restore targets stay loopback-only and never use the backup
identity.

## Credential custody and rotation

- Passwords generated per role per environment, stored only in the
  approved secret manager and injected into the backup host's
  protected environment (the `ops/backup/` examples). Never in Git,
  logs, chat, or the Neon console history beyond creation.
- The backup key (`GNOSIS_BACKUP_KEY_HEX`) and the database
  passwords are separate secrets with separate custody: the host
  needs both to run, but rotation and recovery access are decided
  separately (existing key-custody rules in
  `docs/EncryptedBackupsAndRecovery.md` stand).
- Rotation: `ALTER ROLE ... PASSWORD` as owner, update the secret
  manager, run one manual backup + integrity verification, confirm
  the old password no longer authenticates. Rotate on host
  compromise, personnel change, or at least annually. Rotation does
  not affect existing bundles (they are encrypted under the backup
  key, not the database password).
- Revocation is one statement per database
  (`ALTER ROLE ... NOLOGIN` to freeze, `DROP ROLE` after revoking
  grants to remove) and does not affect runtime traffic.

## Hosted activation steps (each an owner gate)

1. **Owner decision**: dedicated identity (this design) vs owner-run
   backups. Nothing proceeds without it.
2. Create the three roles + grants on **Preview** branches; verify
   with audit Q1/Q2/Q3 and a manual encrypted backup of Preview +
   `verify-backup-integrity` + isolated rehearsal restore.
3. Provision the backup host/destination and secret injection
   (existing Phase 5 PR 4 design); manual run end-to-end.
4. Enable the schedule (separate approval; Phase 5 backup/restore
   gate criteria still apply — off-site schedule active, uploaded
   bundle demonstrated, isolated restore, RPO/RTO recorded, privacy
   retention reconciled, independent sign-off).
5. Repeat role creation on Production at Production activation, with
   distinct passwords; verify Preview credentials cannot
   authenticate to Production (expected failure, recorded).

Until step 4, backups remain inactive and the Phase 5 backup/restore
gate remains FAIL/separate. This design does not change that.
