const express = require("express");
const pool = require("../db/db");
const { setUserContext, withUser } = require("../db/userContext");
const passwordHash = require("../utils/passwordHash");
const router = express.Router();
const registrationEnabled = () => process.env.PUBLIC_REGISTRATION_ENABLED === "true";
const registrationClosedBody = { error: "Account registration is currently closed.", code: "REGISTRATION_CLOSED" };
const { getRegistrationAllowlist, isRegistrationAllowlisted } = require("../utils/registrationAllowlist");

// Registration modes, decided per request from server configuration
// only: public (PUBLIC_REGISTRATION_ENABLED exactly "true"), invite
// (public off and a valid non-empty REGISTRATION_ALLOWLIST_EMAILS), or
// closed (everything else, including an invalid allowlist -- config
// errors fail closed for everyone). Invite mode admits the request to
// the normal eligibility/validation/rate-limit chain; membership is
// decided in the handler, after those member-independent checks and
// the rate-limit reservation, so a non-allowlisted attempt is counted
// and receives the byte-identical closed body before breached-password
// screening, hashing, or any account database access.
function registrationMode() {
    if (registrationEnabled()) return "public";
    return getRegistrationAllowlist().state === "active" ? "invite" : "closed";
}

// Public status is only for the form; POST enforcement never trusts the client.
// Invite mode reports inviteOnly without ever naming an address.
router.get("/registration-status", (req, res) => {
    const mode = registrationMode();
    if (mode === "public") return res.json({ enabled: true });
    if (mode === "invite") return res.json({ enabled: false, inviteOnly: true });
    return res.json({ enabled: false });
});
function requireOpenRegistration(req, res, next) {
    if (registrationMode() === "closed") return res.status(403).json(registrationClosedBody);
    return next();
}
const sessions = require("../services/sessionService");
const mfaService = require("../services/mfaService");
const authenticateToken = require("../middleware/authMiddleware");
const { resolveAuthError, internalErrorBody, logAuthFailure } = require("../utils/authErrors");
const { validateRegisterInput, validateLoginInput, validateEmailAddress, validateForgotPasswordInput, validateResetPasswordInput, validateDeleteAccountInput, validateChangePasswordInput, VALIDATION_CODE } = require("../utils/authValidation");
const { createRateLimitMiddleware } = require("../utils/rateLimit");
const { privateReadRateLimit, privateMutationRateLimit } = require("../utils/authenticatedRateLimit");
const { registrationEligibilityRateLimit } = require("../utils/eligibilityGate");
const {
    VERIFICATION_TTL_MS,
    generateVerificationToken,
    hashVerificationToken,
    isValidVerificationTokenFormat,
} = require("../utils/verification");
const {
    PASSWORD_RESET_TTL_MS,
    generatePasswordResetToken,
    hashPasswordResetToken,
} = require("../utils/passwordReset");
const { createResendClient } = require("../utils/resendClient");
const { dispatchEmailAfterResponse } = require("../utils/emailDispatch");
const { isBreachedPassword } = require("../utils/breachedPasswords");
const { audit } = require("../utils/auditLog");
const { recordLoginDevice, isKnownDevice } = require("../services/loginDevices");
const stepUpService = require("../services/stepUpService");
const {
    stepUpEnabled,
    isValidStepUpTokenFormat,
    isValidStepUpCodeFormat,
    hashStepUpToken,
} = require("../utils/stepUpChallenge");
const { notifyAccountSecurityEvent } = require("../services/accountNotifications");
const { isAdminEmail } = require("../utils/adminAuth");
const { createMfaEnrollToken } = require("../utils/mfaEnrollToken");

// Issue #3: validation runs as middleware, before the limiter and before
// any hashing or database access. Only the validated (trimmed) values
// below ever reach password hashing or the query. Validation failures are not
// logged: they are ordinary client errors, and logging them could record
// submitted values. Because validation runs first, invalid input never
// creates a rate-limit reservation and never counts.
function validateRegister(req, res, next) {
    const validation = validateRegisterInput(req.body);
    if (validation.error) {
        return res.status(400).json({ error: validation.error, code: VALIDATION_CODE });
    }
    req.validated = validation.value;
    return next();
}

function validateLogin(req, res, next) {
    const validation = validateLoginInput(req.body);
    if (validation.error) {
        return res.status(400).json({ error: validation.error, code: VALIDATION_CODE });
    }
    req.validated = validation.value;
    return next();
}

// Issue #9: resend takes only an email, verified with the same structural
// rule as registration; verify takes only a token, gated on its format.
// Both run before the limiter, so invalid input never counts.
function validateResend(req, res, next) {
    if (req.body === null || typeof req.body !== "object" || Array.isArray(req.body)) {
        return res.status(400).json({ error: "Request body must be an object.", code: VALIDATION_CODE });
    }
    const email = validateEmailAddress(req.body.email);
    if (email.error) {
        return res.status(400).json({ error: email.error, code: VALIDATION_CODE });
    }
    req.validated = { email: email.value };
    return next();
}

function validateVerify(req, res, next) {
    if (req.body === null || typeof req.body !== "object" || Array.isArray(req.body)
        || !isValidVerificationTokenFormat(req.body.token)) {
        return res.status(400).json({ error: "Verification token is invalid.", code: VALIDATION_CODE });
    }
    req.validated = { token: req.body.token };
    return next();
}

// Issue #10: forgot-password takes only an email, verified with the
// same structural rule as registration; reset-password takes a token
// and a new password. Both run before the limiter, so invalid input
// never counts.
function validateDelete(req, res, next) {
    const validation = validateDeleteAccountInput(req.body);
    if (validation.error) {
        return res.status(400).json({ error: validation.error, code: VALIDATION_CODE });
    }
    req.validated = validation.value;
    return next();
}

function validateForgot(req, res, next) {
    const validation = validateForgotPasswordInput(req.body);
    if (validation.error) {
        return res.status(400).json({ error: validation.error, code: VALIDATION_CODE });
    }
    req.validated = validation.value;
    return next();
}

function validateReset(req, res, next) {
    const validation = validateResetPasswordInput(req.body);
    if (validation.error) {
        return res.status(400).json({ error: validation.error, code: VALIDATION_CODE });
    }
    req.validated = validation.value;
    return next();
}

// Session management (T2.5): authenticated password change validates
// before the limiter, like every other auth endpoint, so invalid input
// never counts.
function validateChangePassword(req, res, next) {
    const validation = validateChangePasswordInput(req.body);
    if (validation.error) {
        return res.status(400).json({ error: validation.error, code: VALIDATION_CODE });
    }
    req.validated = validation.value;
    return next();
}

// Issue #4: rate limiting runs after validation and before the handler.
// Login is limited per (IP + submitted email) and per IP across accounts;
// registration is limited per IP. The submitted email (not a looked-up
// account) keys the per-email policy, so unknown-email failures count
// exactly like wrong-password failures.
//
// Issue #9: resend is limited per (IP + submitted email) and per IP, and
// the limiter runs before any account lookup, so unknown, verified, and
// unverified addresses all count identically. Verify is limited per IP.
const loginRateLimit = createRateLimitMiddleware([
    { policy: "login_ip_email", fields: (req, ip) => [ip, req.validated.email] },
    { policy: "login_ip", fields: (req, ip) => [ip] },
], "login");

const registerRateLimit = createRateLimitMiddleware([
    { policy: "register_ip", fields: (req, ip) => [ip] },
], "register");

const resendRateLimit = createRateLimitMiddleware([
    { policy: "resend_ip_email", fields: (req, ip) => [ip, req.validated.email] },
    { policy: "resend_ip", fields: (req, ip) => [ip] },
], "resend");

const verifyRateLimit = createRateLimitMiddleware([
    { policy: "verify_ip", fields: (req, ip) => [ip] },
], "verify");

// Issue #10: forgot-password mirrors resend (per-IP+email and per-IP,
// so a flood against one address cannot lock out others), and
// reset-password mirrors verify (per-IP token guessing). Both limiters
// run before any account lookup, so unknown, unverified, and verified
// addresses all count identically.
const forgotRateLimit = createRateLimitMiddleware([
    { policy: "forgot_ip_email", fields: (req, ip) => [ip, req.validated.email] },
    { policy: "forgot_ip", fields: (req, ip) => [ip] },
], "forgot");

