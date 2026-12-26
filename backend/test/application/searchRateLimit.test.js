const test = require("node:test");
const assert = require("node:assert/strict");

// Explicit isolation also protects direct node --test invocations.
process.env.GNOSIS_TEST_ISOLATION = "1";
process.env.JWT_SECRET = require('../helpers/syntheticSecrets').JWT_SECRET;
process.env.RATE_LIMIT_KEY_SECRET = require('../helpers/syntheticSecrets').RATE_LIMIT_KEY_SECRET;
// Issue #9: app.js validates email configuration at import time.
process.env.RESEND_API_KEY = "test-resend-key";
process.env.EMAIL_FROM = 'Gnosis Test <test@example.invalid>';
process.env.FRONTEND_URL = 'https://frontend.example.invalid';
// One trusted proxy hop so tests can present distinct client IPs via
// X-Forwarded-For, mirroring the deployed proxy chain.
process.env.TRUST_PROXY = "1";

const app = require("../../src/app");
const pool = require("../../src/db/db");

const SEARCH_CACHE = "public, max-age=60, s-maxage=300, stale-while-revalidate=60";

// Stateful in-memory stand-in for the rate_limit_attempts table: rows
// keyed by the limiter's HMAC key, with transaction rollback removing
// the provisional row exactly as PostgreSQL would. This exercises the
// real middleware counting, shared-bucket, and per-IP keying without
// a database.
let attempts;
let nextId;
let storeFails;

function resetStore() {
    attempts = new Map();
    nextId = 1;
    storeFails = false;
}
resetStore();

const queryMock = test.mock.method(pool, "query", (sql, params, callback) => {
    const finish = () => {
        if (typeof sql === "string" && sql.includes("FROM bible_verses")) {
            return { rows: [{
                text: "Synthetic verse about the Lord",
                verse_number: 1,
                chapter_number: 1,
                book: "Genesis",
                translation: "BSB",
                total: "1",
            }] };
        }
        if (typeof sql === "string" && sql.includes("FROM commentary_entries")) {
            return { rows: [{ id: 1, excerpt: "synthetic commentary" }] };
        }
        if (typeof sql === "string" && sql.includes("DELETE FROM rate_limit_attempts")) {
            for (const rows of attempts.values()) {
                const index = rows.findIndex((row) => row.id === params[0]);
                if (index !== -1) rows.splice(index, 1);
            }
            return { rows: [], rowCount: 1 };
        }
        throw new Error(`Unexpected query in search-rate-limit test: ${sql}`);
    };
    if (typeof callback === "function") {
        queueMicrotask(() => callback(null, finish()));
        return undefined;
    }
    return Promise.resolve(finish());
});

const connectMock = test.mock.method(pool, "connect", async () => {
    if (storeFails) {
        throw Object.assign(new Error("Synthetic store failure"), { code: "ECONNREFUSED" });
    }
    let provisional = null;
    return {
        query: async (sql, params) => {
            if (typeof sql === "string" && sql.includes("pg_try_advisory_xact_lock")) {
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
            if (typeof sql === "string" && sql.trim() === "ROLLBACK" && provisional) {
                const rows = attempts.get(provisional.key) || [];
                const index = rows.findIndex((row) => row.id === provisional.id);
                if (index !== -1) rows.splice(index, 1);
                provisional = null;
            }
            return { rows: [] };
        },
        release: () => {},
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

async function search(path, ip) {
    const response = await fetch(`${baseUrl}${path}`, {
        headers: { Connection: "close", "X-Forwarded-For": ip },
    });
    const body = await response.json();
    return { response, body };
}

test("under-limit search is unchanged and keeps the search cache header", async () => {
    resetStore();
    const { response, body } = await search("/api/search/bible?q=lord", "203.0.113.10");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), SEARCH_CACHE);
    assert.equal(body.total, 1);
    assert.equal(body.results.length, 1);
});

test("the 61st search in a minute from one IP is a generic 429 with Retry-After and no cache header", async () => {
    resetStore();
    for (let i = 0; i < 60; i++) {
        const { response } = await search("/api/search/bible?q=lord", "203.0.113.11");
        assert.equal(response.status, 200, `request ${i + 1}`);
    }
    const { response, body } = await search("/api/search/bible?q=lord", "203.0.113.11");
    assert.equal(response.status, 429);
    assert.deepEqual(body, {
        error: "Too many attempts. Please try again later.",
        code: "RATE_LIMITED",
    });
    const retryAfter = Number(response.headers.get("retry-after"));
    assert.ok(retryAfter >= 1 && retryAfter <= 60, `Retry-After ${retryAfter}`);
    // The limiter runs before the cache-header middleware, so the 429
    // is never publicly cacheable.
    const cacheControl = response.headers.get("cache-control");
    assert.ok(cacheControl === null || !cacheControl.includes("public"));
});

test("bible and commentary search share one per-IP bucket", async () => {
    resetStore();
    for (let i = 0; i < 30; i++) {
        assert.equal((await search("/api/search/bible?q=lord", "203.0.113.12")).response.status, 200);
        assert.equal((await search("/api/search/commentary?q=lord", "203.0.113.12")).response.status, 200);
    }
    const { response } = await search("/api/search/commentary?q=lord", "203.0.113.12");
    assert.equal(response.status, 429);
});

test("the bucket is per IP: another address is unaffected", async () => {
    resetStore();
    for (let i = 0; i < 60; i++) {
        assert.equal((await search("/api/search/bible?q=lord", "203.0.113.13")).response.status, 200);
    }
    assert.equal((await search("/api/search/bible?q=lord", "203.0.113.13")).response.status, 429);
    assert.equal((await search("/api/search/bible?q=lord", "203.0.113.14")).response.status, 200);
});

test("limiter store failure fails closed with a generic 500 and no cache header", async () => {
    resetStore();
    storeFails = true;
    try {
        const { response } = await search("/api/search/bible?q=lord", "203.0.113.15");
        assert.equal(response.status, 500);
        const cacheControl = response.headers.get("cache-control");
        assert.ok(cacheControl === null || !cacheControl.includes("public"));
    } finally {
        storeFails = false;
    }
});
