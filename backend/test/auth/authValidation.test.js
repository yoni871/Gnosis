const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const bcrypt = require("bcrypt");
const passwordHash = require("../../src/utils/passwordHash");
const jwt = require("jsonwebtoken");

// Explicit isolation also protects direct node --test invocations.
process.env.GNOSIS_TEST_ISOLATION = "1";
process.env.JWT_SECRET = require('../helpers/syntheticSecrets').JWT_SECRET;
process.env.RATE_LIMIT_KEY_SECRET = require('../helpers/syntheticSecrets').RATE_LIMIT_KEY_SECRET;
// Issue #9: app.js validates email configuration at import time.
process.env.RESEND_API_KEY = 'synthetic-test-resend-key';
process.env.PUBLIC_REGISTRATION_ENABLED = 'true';
delete process.env.REGISTRATION_LAUNCH_PHASE; // Phase 1 US-only default
process.env.EMAIL_FROM = 'Gnosis Test <test@example.invalid>';
process.env.FRONTEND_URL = 'https://frontend.example.invalid';

const { signGeoAssertion } = require("../../src/utils/geoAssertion");
const { GEO_ASSERTION_SECRET } = require("../helpers/syntheticSecrets");
process.env.REGISTRATION_GEO_ASSERTION_SECRET = GEO_ASSERTION_SECRET;
// Step 7 PR B: register attempts need a declared country and the
// proxy's signed geo assertion; default both to US unless a test
// overrides them explicitly.
function registerDefaults(path, body, headers = {}) {
    if (path !== "/api/auth/register" || body === null || typeof body !== "object") {
        return { body, headers };
    }
    return {
        body: { declaredCountry: "US", ...body },
        headers: {
            ...signGeoAssertion("US", GEO_ASSERTION_SECRET, Math.floor(Date.now() / 1000)),
            ...headers,
        },
    };
}

const {
    validateRegisterInput,
    validateLoginInput,
    validateForgotPasswordInput,
    validateResetPasswordInput,
    validateDeleteAccountInput,
    validateChangePasswordInput,
} = require("../../src/utils/authValidation");

// ---------------------------------------------------------------------------
// Pure validator unit tests: no server, no database, no password hashing.
// ---------------------------------------------------------------------------

function validRegister(overrides = {}) {
    return {
        firstName: "Test",
        lastName: "User",
        email: "test@example.com",
        password: "a-valid-password",
        ageRange: "16to17", acceptTerms: true, termsVersion: "draft-launch-v1",
        ...overrides,
    };
}

function validLogin(overrides = {}) {
    return {
        email: "test@example.com",
        password: "a-valid-password",
        ...overrides,
    };
}

test("validator rejects non-object bodies", () => {
    for (const body of [null, [1, 2], "text", 42, true, undefined]) {
        assert.deepEqual(validateRegisterInput(body), { error: "Request body must be an object." });
        assert.deepEqual(validateLoginInput(body), { error: "Request body must be an object." });
    }
});

test("validator reports fields in order", () => {
    assert.deepEqual(validateRegisterInput({}), { error: "First name is required." });
    assert.deepEqual(
        validateRegisterInput({ firstName: "Test" }),
        { error: "Last name is required." },
    );
    assert.deepEqual(
        validateRegisterInput({ firstName: "Test", lastName: "User" }),
        { error: "Email address is required." },
    );
    assert.deepEqual(validateLoginInput({}), { error: "Email address is required." });
});

test("validator requires names and trims them", () => {
    for (const bad of [undefined, null, 42, {}, "   "]) {
        assert.deepEqual(validateRegisterInput(validRegister({ firstName: bad })), { error: "First name is required." });
        assert.deepEqual(validateRegisterInput(validRegister({ lastName: bad })), { error: "Last name is required." });
    }
    assert.deepEqual(
        validateRegisterInput(validRegister({ firstName: "  Test  ", lastName: "  User " })).value,
        { firstName: "Test", lastName: "User", email: "test@example.com", password: "a-valid-password", termsVersion: "draft-launch-v1" },
    );
});

