// Step 7 PR B: route enforcement + evidence for phased registration.
// Mocked pool (no real database): limiter reservations and the
// registration transaction run against an in-memory fake client that
// captures every statement, so blocked attempts can be proven to
// create zero user/acceptance/evidence rows.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

process.env.GNOSIS_TEST_ISOLATION = "1";
process.env.PUBLIC_REGISTRATION_ENABLED = "true";
const { JWT_SECRET, RATE_LIMIT_KEY_SECRET, GEO_ASSERTION_SECRET } =
    require("../helpers/syntheticSecrets");
process.env.JWT_SECRET = JWT_SECRET;
process.env.RATE_LIMIT_KEY_SECRET = RATE_LIMIT_KEY_SECRET;
process.env.REGISTRATION_GEO_ASSERTION_SECRET = GEO_ASSERTION_SECRET;
process.env.RESEND_API_KEY = "synthetic-resend-key";
process.env.EMAIL_FROM = "Gnosis Test <test@example.invalid>";
process.env.FRONTEND_URL = "https://frontend.example.invalid";

const app = require("../../src/app");
const pool = require("../../src/db/db");
const { signGeoAssertion } = require("../../src/utils/geoAssertion");

let captured = [];
let eligibilityCount = 1;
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
                const policy = args[1][1];
                return { rows: [{ count: policy === "register_eligibility_ip" ? eligibilityCount : 1, oldest: new Date() }] };
            }
            if (sql.includes("rate_limit_sweep_state")) {
                return { rows: [{ last_swept_at: new Date() }] };
            }
            if (/INSERT INTO users/.test(sql)) {
                return { rows: [{ id: 7, first_name: "Test", last_name: "User", email: "new@example.com" }] };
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
    // Loopback stub for HIBP (empty range = not breached) and Resend.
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

const NEUTRAL = { error: "Account registration is not available.", code: "REGISTRATION_NOT_AVAILABLE" };
function signed(country, ts = Math.floor(Date.now() / 1000)) {
    return signGeoAssertion(country, GEO_ASSERTION_SECRET, ts);
}
async function register({ geo = "US", declared = "US", ageRange = "16to17", headers, body = {} } = {}) {
    captured = [];
    eligibilityCount = 1;
    const payload = {
        firstName: "Test", lastName: "User", email: "new@example.com",
        password: "a-valid-password", ageRange, acceptTerms: true,
        termsVersion: "draft-launch-v1", ...body,
    };
    if (declared !== undefined) payload.declaredCountry = declared;
    const response = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json", Connection: "close",
            ...(headers !== undefined ? headers : signed(geo)),
        },
        body: JSON.stringify(payload),
    });
    const text = await response.text();
    return { status: response.status, json: text ? JSON.parse(text) : null, headers: response.headers };
}
function statementsMatching(pattern) {
    return captured.filter((args) => typeof args[0] === "string" && pattern.test(args[0]));
}
function assertBlocked(result) {
    assert.equal(result.status, 403);
    assert.deepEqual(result.json, NEUTRAL);
    assert.equal(statementsMatching(/INSERT INTO users/).length, 0, "no user row on block");
    assert.equal(statementsMatching(/INSERT INTO user_terms_acceptances/).length, 0,
        "no acceptance/evidence row on block");
    assert.equal(statementsMatching(/INSERT INTO email_verification_tokens/).length, 0);
    const attempts = statementsMatching(/INSERT INTO rate_limit_attempts/)
        .filter((args) => args[1][1] === "register_eligibility_ip");
    assert.equal(attempts.length, 1, "blocked attempt counted per IP-HMAC");
}

test("gate closed takes precedence over eligibility, with zero database work", async () => {
    const original = process.env.PUBLIC_REGISTRATION_ENABLED;
    delete process.env.PUBLIC_REGISTRATION_ENABLED;
    try {
        const connects = connectMock.mock.callCount();
        const result = await register({ geo: "CA", declared: "CA", ageRange: "18plus" });
        assert.equal(result.status, 403);
        assert.deepEqual(result.json, {
            error: "Account registration is currently closed.",
            code: "REGISTRATION_CLOSED",
        });
        assert.equal(connectMock.mock.callCount(), connects);
    } finally {
        process.env.PUBLIC_REGISTRATION_ENABLED = original;
    }
});

