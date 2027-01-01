// Authentication rate limiting for issue #4.
//
// A reusable, database-backed sliding-window limiter. Counting lives in
// PostgreSQL (never in process memory), so every backend instance shares
// the same buckets and a distributed burst is still counted exactly once.
//
// Design, as approved:
// - Policies: fixed limits per window, counted per HMAC key. Unknown-email
//   and wrong-password failures count; validation failures and internal
//   (database/bcrypt/JWT) failures do not; successes do not count and do
//   not reset prior failures (only window expiry clears a bucket).
// - Keys: HMAC-SHA256 with a dedicated RATE_LIMIT_KEY_SECRET, never a raw
//   IP or email address and never a plain hash (which is dictionary
//   reversible). Inputs use an unambiguous length-prefixed encoding, not
//   delimiter joins, so different field splits can never collide.
// - Reservations: a short transaction takes a per-key advisory lock
//   non-blockingly (pg_try_advisory_xact_lock), retried inside a bounded
//   2-second window, inserts a provisional row, counts, and commits or
//   rolls back. The retry keeps a burst strict (exactly N of M concurrent
//   attempts pass) while the window bounds the wait: only a lock held
//   past the whole window yields a 429 instead of an indefinite hang.
//   The lock is never held across bcrypt, database, or network work, and
//   the provisional row counts while the attempt is in flight.
// - After the attempt, a counted failure keeps its row; a success or an
//   internal error deletes it. A crash leaves at most in-flight phantom
//   rows, which expire with the window.
// - Fail closed: any store failure, missing secret, or undeterminable
//   client address is a generic 500, never a bypass.
// - Cleanup: the portable in-response approach. A bounded sweep runs
//   before the response is returned, gated by a per-instance throttle, a
//   non-blocking advisory try-lock (exactly one instance sweeps), and a
//   shared sweep-state row enforcing the global interval. Sweep failure
//   rolls back only the sweep, never active counters, and never affects
//   the response.
// - This module delivers the policy engine and middleware factory.
//   Issue #9 adds its own policies below through the same factory.

const crypto = require("node:crypto");
const pool = require("../db/db");
const { internalErrorBody, logAuthFailure } = require("./authErrors");
const { isStrongSecret } = require("./secretStrength");
const { verifyClientIpAssertion, rateLimitIpKey } = require("./clientIpAssertion");