test("validator enforces the 1-100 Unicode character name limits", () => {
    assert.equal(validateRegisterInput(validRegister({ firstName: "n".repeat(100) })).error, undefined);
    assert.deepEqual(
        validateRegisterInput(validRegister({ firstName: "n".repeat(101) })),
        { error: "First name must be at most 100 characters." },
    );
    assert.deepEqual(
        validateRegisterInput(validRegister({ lastName: "n".repeat(101) })),
        { error: "Last name must be at most 100 characters." },
    );
    // Astral characters count once each: 100 emoji pass, 101 fail, even
    // though their UTF-16 length is double.
    assert.equal(validateRegisterInput(validRegister({ firstName: "😀".repeat(100) })).error, undefined);
    assert.deepEqual(
        validateRegisterInput(validRegister({ firstName: "😀".repeat(101) })),
        { error: "First name must be at most 100 characters." },
    );
});

test("validator accepts Unicode names, apostrophes, and hyphens", () => {
    for (const name of ["José", "O'Brien", "Anne-Marie", "Zoë", "Łukasz"]) {
        assert.equal(validateRegisterInput(validRegister({ firstName: name })).error, undefined);
        assert.equal(validateRegisterInput(validRegister({ lastName: name })).error, undefined);
    }
});

test("validator requires and structurally validates email", () => {
    for (const bad of [undefined, null, 42, "   "]) {
        assert.deepEqual(validateRegisterInput(validRegister({ email: bad })), { error: "Email address is required." });
        assert.deepEqual(validateLoginInput(validLogin({ email: bad })), { error: "Email address is required." });
    }
    for (const bad of ["plainaddress", "a@@b.com", "@b.com", "a@", "a@b", "a b@c.com", "a@b .com",
        ".a@b.com", "a.@b.com", "a..b@c.com", "a@.b.com", "a@b.com.", "a@b..com"]) {
        assert.deepEqual(validateRegisterInput(validRegister({ email: bad })), { error: "Email address is invalid." });
        assert.deepEqual(validateLoginInput(validLogin({ email: bad })), { error: "Email address is invalid." });
    }
});

test("validator accepts normal, plus, apostrophe, and mixed-case addresses", () => {
    // Dots inside either part are fine; only leading, trailing, or
    // consecutive dots are rejected.
    for (const good of ["user@example.com", "user+study@example.com", "o'brien@example.com",
        "first.last@example.com", "user@mail.example.com", "Test@Example.COM"]) {
        assert.equal(validateRegisterInput(validRegister({ email: good })).error, undefined);
        assert.equal(validateLoginInput(validLogin({ email: good })).error, undefined);
        assert.equal(validateRegisterInput(validRegister({ email: good })).value.email, good);
    }
});

test("validator trims email but preserves its case", () => {
    assert.deepEqual(
        validateRegisterInput(validRegister({ email: "  test@example.com  " })).value.email,
        "test@example.com",
    );
    // No lowercasing: case-sensitive lookup behavior is unchanged by #3.
    assert.deepEqual(
        validateRegisterInput(validRegister({ email: "Test@Example.COM" })).value.email,
        "Test@Example.COM",
    );
});

test("validator enforces the 254-character email limit", () => {
    const at254 = `${"a".repeat(64)}@${"b".repeat(185)}.com`;
    const at255 = `${"a".repeat(64)}@${"b".repeat(186)}.com`;
    assert.equal(at254.length, 254);
    assert.equal(at255.length, 255);
    assert.equal(validateRegisterInput(validRegister({ email: at254 })).error, undefined);
    assert.deepEqual(
        validateRegisterInput(validRegister({ email: at255 })),
        { error: "Email address must be at most 254 characters." },
    );
});

test("validator enforces registration password length in characters and bytes", () => {
    for (const bad of [undefined, null, 42, "", "1234567"]) {
        const result = validateRegisterInput(validRegister({ password: bad }));
        assert.deepEqual(result, { error: bad === "" || typeof bad !== "string" ? "Password is required." : "Password must be at least 8 characters." });
    }
    assert.equal(validateRegisterInput(validRegister({ password: "12345678" })).error, undefined);
    assert.equal(validateRegisterInput(validRegister({ password: "x".repeat(72) })).error, undefined);
    assert.deepEqual(
        validateRegisterInput(validRegister({ password: "x".repeat(73) })),
        { error: "Password must be at most 72 bytes." },
    );
    // Multibyte characters: 36 "é" are 72 bytes (pass), 37 are 74 (fail),
    // and 7 "é" are 7 characters (fail the 8-character minimum).
    assert.equal(validateRegisterInput(validRegister({ password: "é".repeat(36) })).error, undefined);
    assert.deepEqual(
        validateRegisterInput(validRegister({ password: "é".repeat(37) })),
        { error: "Password must be at most 72 bytes." },
    );
    assert.deepEqual(
        validateRegisterInput(validRegister({ password: "é".repeat(7) })),
        { error: "Password must be at least 8 characters." },
    );
});

