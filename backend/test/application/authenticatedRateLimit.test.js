const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

// Explicit isolation also protects direct node --test invocations.
process.env.GNOSIS_TEST_ISOLATION = "1";
const { JWT_SECRET, RATE_LIMIT_KEY_SECRET } = require("../helpers/syntheticSecrets");
process.env.JWT_SECRET = JWT_SECRET;
process.env.RATE_LIMIT_KEY_SECRET = RATE_LIMIT_KEY_SECRET;
// Issue #9: app.js validates email configuration at import time.
process.env.RESEND_API_KEY = "re_test_synthetic";
process.env.EMAIL_FROM = "Gnosis Test <test@example.invalid>";
process.env.FRONTEND_URL = "https://frontend.example.invalid";
// One trusted proxy hop so tests can present distinct client IPs via
// X-Forwarded-For, mirroring the deployed proxy chain. The aggregate
// buckets key on the user, so IP rotation must not evade them.
process.env.TRUST_PROXY = "1";

const app = require("../../src/app");
const pool = require("../../src/db/db");
const { computeKeyHash, POLICIES, RATE_LIMITED_BODY } = require("../../src/utils/rateLimit");

// Stateful in-memory stand-in for rate_limit_attempts, keyed by the
// limiter's HMAC key, with transaction rollback removing the
// provisional row and per-key advisory locks held until COMMIT or
// ROLLBACK exactly as PostgreSQL would. This exercises the real
// middleware counting, aggregate sharing, per-user keying, and
// concurrent-burst strictness without a database (the
// searchRateLimit.test.js pattern).
let attempts;
let locks;
let nextId;
let storeFails;
let connectCount;
let releaseCount;

function resetStore() {
    attempts = new Map();
    locks = new Map();
    nextId = 1;
    storeFails = false;
    connectCount = 0;
    releaseCount = 0;
}
resetStore();

function bucketKey(policy, userId) {
    return computeKeyHash(policy, [String(userId)], RATE_LIMIT_KEY_SECRET).toString("hex");
}

// Pre-fill a user's bucket to `count` rows inside the window, the
// unit-level equivalent of the application suite seeding 29 prior
// session-list attempts: filling 300 rows over HTTP would burn the
// suite budget for no extra proof.
function seedBucket(policy, userId, count) {
    const key = bucketKey(policy, userId);
    const rows = attempts.get(key) || [];
    for (let i = 0; i < count; i++) {
        rows.push({ id: nextId++, at: Date.now() });
    }
    attempts.set(key, rows);
}

function bucketCount(policy, userId) {
    return (attempts.get(bucketKey(policy, userId)) || []).length;
}

const SID = "00000000-0000-4000-8000-000000000001";

const queryMock = test.mock.method(pool, "query", async (sql, params) => {
    if (typeof sql !== "string") throw new Error("Unexpected non-string query");
    if (sql.includes("DELETE FROM rate_limit_attempts")) {
        for (const rows of attempts.values()) {
            const index = rows.findIndex((row) => row.id === params[0]);
            if (index !== -1) rows.splice(index, 1);
        }
        return { rows: [], rowCount: 1 };
    }
    if (sql.includes("FROM auth_sessions")) {
        return { rows: [{ id: SID }] };
    }
    if (sql.includes("UPDATE auth_sessions")) {
        return { rows: [], rowCount: 1 };
    }
    if (sql.includes("INSERT INTO security_events")) {
        return { rows: [], rowCount: 1 };
    }
    if (sql.includes("FROM users")) {
        return { rows: [{
            id: params[0], first_name: "Test", last_name: "User",
            email: "test@example.com", email_verified_at: "2026-01-01T00:00:00.000Z",
        }] };
    }
    if (sql.includes("FROM user_mfa")) {
        return { rows: [] };
    }
    if (sql.includes("sensitive_data_consent_state")) {
        return { rows: [{ eligibility_group: "US", consent_group: null, status: null, consent_version: null }] };
    }
    if (sql.includes("passage_validation")) {
        return { rows: [{ book_exists: true, matched: 1 }] };
    }
    if (sql.includes("INSERT INTO user_reading_state")) {
        return { rows: [{
            user_id: params[0], book_id: params[1], chapter_number: params[2],
            translation: params[3], commentary_id: params[4], verse_number: params[5],
        }] };
    }
    if (sql.includes("FROM user_reading_state")) {
        return { rows: [] };
    }
    if (sql.includes("FROM bible_books")) {
        return { rows: [{ id: 2, name: "Genesis" }] };
    }
    if (sql.includes("FROM bible_translations") || sql.includes("FROM commentaries")) {
        return { rows: [{ "1": 1 }] };
    }
    if (sql.includes("COUNT(*)")) {
        return { rows: [{ count: 0, bytes: 0 }] };
    }
    if (sql.includes("FROM notes") || sql.includes("FROM bookmarks")
        || sql.includes("FROM highlights")) {
        return { rows: [] };
    }
    throw new Error(`Unexpected query in authenticated-rate-limit test: ${sql}`);
});