// Approved policies. Windows are milliseconds; limits are counted
// failures per window. No email-only pre-auth limit exists on purpose:
// one would let anyone lock out any account by email alone.
const POLICIES = {
    // Refresh budgets (PR #90): count both successful rotation and
    // invalid/replayed credentials, so a refresh flood cannot grow token
    // families without spending a budget. refresh_ip (120/min) is the
    // aggregate flood bound for one IP; refresh_token (10/min per token)
    // and refresh_family (30/min per session family, enforced in the
    // rotation transaction) are the precise abuse controls. This replaces
    // main's refresh_ip 30/15 min (PR #85), which counted failures only
    // and was designed before per-token/per-family caps existed — under
    // count-successes it would be too tight for legitimate shared-IP use.
    refresh_family: { windowMs: 60 * 1000, limit: 30 },
    refresh_ip: { windowMs: 60 * 1000, limit: 120 },
    refresh_token: { windowMs: 60 * 1000, limit: 10 },
    login_ip_email: { windowMs: 15 * 60 * 1000, limit: 5 },
    login_ip: { windowMs: 15 * 60 * 1000, limit: 30 },
    // PR #95: DELETE /account verifies the current password, so it is
    // a password-guessing endpoint like login — per-IP+user 5/15 min
    // plus a per-IP aggregate 30/15 min, mirroring login's shape.
    delete_account_ip_user: { windowMs: 15 * 60 * 1000, limit: 5 },
    delete_account_ip: { windowMs: 15 * 60 * 1000, limit: 30 },
    register_ip: { windowMs: 60 * 60 * 1000, limit: 5 },
    // Step 7 PR B: blocked eligibility attempts (country/age matrix)
    // count per IP-HMAC so eligibility probing is bounded even though
    // the neutral response is not an oracle. Eligible attempts never
    // reserve here and are bounded by register_ip instead. The
    // budget is looser than register_ip: a household or school NAT
    // with several ineligible attempts must not lock out eligible
    // registrations from the same address for an hour.
    register_eligibility_ip: { windowMs: 60 * 60 * 1000, limit: 20 },
    // Phase 3 Step 5: retention cron endpoint (Bearer-secret gated);
    // daily job plus manual verification retries fit in 10/hour/IP.
    retention_ip: { windowMs: 60 * 60 * 1000, limit: 10 },
    // Phase 5 PR 3: data-integrity cron endpoint (Bearer-secret
    // gated); daily job plus manual verification retries fit in
    // 10/hour/IP, mirroring retention_ip.
    data_integrity_ip: { windowMs: 60 * 60 * 1000, limit: 10 },
    // Phase 7 Req 3: refresh-reuse cron endpoint (Bearer-secret
    // gated); daily job plus manual verification retries fit in
    // 10/hour/IP, mirroring data_integrity_ip.
    refresh_reuse_ip: { windowMs: 60 * 60 * 1000, limit: 10 },
    // Issue #9: resend and verify limits. Resend counts every
    // structurally valid request (unknown, verified, and unverified
    // alike) because the limiter runs before any account lookup; the
    // verify limit counts every structurally valid token attempt.
    resend_ip_email: { windowMs: 60 * 60 * 1000, limit: 5 },
    resend_ip: { windowMs: 60 * 60 * 1000, limit: 20 },
    verify_ip: { windowMs: 15 * 60 * 1000, limit: 30 },
    // Issue #10: forgot-password mirrors resend (an email-sending
    // endpoint that must not leak account state), and reset-password
    // mirrors verify (a token-guessing endpoint). Forgot counts every
    // structurally valid request because the limiter runs before any
    // account lookup; reset counts every structurally valid token
    // attempt.
    forgot_ip_email: { windowMs: 60 * 60 * 1000, limit: 5 },
    forgot_ip: { windowMs: 60 * 60 * 1000, limit: 20 },
    reset_ip: { windowMs: 15 * 60 * 1000, limit: 30 },
    // (PR #85's refresh_ip 30/15 min lived here; PR #90 replaces it with
    // the 120/min entry at the top of this table — see that comment.)
    // TOTP MFA (roadmap T2.3): the challenge step mirrors verify
    // per-IP (30/15 min) with a strict per-challenge bucket (5/15
    // min) and a per-IP+user bucket (5/15 min), so guessing a 6-digit
    // code against one challenge is bounded while a burst against
    // many challenges still trips the IP bucket and a burst against
    // one account trips the per-user bucket even from many IPs.
    // Authenticated code endpoints (enroll confirm, regenerate,
    // disable) share one per-user+IP bucket (5/15 min); enrollment
    // start has its own per-user+IP bucket (5/15 min) so a flood of
    // enrollment starts cannot spend the code endpoints' budget.
    // The verify endpoint also has IP-independent buckets
    // (mfa_verify_user, mfa_verify_challenge, 5/15 min each): the
    // per-IP buckets alone do not bound distributed guessing, since
    // an attacker with many source addresses can rotate IPs and
    // request a fresh challenge per attempt. The shared per-account
    // bucket caps one account regardless of source, and the shared
    // per-challenge bucket caps one challenge regardless of source;
    // a fresh challenge does not reset either.
    mfa_verify_ip: { windowMs: 15 * 60 * 1000, limit: 30 },
    mfa_verify_ip_challenge: { windowMs: 15 * 60 * 1000, limit: 5 },
    mfa_verify_ip_user: { windowMs: 15 * 60 * 1000, limit: 5 },
    mfa_verify_user: { windowMs: 15 * 60 * 1000, limit: 5 },
    mfa_verify_challenge: { windowMs: 15 * 60 * 1000, limit: 5 },
    // Phase 9 new-device email-code step-up: the verify endpoint
    // mirrors MFA verify exactly (per-IP aggregate, per-IP+challenge,
    // per-IP+user, and the IP-independent per-account and
    // per-challenge buckets), because the guessing problem is the
    // same 6-digit code. The database attempts cap (5 per challenge)
    // is the second bound. Resend is an email-sending endpoint keyed
    // on the challenge: 3/hour per challenge and 10/hour per IP, so
    // a stolen challenge token cannot mail-bomb the account, and a
    // resend never resets the attempts cap (it supersedes the
    // challenge and issues a fresh one; the per-account verify
    // bucket still bounds total guesses).
    step_up_verify_ip: { windowMs: 15 * 60 * 1000, limit: 30 },
    step_up_verify_ip_challenge: { windowMs: 15 * 60 * 1000, limit: 5 },
    step_up_verify_ip_user: { windowMs: 15 * 60 * 1000, limit: 5 },
    step_up_verify_user: { windowMs: 15 * 60 * 1000, limit: 5 },
    step_up_verify_challenge: { windowMs: 15 * 60 * 1000, limit: 5 },
    step_up_resend_ip: { windowMs: 60 * 60 * 1000, limit: 10 },
    step_up_resend_challenge: { windowMs: 60 * 60 * 1000, limit: 3 },
    mfa_enroll_ip_user: { windowMs: 15 * 60 * 1000, limit: 5 },
    mfa_code_ip_user: { windowMs: 15 * 60 * 1000, limit: 5 },
    mfa_code_user: { windowMs: 15 * 60 * 1000, limit: 5 },
    // Password re-authentication for passkey enrollment/removal is
    // bounded per account even when attempts arrive from many IPs.
    passkey_password_user: { windowMs: 15 * 60 * 1000, limit: 5 },
    // Passkey management (PR #97): the three authenticated routes
    // CodeQL flagged as un-rate-limited. All are per-user buckets —
    // the account is known, so per-user is the precise key, and a
    // per-IP bucket would not bound distributed attempts (see the
    // MFA verify note above). Registration verify is bounded by the
    // rate-limited /register/options endpoint (5/15 min per user)
    // plus the single-use challenge, so 5/15 min can never block a
    // legitimate enrollment. List is read-only at 30/15 min; rename
    // is 10/15 min so a full re-label of every passkey
    // (MAX_PASSKEYS_PER_USER is 10) fits in one window.
    passkey_register_verify_user: { windowMs: 15 * 60 * 1000, limit: 5 },
    passkey_list_user: { windowMs: 15 * 60 * 1000, limit: 30 },
    passkey_rename_user: { windowMs: 15 * 60 * 1000, limit: 10 },
    // Session management (T2.5): authenticated password change counts
    // wrong-current-password failures per (IP + account), mirroring the
    // login per-IP+email bucket. An authenticated caller already holds
    // a 15-minute token, so without this the endpoint would be an
    // unthrottled password-guessing oracle for a stolen token.
    // Validation failures never reach the limiter, and a success
    // releases its reservation.
    change_password_ip_user: { windowMs: 15 * 60 * 1000, limit: 5 },
    // Session management (T2.5, PR #94): the list and revoke routes
    // CodeQL flagged as un-rate-limited. Both are per-user buckets —
    // the account is known, so per-user is the precise key, and a
    // per-IP bucket would not bound distributed attempts (see the MFA
    // verify note above). List is read-only at 30/15 min, matching the
    // passkey list; revoke is 30/15 min so a legitimate device sweep
    // fits in one window while session-id probing is bounded.
    session_list_user: { windowMs: 15 * 60 * 1000, limit: 30 },
    // Step 7 PR D: sensitive-data consent read/grant/withdraw are
    // authenticated per-user actions; 30/15 min bounds toggling and
    // evidence-ledger growth while leaving ample room for Settings
    // plus Notes-panel reads. Every request counts.
    sensitive_consent_user: { windowMs: 15 * 60 * 1000, limit: 30 },
    session_revoke_user: { windowMs: 15 * 60 * 1000, limit: 30 },
    // Phase 7 operator containment: revoking another account's
    // sessions is a rare, deliberate operator action. Per-operator
    // 10/15 min bounds a stolen operator session's blast radius;
    // per-IP 10/hour bounds probing of the endpoint itself. Every
    // attempt counts, authorized or not.
    operator_containment_user: { windowMs: 15 * 60 * 1000, limit: 10 },
    operator_containment_ip: { windowMs: 60 * 60 * 1000, limit: 10 },
    // Public search (Bible + commentary) is unauthenticated full-text
    // search; one shared per-IP bucket bounds scripted FTS load across
    // both routes. 60/min is far above human search cadence (results
    // are also edge-cached for five minutes) while capping a single
    // address at one search per second sustained. Every request counts.
    search_ip: { windowMs: 60 * 1000, limit: 60 },
    // Authenticated private-data routes (notes/bookmarks/highlights
    // CRUD, reading state, profile, MFA status, logout-all): three
    // aggregate per-user buckets, one reservation per request, shared
    // across every route in the class so rotating endpoints cannot
    // multiply the budget. Per-user only, no per-IP bucket: the
    // account is known after authenticateToken, so the user key is
    // the precise bound, IP rotation cannot evade it, and shared-NAT
    // users never spend each other's quota. Every request counts,
    // including malformed ones that reach the limiter (the handlers
    // never finalize the reservation, so it stands). Reads allow
    // 300/min (5/second sustained, far above page-load list/profile/
    // status reads); mutations allow 60/min; the reading-state PUT
    // has its own 120/min bucket so position saves neither spend
    // nor are starved by the mutation budget. Profile reads join
    // the read aggregate, reversing the earlier unthrottled
    // exception. Notes consent keeps its own sensitive_consent_user
    // bucket and is not double-counted here.
    private_read_user: { windowMs: 60 * 1000, limit: 300 },
    reading_state_write_user: { windowMs: 60 * 1000, limit: 120 },
    private_mutation_user: { windowMs: 60 * 1000, limit: 60 },
};