test("validator does not trim passwords", () => {
    assert.deepEqual(
        validateRegisterInput(validRegister({ password: "  a-valid-password  " })).value.password,
        "  a-valid-password  ",
    );
});

test("login validator skips the registration minimum but keeps the byte cap", () => {
    // A short pre-existing password is valid input at login.
    assert.equal(validateLoginInput(validLogin({ password: "abc" })).error, undefined);
    for (const bad of [undefined, null, 42, ""]) {
        assert.deepEqual(validateLoginInput(validLogin({ password: bad })), { error: "Password is required." });
    }
    assert.equal(validateLoginInput(validLogin({ password: "x".repeat(72) })).error, undefined);
    assert.deepEqual(
        validateLoginInput(validLogin({ password: "x".repeat(73) })),
        { error: "Password must be at most 72 bytes." },
    );
});

test("validator ignores unknown fields", () => {
    const register = validateRegisterInput(validRegister({ role: "admin" }));
    assert.deepEqual(register.value, {
        firstName: "Test",
        lastName: "User",
        email: "test@example.com",
        password: "a-valid-password",
        termsVersion: "draft-launch-v1",
    });
    const login = validateLoginInput(validLogin({ role: "admin" }));
    assert.deepEqual(login.value, { email: "test@example.com", password: "a-valid-password" });
});

test("registration requires an eligible age range, Terms consent, and the current server version", () => {
    for (const value of [undefined, null, false, "true", "under13", "13to17", "13", "18", 1, {}]) {
        assert.deepEqual(validateRegisterInput(validRegister({ ageRange: value })),
            { error: "Accounts are available only to people age 13 or older." });
        assert.deepEqual(validateRegisterInput(validRegister({ acceptTerms: value })),
            { error: "Accept the Terms of Service to register." });
    }
    for (const ageRange of ["13to15", "16to17", "18plus"]) {
        assert.ok(validateRegisterInput(validRegister({ ageRange })).value);
    }
    for (const version of [undefined, null, "", "old-v1", {}, 1]) {
        assert.deepEqual(validateRegisterInput(validRegister({ termsVersion: version })),
            { error: "Terms version is outdated. Review the current Terms and try again." });
    }
});

test("forgot validator takes only a structurally valid email", () => {
    assert.deepEqual(validateForgotPasswordInput({ email: "old@example.com" }),
        { value: { email: "old@example.com" } });
    assert.deepEqual(validateForgotPasswordInput({ email: "  old@example.com " }),
        { value: { email: "old@example.com" } });
    for (const body of [null, [1, 2], "text", 42, true, undefined]) {
        assert.deepEqual(validateForgotPasswordInput(body), { error: "Request body must be an object." });
    }
    for (const email of ["not-an-email", "", "a@b", "a@.b", "a@b."]) {
        assert.equal(validateForgotPasswordInput({ email }).error !== undefined, true, email);
    }
    assert.deepEqual(validateForgotPasswordInput({ email: "old@example.com", role: "admin" }),
        { value: { email: "old@example.com" } });
});

