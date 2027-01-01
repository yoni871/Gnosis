# Cross-database data-integrity checks (Phase 5 PR 3)

Scheduled, **read-only** integrity checks across the three Neon
projects (App, Bible, Commentary), with sanitized reporting and
alerts. PostgreSQL cannot enforce foreign keys across projects, and
several App tables reference Bible/Commentary ids as plain integers,
so referential drift is otherwise invisible until a user hits it.

**Status: code only — NOT ACTIVATED.** Merging this PR activates
nothing: the env gate defaults off, the migration ships as a file
only (applied later by the operator under separate approval), and
the Vercel schedule stays inert behind the gate. No hosted database
was touched by this work.

## Sanitization rules (stable)

- Every check returns only a fixed check id, a
  `pass` / `fail` / `error` status, and a violation **count**.
- No row data, user ids, email addresses, note/bookmark/highlight
  content, or secrets ever leave the query layer — not in the HTTP
  response, the run ledger, logs, or alert emails.
- The ledger `report` JSONB holds exactly the per-check
  `{id, status, violations}` array.
- Alert emails are fixed text per kind (no counts beyond the kind).

## Check catalogue

App checks run through the owner `SECURITY DEFINER` function
`data_integrity_app_checks(integer[])` (migration
`20261222000000_data-integrity-runs.sql`), **not** direct
runtime-role SELECTs: `notes`, `bookmarks`, `highlights`,
`user_reading_state`, `user_mfa`, and `mfa_recovery_codes` sit
behind FORCE row-level security scoped to `app.user_id`, so a
context-free runtime count would silently see zero rows and report
a false pass. The function runs the fixed catalogue as its owner
and **fail-closed raises unless the owner effectively bypasses RLS**
(`rolbypassrls` or superuser): a mis-provisioned owner produces
check errors and alerts, never a silent pass. The runtime role
stays `NOBYPASSRLS`, holds `EXECUTE` only, and cannot read other
users' rows through this path. Its single argument is the Bible
book-id catalogue (reference ids) for the cross-database check; it
accepts no table name or predicate.

| Check id | Meaning |
| --- | --- |
| `app.orphan_notes` | `notes.user_id` not in `users` |
| `app.orphan_bookmarks` | `bookmarks.user_id` not in `users` |
| `app.orphan_highlights` | `highlights.user_id` not in `users` |
| `app.orphan_reading_state` | `user_reading_state.user_id` not in `users` |
| `app.orphan_sessions` | `auth_sessions.user_id` not in `users` |
| `app.orphan_refresh_tokens` | `auth_refresh_tokens.session_id` not in `auth_sessions` |
| `app.duplicate_emails` | `lower(email)` duplicate groups in `users` (case variants the UNIQUE constraint allows) |
| `app.orphan_mfa` | `user_mfa` + `user_passkeys` + `mfa_recovery_codes` rows without a user (one combined check) |
| `bible.orphan_chapters` | `bible_chapters` with null/missing `book_id` |
| `bible.orphan_verses` | `bible_verses` with null/missing `chapter_id` |
| `bible.empty_chapters` | chapters with zero verses |
| `bible.book_count` | `bible_books` count differs from 66 (violations = absolute difference) |
| `commentary.orphan_entries` | `commentary_entries` whose commentary is missing, or whose commentary names a source that is missing (NULL `source_id` is schema-legal, not a violation) |
| `commentary.book_count` | Commentary `bible_books` copy count differs from 66 |
| `cross.book_alignment` | Bible vs Commentary `bible_books` id sets differ (violations = symmetric-difference size) |
| `cross.user_passage_books` | distinct `book_id` values in notes/bookmarks/highlights/reading state absent from the Bible catalogue |

Bible/Commentary checks are direct read-only count queries on their
pools (no per-user rows, no RLS there). Pools may be one shared
Pool when project URLs match; checks still run per project and
report per project. A query error marks that check `error`
(overall fail) and never silently discards the run. Overall `ok`
means every check passed. Pool statement timeouts (10 s) apply;
checks are anti-join counts, no content scans.

Known limit: `commentary_entries.book_id` and
`user_reading_state.commentary_id` are plain-integer cross-project
references not covered by this catalogue; adding checks is a
follow-up decision, not silently assumed here.

## Endpoints

Both fail closed unless `DATA_INTEGRITY_CRON_ENABLED` is exactly
`true` AND the route's own Bearer secret matches (timing-safe,
≥ 32 chars). Both sit behind the DB-backed `data_integrity_ip`
rate limit (10/hour/IP) before the bearer check, and under
`/api/internal` with `private, no-store`.

