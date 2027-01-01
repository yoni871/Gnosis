# Phase 3 Task 5: account deletion coverage

Reviewed against `origin/main` at `aab5814`. `DELETE /api/auth/account` requires a verified session and current password. It rechecks the password hash while locking the user row, revokes sessions, and deletes the user in one transaction. A failed transaction rolls back; success clears the refresh cookie. The application role deletes only the user row; foreign-key cascades remove the child rows.

| Data | Deletion mechanism | Integration evidence |
| --- | --- | --- |
| Notes, bookmarks, highlights, reading state | Direct `users(id) ON DELETE CASCADE` | Seeded for both users; target rows gone and other user's rows remain. |
| MFA enrollment, recovery codes, MFA challenges | Direct `users(id) ON DELETE CASCADE` | Seeded for both users; target rows gone and other user's rows remain. |
| Known login devices | Direct `users(id) ON DELETE CASCADE`, added by the RLS migration | Seeded for both users; target rows gone and other user's rows remain. |
| Passkeys and WebAuthn challenges | Direct `users(id) ON DELETE CASCADE` | Task 5 seeds both users and verifies target rows gone while other user's rows remain. |
| Email-verification and password-reset tokens | Direct `users(id) ON DELETE CASCADE` | Seeded for both users; target rows gone and other user's rows remain. |
| Sessions and refresh tokens | Sessions cascade from the user; refresh tokens cascade from sessions | Deleted credentials fail; only the other user's refresh token remains. |
| `security_events` | No user foreign key or cascade. The account-deletion completion event records the deleted user ID after commit. | Test confirms the completion event persists. Retention is a policy decision; this task makes no change. |

The test covers missing and wrong passwords, dead credentials after deletion, and preservation of another user's data and session. It does not establish hosted grants, backups, provider logs, or the operator's actual audit-event purge schedule. `docs/AccountDeletion.md` and the public privacy page contain historical wording about device records and retention that should be reconciled after the retention decision.