const connectMock = test.mock.method(pool, "connect", async () => {
    if (storeFails) {
        throw Object.assign(new Error("Synthetic store failure"), { code: "ECONNREFUSED" });
    }
    connectCount++;
    let provisional = null;
    const heldLocks = new Set();
    const releaseLocks = () => {
        for (const key of heldLocks) {
            if (locks.get(key) === heldLocks) locks.delete(key);
        }
        heldLocks.clear();
    };
    return {
        query: async (sql, params) => {
            if (typeof sql === "string" && sql.includes("pg_try_advisory_xact_lock")) {
                const key = params.join(":");
                const holder = locks.get(key);
                if (holder && holder !== heldLocks) {
                    return { rows: [{ locked: false }] };
                }
                locks.set(key, heldLocks);
                heldLocks.add(key);
                return { rows: [{ locked: true }] };
            }
            if (typeof sql === "string" && sql.includes("INSERT INTO rate_limit_attempts")) {
                const key = params[0].toString("hex");
                const row = { id: nextId++, at: Date.now() };
                if (!attempts.has(key)) attempts.set(key, []);
                attempts.get(key).push(row);
                provisional = { key, id: row.id };
                return { rows: [{ id: row.id }] };
            }
            if (typeof sql === "string" && sql.includes("FROM rate_limit_attempts")) {
                const key = params[0].toString("hex");
                const rows = (attempts.get(key) || [])
                    .filter((row) => row.at > Date.now() - params[2]);
                return { rows: [{
                    count: rows.length,
                    oldest: rows.length ? new Date(Math.min(...rows.map((row) => row.at))) : null,
                }] };
            }
            if (typeof sql === "string" && sql.includes("rate_limit_sweep_state")) {
                return { rows: [{ last_swept_at: new Date() }] };
            }
            if (typeof sql === "string" && /^\s*(BEGIN|COMMIT|ROLLBACK)\s*;?\s*$/i.test(sql)) {
                if (sql.trim().toUpperCase() === "ROLLBACK" && provisional) {
                    const rows = attempts.get(provisional.key) || [];
                    const index = rows.findIndex((row) => row.id === provisional.id);
                    if (index !== -1) rows.splice(index, 1);
                }
                if (sql.trim().toUpperCase() !== "BEGIN") {
                    provisional = null;
                    releaseLocks();
                }
                return { rows: [] };
            }
            if (typeof sql === "string" && sql.includes("set_config")) {
                return { rows: [{ set_config: "1" }] };
            }
            return queryMock(sql, params);
        },
        release: () => { releaseCount++; },
    };
});

let server;
let baseUrl;

test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
    if (server.closeAllConnections) {
        server.closeAllConnections();
    }
    await new Promise((resolve) => server.close(resolve));
    queryMock.mock.restore();
    connectMock.mock.restore();
    await pool.end();
});

test.beforeEach(() => {
    resetStore();
});

function token(userId) {
    return jwt.sign({ userId, sid: SID }, JWT_SECRET,
        { expiresIn: "15m", issuer: "gnosis", audience: "gnosis-api" });
}