// The longest window above. The sweep deletes rows older than this, since
// no policy can count them anymore.
const LONGEST_WINDOW_MS = 60 * 60 * 1000;

// Cleanup gates: at most one sweep attempt per instance per minute, at
// most one sweep globally per minute, at most this many expired rows per
// sweep. Storage can still grow during an extreme distributed attack (one
// row per distinct attacker key per window is inherent to counting);
// edge-level protection or Redis may eventually be necessary.
const CLEANUP_MIN_INTERVAL_MS = 60 * 1000;
const SWEEP_BATCH_LIMIT = 1000;

// Generic 429 body, identical regardless of policy or account: the client
// learns nothing about which limit fired or whether an account exists.
const RATE_LIMITED_BODY = {
    error: "Too many attempts. Please try again later.",
    code: "RATE_LIMITED",
};

// The sweep lock is a fixed advisory-lock key pair in its own namespace.
// Per-key locks use (hash(policy), hash(key)); the sweep pair is derived
// from a different namespace string, so it cannot be a real bucket key.
const SWEEP_LOCK_PAIR = [hashText32("gnosis_rate_limit_sweep"), hashText32("sweep")];

// Per-instance throttle state: the last time this process attempted a
// sweep. Shared state in PostgreSQL enforces the global interval.
let lastCleanupAttemptMs = 0;