test("reset validator requires a well-formed token and a registration-strength password", () => {
    const token = "a".repeat(43);
    assert.deepEqual(validateResetPasswordInput({ token, password: "a-new-password" }),
        { value: { token, password: "a-new-password" } });
    for (const body of [null, [1, 2], "text", 42, true, undefined]) {
        assert.deepEqual(validateResetPasswordInput(body), { error: "Request body must be an object." });
    }
    for (const badToken of ["short", "a".repeat(42), "a".repeat(44), 42, null]) {
        assert.deepEqual(validateResetPasswordInput({ token: badToken, password: "a-new-password" }),
            { error: "Password reset token is invalid." });
    }
    // The new password follows the registration rule, not the login one:
    // a short password is rejected even though it would be a valid login
    // password for a pre-existing account.
    assert.deepEqual(validateResetPasswordInput({ token, password: "short" }),
        { error: "Password must be at least 8 characters." });
    assert.deepEqual(validateResetPasswordInput({ token, password: "1234567" }),
        { error: "Password must be at least 8 characters." });
    assert.deepEqual(validateResetPasswordInput({ token, password: "x".repeat(73) }),
        { error: "Password must be at most 72 bytes." });
    assert.deepEqual(validateResetPasswordInput({ token, password: "a-new-password", role: "admin" }),
        { value: { token, password: "a-new-password" } });
});

// Session management (T2.5): the current password follows the login
// rule (any non-empty password is structurally valid, so a legacy
// short password can still be changed), while the new password follows
// the registration rule.
test("change-password validator requires a current password and a registration-strength new password", () => {
    assert.deepEqual(validateChangePasswordInput({ currentPassword: "old-password", newPassword: "a-new-password" }),
        { value: { currentPassword: "old-password", newPassword: "a-new-password" } });
    for (const body of [null, [1, 2], "text", 42, true, undefined]) {
        assert.deepEqual(validateChangePasswordInput(body), { error: "Request body must be an object." });
    }
    assert.deepEqual(validateChangePasswordInput({ currentPassword: "", newPassword: "a-new-password" }),
        { error: "Current password is required." });
    assert.deepEqual(validateChangePasswordInput({ currentPassword: "x".repeat(73), newPassword: "a-new-password" }),
        { error: "Current password must be at most 72 bytes." });
    assert.deepEqual(validateChangePasswordInput({ currentPassword: "old-password", newPassword: "short" }),
        { error: "Password must be at least 8 characters." });
    assert.deepEqual(validateChangePasswordInput({ currentPassword: "old-password", newPassword: "x".repeat(73) }),
        { error: "Password must be at most 72 bytes." });
    assert.deepEqual(validateChangePasswordInput({ currentPassword: "old-password", newPassword: "a-new-password", role: "admin" }),
        { value: { currentPassword: "old-password", newPassword: "a-new-password" } });
});

// ---------------------------------------------------------------------------
// Route tests: validation runs before password hashing and before the database.
// The pool is mocked in memory (no real database connection is attempted)
// and password-hashing calls are counted through delegating mocks, so
// these tests prove ordering: invalid input reaches neither hashing nor
// the database,
// while valid input reaches both with exactly the validated values.
// ---------------------------------------------------------------------------

const app = require("../../src/app");
const pool = require("../../src/db/db");

const realHash = passwordHash.hashPassword;
const realVerify = passwordHash.verifyPassword;
const realVerifyLogin = passwordHash.verifyLoginPassword;

// The mock delegates to a per-test behavior so each test controls what
// the "database" does: throw, return rows, or capture arguments.
let queryBehavior = async () => {
    throw Object.assign(new Error("Synthetic database failure"), { code: "ECONNREFUSED" });
};
const queryMock = test.mock.method(pool, "query", (...args) => {
    // Issue #4: limiter releases (DELETEs of reservations) are answered
    // here without touching the per-test behavior or `captured`, so
    // handler-query assertions keep seeing the handler's own query.
    if (typeof args[0] === "string" && args[0].includes("rate_limit_attempts")) {
        return Promise.resolve({ rows: [] });
    }
    return queryBehavior(...args);
});