- `GET /api/internal/data-integrity` — run endpoint. Accepts ONLY
  `CRON_SECRET` (held by Vercel Schedules). Runs the catalogue,
  records the run via `record_data_integrity_run(...)`, and
  returns 200 only when every check passed and no missed-run gap
  was found; 500 on failing/errored checks, a previous-success gap
  over 36 hours, or any run failure. Response: counts, booleans,
  and the sanitized per-check array only.
- `GET /api/internal/data-integrity/health` — dead-man's switch
  for an external monitor. Accepts ONLY
  `DATA_INTEGRITY_HEALTH_SECRET`; `CRON_SECRET` is rejected here
  and the health secret cannot invoke a run (cross-credential 403
  both ways). 200 only when the latest recorded run is `ok` and
  finished within 36 hours; 500 otherwise (never ran, latest run
  failed, stale, or query failure). Sanitized timestamps/booleans
  only.

## Alerts

Fixed-text email via Resend (`backend/src/utils/dataIntegrityAlerts.js`),
only when `RESEND_API_KEY` + `EMAIL_FROM` are configured in that
environment; destination `DATA_INTEGRITY_ALERT_EMAIL` or the
default operations mailbox. Never throws.

| Kind | Meaning |
| --- | --- |
| `checks-failed` | a recorded run had failing or errored checks |
| `missed-run` | previous-success gap over 36 hours |
| `run-failed` | the run failed before recording a result |

The external health checker (below) covers a scheduler that never
fires; these alerts cover failures the endpoint itself observes.

## Operator activation sequence (separate approval, per environment)

Nothing below is done by merging the PR.

1. **Verify the function owner.** Confirm the migration owner role
   in that environment effectively bypasses RLS (`rolbypassrls` or
   superuser in `pg_roles`). If it does not, do not enable: the
   App checks will error by design. Provisioning a suitable owner
   is an operator decision; the runtime role must remain
   `NOBYPASSRLS`.
2. **Apply the migration** `20261222000000_data-integrity-runs.sql`
   to the App project through the normal migration path.
3. **Grants** (runtime role only; no GRANT statements live in the
   migration, by repo convention):

   ```sql
   GRANT EXECUTE ON FUNCTION data_integrity_app_checks(INTEGER[]) TO gnosis_app;
   GRANT EXECUTE ON FUNCTION record_data_integrity_run(TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER, JSONB) TO gnosis_app;
   GRANT SELECT ON data_integrity_runs TO gnosis_app;
   ```

   No INSERT/UPDATE/DELETE on the ledger for the runtime role:
   runs are appended only through the definer function.
4. **Env vars** (per environment): `DATA_INTEGRITY_CRON_ENABLED=true`,
   `CRON_SECRET` (≥ 32 chars, scheduler-only; already set where
   retention runs), `DATA_INTEGRITY_HEALTH_SECRET` (≥ 32 chars,
   distinct value, monitor-only), optionally
   `DATA_INTEGRITY_ALERT_EMAIL`. Redeploy that environment.
5. **Enable the schedule** for that environment only (Vercel
   Schedules: static `data-integrity` in `backend/vercel.json`,
   daily 04:17 UTC, `GET /api/internal/data-integrity`). Preview
   schedules start inactive; Production stays inert behind the env
   gate until separately enabled there — a promotion decision, not
   part of this PR.
6. **Wire the external health checker** independent of Vercel
   Schedules (operator's choice) to poll
   `GET /api/internal/data-integrity/health` at least every
   6 hours with `DATA_INTEGRITY_HEALTH_SECRET` as the Bearer token
   (never `CRON_SECRET`) and alert the operations mailbox on
   non-200/timeout. Without it, monitoring is incomplete.
7. **Verify**: an unauthorized call returns 403; a manual schedule
   invocation records one ledger row; health returns 200; the
   cross-credential calls return 403 both ways; registration state
   is unchanged.

## Failure response

- `checks-failed`: read the latest ledger `report` (counts by check
  id only). Investigate with owner tooling under the usual
  approvals; the checks themselves never repair data.
- `missed-run` / health 500: check the schedule's enabled state,
  the env gate, and deployment health before assuming data drift.
- `run-failed`: check function existence/grants and the owner
  BYPASSRLS prerequisite first — that failure mode is deliberate.
- Rollback/disable: remove or rename the enable/secret env vars
  (endpoints fail closed immediately); schema rollback is the
  migration Down section (drops both functions and the ledger).