// The secret is read at request time (not import time) so a missing or
// too-weak secret is a controlled 500 through the middleware, mirroring
// the JWT secret's defensive runtime check in the auth middleware.
// Strength (audit N06) is checked here as well as at boot.
function getRateLimitSecret() {
    const secret = process.env.RATE_LIMIT_KEY_SECRET;
    if (!isStrongSecret(secret)) {
        throw new Error("Rate limit configuration is missing.");
    }
    return secret;
}

// Length-prefixed encoding: each value contributes its byte length (4
// bytes, big-endian) followed by its bytes. Unlike delimiter joins, this
// cannot confuse ("ab", "c") with ("a", "bc").
function computeKeyHash(policy, fields, secret) {
    if (typeof policy !== "string" || !Array.isArray(fields) ||
        fields.some((field) => typeof field !== "string")) {
        throw new Error("Rate limit key fields must be strings.");
    }
    const parts = [];
    for (const value of [policy, ...fields]) {
        const bytes = Buffer.from(value, "utf8");
        const length = Buffer.alloc(4);
        length.writeUInt32BE(bytes.length, 0);
        parts.push(length, bytes);
    }
    return crypto.createHmac("sha256", secret).update(Buffer.concat(parts)).digest();
}

// Deterministic 32-bit string hash, used ONLY to derive advisory-lock
// keys from the policy name and key hex. It carries no security property:
// the bucket identity itself is the HMAC above.
function hashText32(value) {
    let hash = 5381;
    for (let i = 0; i < value.length; i++) {
        hash = (Math.imul(33, hash) + value.charCodeAt(i)) | 0;
    }
    return hash;
}

function lockKeyPair(policy, keyHash) {
    return [hashText32(policy), hashText32(keyHash.toString("hex"))];
}

