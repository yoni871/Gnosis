# Phase 3 Task 2: API authorization and verified identity

Reviewed against `origin/main` at `2dc4ccd`. Routes are mounted in `backend/src/app.js`. "Session" means `authenticateToken`: a signed JWT with fixed algorithm, issuer and audience, paired with a live, unrevoked, unexpired database session for the same user. "Enrollment" means `authenticateMfaEnroll`: either that session or a short-lived, credential-bound MFA enrollment token. All identity-sensitive handlers use `req.user.userId`, a user resolved from a validated credential, or a verified challenge/token record. Record IDs in paths are selectors, never ownership proof.

| Endpoint(s) | Authentication | Authorization and identity source |
| --- | --- | --- |
| `GET /api/auth/profile`; `POST /api/auth/logout-all`; `GET /api/auth/sessions`; `DELETE /api/auth/sessions/:id`; `POST /api/auth/change-password`; `DELETE /api/auth/account` | Session | `req.user.userId`; session revoke also matches the caller's user ID; credential confirmation on password change and deletion. |
| `GET /api/auth/mfa/status`; `POST /api/auth/mfa/recovery-codes/regenerate`; `POST /api/auth/mfa/disable` | Session | `req.user.userId`; password and factor confirmation for sensitive changes. |
| `POST /api/auth/mfa/enroll`; `POST /api/auth/mfa/enroll/confirm` | Enrollment | Verified token identity; enrollment token is scoped to these routes and bound to the current password hash. |
| `POST /api/auth/passkeys/register/options`; `POST /api/auth/passkeys/register/verify`; `GET /api/auth/passkeys`; `PATCH /api/auth/passkeys/:id`; `DELETE /api/auth/passkeys/:id` | Session | `req.user.userId`; passkey selectors are owner scoped; registration and removal require password confirmation. |
| `GET, POST /api/notes`; `GET, PATCH, DELETE /api/notes/:id` | Session | `req.user.userId`; record queries include the owner predicate. |
| `GET, POST /api/bookmarks`; `GET, PUT, DELETE /api/bookmarks/:id` | Session | `req.user.userId`; record queries include the owner predicate. |
| `GET, POST /api/highlights`; `DELETE /api/highlights/:id`; `DELETE /api/highlights/passage` | Session | `req.user.userId`; all service queries are owner scoped. |
| `GET, PUT /api/reading-state` | Session | `req.user.userId`; no client supplied owner is used. |

Credential flows excluded from the private endpoint list: registration, login, refresh and logout use credentials or a refresh cookie; email verification and password reset use one-time tokens; MFA verification and passkey login use verified challenges. Public Bible, search and original-language routes serve reference content.

## Evidence and limits

- `backend/test/application/userIsolation.test.js` covers absent and malformed bearer tokens across the private route inventory, a JWT whose user ID mismatches its session owner, foreign note/bookmark/highlight operations, and forged owner fields. Task 2 adds the three session-management/password-change routes to its authentication matrix.
- `backend/test/application/sessions.test.js` covers foreign session revocation and owner-scoped session listing. `backend/test/application/passkeys.test.js` covers a foreign passkey challenge and management isolation. `backend/test/application/privatePages.test.js` covers note and bookmark list isolation.
- No confirmed authorization or identity vulnerability was found in the reviewed private handlers. This review does not establish live deployment configuration or replace a successful disposable-database run of the integration suite.
