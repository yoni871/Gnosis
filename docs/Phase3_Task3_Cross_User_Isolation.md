# Phase 3 Task 3: Cross-user data isolation

Reviewed against `origin/main` at `2dc4ccd`. The integration tests use two authenticated users and verify both API responses and stored rows. All four resource controllers derive ownership from `req.user.userId`; path IDs and request body/query owner IDs are untrusted selectors.

| Resource | Read coverage | Modify coverage | Delete coverage |
| --- | --- | --- | --- |
| Notes | Foreign ID returns 404; list omits foreign rows (`userIsolation.test.js`, `privatePages.test.js`). | Foreign PATCH returns 404 and preserves content (`userIsolation.test.js`). | Foreign DELETE returns 404 and preserves the row (`userIsolation.test.js`). |
| Bookmarks | Foreign ID returns 404; list omits foreign rows (`userIsolation.test.js`, `privatePages.test.js`). | Foreign PUT returns 404 and preserves the row (`userIsolation.test.js`). | Foreign DELETE returns 404 and preserves the row (`userIsolation.test.js`). |
| Highlights | List omits foreign rows (`userIsolation.test.js`, Task 3). No individual GET endpoint exists. | Same-verse recoloring creates or changes only the caller's row and preserves the other user's color (`userIsolation.test.js`, Task 3). | Foreign ID returns 404; passage deletion affects only the caller's matching row (`userIsolation.test.js`, Task 3). |
| Reading state | GET with a forged user ID returns the caller's position (`userIsolation.test.js`, Task 3). | PUT with forged owner fields updates only the caller's position and preserves the other user's row (`userIsolation.test.js`, Task 3). | No delete endpoint exists. |

The earlier suite already covered note and bookmark operations and foreign highlight deletion. Task 3 adds focused two-user highlight and reading-state cases to the existing integration file. No application vulnerability was confirmed, so application code was not changed.
