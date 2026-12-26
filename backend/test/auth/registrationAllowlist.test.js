// Phase 7 invite-gated registration: REGISTRATION_ALLOWLIST_EMAILS.
// Mocked pool (no real database): limiter reservations and the
// registration transaction run against an in-memory fake client that
// captures every statement, so non-allowlisted attempts can be proven
// to create zero user/acceptance/evidence/token rows while still
// counting toward the per-IP register limit.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

process.env.GNOSIS_TEST_ISOLATION = "1";
delete process.env.PUBLIC_REGISTRATION_ENABLED;
delete process.env.REGISTRATION_ALLOWLIST_EMAILS;
delete process.env.REGISTRATION_LAUNCH_PHASE;
const { JWT_SECRET, RATE_LIMIT_KEY_SECRET, GEO_ASSERTION_SECRET } =
    require("../helpers/syntheticSecrets");
process.env.JWT_SECRET = JWT_SECRET;
process.env.RATE_LIMIT_KEY_SECRET = RATE_LIMIT_KEY_SECRET;
process.env.REGISTRATION_GEO_ASSERTION_SECRET = GEO_ASSERTION_SECRET;
process.env.RESEND_API_KEY = "synthetic-test-resend-key";
process.env.EMAIL_FROM = "Gnosis Test <test@example.invalid>";
process.env.FRONTEND_URL = "https://frontend.example.invalid";

const app = require("../../src/app");
const pool = require("../../src/db/db");
const { signGeoAssertion } = require("../../src/utils/geoAssertion");
const { getRegistrationAllowlist, isRegistrationAllowlisted } =
    require("../../src/utils/registrationAllowlist");

let captured = [];
const queryMock = test.mock.method(pool, "query", async (...args) => {
    captured.push(args);
    return { rows: [], rowCount: 0 };
});
function fakeClient() {
    return {
        query: async (...args) => {
            const sql = args[0];
            captured.push(args);
            if (sql.includes("pg_try_advisory_xact_lock")) return { rows: [{ locked: true }] };
            if (sql.includes("INSERT INTO rate_limit_attempts")) return { rows: [{ id: "limiter-1" }] };
            if (sql.includes("FROM rate_limit_attempts")) {
                return { rows: [{ count: 1, oldest: new Date() }] };
            }
            if (sql.includes("rate_limit_sweep_state")) {
                return { rows: [{ last_swept_at: new Date() }] };
            }
            if (/INSERT INTO users/.test(sql)) {
                return { rows: [{ id: 7, first_name: "Test", last_name: "User", email: args[1][2] }] };
            }
            return { rows: [] };
        },
        release: () => {},
    };
}
const connectMock = test.mock.method(pool, "connect", async () => fakeClient());

let server;
let baseUrl;
let stub;
test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    stub = http.createServer((req, res) => {
        req.resume();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(req.method === "GET" ? "" : "{}");
    });
    await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
    process.env.HIBP_API_BASE_URL = `http://127.0.0.1:${stub.address().port}`;
    process.env.RESEND_API_BASE_URL = `http://127.0.0.1:${stub.address().port}`;
});
test.after(async () => {
    if (server.closeAllConnections) server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => stub.close(resolve));
    delete process.env.HIBP_API_BASE_URL;
    delete process.env.RESEND_API_BASE_URL;
    queryMock.mock.restore();
    connectMock.mock.restore();
    await pool.end();
});

const CLOSED = { error: "Account registration is currently closed.", code: "REGISTRATION_CLOSED" };
async function withEnv(vars, fn) {
    const originals = {};
    for (const [name, value] of Object.entries(vars)) {
        originals[name] = process.env[name];
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
    }
    try {
        return await fn();
    } finally {
        for (const [name, value] of Object.entries(originals)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    }
}
async function status() {
    const response = await fetch(`${baseUrl}/api/auth/registration-status`,
        { headers: { Connection: "close" } });
    const text = await response.text();
    return { status: response.status, text, json: JSON.parse(text) };
}
async function register(email) {
    captured = [];
    const response = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json", Connection: "close",
            ...signGeoAssertion("US", GEO_ASSERTION_SECRET, Math.floor(Date.now() / 1000)),
        },
        body: JSON.stringify({
            firstName: "Test", lastName: "User", email,
            password: "a-valid-password", ageRange: "18plus",
            declaredCountry: "US", acceptTerms: true, termsVersion: "launch-v1",
        }),
    });
    const text = await response.text();
    return { status: response.status, text, json: text ? JSON.parse(text) : null };
}
function statementsMatching(pattern) {
    return captured.filter((args) => typeof args[0] === "string" && pattern.test(args[0]));
}
function assertNoAccountRows() {
    assert.equal(statementsMatching(/INSERT INTO users/).length, 0, "no user row");
    assert.equal(statementsMatching(/INSERT INTO user_terms_acceptances/).length, 0,
        "no acceptance/evidence row");
    assert.equal(statementsMatching(/INSERT INTO email_verification_tokens/).length, 0,
        "no verification token row");
}