test("each matrix row admits its minimum band and records evidence fields", async () => {
    const rows = [
        ["US", "13to15", "US"], ["DE", "16to17", "EU_EEA"], ["GB", "16to17", "UK"],
        ["BR", "18plus", "BR"], ["IN", "18plus", "IN"],
    ];
    for (const [country, ageRange, group] of rows) {
        const result = await register({ geo: country, declared: country, ageRange });
        assert.equal(result.status, 200, `${country}/${ageRange}`);
        const acceptance = statementsMatching(/INSERT INTO user_terms_acceptances/);
        assert.equal(acceptance.length, 1);
        assert.deepEqual(acceptance[0][1], [7, "draft-launch-v1", "phased-registration-v1",
            group, group, group, ageRange, "eligible"], `${country} evidence shape`);
        // Eligible attempts do not spend the eligibility budget.
        const attempts = statementsMatching(/INSERT INTO rate_limit_attempts/)
            .filter((args) => args[1][1] === "register_eligibility_ip");
        assert.equal(attempts.length, 0);
    }
});

test("below-minimum and blocked-country attempts get the one neutral 403", async () => {
    for (const attempt of [
        { geo: "DE", declared: "DE", ageRange: "13to15" },
        { geo: "GB", declared: "GB", ageRange: "13to15" },
        { geo: "BR", declared: "BR", ageRange: "16to17" },
        { geo: "IN", declared: "IN", ageRange: "16to17" },
        { geo: "CA", declared: "CA", ageRange: "18plus" },
        { geo: "US", declared: "US", ageRange: "under13" },
        { geo: "US", declared: "US", ageRange: "13to17" },
        { geo: "US", declared: null, ageRange: "18plus" },
        { geo: "US", declared: "XX", ageRange: "18plus" },
    ]) {
        assertBlocked(await register(attempt));
    }
});

test("most-restrictive rule: travel and discrepancy never resolve in the user's favor", async () => {
    // EU resident registering from the US: declared residence blocks.
    assertBlocked(await register({ geo: "US", declared: "DE", ageRange: "13to15" }));
    // US resident registering from the EU: geo blocks.
    assertBlocked(await register({ geo: "DE", declared: "US", ageRange: "13to15" }));
    // Either signal in a blocked country blocks an adult.
    assertBlocked(await register({ geo: "US", declared: "CA", ageRange: "18plus" }));
    assertBlocked(await register({ geo: "CA", declared: "US", ageRange: "18plus" }));
    // Stricter group wins and is recorded as effective (both groups kept).
    const result = await register({ geo: "BR", declared: "US", ageRange: "18plus" });
    assert.equal(result.status, 200);
    const acceptance = statementsMatching(/INSERT INTO user_terms_acceptances/);
    assert.deepEqual(acceptance[0][1].slice(2),
        ["phased-registration-v1", "BR", "US", "BR", "18plus", "eligible"]);
});

test("direct API calls cannot forge geo: raw header, bad signature, stale assertion", async () => {
    assertBlocked(await register({ headers: { "x-vercel-ip-country": "US" } }));
    assertBlocked(await register({ headers: {} }));
    const forged = { ...signed("US"), "x-gnosis-geo-signature": "0".repeat(64) };
    assertBlocked(await register({ headers: forged }));
    const tampered = { ...signed("DE"), "x-gnosis-geo-country": "US" };
    assertBlocked(await register({ headers: tampered }));
    const stale = signed("US", Math.floor(Date.now() / 1000) - 3600);
    assertBlocked(await register({ headers: stale }));
});

test("unset assertion secret fails closed even for a well-formed assertion", async () => {
    const original = process.env.REGISTRATION_GEO_ASSERTION_SECRET;
    delete process.env.REGISTRATION_GEO_ASSERTION_SECRET;
    try {
        assertBlocked(await register({}));
    } finally {
        process.env.REGISTRATION_GEO_ASSERTION_SECRET = original;
    }
});

test("spent eligibility budget returns the generic 429", async () => {
    captured = [];
    const payload = {
        firstName: "Test", lastName: "User", email: "new@example.com",
        password: "a-valid-password", ageRange: "18plus", declaredCountry: "CA",
        acceptTerms: true, termsVersion: "draft-launch-v1",
    };
    eligibilityCount = 21;
    const response = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close", ...signed("CA") },
        body: JSON.stringify(payload),
    });
    assert.equal(response.status, 429);
    assert.deepEqual(await response.json(), {
        error: "Too many attempts. Please try again later.",
        code: "RATE_LIMITED",
    });
    assert.ok(Number(response.headers.get("retry-after")) >= 1);
    assert.equal(statementsMatching(/INSERT INTO users/).length, 0);
});

test("eligible but invalid input fails validation with zero database work", async () => {
    const connects = connectMock.mock.callCount();
    const result = await register({ body: { password: undefined } });
    assert.equal(result.status, 400);
    assert.deepEqual(result.json, { error: "Password is required.", code: "VALIDATION_FAILED" });
    assert.equal(connectMock.mock.callCount(), connects);
});