async function request(path, { userId = 1, ip = "203.0.113.20", method = "GET", body } = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
            Connection: "close",
            "X-Forwarded-For": ip,
            ...(userId === null ? {} : { Authorization: `Bearer ${token(userId)}` }),
            ...(body === undefined || method === "GET" ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined || method === "GET" ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { response, json: text ? JSON.parse(text) : null };
}

function assertRateLimited({ response, json }) {
    assert.equal(response.status, 429);
    assert.deepEqual(json, RATE_LIMITED_BODY);
    const retryAfter = Number(response.headers.get("retry-after"));
    assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60,
        `Retry-After ${retryAfter}`);
}

test("the three aggregate policies match the approved limits", () => {
    assert.deepEqual(POLICIES.private_read_user, { windowMs: 60 * 1000, limit: 300 });
    assert.deepEqual(POLICIES.reading_state_write_user, { windowMs: 60 * 1000, limit: 120 });
    assert.deepEqual(POLICIES.private_mutation_user, { windowMs: 60 * 1000, limit: 60 });
});

test("under-limit private reads are unchanged", async () => {
    const profile = await request("/api/auth/profile");
    assert.equal(profile.response.status, 200);
    assert.equal(profile.json.email, "test@example.com");

    const status = await request("/api/auth/mfa/status");
    assert.equal(status.response.status, 200);
    assert.deepEqual(status.json, { enrolled: false });

    for (const path of ["/api/notes", "/api/bookmarks", "/api/highlights"]) {
        const list = await request(path);
        assert.equal(list.response.status, 200, path);
    }
    // Five reads, one shared bucket, one reservation each.
    assert.equal(bucketCount("private_read_user", 1), 5);
});

test("profile is throttled by the read aggregate, shared across read routes", async () => {
    seedBucket("private_read_user", 1, 299);
    const last = await request("/api/auth/profile");
    assert.equal(last.response.status, 200, "the 300th read must succeed");

    // The bucket is aggregate: a different read route is now blocked,
    // and the blocked attempt does not consume or extend quota.
    assertRateLimited(await request("/api/notes"));
    assertRateLimited(await request("/api/auth/profile"));
    assert.equal(bucketCount("private_read_user", 1), 300);
});

test("every private read route is behind the read aggregate", async () => {
    seedBucket("private_read_user", 1, 300);
    for (const path of [
        "/api/notes", "/api/notes/1", "/api/bookmarks", "/api/bookmarks/1",
        "/api/highlights", "/api/reading-state",
        "/api/auth/profile", "/api/auth/mfa/status",
    ]) {
        assertRateLimited(await request(path));
    }
});

test("every private mutation route is behind the mutation aggregate", async () => {
    seedBucket("private_mutation_user", 1, 60);
    for (const [method, path] of [
        ["POST", "/api/notes"], ["PATCH", "/api/notes/1"], ["DELETE", "/api/notes/1"],
        ["POST", "/api/bookmarks"], ["PUT", "/api/bookmarks/1"], ["DELETE", "/api/bookmarks/1"],
        ["POST", "/api/highlights"], ["DELETE", "/api/highlights/passage"],
        ["DELETE", "/api/highlights/1"], ["POST", "/api/auth/logout-all"],
    ]) {
        assertRateLimited(await request(path, { method, body: {} }));
    }
    assert.equal(bucketCount("private_mutation_user", 1), 60,
        "blocked attempts rolled their reservations back");
});

test("mutations count every request, including malformed ones", async () => {
    seedBucket("private_mutation_user", 1, 59);
    // The 60th mutation is malformed and answers 400 from the
    // controller, but it still spends the last slot.
    const malformed = await request("/api/bookmarks", { method: "POST", body: {} });
    assert.equal(malformed.response.status, 400);
    assertRateLimited(await request("/api/bookmarks", { method: "POST", body: {} }));
    assert.equal(bucketCount("private_mutation_user", 1), 60);
});