const resetRateLimit = createRateLimitMiddleware([
    { policy: "reset_ip", fields: (req, ip) => [ip] },
], "reset");

// PR4 (F04): refresh was the one auth endpoint with no throttle. The
// browser-session gate runs first, like validation on the other auth
// endpoints, so only genuine browser session requests consume quota.
// PR #90: both successful and failed rotations count (see the /refresh
// handler), and the budgets are refresh_ip (aggregate flood bound) plus
// refresh_token (10/min per token) — a stolen token must not rotate
// without bound. The per-family budget lives in the rotation transaction.
const refreshRateLimit = createRateLimitMiddleware([
    { policy: "refresh_ip", fields: (req, ip) => [ip] },
    { policy: "refresh_token", fields: req => [req.refreshCookie] },
], "refresh");

// PR #95: DELETE /account verifies the current password, so it is a
// password-guessing endpoint like login and needs the same shape of
// throttle (per-IP+user 5/15 min, per-IP 30/15 min). The limiter runs
// after authenticateToken — it keys on the authenticated user — and
// after validateDelete, so invalid input never counts. This closes the
// CodeQL missing-rate-limiting finding on the handler.
const deleteAccountRateLimit = createRateLimitMiddleware([
    { policy: "delete_account_ip_user", fields: (req, ip) => [ip, String(req.user.userId)] },
    { policy: "delete_account_ip", fields: (req, ip) => [ip] },
], "delete-account");

// Session management (T2.5): password change is limited per (IP +
// account) after authentication, so req.user is already set. Wrong
// current passwords count; successes and internal failures release.
const changePasswordRateLimit = createRateLimitMiddleware([
    { policy: "change_password_ip_user", fields: (req, ip) => [ip, String(req.user.userId)] },
], "change-password");

// Session management (T2.5, PR #94): the list and revoke routes
// CodeQL flagged as un-rate-limited. Both are per-user buckets — the
// account is known, so per-user is the precise bound (see the policy
// comments in rateLimit.js). Every request counts (the wrapper settles
// the reservation), matching the passkey list.
const sessionListRateLimit = createRateLimitMiddleware([
    { policy: "session_list_user", fields: req => [String(req.user.userId)] },
], "sessions");

const sessionRevokeRateLimit = createRateLimitMiddleware([
    { policy: "session_revoke_user", fields: req => [String(req.user.userId)] },
], "sessions");

const STEP_UP_INVALID_BODY = {
    error: "Invalid verification code.",
    code: "INVALID_STEP_UP_CODE",
};

// Flag gate for the completion endpoints: while step-up is off
// (the merge default) or not yet enabled in an environment, verify
// and resend fail closed with the same generic 401 as an invalid
// challenge -- before validation, resolution, limiting, or any
// database access -- so the endpoints are inert and reveal nothing
// about challenge validity or migration state.
function requireStepUpEnabled(req, res, next) {
    if (!stepUpEnabled()) {
        res.set("Cache-Control", "no-store");
        return res.status(401).json(STEP_UP_INVALID_BODY);
    }
    return next();
}

// Phase 9 new-device step-up: verify mirrors MFA verify (see the
// policy comments in rateLimit.js); resend is keyed on the challenge
// token so a stolen token cannot mail-bomb the account. Validation
// runs first, so malformed input never counts.
function validateStepUpVerify(req, res, next) {
    if (req.body === null || typeof req.body !== "object" || Array.isArray(req.body)
        || !isValidStepUpTokenFormat(req.body.challenge)
        || !isValidStepUpCodeFormat(req.body.code)) {
        return res.status(400).json({ error: "Invalid verification request.", code: VALIDATION_CODE });
    }
    req.validated = { challenge: req.body.challenge, code: req.body.code };
    return next();
}

function validateStepUpResend(req, res, next) {
    if (req.body === null || typeof req.body !== "object" || Array.isArray(req.body)
        || !isValidStepUpTokenFormat(req.body.challenge)) {
        return res.status(400).json({ error: "Invalid verification request.", code: VALIDATION_CODE });
    }
    req.validated = { challenge: req.body.challenge };
    return next();
}

// Resolves the challenge's user id for the per-user buckets, the
// same pre-resolution pattern as mfaRoutes.resolveMfaChallengeUser:
// an unresolvable challenge keys on "unknown" and stays bounded by
// the per-IP bucket.
async function resolveStepUpChallengeUser(req, res, next) {
    let userId = "unknown";
    try {
        const result = await pool.query(
            "SELECT user_id FROM login_step_up_challenges WHERE token_hash = $1",
            [hashStepUpToken(req.validated.challenge)]);
        if (result.rows[0]) {
            userId = String(result.rows[0].user_id);
        }
    } catch {
        // Lookup failure leaves "unknown"; the limiter and handler
        // fail closed on their own if the store is down.
    }
    req.stepUpChallengeUserId = userId;
    return next();
}

const stepUpVerifyRateLimit = createRateLimitMiddleware([
    { policy: "step_up_verify_ip", fields: (req, ip) => [ip] },
    { policy: "step_up_verify_ip_challenge", fields: (req, ip) => [ip, req.validated.challenge] },
    { policy: "step_up_verify_ip_user", fields: (req, ip) => [ip, req.stepUpChallengeUserId] },
    { policy: "step_up_verify_user", fields: (req) => [req.stepUpChallengeUserId] },
    { policy: "step_up_verify_challenge", fields: (req) => [req.validated.challenge] },
], "step-up");

const stepUpResendRateLimit = createRateLimitMiddleware([
    { policy: "step_up_resend_ip", fields: (req, ip) => [ip] },
    { policy: "step_up_resend_challenge", fields: (req) => [req.validated.challenge] },
], "step-up");

// Guarantees a reservation is always settled. Handlers finalize
// explicitly on every path; this wrapper covers the rest: an unexpected
// throw is an internal error and releases, while a handler that somehow
// returns without declaring an outcome counts (fail closed).
function withRateLimitFinalize(handler) {
    return async (req, res, next) => {
        try {
            await handler(req, res, next);
            if (req.rateLimit && !req.rateLimit.isFinalized()) {
                await req.rateLimit.finalize("count");
            }
        } catch (error) {
            if (req.rateLimit) {
                await req.rateLimit.finalize("release");
            }
            throw error;
        }
    };
}

// Issue #9: every invalid token shares this one body, whether the token
// is superseded, expired, nonexistent, or inconsistent with the account.
// The client learns nothing about which case it hit.
const VERIFY_INVALID_BODY = {
    error: "Invalid or expired verification link.",
    code: "INVALID_VERIFICATION_LINK",
};

// Issue #9: every resend shares this one body, whether the address is
// unknown, verified, or unverified. It never claims an email was sent.
const RESEND_GENERIC_BODY = {
    message: "If there is an unverified account for this email, a new verification link has been sent.",
};

// Issue #10: every forgot-password request shares this one body,
// whether the address is unknown, unverified, or verified. It never
// claims an email was sent, so no response can leak account state.
const FORGOT_GENERIC_BODY = {
    message: "If there is an account for this email, a password reset link has been sent.",
};

// Issue #10: every invalid reset token shares this one body, whether
// the token is superseded, expired, used, nonexistent, or inconsistent
// with the account. The client learns nothing about which case it hit.
const RESET_INVALID_BODY = {
    error: "Invalid or expired password reset link.",
    code: "INVALID_RESET_LINK",
};