test("allowlist parsing: unset/empty is none, valid list is active, any bad entry poisons", async () => {
    await withEnv({ REGISTRATION_ALLOWLIST_EMAILS: undefined }, async () => {
        assert.equal(getRegistrationAllowlist().state, "none");
    });
    for (const value of ["", "   "]) {
        await withEnv({ REGISTRATION_ALLOWLIST_EMAILS: value }, async () => {
            assert.equal(getRegistrationAllowlist().state, "none");
        });
    }
    await withEnv({ REGISTRATION_ALLOWLIST_EMAILS: " Operator@Example.com , second@example.com " }, async () => {
        assert.equal(getRegistrationAllowlist().state, "active");
        assert.equal(isRegistrationAllowlisted("operator@example.com"), true);
        assert.equal(isRegistrationAllowlisted(" OPERATOR@example.COM "), true);
        assert.equal(isRegistrationAllowlisted("other@example.com"), false);
    });
    for (const value of ["not-an-email", "ok@example.com, bogus", "ok@example.com,,second@example.com",
        "ok@example.com,", ",ok@example.com", "ok@example", "a b@example.com"]) {
        await withEnv({ REGISTRATION_ALLOWLIST_EMAILS: value }, async () => {
            assert.equal(getRegistrationAllowlist().state, "invalid", value);
            assert.equal(isRegistrationAllowlisted("ok@example.com"), false, value);
        });
    }
});

test("closed by default: status closed, register 403 with zero database work", async () => {
    await withEnv({ PUBLIC_REGISTRATION_ENABLED: undefined, REGISTRATION_ALLOWLIST_EMAILS: undefined }, async () => {
        assert.deepEqual((await status()).json, { enabled: false });
        const result = await register("anyone@example.com");
        assert.equal(result.status, 403);
        assert.deepEqual(result.json, CLOSED);
        assert.equal(captured.length, 0, "no database work when closed");
    });
});

test("invalid allowlist fails closed for everyone, including listed addresses", async () => {
    await withEnv({
        PUBLIC_REGISTRATION_ENABLED: undefined,
        REGISTRATION_ALLOWLIST_EMAILS: "operator@example.com, bogus",
    }, async () => {
        assert.deepEqual((await status()).json, { enabled: false });
        const result = await register("operator@example.com");
        assert.equal(result.status, 403);
        assert.deepEqual(result.json, CLOSED);
        assert.equal(captured.length, 0, "no database work on invalid config");
    });
});

test("invite mode: status is inviteOnly and never echoes addresses", async () => {
    await withEnv({
        PUBLIC_REGISTRATION_ENABLED: undefined,
        REGISTRATION_ALLOWLIST_EMAILS: "operator@example.com",
    }, async () => {
        const result = await status();
        assert.deepEqual(result.json, { enabled: false, inviteOnly: true });
        assert.ok(!result.text.includes("operator@example.com"));
    });
});

test("invite mode: non-allowlisted gets byte-identical closed body, counted, no account rows", async () => {
    await withEnv({
        PUBLIC_REGISTRATION_ENABLED: undefined,
        REGISTRATION_ALLOWLIST_EMAILS: "operator@example.com",
    }, async () => {
        const result = await register("stranger@example.com");
        assert.equal(result.status, 403);
        assert.deepEqual(result.json, CLOSED);
        assert.equal(result.text, JSON.stringify(CLOSED));
        assertNoAccountRows();
        const attempts = statementsMatching(/INSERT INTO rate_limit_attempts/)
            .filter((args) => args[1][1] === "register_ip");
        assert.equal(attempts.length, 1, "non-allowlisted attempt counts toward register limit");
    });
});

test("invite mode: allowlisted email registers end-to-end, case/whitespace variants match", async () => {
    await withEnv({
        PUBLIC_REGISTRATION_ENABLED: undefined,
        REGISTRATION_ALLOWLIST_EMAILS: " Operator@Example.com ",
    }, async () => {
        const result = await register("operator@example.COM");
        assert.equal(result.status, 200);
        assert.deepEqual(result.json, { email: "operator@example.COM" });
        assert.equal(statementsMatching(/INSERT INTO users/).length, 1);
        assert.equal(statementsMatching(/INSERT INTO user_terms_acceptances/).length, 1);
        assert.equal(statementsMatching(/INSERT INTO email_verification_tokens/).length, 1);
    });
});

test("public mode unchanged: allowlist does not restrict when public registration is on", async () => {
    await withEnv({
        PUBLIC_REGISTRATION_ENABLED: "true",
        REGISTRATION_ALLOWLIST_EMAILS: "operator@example.com",
    }, async () => {
        assert.deepEqual((await status()).json, { enabled: true });
        const result = await register("anyone@example.com");
        assert.equal(result.status, 200);
        assert.equal(statementsMatching(/INSERT INTO users/).length, 1);
    });
});