test("reading-state PUT has its own bucket with burst headroom", async () => {
    const position = { bookId: 2, chapter: 1, translation: "ESV" };
    seedBucket("reading_state_write_user", 1, 119);
    const last = await request("/api/reading-state", { method: "PUT", body: position });
    assert.equal(last.response.status, 200, "the 120th save must succeed");
    assert.equal(last.json.book, "Genesis");
    assertRateLimited(await request("/api/reading-state", { method: "PUT", body: position }));
    assert.equal(bucketCount("reading_state_write_user", 1), 120);

    // The write bucket is separate: reads and mutations still work,
    // and the saves spent neither of their budgets.
    assert.equal(bucketCount("private_read_user", 1), 0);
    assert.equal(bucketCount("private_mutation_user", 1), 0);
    const read = await request("/api/reading-state");
    assert.equal(read.response.status, 404, "no saved position in the mock, but not throttled");
    const mutation = await request("/api/bookmarks", { method: "POST", body: {} });
    assert.equal(mutation.response.status, 400, "malformed, but not throttled");
});

test("buckets are per user: another user on the same IP is unaffected", async () => {
    seedBucket("private_read_user", 1, 300);
    assertRateLimited(await request("/api/auth/profile", { userId: 1 }));
    const other = await request("/api/auth/profile", { userId: 2 });
    assert.equal(other.response.status, 200);
});

test("IP rotation does not evade the per-user bucket", async () => {
    seedBucket("private_mutation_user", 1, 60);
    for (const ip of ["203.0.113.21", "198.51.100.9", "192.0.2.55"]) {
        assertRateLimited(await request("/api/auth/logout-all",
            { method: "POST", body: {}, ip }));
    }
});

test("unauthenticated requests still answer 401 before the limiter", async () => {
    // Even with the limiter store down, no-token requests must answer
    // 401, never the limiter's fail-closed 500: authentication runs
    // first and the limiter is never reached.
    storeFails = true;
    try {
        for (const [method, path] of [
            ["GET", "/api/notes"], ["POST", "/api/bookmarks"],
            ["GET", "/api/reading-state"], ["PUT", "/api/reading-state"],
            ["GET", "/api/auth/profile"], ["GET", "/api/auth/mfa/status"],
            ["POST", "/api/auth/logout-all"],
        ]) {
            const result = await request(path, { method, userId: null, body: {} });
            assert.equal(result.response.status, 401, `${method} ${path}`);
        }
    } finally {
        storeFails = false;
    }
    assert.equal(attempts.size, 0, "unauthenticated requests record no attempts");
});

test("limiter store failure fails closed with a generic 500", async () => {
    storeFails = true;
    try {
        for (const [method, path] of [
            ["GET", "/api/auth/profile"], ["GET", "/api/notes"],
            ["POST", "/api/bookmarks"], ["PUT", "/api/reading-state"],
        ]) {
            const result = await request(path, { method, body: {} });
            assert.equal(result.response.status, 500, `${method} ${path}`);
            assert.equal(result.json.code, "INTERNAL_ERROR");
        }
    } finally {
        storeFails = false;
    }
});

test("a concurrent same-user burst is strict and leaks no pooled clients", async () => {
    seedBucket("private_mutation_user", 1, 59);
    // Ten concurrent malformed creates race for the one remaining
    // slot: exactly one passes the limiter (and answers the
    // controller's 400), the other nine are 429. The advisory lock
    // serializes reservations, so the burst cannot overshoot.
    const results = await Promise.all(
        Array.from({ length: 10 }, () =>
            request("/api/bookmarks", { method: "POST", body: {} })));
    const passed = results.filter((r) => r.response.status === 400);
    const blocked = results.filter((r) => r.response.status === 429);
    assert.equal(passed.length, 1, `statuses: ${results.map((r) => r.response.status)}`);
    assert.equal(blocked.length, 9);
    for (const result of blocked) assertRateLimited(result);
    assert.equal(bucketCount("private_mutation_user", 1), 60);
    assert.equal(releaseCount, connectCount, "every checked-out client was released");
});

test("notes consent keeps its own bucket and is not double-counted", async () => {
    seedBucket("private_read_user", 1, 300);
    const consent = await request("/api/notes/consent");
    assert.equal(consent.response.status, 200,
        "a full private-read bucket must not block the consent read");
    assert.equal(bucketCount("private_read_user", 1), 300,
        "the consent read spent no private-read quota");
    assert.equal(bucketCount("sensitive_consent_user", 1), 1,
        "the consent read spent its own bucket exactly once");
});