// Issue #4: the limiter checks out a client for its reservation
// transaction. The fake client answers limiter SQL in memory: the
// advisory lock is always acquired, every reservation inserts, and the
// count stays below every limit, so valid requests pass the limiter and
// reach the handler under test.
// Issue #9: the register handler also checks out a client for its
// user-plus-token transaction. Transaction framing is a no-op in
// memory, and every other statement delegates to the per-test
// queryBehavior, so register tests keep controlling the "database".
let limiterInsertCount = 0;
function fakeLimiterClient() {
    return {
        query: async (...args) => {
            const sql = args[0];
            if (typeof sql === "string" && sql.includes("pg_advisory_xact_lock")) {
                return { rows: [{ pg_advisory_xact_lock: true }] };
            }
            if (typeof sql === "string" && sql.includes("INSERT INTO rate_limit_attempts")) {
                limiterInsertCount += 1;
                return { rows: [{ id: `limiter-${limiterInsertCount}` }] };
            }
            if (typeof sql === "string" && sql.includes("DELETE FROM rate_limit_attempts")) {
                return { rows: [], rowCount: 0 };
            }
            if (typeof sql === "string" && sql.includes("FROM rate_limit_attempts")) {
                return { rows: [{ count: 0, oldest: null }] };
            }
            if (typeof sql === "string" && sql.includes("pg_try_advisory_xact_lock")) {
                return { rows: [{ locked: true }] };
            }
            if (typeof sql === "string" && sql.includes("rate_limit_sweep_state")) {
                return { rows: [{ last_swept_at: new Date(0) }] };
            }
            if (typeof sql === "string" && /^(BEGIN|COMMIT|ROLLBACK)/.test(sql.trim())) {
                return { rows: [] };
            }
            return queryBehavior(...args);
        },
        release: () => {},
    };
}
let connectBehavior = async () => fakeLimiterClient();
const connectMock = test.mock.method(pool, "connect", (...args) => connectBehavior(...args));
const hashMock = test.mock.method(passwordHash, "hashPassword", (...args) => realHash(...args));
const verifyMock = test.mock.method(passwordHash, "verifyPassword", (...args) => realVerify(...args));
// Phase 2 item 8: login verifies through the timing-equalized
// verifyLoginPassword; count it as the login verify work.
const verifyLoginMock = test.mock.method(passwordHash, "verifyLoginPassword", (...args) => realVerifyLogin(...args));

let server;
let baseUrl;
let stubServer;
// PR3 (N07): when set, the stub answers HIBP range requests for this
// prefix with the matching suffix, so a chosen password tests breached.
let breachedRange = null;

test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    // Issue #9: registration sends a verification email after commit.
    // Point the resend client at this loopback stub (honored only under
    // test isolation) so no test ever calls the real Resend API.
    const http = require("node:http");
    stubServer = http.createServer((req, res) => {
        // HIBP k-anonymity range lookup: a GET for a 5-hex prefix gets
        // the breached suffix when one is armed, otherwise an empty body
        // (not breached). No test ever calls the real HIBP API.
        if (req.method === "GET" && /^\/[0-9A-F]{5}$/.test(req.url)) {
            const body = breachedRange && req.url === `/${breachedRange.prefix}`
                ? `${breachedRange.suffix}:3\n`
                : "";
            res.writeHead(200, { "Content-Type": "text/plain" });
            res.end(body);
            return;
        }
        req.resume();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end("{}");
    });
    await new Promise((resolve) => stubServer.listen(0, "127.0.0.1", resolve));
    process.env.RESEND_API_BASE_URL = `http://127.0.0.1:${stubServer.address().port}`;
    process.env.HIBP_API_BASE_URL = `http://127.0.0.1:${stubServer.address().port}`;
});

test.after(async () => {
    if (server.closeAllConnections) {
        server.closeAllConnections();
    }
    await new Promise((resolve) => server.close(resolve));
    if (stubServer) {
        await new Promise((resolve) => stubServer.close(resolve));
    }
    delete process.env.RESEND_API_BASE_URL;
    delete process.env.HIBP_API_BASE_URL;
    queryMock.mock.restore();
    connectMock.mock.restore();
    hashMock.mock.restore();
    verifyMock.mock.restore();
    await pool.end();
});

async function request(path, options = {}) {
    const { headers, ...rest } = options;
    const response = await fetch(`${baseUrl}${path}`, {
        ...rest,
        headers: { Connection: "close", ...headers },
    });
    const text = await response.text();
    return {
        response,
        text,
        json: text ? JSON.parse(text) : null,
    };
}