// Registration is limited per IP before password work or the acceptance
// transaction. CodeQL does not recognize the custom registerRateLimit middleware;
// its reservation and finalization are covered by application rate-limit tests.
router.use("/register", requireOpenRegistration);
router.post("/register", registrationEligibilityRateLimit, validateRegister, registerRateLimit, withRateLimitFinalize(async (req, res) => { // codeql[js/missing-rate-limiting]
    const { firstName, lastName, email, password, termsVersion } = req.validated;

    // Invite-mode membership, re-decided here from current config (an
    // allowlist removed or invalidated mid-request closes the gate).
    // Eligibility, validation, and the rate-limit reservation above are
    // identical for members and non-members, so none of them is a
    // membership oracle; the attempt counts toward the per-IP limit,
    // and the response is the same closed body as fully-closed mode.
    if (!registrationEnabled() && !isRegistrationAllowlisted(email)) {
        await req.rateLimit.finalize("count");
        return res.status(403).json(registrationClosedBody);
    }

// Breached-password screening (roadmap T1.7): this handler runs only
    // after the rate limiter has reserved, and the check runs before any
    // hashing, so a breached password never reaches password hashing
    // and the check cannot be used as a pre-rate-limit oracle. It also runs before any
    // database access, so an existing and a new address get the same
    // response and no account state leaks. The rejection is logged with
    // the allowlisted logger only (route + kind, never the password);
    // the audit-logging track records breached-password rejections under
    // the dotted kind name breached_password.rejected (its allowlist does
    // not accept the hyphenated log label used here).
    if (await isBreachedPassword(password)) {
        logAuthFailure("POST /api/auth/register", "breached-password", null);
        return res.status(400).json({
            error: "This password has appeared in a data breach. Choose a different password.",
            code: VALIDATION_CODE,
        });
    }

    // Hashing failures are internal errors for issue #5. Missing or
    // malformed input is rejected above by issue #3 validation and never
    // reaches this point. New hashes are Argon2id (passwordHash module);
    // existing bcrypt hashes still verify on login and transparently
    // migrate to Argon2id on next login (see the login handler).
    let hashedPassword;
    try {
        hashedPassword = await passwordHash.hashPassword(password);
    } catch (error) {
        logAuthFailure("POST /api/auth/register", "password", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("register"));
    }

    // The user row, Terms acceptance, and first verification token are created
    // in one short transaction. All three land or none does; the
    // transaction is closed before any network call, so no lock is ever
    // held across the Resend request below.
    const { token, tokenHash } = generateVerificationToken();
    const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS);
    let client;
    try {
        client = await pool.connect();
    } catch (error) {
        logAuthFailure("POST /api/auth/register", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("register"));
    }
    let user;
    let broken = false;
    try {
        await client.query("BEGIN");
        try {
            const result = await client.query(
                `
                INSERT INTO users(first_name, last_name, email, password_hash)
                VALUES ($1, $2, $3, $4)
                RETURNING id, first_name, last_name, email
                `,
                [firstName, lastName, email, hashedPassword]
            );
            user = result.rows[0];
        } catch (error) {
            await client.query("ROLLBACK").catch(() => { broken = true; });
            // Do not disclose existing accounts. Duplicate signup neither
            // changes the account nor sends another verification email.
            if (error && error.code === "23505") {
                await req.rateLimit.finalize("count");
                return res.status(200).json({ email });
            }
            logAuthFailure("POST /api/auth/register", "database", error);
            await req.rateLimit.finalize("release");
            return res.status(500).json(internalErrorBody("register"));
        }
        try {
            await setUserContext(client, user.id);
            // The acceptance row carries the minimal eligibility
            // evidence fields; the evidence trigger copies them into
            // the pseudonymous legal_acceptance_evidence record in
            // this same transaction, so the 4-year retention, purge,
            // and legal-hold machinery applies unchanged. A rollback
            // leaves no evidence, exactly like the acceptance itself.
            const eligibility = req.eligibility;
            await client.query(
                `INSERT INTO user_terms_acceptances(
                    user_id, terms_version, eligibility_policy_version,
                    eligibility_geo_country_group, eligibility_declared_country_group,
                    eligibility_effective_country_group, eligibility_age_band,
                    eligibility_outcome)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [user.id, termsVersion, eligibility.policyVersion,
                    eligibility.geoCountryGroup, eligibility.declaredCountryGroup,
                    eligibility.effectiveCountryGroup, eligibility.ageBand,
                    eligibility.outcome]
            );
            await client.query(
                `
                INSERT INTO email_verification_tokens(user_id, token_hash, expires_at)
                VALUES ($1, $2, $3)
                `,
                [user.id, tokenHash, expiresAt]
            );
            await client.query("COMMIT");
        } catch (error) {
            // An acceptance or token insert failure rolls the whole transaction back:
            // no partial account is ever left behind.
            await client.query("ROLLBACK").catch(() => { broken = true; });
            logAuthFailure("POST /api/auth/register", "database", error);
            await req.rateLimit.finalize("release");
            return res.status(500).json(internalErrorBody("register"));
        }
    } finally {
        client.release(broken);
    }

    // Registration successes count toward the per-IP limit, as do
    // duplicate-email attempts above.
    await req.rateLimit.finalize("count");
    // Email sending happens only after commit, with no lock held, and
    // is dispatched after the response (Phase 2 item 8): the duplicate
    // path above sends nothing, so awaiting the provider here would
    // leak account existence through timing. A send failure preserves
    // the unverified account and changes nothing about this response:
    // the user resends for a fresh token.
    dispatchEmailAfterResponse(async () => {
        try {
            await createResendClient().sendVerificationEmail({ to: email, token });
        } catch (error) {
            logAuthFailure("POST /api/auth/register", "email", error);
        }
    });
    // No auto-login for issue #9: the frontend shows the check-email
    // state for this address instead of a session.
    return res.json({ email });
}));


//to login into an exisitng account
// Rate-limited by loginRateLimit below (per-IP and per-IP+email
// buckets in utils/rateLimit.js); CodeQL does not recognize the
// custom limiter middleware.
router.post("/login", (req, res, next) => {
    if (req.headers.origin && req.headers.origin !== new URL(process.env.FRONTEND_URL).origin) {
        return res.status(403).json({ error: "Invalid session request.", code: "SESSION_REQUEST_INVALID" });
    }
    next();
}, validateLogin, loginRateLimit, withRateLimitFinalize(async (req, res) => { // codeql[js/missing-rate-limiting]
    const { email, password } = req.validated;

    let result;
    try {
        result = await pool.query(
            "SELECT * FROM users WHERE email = $1",
            [email]
        );
    } catch (error) {
        logAuthFailure("POST /api/auth/login", "database", error);
        await req.rateLimit.finalize("release");
        const { status, body } = resolveAuthError(error, "login");
        return res.status(status).json(body);
    }

    const user = result.rows[0];

    // Previously these two awaits ran inside the pool.query callback, so a
    // throw (bad password argument, corrupt stored hash, missing JWT
    // secret) escaped every catch and could crash the process. They now
    // run inside this handler's own try/catch and become controlled 500s.
    let passwordMatch;
    try {
        // Timing-equalized verify (Phase 2 item 8): unknown email,
        // Argon2id account, and unmigrated bcrypt account all cost
        // the same Argon2id + bcrypt work, so login timing cannot
        // enumerate accounts during the migration transition.
        passwordMatch = await passwordHash.verifyLoginPassword(password, user ? user.password_hash : null);
    } catch (error) {
        logAuthFailure("POST /api/auth/login", "password", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("login"));
    }

    if(!user || !passwordMatch) {
        await req.rateLimit.finalize("count");
        // Best-effort, after the credential verdict. Unknown emails
        // record a null user; the response is unchanged either way.
        await audit(pool, "login.failure", user ? user.id : null);
        return res.status(401).json({
            error: "Invalid email or password.",
            code: "INVALID_CREDENTIALS"
        });
    }

    // Issue #9: hard login gate. A correct password for an unverified
    // account is a controlled 403, not a credential failure, and it does
    // not count toward the login buckets: the credential was valid, and
    // the verification path has its own limits. Accounts created before
    // the #9 migration were backfilled as verified, so the gate only
    // ever fires for accounts created after it.
    if (!user.email_verified_at) {
        await req.rateLimit.finalize("release");
        return res.status(403).json({
            error: "Email not verified.",
            code: "EMAIL_NOT_VERIFIED",
        });
    }

    // TOTP MFA (roadmap T2.3): an enrolled account receives no session
    // from the password alone. Issue a single-use 10-minute challenge
    // and return MFA_REQUIRED; the frontend completes login at POST
    // /api/auth/mfa/verify. A correct password still does not count
    // toward the login buckets, and no access token is issued here.
    let mfaEnrolled;
    try {
        // RLS: read under the user's context. Without it, a policy on
        // user_mfa returns no row and every enrolled user would read
        // as not-enrolled and bypass MFA at login.
        const mfaRow = await withUser(pool, user.id, (client) => client.query(
            "SELECT enrolled FROM user_mfa WHERE user_id = $1", [user.id]));
        mfaEnrolled = mfaRow.rows[0] ? mfaRow.rows[0].enrolled === true : false;
    } catch (error) {
        logAuthFailure("POST /api/auth/login", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("login"));
    }
    if (mfaEnrolled) {
        // Transparent Argon2id migration for MFA logins (PR #96 gap):
        // the plaintext password is available here, at login, and
        // only here — the later /mfa/verify step has just the
        // challenge token and a code, so it cannot re-hash. Migrate
        // BEFORE issuing the challenge, and track the verified hash:
        // it is the hash login actually verified, post-migration.
        // issueMfaChallenge is given that hash and atomically
        // confirms it still matches the current credential under the
        // user lock, so a password reset that lands between
        // verification and issuance issues no challenge.
        let verifiedHash = user.password_hash;
        if (passwordHash.isBcryptHash(user.password_hash)) {
            try {
                const migratedHash = await passwordHash.hashPassword(password);
                const migrated = await pool.query(
                    "UPDATE users SET password_hash = $1 WHERE id = $2 AND password_hash = $3",
                    [migratedHash, user.id, user.password_hash]
                );
                if (migrated.rowCount === 1) {
                    // Migration won: the verified credential is now
                    // the Argon2id hash.
                    verifiedHash = migratedHash;
                } else {
                    // A concurrent password change/reset won the
                    // compare-and-swap: the password login just
                    // verified is no longer current. Fail as a wrong
                    // password (same as createSession's null), and
                    // issue no challenge.
                    await req.rateLimit.finalize("count");
                    await audit(pool, "login.failure", user.id);
                    return res.status(401).json({ error: "Invalid email or password.", code: "INVALID_CREDENTIALS" });
                }
            } catch (error) {
                logAuthFailure("POST /api/auth/login", "rehash", error);
                // Best-effort: a failed write leaves the bcrypt hash;
                // verifiedHash stays the hash login verified, and
                // issueMfaChallenge's atomic confirm is the safety
                // net if the credential changed anyway.
            }
        }
        let challenge;
        try {
            challenge = await mfaService.issueMfaChallenge(pool, user.id, verifiedHash);
        } catch (error) {
            logAuthFailure("POST /api/auth/login", "session", error);
            await req.rateLimit.finalize("release");
            return res.status(500).json(internalErrorBody("login"));
        }
        if (!challenge) {
            // The password was reset/changed between login's
            // verification and challenge issuance. No challenge was
            // issued; fail as a wrong password.
            await req.rateLimit.finalize("count");
            await audit(pool, "login.failure", user.id);
            return res.status(401).json({ error: "Invalid email or password.", code: "INVALID_CREDENTIALS" });
        }
        await req.rateLimit.finalize("release");
        return res.status(401).json({
            error: "Multi-factor authentication is required.",
            code: "MFA_REQUIRED",
            challenge,
        });
    }

    // Admin-mandatory MFA (design §9): an admin account without
    // enrolled MFA gets no session. Return 403 with a short-lived
    // enrollment-scoped token instead; the frontend routes the admin
    // to enrollment with it. A correct password still does not count
    // toward the login buckets. Regular users are unaffected.
    if (!mfaEnrolled && isAdminEmail(user.email)) {
        let enrollToken;
        try {
            // The token is bound to the credential login verified
            // (the password hash): a reset after this login
            // invalidates it (F7).
            enrollToken = createMfaEnrollToken(user.id, user.password_hash);
        } catch (error) {
            logAuthFailure("POST /api/auth/login", "token", error);
            await req.rateLimit.finalize("release");
            return res.status(500).json(internalErrorBody("login"));
        }
        await req.rateLimit.finalize("release");
        await audit(pool, "mfa.enrollment_required", user.id);
        return res.status(403).json({
            error: "Multi-factor authentication is required for this account. Set up an authenticator to continue.",
            code: "MFA_ENROLLMENT_REQUIRED",
            enrollToken,
        });
    }

    // Phase 9 suspicious-login step-up: with NEW_DEVICE_STEP_UP_ENABLED
    // exactly "true", a password login for a non-MFA, non-admin account
    // from an unseen device receives no session until the emailed code
    // is presented. MFA accounts stepped up above; admins were routed
    // to enrollment above. The known-device check failing (null) fails
    // closed to a challenge, never to a bare session. With the flag
    // off this whole branch is skipped and login is unchanged.
    if (stepUpEnabled()) {
        const known = await isKnownDevice(pool, user.id, req.ip, req.get("user-agent"));
        if (known !== true) {
            // Same Argon2id migration discipline as the MFA branch:
            // migrate before issuing, bind the challenge to the hash
            // login verified, fail as a wrong password if a concurrent
            // credential change won the compare-and-swap.
            let verifiedHash = user.password_hash;
            if (passwordHash.isBcryptHash(user.password_hash)) {
                try {
                    const migratedHash = await passwordHash.hashPassword(password);
                    const migrated = await pool.query(
                        "UPDATE users SET password_hash = $1 WHERE id = $2 AND password_hash = $3",
                        [migratedHash, user.id, user.password_hash]
                    );
                    if (migrated.rowCount === 1) {
                        verifiedHash = migratedHash;
                    } else {
                        await req.rateLimit.finalize("count");
                        await audit(pool, "login.failure", user.id);
                        return res.status(401).json({ error: "Invalid email or password.", code: "INVALID_CREDENTIALS" });
                    }
                } catch (error) {
                    logAuthFailure("POST /api/auth/login", "rehash", error);
                }
            }
            let issued;
            try {
                issued = await stepUpService.issueStepUpChallenge(pool, user.id, verifiedHash);
            } catch (error) {
                logAuthFailure("POST /api/auth/login", "session", error);
                await req.rateLimit.finalize("release");
                return res.status(500).json(internalErrorBody("login"));
            }
            if (!issued) {
                await req.rateLimit.finalize("count");
                await audit(pool, "login.failure", user.id);
                return res.status(401).json({ error: "Invalid email or password.", code: "INVALID_CREDENTIALS" });
            }
            try {
                await createResendClient().sendStepUpCodeEmail({ to: user.email, code: issued.code });
            } catch (error) {
                // No session and no lingering guessable challenge: the
                // code never arrived, so cancel and fail generically.
                logAuthFailure("POST /api/auth/login", "email", error);
                await stepUpService.cancelStepUpChallenge(pool, issued.challenge).catch(() => {});
                await req.rateLimit.finalize("release");
                return res.status(500).json(internalErrorBody("login"));
            }
            await req.rateLimit.finalize("release");
            await audit(pool, "login.step_up_required", user.id);
            return res.status(401).json({
                error: "We sent a sign-in code to your email. Enter it to finish signing in.",
                code: "STEP_UP_REQUIRED",
                challenge: issued.challenge,
            });
        }
    }

    let session;
    try {
        session = await sessions.createSession(user.id, user.password_hash);
    } catch (error) {
        logAuthFailure("POST /api/auth/login", "session", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("login"));
    }
    if (!session) {
        await req.rateLimit.finalize("count");
        // The password changed after login verified it: the same
        // credential failure as a wrong password.
        await audit(pool, "login.failure", user.id);
        return res.status(401).json({ error: "Invalid email or password.", code: "INVALID_CREDENTIALS" });
    }

    // Transparent Argon2id migration: a bcrypt hash that just verified is
    // re-hashed after the session is issued, so session issuance still
    // binds to the hash login verified (createSession rechecks it above).
    // Migrating after issuance also keeps concurrent logins working:
    // both issue from the same bcrypt hash, and the first migration wins.
    // The update is compare-and-swap on the hash that was verified, so
    // a password reset that lands between verification and this write
    // wins instead: the update matches zero rows and the new password is
    // never clobbered by a hash of the old one. A migration failure is
    // best-effort and never fails the login; the bcrypt hash stays in
    // place for the next login.
    if (passwordHash.isBcryptHash(user.password_hash)) {
        try {
            const migratedHash = await passwordHash.hashPassword(password);
            await pool.query(
                "UPDATE users SET password_hash = $1 WHERE id = $2 AND password_hash = $3",
                [migratedHash, user.id, user.password_hash]
            );
        } catch (error) {
            logAuthFailure("POST /api/auth/login", "rehash", error);
        }
    }

    sessions.setCookie(res, session.refresh);
    res.set("Cache-Control", "no-store");

    // Login successes do not count and do not reset prior failures.
    await req.rateLimit.finalize("release");
    // Best-effort, after the session committed. audit() never throws,
    // so a failed insert cannot change the 200 response.
    await audit(pool, "login.success", user.id);
    // T2.6: best-effort new-device detection; never changes the 200
    // response. (With step-up enabled, an unseen device was already
    // challenged above and never reaches this line without the code.)
    await recordLoginDevice(pool, user.id, req.ip, req.get("user-agent"));
    res.json({
        token: session.token, expiresIn: sessions.ACCESS_SECONDS
    });
}));


// Phase 9 step-up completion: challenge + emailed code. One generic
// 401 for every failure (unknown/expired/used/attempts-exceeded
// challenge and wrong code are indistinguishable). A wrong code
// counts against the verify buckets; a success releases. On success
// the session is issued exactly like password login, the device is
// recorded (audit + new-device email as today), and the refresh
// cookie is set. Rate-limited by stepUpVerifyRateLimit; CodeQL does
// not recognize the custom limiter middleware.
function requireTrustedOrigin(req, res, next) {
    if (req.headers.origin && req.headers.origin !== new URL(process.env.FRONTEND_URL).origin) {
        return res.status(403).json({ error: "Invalid session request.", code: "SESSION_REQUEST_INVALID" });
    }
    return next();
}
router.post("/step-up/verify", requireTrustedOrigin, requireStepUpEnabled, validateStepUpVerify, resolveStepUpChallengeUser, stepUpVerifyRateLimit, withRateLimitFinalize(async (req, res) => { // codeql[js/missing-rate-limiting]
    res.set("Cache-Control", "no-store");
    let result;
    try {
        result = await stepUpService.verifyStepUpChallenge(
            pool, req.validated.challenge, req.validated.code);
    } catch (error) {
        // Pre-migration environment (challenge table absent): fail
        // closed with the generic invalid body, counted like a wrong
        // code, instead of a distinguishable 500.
        if (error && error.code === "42P01") {
            await req.rateLimit.finalize("count");
            return res.status(401).json(STEP_UP_INVALID_BODY);
        }
        logAuthFailure("POST /api/auth/step-up/verify", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("login"));
    }
    if (!result.ok) {
        await req.rateLimit.finalize("count");
        return res.status(401).json(STEP_UP_INVALID_BODY);
    }
    sessions.setCookie(res, result.session.refresh);
    await req.rateLimit.finalize("release");
    await recordLoginDevice(pool, result.userId, req.ip, req.get("user-agent"));
    return res.json({
        token: result.session.token, expiresIn: sessions.ACCESS_SECONDS
    });
}));

// Phase 9 step-up resend: supersedes the presented challenge and
// emails a fresh code, returning the fresh challenge token for the
// browser to continue with. Generic 401 for an unknown/expired/used
// challenge. Every structurally valid request counts (the resend
// pattern: it sends email), success or failure.
router.post("/step-up/resend", requireTrustedOrigin, requireStepUpEnabled, validateStepUpResend, stepUpResendRateLimit, withRateLimitFinalize(async (req, res) => { // codeql[js/missing-rate-limiting]
    res.set("Cache-Control", "no-store");
    let issued;
    try {
        issued = await stepUpService.resendStepUpChallenge(pool, req.validated.challenge);
    } catch (error) {
        if (error && error.code === "42P01") {
            await req.rateLimit.finalize("count");
            return res.status(401).json(STEP_UP_INVALID_BODY);
        }
        logAuthFailure("POST /api/auth/step-up/resend", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("login"));
    }
    if (!issued) {
        await req.rateLimit.finalize("count");
        return res.status(401).json(STEP_UP_INVALID_BODY);
    }
    try {
        await createResendClient().sendStepUpCodeEmail({ to: issued.email, code: issued.code });
    } catch (error) {
        logAuthFailure("POST /api/auth/step-up/resend", "email", error);
        await stepUpService.cancelStepUpChallenge(pool, issued.challenge).catch(() => {});
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("login"));
    }
    await req.rateLimit.finalize("count");
    await audit(pool, "login.step_up_required", issued.userId);
    return res.json({ challenge: issued.challenge });
}));

// Cookie endpoints require an explicit browser session request and a trusted origin.
// PR #90: validate the refresh cookie before touching the store (absent or
// malformed -> 401), and count BOTH successful and failed rotations against
// the refresh budgets (a stolen token must not rotate without bound).
function validateRefresh(req, res, next) {
    const refresh = sessions.readCookie(req);
    if (typeof refresh !== "string" || !/^[a-f0-9]{64}$/.test(refresh)) {
        sessions.clearCookie(res);
        return res.status(401).json({ error: "Session expired. Please sign in again.", code: "SESSION_INVALID" });
    }
    req.refreshCookie = refresh;
    next();
}
router.post("/refresh", (req, res, next) => { res.set("Cache-Control", "no-store"); next(); },
    sessions.browserSessionRequest, validateRefresh, refreshRateLimit, withRateLimitFinalize(async (req, res) => {
    const session = await sessions.rotateSession(req.refreshCookie);
    // Successful and invalid credential attempts both consume reservations.
    // An internal throw is released by withRateLimitFinalize and fails closed.
    await req.rateLimit.finalize("count");
    if (session?.limited) {
        return res.status(429).set("Retry-After", String(session.retryAfter))
            .json({ error: "Too many attempts. Please try again later.", code: "RATE_LIMITED" });
    }
    if (!session) {
        sessions.clearCookie(res);
        return res.status(401).json({ error: "Session expired. Please sign in again.", code: "SESSION_INVALID" });
    }
    sessions.setCookie(res, session.refresh, session.expiresAt);
    res.json({ token: session.token, expiresIn: sessions.ACCESS_SECONDS });
}));
router.post("/logout", sessions.browserSessionRequest, async (req, res) => {
    await sessions.revokeRefresh(sessions.readCookie(req));
    await sessions.revokeAccess(req.headers.authorization);
    sessions.clearCookie(res);
    res.set("Cache-Control", "no-store").sendStatus(204);
});
router.post("/logout-all", authenticateToken, privateMutationRateLimit, async (req, res) => {
    await pool.query("UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1", [req.user.userId]);
    await audit(pool, "logout.all", req.user.userId);
    sessions.clearCookie(res);
    res.set("Cache-Control", "no-store").sendStatus(204);
});

// Self-serve account deletion. The current password is the
// confirmation: deletion is irreversible, so a stolen access token
// alone must not be enough to erase an account. The whole deletion
// runs in one transaction — revoke every session, then delete the
// user row — so a failure leaves the account exactly as it was.
// The user-owned rows (notes, bookmarks, highlights, reading state,
// verification/reset tokens, MFA rows (user_mfa, mfa_recovery_codes,
// mfa_challenges), device rows (known_login_devices), sessions, and
// refresh tokens via their session)
// are removed by the schema's ON DELETE CASCADE rules, not
// by explicit DELETEs here: the runtime role deliberately holds no
// DELETE grant on those tables, and the cascade is the schema's own
// stated deletion mechanism (see the baseline migration). The one
// grant this endpoint needs is DELETE ON users, applied by the
// operator at deploy time (see docs/AccountDeletion.md); without it
// the delete fails closed with a 500 and nothing is removed. The
// refresh cookie is cleared with the success response, and the
// deleted access token stops working immediately because its session
// row is gone.
//
// Audit note: the deletion is audit-logged through audit() (issue
// #137), after the transaction commits, with the user id captured
// BEFORE the user row is deleted (userId is bound at the top of this
// handler). The kind is account_deletion.completed, the allowlisted
// name in docs/SecurityEvents.md. A "requested" event before the
// transaction was considered and left out: this handler emits the
// completion only.
router.delete("/account", authenticateToken, validateDelete, deleteAccountRateLimit, withRateLimitFinalize(async (req, res) => {
    const userId = req.user.userId;

    // The password check runs before the transaction and before any
    // lock: no lock is ever held across password hashing, following the
    // reset flow. A wrong password is an ordinary client error and is not
    // logged; the response is the same invalid-credentials body as
    // login, so it reveals nothing about account state.
    let storedHash;
    try {
        const result = await pool.query(
            "SELECT password_hash FROM users WHERE id = $1",
            [userId]
        );
        storedHash = result.rows[0] ? result.rows[0].password_hash : null;
    } catch (error) {
        logAuthFailure("DELETE /api/auth/account", "database", error);
        return res.status(500).json(internalErrorBody("delete"));
    }
    let passwordMatch = false;
    if (storedHash) {
        try {
            passwordMatch = await passwordHash.verifyPassword(req.validated.password, storedHash);
        } catch (error) {
            logAuthFailure("DELETE /api/auth/account", "password", error);
            return res.status(500).json(internalErrorBody("delete"));
        }
    }
    if (!storedHash || !passwordMatch) {
        return res.status(401).json({
            error: "Invalid email or password.",
            code: "INVALID_CREDENTIALS",
        });
    }

    let client;
    try {
        client = await pool.connect();
    } catch (error) {
        logAuthFailure("DELETE /api/auth/account", "database", error);
        return res.status(500).json(internalErrorBody("delete"));
    }
    // The transaction owns its client, following withUser /
    // withUserBudget / saveHighlights: if the ROLLBACK below fails,
    // the client is destroyed on release instead of returning to the
    // pool with a live transaction and a live app.user_id.
    let broken = false;
    try {
        await client.query("BEGIN");
        // FK cascades bypass RLS (verified by execution on PG 18.7),
        // so this context is NOT necessary for the cascade below —
        // the user-row delete removes the child rows regardless. It
        // is retained as defence-in-depth (harmless), keeping this
        // transaction consistent with the other RLS-context owners.
        await setUserContext(client, userId);
        const userResult = await client.query(
            "SELECT password_hash FROM users WHERE id = $1 FOR UPDATE",
            [userId]
        );
        const user = userResult.rows[0];
        // Recheck the credential login verified after acquiring the
        // lock, following the session-creation pattern: a password
        // change (or a concurrent deletion) between the check above
        // and this lock must not delete the account on a stale
        // snapshot.
        if (!user || user.password_hash !== storedHash) {
            await client.query("ROLLBACK");
            return res.status(401).json({
                error: "Invalid email or password.",
                code: "INVALID_CREDENTIALS",
            });
        }
        // Sessions are revoked in the same transaction as the
        // deletion, then removed with the user row by the foreign-key
        // cascade (auth_refresh_tokens cascades from auth_sessions).
        // The explicit revoke makes the intent visible here instead
        // of relying on the cascade alone.
        await client.query(
            "UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
            [userId]
        );
        // The user-row delete removes every user-owned row through
        // the schema's ON DELETE CASCADE rules (notes, bookmarks,
        // highlights, user_reading_state, user_mfa, mfa_recovery_codes,
        // mfa_challenges, known_login_devices, email_verification_tokens,
        // password_reset_tokens, auth_sessions, and auth_refresh_tokens
        // via auth_sessions). No explicit child DELETEs: the runtime
        // role holds no DELETE grant on those tables, by design.
        // De-identification of this account's security_events is done
        // by the users_anonymize_security_events BEFORE DELETE trigger
        // (Phase 3 Step 5) inside this same transaction: kind +
        // timestamp remain for aggregate abuse statistics, the direct
        // identifier does not. There is deliberately no callable
        // anonymize function for the runtime role to abuse.
        await client.query("DELETE FROM users WHERE id = $1", [userId]);
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK").catch(() => { broken = true; });
        logAuthFailure("DELETE /api/auth/account", "database", error);
        return res.status(500).json(internalErrorBody("delete"));
    } finally {
        client.release(broken);
    }
    sessions.clearCookie(res);
    res.set("Cache-Control", "no-store");
    // Best-effort, after the deletion committed. audit() never throws,
    // so a logging failure cannot turn a completed deletion into a 500.
    // The kind is account_deletion.completed: the allowlisted,
    // documented name for this event (docs/SecurityEvents.md). The old
    // stopgap string "account-deleted" is not in the audit allowlist,
    // so audit() would throw on it.
    // user_id is NULL: the completed-deletion event must not re-create
    // the identifier the deletion trigger just removed.
    await audit(pool, "account_deletion.completed", null);
    return res.json({ deleted: true });
}));

// Session/device management (T2.5). The list carries no device
// metadata: the session rows record neither user agent nor IP, so a
// session is identified by when it was created and when it expires.
// The current session is marked from the access token's sid, never
// from stored data. Revoked sessions older than 30 days are excluded.
router.get("/sessions", authenticateToken, sessionListRateLimit, withRateLimitFinalize(async (req, res) => {
    let rows;
    try {
        rows = await sessions.listSessions(req.user.userId);
    } catch (error) {
        logAuthFailure("GET /api/auth/sessions", "database", error);
        const { status, body } = resolveAuthError(error, "sessions");
        return res.status(status).json(body);
    }
    res.set("Cache-Control", "private, no-store");
    return res.json({ sessions: rows.map((row) => ({
        id: row.id,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
        current: row.id === req.user.sid,
    })) });
}));

// Per-session revoke. A session id that is not this user's — or does
// not exist, or is already revoked — shares one 404, so no response
// leaks which case hit. Revoking the current session clears the
// refresh cookie, like logout. Refresh tokens for a revoked session
// fail immediately: rotation rechecks revoked_at under the session
// lock, and the middleware rejects revoked sessions.
router.delete("/sessions/:id", authenticateToken, sessionRevokeRateLimit, withRateLimitFinalize(async (req, res) => {
    const sessionId = req.params.id;
    if (!/^[a-f0-9-]{36}$/.test(sessionId)) {
        return res.status(404).json({ error: "Session not found.", code: "SESSION_NOT_FOUND" });
    }
    let revoked;
    try {
        revoked = await sessions.revokeSession(req.user.userId, sessionId);
    } catch (error) {
        logAuthFailure("DELETE /api/auth/sessions", "database", error);
        const { status, body } = resolveAuthError(error, "sessions");
        return res.status(status).json(body);
    }
    if (!revoked) {
        return res.status(404).json({ error: "Session not found.", code: "SESSION_NOT_FOUND" });
    }
    await audit(pool, "session.revoked", req.user.userId);
    if (sessionId === req.user.sid) {
        sessions.clearCookie(res);
    }
    res.set("Cache-Control", "private, no-store");
    return res.sendStatus(204);
}));

// Authenticated password change. The new password follows the same
// validation as registration (8-character minimum; the project floor
// stays 8 per the project lead's decision) and the same breached-
// password screening, so a password rejected at registration cannot be
// set through this endpoint either. A wrong current password is the
// same generic 401 as login. On success the password changes and every
// OTHER session is revoked, so a stolen session on another device dies
// with the old password while this session keeps working.
router.post("/change-password", authenticateToken, validateChangePassword, changePasswordRateLimit, withRateLimitFinalize(async (req, res) => {
    const { currentPassword, newPassword } = req.validated;
    // Breached-password screening (roadmap T1.7): same ordering as
    // registration and reset — after the rate limiter has reserved,
    // before any hashing, so a breached password never reaches password
    // hashing. A rejection returns without an explicit finalize, so the
    // wrapper counts it (fail closed), the same as registration.
    if (await isBreachedPassword(newPassword)) {
        logAuthFailure("POST /api/auth/change-password", "breached-password", null);
        return res.status(400).json({
            error: "This password has appeared in a data breach. Choose a different password.",
            code: VALIDATION_CODE,
        });
    }
    let outcome;
    try {
        outcome = await sessions.changePassword(req.user.userId, currentPassword, newPassword, req.user.sid);
    } catch (error) {
        logAuthFailure("POST /api/auth/change-password", "password", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("change-password"));
    }
    if (outcome === "invalid") {
        await req.rateLimit.finalize("count");
        return res.status(401).json({ error: "Invalid email or password.", code: "INVALID_CREDENTIALS" });
    }
    await audit(pool, "password.changed", req.user.userId);
    // Best-effort account-security email, after the change committed.
    // notifyAccountSecurityEvent never throws, so a provider failure
    // cannot change the password-change response.
    await notifyAccountSecurityEvent(pool, req.user.userId, "password.changed");
    await req.rateLimit.finalize("release");
    res.set("Cache-Control", "private, no-store");
    return res.status(200).json({ changed: true });
}));

//to verify an email address with a link token
// Lock order for every verify, resend, forgot, and reset transaction:
// resolve the user (or the token's user) for routing, lock the user
// row FOR UPDATE, then lock and recheck the token rows, then write and
// commit. No lock is ever held across a Resend call, and token rows
// are locked in id order, so concurrent verify/resend/forgot/reset
// pairs cannot deadlock.
router.post("/verify-email", validateVerify, verifyRateLimit, withRateLimitFinalize(async (req, res) => {
    const tokenHash = hashVerificationToken(req.validated.token);

    let tokenRow;
    try {
        const result = await pool.query(
            `
            SELECT id, user_id, expires_at, used_at, consumed_reason
            FROM email_verification_tokens
            WHERE token_hash = $1
            `,
            [tokenHash]
        );
        tokenRow = result.rows[0];
    } catch (error) {
        logAuthFailure("POST /api/auth/verify-email", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("verify"));
    }

    if (!tokenRow) {
        // Unknown token: structurally valid, so it counts against the
        // verify limit, but the response is the generic one.
        await req.rateLimit.finalize("count");
        return res.status(400).json(VERIFY_INVALID_BODY);
    }

    let client;
    try {
        client = await pool.connect();
    } catch (error) {
        logAuthFailure("POST /api/auth/verify-email", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("verify"));
    }
    try {
        await client.query("BEGIN");
        const userResult = await client.query(
            "SELECT id, email_verified_at FROM users WHERE id = $1 FOR UPDATE",
            [tokenRow.user_id]
        );
        const user = userResult.rows[0];
        const freshResult = await client.query(
            `
            SELECT id, expires_at, used_at, consumed_reason
            FROM email_verification_tokens
            WHERE id = $1 FOR UPDATE
            `,
            [tokenRow.id]
        );
        const current = freshResult.rows[0];
        const now = new Date();
        // Idempotent repeat success: the exact token previously consumed
        // by successful verification, while the user is verified. A
        // double-click or a re-clicked link succeeds again.
        if (user && user.email_verified_at && current && current.consumed_reason === "verified") {
            await client.query("COMMIT");
            await req.rateLimit.finalize("count");
            return res.status(200).json({ verified: true });
        }
        // Every other non-success state shares the generic response:
        // superseded, expired, missing user, or an inconsistent row
        // (used but unreasoned, or verified-reasoned without a verified
        // user) is impossible by construction and still gets no detail.
        if (!user || !current || current.consumed_reason !== null
            || new Date(current.expires_at) <= now) {
            await client.query("ROLLBACK");
            await req.rateLimit.finalize("count");
            return res.status(400).json(VERIFY_INVALID_BODY);
        }
        await client.query(
            "UPDATE users SET email_verified_at = now() WHERE id = $1",
            [user.id]
        );
        await client.query(
            `
            UPDATE email_verification_tokens
            SET used_at = now(), consumed_reason = 'verified'
            WHERE id = $1
            `,
            [current.id]
        );
        await client.query("COMMIT");
        await req.rateLimit.finalize("count");
        return res.status(200).json({ verified: true });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        logAuthFailure("POST /api/auth/verify-email", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("verify"));
    } finally {
        client.release();
    }
}));


//to request a fresh verification email
router.post("/resend-verification", validateResend, resendRateLimit, withRateLimitFinalize(async (req, res) => {
    const { email } = req.validated;

    let userRow;
    try {
        const result = await pool.query(
            "SELECT id, email_verified_at FROM users WHERE email = $1",
            [email]
        );
        userRow = result.rows[0];
    } catch (error) {
        logAuthFailure("POST /api/auth/resend-verification", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("resend"));
    }

    // Unknown and verified addresses share this exact response, and they
    // count exactly like unverified ones: the limiter ran before this
    // lookup, so no response can leak account state.
    if (!userRow || userRow.email_verified_at) {
        await req.rateLimit.finalize("count");
        return res.status(200).json(RESEND_GENERIC_BODY);
    }

    let client;
    try {
        client = await pool.connect();
    } catch (error) {
        logAuthFailure("POST /api/auth/resend-verification", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("resend"));
    }
    let token;
    try {
        await client.query("BEGIN");
        const locked = await client.query(
            "SELECT email_verified_at FROM users WHERE id = $1 FOR UPDATE",
            [userRow.id]
        );
        if (!locked.rows[0] || locked.rows[0].email_verified_at) {
            // Verified between routing and locking: same generic response.
            await client.query("ROLLBACK");
            await req.rateLimit.finalize("count");
            return res.status(200).json(RESEND_GENERIC_BODY);
        }
        // Lock every unused token row in deterministic id order, then
        // supersede exactly the locked set. The user-row lock serializes
        // concurrent resends for this account, so both may complete and
        // send, with the later one superseding the earlier.
        await client.query(
            `
            SELECT id FROM email_verification_tokens
            WHERE user_id = $1 AND consumed_reason IS NULL
            ORDER BY id FOR UPDATE
            `,
            [userRow.id]
        );
        await client.query(
            `
            UPDATE email_verification_tokens
            SET used_at = now(), consumed_reason = 'superseded'
            WHERE user_id = $1 AND consumed_reason IS NULL
            `,
            [userRow.id]
        );
        const fresh = generateVerificationToken();
        token = fresh.token;
        await client.query(
            `
            INSERT INTO email_verification_tokens(user_id, token_hash, expires_at)
            VALUES ($1, $2, $3)
            `,
            [userRow.id, fresh.tokenHash, new Date(Date.now() + VERIFICATION_TTL_MS)]
        );
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        logAuthFailure("POST /api/auth/resend-verification", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("resend"));
    } finally {
        client.release();
    }

    // The transaction is closed before any network call: no lock is held
    // across the Resend request. The send is dispatched after the
    // response (Phase 2 item 8) so the unknown/verified paths above,
    // which send nothing, are timing-indistinguishable from this one.
    // A send failure preserves the account and its fresh token, and
    // the response is unchanged either way.
    await req.rateLimit.finalize("count");
    dispatchEmailAfterResponse(async () => {
        try {
            await createResendClient().sendVerificationEmail({ to: email, token });
        } catch (error) {
            logAuthFailure("POST /api/auth/resend-verification", "email", error);
        }
    });
    return res.status(200).json(RESEND_GENERIC_BODY);
}));


//to request a password reset email
// Issue #10: only verified accounts receive a reset link. An
// unverified account cannot log in until it verifies, so a reset link
// would be useless to it — the login page's resend flow is its path.
// Unknown and unverified addresses share the exact generic response
// with verified ones, and they count exactly the same: the limiter
// ran before this lookup, so no response can leak account state.
router.post("/forgot-password", validateForgot, forgotRateLimit, withRateLimitFinalize(async (req, res) => {
    const { email } = req.validated;

    let userRow;
    try {
        const result = await pool.query(
            "SELECT id, email_verified_at FROM users WHERE email = $1",
            [email]
        );
        userRow = result.rows[0];
    } catch (error) {
        logAuthFailure("POST /api/auth/forgot-password", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("forgot"));
    }

    if (!userRow || !userRow.email_verified_at) {
        await req.rateLimit.finalize("count");
        return res.status(200).json(FORGOT_GENERIC_BODY);
    }

    let client;
    try {
        client = await pool.connect();
    } catch (error) {
        logAuthFailure("POST /api/auth/forgot-password", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("forgot"));
    }
    let token;
    try {
        await client.query("BEGIN");
        const locked = await client.query(
            "SELECT email_verified_at FROM users WHERE id = $1 FOR UPDATE",
            [userRow.id]
        );
        if (!locked.rows[0] || !locked.rows[0].email_verified_at) {
            // Deleted or unverified between routing and locking: same
            // generic response.
            await client.query("ROLLBACK");
            await req.rateLimit.finalize("count");
            return res.status(200).json(FORGOT_GENERIC_BODY);
        }
        // Lock every unused token row in deterministic id order, then
        // supersede exactly the locked set. The user-row lock serializes
        // concurrent forgot requests for this account, so both may
        // complete and send, with the later one superseding the earlier.
        await client.query(
            `
            SELECT id FROM password_reset_tokens
            WHERE user_id = $1 AND consumed_reason IS NULL
            ORDER BY id FOR UPDATE
            `,
            [userRow.id]
        );
        await client.query(
            `
            UPDATE password_reset_tokens
            SET used_at = now(), consumed_reason = 'superseded'
            WHERE user_id = $1 AND consumed_reason IS NULL
            `,
            [userRow.id]
        );
        const fresh = generatePasswordResetToken();
        token = fresh.token;
        await client.query(
            `
            INSERT INTO password_reset_tokens(user_id, token_hash, expires_at)
            VALUES ($1, $2, $3)
            `,
            [userRow.id, fresh.tokenHash, new Date(Date.now() + PASSWORD_RESET_TTL_MS)]
        );
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        logAuthFailure("POST /api/auth/forgot-password", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("forgot"));
    } finally {
        client.release();
    }

    // The transaction is closed before any network call: no lock is held
    // across the Resend request. The send is dispatched after the
    // response (Phase 2 item 8) so the unknown/unverified paths above,
    // which send nothing, are timing-indistinguishable from this one.
    // A send failure preserves the account and its fresh token, and
    // the response is unchanged either way.
    await req.rateLimit.finalize("count");
    dispatchEmailAfterResponse(async () => {
        try {
            await createResendClient().sendPasswordResetEmail({ to: email, token });
        } catch (error) {
            logAuthFailure("POST /api/auth/forgot-password", "email", error);
        }
    });
    return res.status(200).json(FORGOT_GENERIC_BODY);
}));


//to reset a password with a link token
// A successful reset sets the new password and consumes the token; any
// other still-unused token for the same account is superseded in the
// same transaction, so an older link cannot outlive the password it
// was issued against. All existing sessions are revoked atomically with the
// password change. A reset does not log the user in — they sign in again.
router.post("/reset-password", validateReset, resetRateLimit, withRateLimitFinalize(async (req, res) => {
    const tokenHash = hashPasswordResetToken(req.validated.token);

    let tokenRow;
    try {
        const result = await pool.query(
            `
            SELECT id, user_id, expires_at, used_at, consumed_reason
            FROM password_reset_tokens
            WHERE token_hash = $1
            `,
            [tokenHash]
        );
        tokenRow = result.rows[0];
    } catch (error) {
        logAuthFailure("POST /api/auth/reset-password", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("reset"));
    }

    if (!tokenRow) {
        // Unknown token: structurally valid, so it counts against the
        // reset limit, but the response is the generic one.
        await req.rateLimit.finalize("count");
        return res.status(400).json(RESET_INVALID_BODY);
    }

    // Breached-password screening (roadmap T1.7): same ordering as
    // registration — after the rate limiter and after the token is known
    // valid, before hashing. An unknown token already returned the
    // generic body above without ever calling the breach service.
    if (await isBreachedPassword(req.validated.password)) {
        logAuthFailure("POST /api/auth/reset-password", "breached-password", null);
        return res.status(400).json({
            error: "This password has appeared in a data breach. Choose a different password.",
            code: VALIDATION_CODE,
        });
    }

    // Hashing runs before the transaction and before any lock: a hash
    // failure is an internal error, and no lock is ever held across
    // password hashing. Only a known token reaches this point. New
    // hashes are Argon2id (passwordHash module).
    let hashedPassword;
    try {
        hashedPassword = await passwordHash.hashPassword(req.validated.password);
    } catch (error) {
        logAuthFailure("POST /api/auth/reset-password", "password", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("reset"));
    }

    let client;
    try {
        client = await pool.connect();
    } catch (error) {
        logAuthFailure("POST /api/auth/reset-password", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("reset"));
    }
    try {
        await client.query("BEGIN");
        const userResult = await client.query(
            "SELECT id FROM users WHERE id = $1 FOR UPDATE",
            [tokenRow.user_id]
        );
        const user = userResult.rows[0];
        const freshResult = await client.query(
            `
            SELECT id, expires_at, used_at, consumed_reason
            FROM password_reset_tokens
            WHERE id = $1 FOR UPDATE
            `,
            [tokenRow.id]
        );
        const current = freshResult.rows[0];
        const now = new Date();
        // Every non-success state shares the generic response: used,
        // superseded, expired, missing user, or an inconsistent row
        // (used but unreasoned) is impossible by construction and still
        // gets no detail. A used token is never idempotent-success here:
        // unlike verification, a replayed reset must not re-apply.
        if (!user || !current || current.consumed_reason !== null
            || new Date(current.expires_at) <= now) {
            await client.query("ROLLBACK");
            await req.rateLimit.finalize("count");
            return res.status(400).json(RESET_INVALID_BODY);
        }
        await client.query(
            "UPDATE users SET password_hash = $1 WHERE id = $2",
            [hashedPassword, user.id]
        );
        // Holding the user lock serializes login issuance against recovery.
        // Refresh locks the session family: either it finishes first and the
        // family is revoked here, or it waits and sees the revocation.
        await client.query(
            "UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL",
            [user.id]
        );
        await client.query(
            `
            UPDATE password_reset_tokens
            SET used_at = now(), consumed_reason = 'used'
            WHERE id = $1
            `,
            [current.id]
        );
        await client.query(
            `
            UPDATE password_reset_tokens
            SET used_at = now(), consumed_reason = 'superseded'
            WHERE user_id = $1 AND consumed_reason IS NULL AND id <> $2
            `,
            [user.id, current.id]
        );
        await client.query("COMMIT");
        // Best-effort, after the password change, session revocation,
        // and token consumption committed. audit() never throws, so a
        // failed insert cannot change the 200 response.
        await audit(pool, "password_reset.completed", user.id);
        await req.rateLimit.finalize("count");
        // Completion notice to the account owner, dispatched after
        // the response like the forgot-password send: provider
        // latency or failure can neither materially delay nor fail
        // the reset, and notifyAccountSecurityEvent never throws.
        // This point is reached only on a committed successful
        // reset; every invalid/expired/used-token path above returns
        // before it and sends nothing, with its response unchanged.
        // The email carries no token, code, or password (see
        // services/accountNotifications.js content policy).
        dispatchEmailAfterResponse(async () => {
            await notifyAccountSecurityEvent(pool, user.id, "password_reset.completed");
        });
        return res.status(200).json({ reset: true });
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        logAuthFailure("POST /api/auth/reset-password", "database", error);
        await req.rateLimit.finalize("release");
        return res.status(500).json(internalErrorBody("reset"));
    } finally {
        client.release();
    }
}));


//to get the profile of the currently logged in user
// Profile reads join the authenticated private-read aggregate
// (300/min/user, authenticatedRateLimit.js), reversing the earlier
// intentionally-unthrottled exception.
// Issue #9: the profile gains email_verified_at (additive, informational;
// logged-in users are always verified under the hard gate).
router.get("/profile", authenticateToken, privateReadRateLimit, async (req, res) => {
    //get the id of the currently authenticated user
    const userId = req.user.userId;

    //find the user's profile in the database
    try {
        const result = await pool.query(
            `
            SELECT id, first_name, last_name, email, email_verified_at
            FROM users
            WHERE id = $1
            `,
            [userId]
        );
        //return the user's profile
        // Preserved as-is for issue #5 (decision D2): when the token's user
        // no longer exists, this still returns the same empty 200 response
        // as before. That quirk is tracked as a follow-up, not changed here.
        res.json(result.rows[0]);
    } catch (error) {
        logAuthFailure("GET /api/auth/profile", "database", error);
        const { status, body } = resolveAuthError(error, "profile");
        return res.status(status).json(body);
    }
});

module.exports = router;
