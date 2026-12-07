# Backend advisory remediation

The four backend advisory records were propagated from two underlying
issues in glob and minimatch (migration/dev tooling):

- GHSA-g3hv-75wg-m249 (minimatch, CVE-2026-118764): asymmetric resource
  consumption. Affects minimatch below 11.0.1; fixed in 11.0.1.
- GHSA-3g3m-2fjr-6pw4 (glob): AbortSignal cancellation bypass. Affects
  glob 9.0.0 to 14.0.1; fixed only in 14.0.2.

They reached the backend through node-pg-migrate 8.0.4 (glob) and
nodemon 3.1.14 (minimatch). The parent releases still constrain the
affected majors, so reviewed overrides select the patched majors:
backend glob floor ^14.0.2 and minimatch ^11.0.5 in package.json. The
lockfile resolves glob 14.0.6 and minimatch 11.0.8. The parent APIs
remain node-pg-migrate 8.0.4 and nodemon 3.1.14. No blind audit
downgrade or database/schema change is included.

A clean npm ci and registry advisory scan report zero backend
vulnerabilities. The cross-project audit gate reports zero
vulnerabilities needing exceptions in backend, frontend and importer.
The temporary backend exceptions expired 2026-11-23 and are removed
by this PR (scripts/security/exceptions.json is now empty); the audit
gate tests use an explicit fixture instead of the file. Tests exercise
nodemon extension/exclusion matching and the patched glob
PathScurry/discovery contract (backend/test/dependencies/
toolingSecurity.test.js).

Remove overrides when parent dependencies permit the patched majors.
Weekly scans/Dependabot remain enabled; a future or recurring moderate
advisory fails CI, including the previously excepted advisory URLs.
