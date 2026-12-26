// Aggregate rate limiters for the authenticated private-data routes
// (notes/bookmarks/highlights CRUD, reading state, profile, MFA
// status, logout-all).
//
// One shared middleware instance per class, mounted on every route in
// that class, so the budget is genuinely aggregate: rotating across
// endpoints spends the same per-user bucket (the policy name inside
// the HMAC key is what the database counts, and every route here
// uses the same three policies — see POLICIES in rateLimit.js).
//
// Mount order is load-bearing: authenticateToken first, then the
// limiter, then the controller. The limiter keys on req.user.userId,
// which only exists after authentication; mounted before auth it
// would fail closed (generic 500) for every request, and
// unauthenticated requests must keep answering 401/403 without ever
// touching the limiter store.
//
// Every request that reaches the limiter counts, including malformed
// ones: the controllers never finalize the reservation, so it stands
// (the search/session-list/consent precedent). A store failure,
// missing secret, or missing req.ip fails closed with a generic 500
// through the factory, never a bypass. There is deliberately no
// per-IP policy: the per-user key bounds the account regardless of
// source address, so IP rotation cannot evade it and shared-NAT
// users never spend each other's quota.
//
// Notes consent routes are NOT mounted here: they keep their own
// sensitive_consent_user bucket and must not be double-counted.

const { createRateLimitMiddleware } = require("./rateLimit");

// Private reads aggregate (300/min/user): notes/bookmarks/highlights
// and reading-state GETs, GET /api/auth/profile, GET
// /api/auth/mfa/status.
const privateReadRateLimit = createRateLimitMiddleware([
    { policy: "private_read_user", fields: (req) => [String(req.user.userId)] },
], "authenticated-read /api/*");

// Reading-state writes (120/min/user): PUT /api/reading-state only,
// separate from the mutation aggregate so position saves neither
// spend nor are starved by the CRUD mutation budget.
const readingStateWriteRateLimit = createRateLimitMiddleware([
    { policy: "reading_state_write_user", fields: (req) => [String(req.user.userId)] },
], "PUT /api/reading-state");

// Private mutations aggregate (60/min/user): notes/bookmarks/
// highlights create/update/delete and POST /api/auth/logout-all.
const privateMutationRateLimit = createRateLimitMiddleware([
    { policy: "private_mutation_user", fields: (req) => [String(req.user.userId)] },
], "authenticated-mutation /api/*");

module.exports = {
    privateReadRateLimit,
    readingStateWriteRateLimit,
    privateMutationRateLimit,
};