function assertJsonError(result, status, body) {
    assert.equal(result.response.status, status);
    assert.match(result.response.headers.get("content-type") || "", /application\/json/);
    assert.deepEqual(result.json, body);
    assert.ok(!result.text.includes("<!DOCTYPE"), result.text);
    // A real stack frame looks like a newline followed by "at ... (...)";
    // the plain substring " at " also appears in legitimate messages such
    // as "at most", so only the stack-frame shape is rejected here.
    assert.ok(!/\n\s+at\s+\S+\s+\(/.test(result.text), result.text);
}

function callCounts() {
    return {
        query: queryMock.mock.calls.length,
        connect: connectMock.mock.calls.length,
        hash: hashMock.mock.calls.length,
        verify: verifyMock.mock.calls.length + verifyLoginMock.mock.calls.length,
    };
}

async function post(path, body, raw = false) {
    const defaults = raw ? { body, headers: {} } : registerDefaults(path, body);
    return request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...defaults.headers },
        body: raw ? body : JSON.stringify(defaults.body),
    });
}

// Sends an invalid request and proves it was rejected with the expected
// 400 before any database or password-hashing call: all call counts are unchanged.
// Issue #4: validation runs before the limiter, so invalid input also
// causes zero limiter client checkouts.
async function assertRejected(path, body, expectedError, { raw = false, hashMethod = "hash" } = {}) {
    const before = callCounts();
    const result = await post(path, body, raw);
    assertJsonError(result, 400, { error: expectedError, code: "VALIDATION_FAILED" });
    const after = callCounts();
    assert.equal(after.query, before.query, "invalid input must cause zero database calls");
    assert.equal(after.connect, before.connect, "invalid input must cause zero database checkouts");
    assert.equal(after[hashMethod], before[hashMethod], "invalid input must not reach password hashing");
}

test("register rejects invalid input before password hashing and the database", async () => {
    queryBehavior = async () => {
        throw Object.assign(new Error("Synthetic database failure"), { code: "ECONNREFUSED" });
    };
    await assertRejected("/api/auth/register",
        validRegister({ password: undefined }), "Password is required.");
    await assertRejected("/api/auth/register",
        validRegister({ email: "not-an-email" }), "Email address is invalid.");
    await assertRejected("/api/auth/register",
        validRegister({ acceptTerms: false }), "Accept the Terms of Service to register.");
    // Step 7 PR B: an invalid age band is now stopped by eligibility
    // (neutral 403, counted) before validation ever sees it; the
    // validator's own age message is covered by the pure unit tests.
    {
        const result = await post("/api/auth/register", validRegister({ ageRange: "true" }));
        assertJsonError(result, 403, {
            error: "Account registration is not available.",
            code: "REGISTRATION_NOT_AVAILABLE",
        });
    }
    await assertRejected("/api/auth/register",
        validRegister({ termsVersion: "old-v1" }), "Terms version is outdated. Review the current Terms and try again.");
    await assertRejected("/api/auth/register",
        validRegister({ email: "a@.b.com" }), "Email address is invalid.");
    await assertRejected("/api/auth/register",
        validRegister({ lastName: "n".repeat(101) }), "Last name must be at most 100 characters.");
    await assertRejected("/api/auth/register",
        validRegister({ firstName: 42 }), "First name is required.");
    // A non-object body carries no eligibility signals, so it is
    // blocked neutrally before validation (Step 7 PR B order).
    {
        const result = await post("/api/auth/register", "[1, 2]", true);
        assertJsonError(result, 403, {
            error: "Account registration is not available.",
            code: "REGISTRATION_NOT_AVAILABLE",
        });
    }
});

test("login rejects invalid input before password hashing and the database", async () => {
    queryBehavior = async () => {
        throw Object.assign(new Error("Synthetic database failure"), { code: "ECONNREFUSED" });
    };
    await assertRejected("/api/auth/login",
        validLogin({ email: "not-an-email" }), "Email address is invalid.", { hashMethod: "verify" });
    await assertRejected("/api/auth/login",
        validLogin({ password: "" }), "Password is required.", { hashMethod: "verify" });
    await assertRejected("/api/auth/login",
        validLogin({ password: "x".repeat(73) }), "Password must be at most 72 bytes.", { hashMethod: "verify" });
    await assertRejected("/api/auth/login",
        "[1, 2]", "Request body must be an object.", { raw: true, hashMethod: "verify" });
});

