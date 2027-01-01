# CI and dependency security remediation

Audit F05/F07 scope. Review-only source changes, no deployment, infrastructure,
branch-rule updates or migration-tool dependency changes.

- The existing CI workflow already covers main and production and uses Node
  22.23.4. Hosted runtime patch levels remain unverified.
- A weekly/PR dependency gate scans backend, frontend and offline-importer
  lockfiles. It fails closed on registry/parse errors, unrecognized severity,
  and new moderate-or-higher findings. Regression tests prove exception scope,
  expiration and rejection of new/high advisories.
- Four pre-existing backend advisory records were temporarily tracked through
  November 23, 2026, limited to two exact advisory URLs and moderate severity;
  they were removed when PR #449 emptied the exceptions file (merged
  December 7, 2026).
  This deadline is a tracking mechanism, not production risk acceptance. The
  migration/nodemon toolchain must be fixed with Muse 1 before that date or the
  gate fails. Reviewed migration-tool major overrides are applied
  (backend glob ^14.0.2, minimatch ^11.0.5); the lockfile resolves the
  patched versions (glob 14.0.6, minimatch 11.0.8).
- Frontend Vite/ESLint and affected transitive packages are patched; the lockfile
  is re-audited after a clean isolated install. A frontend-only minimatch 11
  override repairs ESLint/config-array's still-vulnerable major constraint.
  Build/tests validate compatibility; remove this override once upstream
  constraints include a patched major. No backend lockfile is changed.
- CodeQL uses the official v4 action pinned to an immutable upstream commit,
  JavaScript security-extended queries, no-build mode, and narrowly scoped
  security-events upload permission. Checkout credentials are not persisted.
- Dependabot is configured for weekly npm and action version updates across all
  three package roots. Security update PRs also require GitHub's Dependabot
  security updates setting to be enabled; this PR does not change that setting.

Existing branch protections, required checks/review policy, GitHub secret-
scanning enablement, CodeQL service availability, and release/promotion settings
must be verified by an authorized repository operator. Merely adding a workflow
cannot establish that those controls are enabled or required. No workflow deploys.

Frontend lint is not a required CI check. The production build and test matrix
remain the compatibility gates for these dependency changes.

References: [Node 22.23.4 security release](https://nodejs.org/en/blog/release/v22.23.4),
[official CodeQL action](https://github.com/github/codeql-action).