// One reservation attempt for one policy: non-blocking lock, insert,
// count, commit or roll back, all inside one short transaction on one
// checked-out client.
// Returns { allowed: true, reservation } or { allowed: false, retryAfter }.
// For an over-limit bucket retryAfter is whole seconds until the oldest
// counted attempt leaves the window, so a 429 never extends its own
// window; for a lock that is already held it is 1, because the holder's
// transaction is short and the lock frees in milliseconds.
//
// The lock is taken with pg_try_advisory_xact_lock and retried inside a
// bounded window (LOCK_WAIT_TIMEOUT_MS): the holder's transaction is
// milliseconds long, so a waiter normally acquires the lock after a few
// short retries and the burst stays strict (exactly N of M concurrent
// attempts pass). A single try with no retry would make the limiter lossy
// under concurrency — legitimate under-limit requests would get a 429 just
// for arriving while the lock was held. Only a lock held past the whole
// window (a stuck holder) yields the 429, so the wait is bounded and no
// request hangs indefinitely. The window and delay are overridable via
// options for tests.
const LOCK_WAIT_TIMEOUT_MS = 2000;
const LOCK_RETRY_DELAY_MS = 10;

async function attemptReservation(dbPool, policyName, keyHash, options = {}) {
    const policy = POLICIES[policyName];
    if (!policy) {
        throw new Error("Unknown rate limit policy.");
    }
    const lockWaitTimeoutMs = options.lockWaitTimeoutMs ?? LOCK_WAIT_TIMEOUT_MS;
    const lockRetryDelayMs = options.lockRetryDelayMs ?? LOCK_RETRY_DELAY_MS;
    const client = await dbPool.connect();
    try {
        await client.query("BEGIN");
        try {
            const [key1, key2] = lockKeyPair(policyName, keyHash);
            const deadline = Date.now() + lockWaitTimeoutMs;
            for (;;) {
                const lock = await client.query(
                    "SELECT pg_try_advisory_xact_lock($1, $2) AS locked",
                    [key1, key2],
                );
                if (lock.rows[0].locked) {
                    break;
                }
                if (Date.now() >= deadline) {
                    // Another request holds this key's lock and it did not
                    // free inside the window. Return a 429 instead of
                    // waiting indefinitely: the holder's transaction is
                    // short, so the lock frees in milliseconds, and no
                    // quota is consumed (nothing was inserted yet).
                    await client.query("ROLLBACK");
                    return { allowed: false, retryAfter: 1 };
                }
                await new Promise((resolve) => setTimeout(resolve, lockRetryDelayMs));
            }
            const inserted = await client.query(
                "INSERT INTO rate_limit_attempts(key_hash, policy) VALUES ($1, $2) RETURNING id",
                [keyHash, policyName],
            );
            const counted = await client.query(
                `SELECT COUNT(*)::int AS count, MIN(attempted_at) AS oldest
                 FROM rate_limit_attempts
                 WHERE key_hash = $1 AND policy = $2
                   AND attempted_at > now() - ($3 * INTERVAL '1 millisecond')`,
                [keyHash, policyName, policy.windowMs],
            );
            const { count, oldest } = counted.rows[0];
            if (count > policy.limit) {
                await client.query("ROLLBACK");
                const retryAfter = Math.max(1, Math.ceil(
                    (new Date(oldest).getTime() + policy.windowMs - Date.now()) / 1000,
                ));
                return { allowed: false, retryAfter };
            }
            await client.query("COMMIT");
            return { allowed: true, reservation: { id: inserted.rows[0].id } };
        } catch (error) {
            try {
                await client.query("ROLLBACK");
            } catch {
                // The rollback itself failed; the client is released below
                // and PostgreSQL rolls back the aborted transaction.
            }
            throw error;
        }
    } finally {
        client.release();
    }
}

// Best-effort release: a failed delete leaves the row to expire with its
// window, which is the safe default.
async function releaseReservations(dbPool, reservations) {
    for (const reservation of reservations) {
        try {
            await dbPool.query("DELETE FROM rate_limit_attempts WHERE id = $1", [reservation.id]);
        } catch {
            // Expires with the window; never affects the response.
        }
    }
}