test("register passes trimmed values to the insert and hashes the password", async () => {
    const captured = [];
    queryBehavior = async (...args) => {
        captured.push(args);
        return { rows: [{ id: 7, first_name: "Test", last_name: "User", email: "test@example.com" }] };
    };
    const before = callCounts();
    const result = await post("/api/auth/register", validRegister({
        firstName: "  Test  ",
        lastName: "User ",
        email: "  test@example.com  ",
    }));
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.json, { email: "test@example.com" });
    const userInsert = captured.find((args) => /INSERT INTO users/.test(args[0]));
    assert.ok(userInsert, "user insert must run");
    assert.equal(userInsert[1][0], "Test");
    assert.equal(userInsert[1][1], "User");
    assert.equal(userInsert[1][2], "test@example.com");
    assert.match(userInsert[1][3], /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/, "new hashes must be Argon2id");
    assert.notEqual(userInsert[1][3], "a-valid-password");
    // Issue #9: the same transaction inserts the first verification
    // token: the user id, a 32-byte hash (never the raw token), and a
    // 24-hour expiry.
    const tokenInsert = captured.find((args) => /INSERT INTO email_verification_tokens/.test(args[0]));
    assert.ok(tokenInsert, "token insert must run in the same transaction");
    assert.equal(tokenInsert[1][0], 7);
    const acceptanceInsert = captured.find((args) => /INSERT INTO user_terms_acceptances/.test(args[0]));
    assert.deepEqual(acceptanceInsert[1], [7, "draft-launch-v1",
        "phased-registration-v1:phase1-us-only",
        "US", "US", "US", "16to17", "eligible"]);
    assert.ok(Buffer.isBuffer(tokenInsert[1][1]), "only the hash is stored");
    assert.equal(tokenInsert[1][1].length, 32);
    const expiry = new Date(tokenInsert[1][2]).getTime();
    assert.ok(expiry > Date.now() + 23 * 60 * 60 * 1000 && expiry <= Date.now() + 24 * 60 * 60 * 1000);
    assert.equal(callCounts().hash, before.hash + 1, "valid registration must hash exactly once");
});

test("register rejects a breached password before bcrypt and the database", async () => {
    // PR3 (N07): the HIBP check runs after rate limiting and before
    // bcrypt, so a breached password costs no hash and no insert.
    const password = "breached-password-1";
    const sha1 = crypto.createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
    breachedRange = { prefix: sha1.slice(0, 5), suffix: sha1.slice(5) };
    try {
        const before = callCounts();
        const result = await post("/api/auth/register", validRegister({ password }));
        assertJsonError(result, 400, {
            error: "This password has appeared in a data breach. Choose a different password.",
            code: "VALIDATION_FAILED",
        });
        const after = callCounts();
        assert.equal(after.hash, before.hash, "a breached password must not reach bcrypt");
        assert.equal(after.query, before.query, "a breached password must cause zero database calls");
    } finally {
        breachedRange = null;
    }
});

test("register ignores unknown fields", async () => {
    const captured = [];
    queryBehavior = async (...args) => {
        captured.push(args);
        return { rows: [{ id: 7 }] };
    };
    const result = await post("/api/auth/register", validRegister({ role: "admin" }));
    assert.equal(result.response.status, 200);
    const userInsert = captured.find((args) => /INSERT INTO users/.test(args[0]));
    assert.equal(userInsert[1].length, 4, "only the four validated values reach the query");
    assert.ok(!userInsert[1].includes("admin"));
});

test("register preserves email case in the insert", async () => {
    const captured = [];
    queryBehavior = async (...args) => {
        captured.push(args);
        return { rows: [{ id: 7 }] };
    };
    const result = await post("/api/auth/register", validRegister({ email: "Test@Example.COM" }));
    assert.equal(result.response.status, 200);
    const userInsert = captured.find((args) => /INSERT INTO users/.test(args[0]));
    assert.equal(userInsert[1][2], "Test@Example.COM");
});

test("duplicate registration returns the same email-only success response", async () => {
    queryBehavior = async () => {
        throw Object.assign(new Error("duplicate key"), { code: "23505" });
    };
    const result = await post("/api/auth/register", validRegister());
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.json, { email: 'test@example.com' });
});