// Bounded in-response sweep. Never throws: any failure returns a skipped
// result and leaves counters untouched. The throttle timestamp advances
// even on failure, so a down store is not hammered once per request.
async function maybeCleanup(dbPool, options = {}) {
    const now = options.now ?? Date.now();
    if (now - lastCleanupAttemptMs < CLEANUP_MIN_INTERVAL_MS) {
        return { skipped: "throttle" };
    }
    lastCleanupAttemptMs = now;
    let client;
    try {
        client = await dbPool.connect();
        await client.query("BEGIN");
        try {
            const locked = await client.query(
                "SELECT pg_try_advisory_xact_lock($1, $2) AS locked", SWEEP_LOCK_PAIR,
            );
            if (!locked.rows[0].locked) {
                await client.query("ROLLBACK");
                return { skipped: "lock" };
            }
            const state = await client.query(
                "SELECT last_swept_at FROM rate_limit_sweep_state WHERE id = 1 FOR UPDATE",
            );
            if (state.rows.length === 0) {
                await client.query("ROLLBACK");
                return { skipped: "no-state" };
            }
            const lastSwept = new Date(state.rows[0].last_swept_at).getTime();
            if (now - lastSwept < CLEANUP_MIN_INTERVAL_MS) {
                await client.query("ROLLBACK");
                return { skipped: "interval" };
            }
            const cutoff = new Date(now - LONGEST_WINDOW_MS);
            const deleted = await client.query(
                `DELETE FROM rate_limit_attempts WHERE id IN (
                     SELECT id FROM rate_limit_attempts
                     WHERE attempted_at < $1 ORDER BY attempted_at LIMIT $2
                 )`,
                [cutoff, SWEEP_BATCH_LIMIT],
            );
            await client.query(
                "UPDATE rate_limit_sweep_state SET last_swept_at = $1 WHERE id = 1",
                [new Date(now)],
            );
            await client.query("COMMIT");
            return { swept: deleted.rowCount };
        } catch {
            try {
                await client.query("ROLLBACK");
            } catch {
                // Aborted transaction rolls back on release.
            }
            return { skipped: "error" };
        }
    } catch {
        return { skipped: "error" };
    } finally {
        if (client) {
            client.release();
        }
    }
}

// Middleware factory. policySpecs is an ordered list of
// { policy, fields } where fields(req, ip) returns the key fields for
// that policy. Every policy is attempted even after one blocks, so the
// 429's Retry-After is the maximum remaining wait across all blocking
// policies. Reservations from allowed policies are released when any
// policy blocks, so a 429 never consumes quota. Cleanup runs in-response before
// the 429 or before the handler, never after the response.
function createRateLimitMiddleware(policySpecs, endpoint) {
    return async (req, res, next) => {
        const reservations = [];
        try {
            const secret = getRateLimitSecret();
            // Package B: a valid signed client-IP assertion (minted by
            // the frontend proxy from the platform-asserted browser
            // address) is the per-IP identity; every failure mode --
            // forged, expired, replayed, secret unset/weak -- falls
            // back to req.ip, never to the asserted value. The chosen
            // address is canonicalized for bucketing (IPv4-mapped IPv6
            // folds to IPv4; IPv6 keys on its /64), so equivalent
            // spellings and privacy-extension rotation share one
            // bucket. An undeterminable address still fails closed.
            const assertedIp = verifyClientIpAssertion(req.headers);
            const ip = rateLimitIpKey(assertedIp ?? req.ip);
            if (!ip) {
                throw new Error("Client address is unavailable.");
            }
            const blockedWaits = [];
            for (const spec of policySpecs) {
                const keyHash = computeKeyHash(spec.policy, spec.fields(req, ip), secret);
                const outcome = await attemptReservation(pool, spec.policy, keyHash);
                if (!outcome.allowed) {
                    blockedWaits.push(outcome.retryAfter);
                } else {
                    reservations.push(outcome.reservation);
                }
            }
            if (blockedWaits.length > 0) {
                // Every policy is attempted even after one blocks, so the
                // header is the maximum remaining wait across all blocking
                // policies, as documented. A blocked policy's reservation
                // was already rolled back; allowed ones are released here,
                // so a blocked request consumes or extends no quota.
                await releaseReservations(pool, reservations);
                await maybeCleanup(pool);
                return res.status(429)
                    .set("Retry-After", String(Math.max(...blockedWaits)))
                    .json(RATE_LIMITED_BODY);
            }
            const state = { reservations, finalized: false };
            req.rateLimit = {
                isFinalized: () => state.finalized,
                finalize: async (kind) => {
                    if (state.finalized) {
                        return;
                    }
                    state.finalized = true;
                    if (kind === "release") {
                        await releaseReservations(pool, state.reservations);
                    }
                },
            };
            await maybeCleanup(pool);
            return next();
        } catch (error) {
            await releaseReservations(pool, reservations);
            // The endpoint label doubles as the log route. Labels
            // containing " /" are already a full "METHOD /path" (or
            // aggregate) label and log verbatim; bare labels are the
            // legacy auth endpoint names and keep their historical
            // "POST /api/auth/<label>" form. New non-auth limiters
            // (search, consent, private-data aggregates) pass a full
            // label so their failures never log as an auth route.
            logAuthFailure(
                endpoint.includes(" /") ? endpoint : `POST /api/auth/${endpoint}`,
                "rate-limit", error);
            return res.status(500).json(internalErrorBody(endpoint));
        }
    };
}

// Validate the TRUST_PROXY environment setting. Accepts: unset/empty,
// "0"/"false" (disabled, the default), a hop count of 1-5, or a
// comma-separated list of IPs, CIDRs, or Express subnet names (loopback,
// linklocal, uniquelocal). "true" is REJECTED (issue #115, audit F06):
// it trusts every proxy hop, so any client-supplied X-Forwarded-For
// entry becomes the client IP and defeats the per-IP rate-limit buckets.
// A hop count above 5 is rejected for the same reason — it is "true"
// with extra steps. Anything else fails fast at startup, so a typo can
// never silently become a spoofable configuration. Express itself
// validates the entries again at runtime; this is the fail-fast sanity
// gate. No production value is guessed: the default is disabled, and
// the operator sets the value that matches the real proxy chain
// (hop count 1 on Vercel; the live spoof check confirms the count).
function resolveTrustProxy(value) {
    if (value === undefined || value === "") {
        return false;
    }
    if (value === "0" || value === "false") {
        return false;
    }
    if (value === "true" || value === "True" || value === "TRUE") {
        throw new Error(
            "Invalid trust proxy configuration: \"true\" trusts every proxy hop " +
            "and lets any client spoof its IP. Set a hop count (for example \"1\") " +
            "or a list of trusted proxy IPs or CIDRs.",
        );
    }
    if (/^\d+$/.test(value) && Number.isSafeInteger(Number(value))) {
        const hops = Number(value);
        if (hops > 5) {
            throw new Error(
                "Invalid trust proxy configuration: hop count must be 1-5; " +
                "a larger count trusts every hop the same way \"true\" does.",
            );
        }
        return hops;
    }
    const rawParts = value.split(",");
    if (rawParts.some((part) => part.trim() === "")) {
        throw new Error("Invalid trust proxy configuration.");
    }
    const parts = rawParts.map((part) => part.trim());
    if (parts.length > 0 && parts.every(isTrustedProxyEntry)) {
        return parts.length === 1 ? parts[0] : parts;
    }
    throw new Error("Invalid trust proxy configuration.");
}

function isTrustedProxyEntry(entry) {
    if (entry === "loopback" || entry === "linklocal" || entry === "uniquelocal") {
        return true;
    }
    const [address, prefix] = entry.split("/");
    if (prefix !== undefined && !/^\d+$/.test(prefix)) {
        return false;
    }
    if (address.includes(":")) {
        if (!/^[0-9a-fA-F:]+$/.test(address)) {
            return false;
        }
        return prefix === undefined || (Number(prefix) >= 0 && Number(prefix) <= 128);
    }
    const octets = address.split(".");
    if (octets.length !== 4) {
        return false;
    }
    if (!octets.every((octet) => /^\d+$/.test(octet) && Number(octet) <= 255)) {
        return false;
    }
    return prefix === undefined || (Number(prefix) >= 0 && Number(prefix) <= 32);
}

module.exports = {
    POLICIES,
    LONGEST_WINDOW_MS,
    CLEANUP_MIN_INTERVAL_MS,
    SWEEP_BATCH_LIMIT,
    RATE_LIMITED_BODY,
    getRateLimitSecret,
    computeKeyHash,
    lockKeyPair,
    attemptReservation,
    releaseReservations,
    maybeCleanup,
    createRateLimitMiddleware,
    resolveTrustProxy,
};