test("login with unknown email and wrong password returns identical 401s", async () => {
    queryBehavior = async () => ({ rows: [] });
    const beforeUnknown = callCounts().verify;
    const unknown = await post("/api/auth/login", validLogin());
    assert.equal(callCounts().verify, beforeUnknown + 1, 'unknown accounts still perform password-hash work');
    assertJsonError(unknown, 401, {
        error: "Invalid email or password.",
        code: "INVALID_CREDENTIALS",
    });

    const passwordHash = await realHash("correct-password");
    queryBehavior = async () => ({
        rows: [{
            id: 42,
            first_name: "Test",
            last_name: "User",
            email: "test@example.com",
            password_hash: passwordHash,
        }],
    });
    const wrong = await post("/api/auth/login", validLogin({ password: "wrong-password" }));
    assertJsonError(wrong, 401, {
        error: "Invalid email or password.",
        code: "INVALID_CREDENTIALS",
    });
    assert.deepEqual(wrong.json, unknown.json);
    assert.equal(wrong.response.status, unknown.response.status);
});

test("login with valid credentials performs real password comparison and JWT signing", async () => {
    const passwordHash = await realHash("correct-password");
    queryBehavior = async () => ({
        rows: [{
            id: 42,
            first_name: "Test",
            last_name: "User",
            email: "test@example.com",
            password_hash: passwordHash,
            email_verified_at: new Date(),
        }],
    });
    const before = callCounts();
    const result = await post("/api/auth/login", validLogin({ password: "correct-password" }));
    assert.equal(result.response.status, 200);
    assert.equal(typeof result.json.token, "string");
    const decoded = jwt.verify(result.json.token, process.env.JWT_SECRET);
    assert.equal(decoded.userId, 42);
    assert.equal(callCounts().verify, before.verify + 1, "valid login must verify exactly once");
});

test("new hashes are Argon2id while cost-10 bcrypt hashes still verify", async () => {
    // Argon2id applies to NEW hashes only; existing bcrypt hashes must
    // keep verifying on login (and transparently migrate to Argon2id).
    // The login test above also proves a bcrypt hash authenticates end
    // to end.
    const fresh = await realHash("a-new-password-123");
    assert.match(fresh, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/, "new hashes must be Argon2id");
    assert.equal(await realVerify("a-new-password-123", fresh), true);
    const legacy = await bcrypt.hash("an-old-password-1", 10);
    assert.match(legacy, /^\$2b\$10\$/);
    assert.equal(await realVerify("an-old-password-1", legacy), true,
        "existing cost-10 bcrypt hashes must still verify");
});

test("login trims the email before lookup", async () => {
    let captured;
    const passwordHash = await realHash("correct-password");
    queryBehavior = async (...args) => {
        if (args[0].includes("SELECT * FROM users")) captured = args;
        return { rows: [{ id: 42, password_hash: passwordHash, email_verified_at: new Date() }] };
    };
    const result = await post("/api/auth/login", validLogin({
        email: "  test@example.com  ",
        password: "correct-password",
    }));
    assert.equal(result.response.status, 200);
    assert.equal(captured[1][0], "test@example.com");
});

test("login accepts a short pre-existing password", async () => {
    const passwordHash = await realHash("abc");
    queryBehavior = async () => ({
        rows: [{ id: 42, password_hash: passwordHash, email_verified_at: new Date() }],
    });
    const result = await post("/api/auth/login", validLogin({ password: "abc" }));
    assert.equal(result.response.status, 200);
    const decoded = jwt.verify(result.json.token, process.env.JWT_SECRET);
    assert.equal(decoded.userId, 42);
});

test("delete validator takes only the current password, with no minimum length", () => {
    assert.deepEqual(validateDeleteAccountInput({ password: "correct-password" }), {
        value: { password: "correct-password" },
    });
    // A short pre-existing password still confirms deletion: the
    // registration minimum is not enforced on the current password.
    assert.equal(validateDeleteAccountInput({ password: "abc" }).error, undefined);
    assert.deepEqual(validateDeleteAccountInput({}), { error: "Password is required." });
    assert.deepEqual(validateDeleteAccountInput({ password: "x".repeat(73) }), {
        error: "Password must be at most 72 bytes.",
    });
    assert.deepEqual(validateDeleteAccountInput("not-an-object"), {
        error: "Request body must be an object.",
    });
});
