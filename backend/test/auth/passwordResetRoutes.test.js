const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { verifyPassword } = require("../../src/utils/passwordHash");
const crypto = require("node:crypto");

// Explicit isolation also protects direct node --test invocations.
process.env.GNOSIS_TEST_ISOLATION = "1";
process.env.JWT_SECRET = require('../helpers/syntheticSecrets').JWT_SECRET;
process.env.RATE_LIMIT_KEY_SECRET = require('../helpers/syntheticSecrets').RATE_LIMIT_KEY_SECRET;
// Issue #9: app.js validates email configuration at import time.
process.env.RESEND_API_KEY = "synthetic-test-resend-key";
process.env.EMAIL_FROM = "Gnosis Test <test@example.invalid>";
process.env.FRONTEND_URL = "https://frontend.example.invalid";

const app = require("../../src/app");
const pool = require("../../src/db/db");

let queryBehavior = async () => {
    throw Object.assign(new Error("Synthetic database failure"), { code: "ECONNREFUSED" });
};
let clientBehavior = async () => {
    throw Object.assign(new Error("Synthetic database failure"), { code: "ECONNREFUSED" });
};
let handlerClientCalls = 0;
let allClientQueries = [];
const queryMock = test.mock.method(pool, "query", (...args) => {
    if (typeof args[0] === "string"
        && (args[0].includes("rate_limit_attempts") || args[0].includes("rate_limit_sweep_state"))) {
        return Promise.resolve({ rows: [] });
    }
    return queryBehavior(...args);
});
function fakeClient() {
    return {
        query: async (...args) => {
            const sql = args[0];
            allClientQueries.push(typeof sql === "string" ? sql : "");
            if (typeof sql === "string" && sql.includes("pg_advisory_xact_lock")) {
                return { rows: [{ pg_advisory_xact_lock: true }] };
            }
            if (typeof sql === "string" && sql.includes("INSERT INTO rate_limit_attempts")) {
                return { rows: [{ id: "limiter-1" }] };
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
            handlerClientCalls += 1;
            return clientBehavior(...args);
        },
        release: () => {},
    };
}
const connectMock = test.mock.method(pool, "connect", async () => fakeClient());

let server;
let baseUrl;
let stubServer;
let stubEmails;
let stubMode;
// PR3 (N07): when set, the stub answers HIBP range requests for this
// prefix with the matching suffix, so a chosen password tests breached.
let breachedRange = null;

test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    // Loopback delivery stub, honored only under test isolation, so no
    // test ever calls the real Resend API.
    stubEmails = [];
    stubMode = "ok";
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
        let body = "";
        req.on("data", (chunk) => { body += chunk; });
        req.on("end", () => {
            stubEmails.push({ url: req.url, body });
            const mode = stubMode;
            const respond = () => {
                if (mode === "fail") {
                    res.writeHead(500, { "Content-Type": "application/json" });
                    res.end("{}");
                } else {
                    res.writeHead(200, { "Content-Type": "application/json" });
                    res.end("{}");
                }
            };
            // Slow mode holds the provider response open so a test
            // can prove the handler did not wait for it.
            if (mode === "slow") setTimeout(respond, 4000);
            else respond();
        });
    });
    await new Promise((resolve) => stubServer.listen(0, "127.0.0.1", resolve));
    process.env.RESEND_API_BASE_URL = `http://127.0.0.1:${stubServer.address().port}`;
    process.env.HIBP_API_BASE_URL = `http://127.0.0.1:${stubServer.address().port}`;
});

test.after(async () => {
    if (server.closeAllConnections) server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    if (stubServer) await new Promise((resolve) => stubServer.close(resolve));
    delete process.env.RESEND_API_BASE_URL;
    delete process.env.HIBP_API_BASE_URL;
    queryMock.mock.restore();
    connectMock.mock.restore();
    await pool.end();
});

async function post(path, body) {
    const response = await fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close" },
        body: JSON.stringify(body),
    });
    const text = await response.text();
    return { response, json: text ? JSON.parse(text) : null, text };
}

function resetBehaviors() {
    queryBehavior = async () => {
        throw Object.assign(new Error("Synthetic database failure"), { code: "ECONNREFUSED" });
    };
    clientBehavior = async () => {
        throw Object.assign(new Error("Synthetic database failure"), { code: "ECONNREFUSED" });
    };
    handlerClientCalls = 0;
    allClientQueries = [];
    stubEmails.length = 0;
    stubMode = "ok";
}

const GENERIC_FORGOT = {
    message: "If there is an account for this email, a password reset link has been sent.",
};
const GENERIC_RESET = {
    error: "Invalid or expired password reset link.",
    code: "INVALID_RESET_LINK",
};

async function postRaw(path, rawBody) {
    const response = await fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close" },
        body: rawBody,
    });
    const text = await response.text();
    return { response, json: text ? JSON.parse(text) : null, text };
}


// Phase 2 item 8: sends dispatch after the response, so stub-email
// assertions wait for delivery instead of assuming the handler
// awaited the provider.
async function waitStubEmails(count) {
    const deadline = Date.now() + 5000;
    while (stubEmails.length < count && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return stubEmails;
}

// Give a wrongly-dispatched send time to arrive before asserting
// none did; loopback delivery lands in milliseconds.
async function assertStubEmailCount(count) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(stubEmails.length, count);
}

// Arm the mocks for one successful reset for user 5, whose stored
// address the completion notification resolves from the users table.
function armSuccessfulReset() {
    const future = new Date(Date.now() + 60 * 60 * 1000);
    queryBehavior = async (...args) => {
        if (/SELECT email FROM users/.test(args[0])) {
            return { rows: [{ email: "owner@example.com" }] };
        }
        if (/INSERT INTO security_events/.test(args[0])) return { rows: [] };
        return {
            rows: [{
                id: "00000000-0000-0000-0000-000000000003", user_id: 5,
                expires_at: future, used_at: null, consumed_reason: null,
            }],
        };
    };
    clientBehavior = async (...args) => {
        if (/FROM users/.test(args[0])) return { rows: [{ id: 5 }] };
        if (/FROM password_reset_tokens/.test(args[0])) {
            return {
                rows: [{
                    id: "00000000-0000-0000-0000-000000000003",
                    expires_at: future, used_at: null, consumed_reason: null,
                }],
            };
        }
        return { rows: [] };
    };
}

test("forgot rejects invalid input before the limiter and database", async () => {
    resetBehaviors();
    const beforeQuery = queryMock.mock.calls.length;
    const beforeConnect = connectMock.mock.calls.length;
    for (const body of [{ email: "not-an-email" }, { email: "" }]) {
        const result = await post("/api/auth/forgot-password", body);
        assert.equal(result.response.status, 400);
        assert.equal(result.json.code, "VALIDATION_FAILED");
    }
    // A JSON array body is well-formed JSON but not an object.
    const raw = await postRaw("/api/auth/forgot-password", "[1, 2]");
    assert.equal(raw.response.status, 400);
    assert.equal(raw.json.code, "VALIDATION_FAILED");
    assert.equal(queryMock.mock.calls.length, beforeQuery, "invalid forgot must cause zero database calls");
    assert.equal(connectMock.mock.calls.length, beforeConnect, "invalid forgot must cause zero checkouts");
});

test("forgot returns the generic body for unknown and unverified addresses", async () => {
    resetBehaviors();
    queryBehavior = async () => ({ rows: [] });
    const unknown = await post("/api/auth/forgot-password", { email: "nobody@example.com" });
    assert.equal(unknown.response.status, 200);
    assert.deepEqual(unknown.json, GENERIC_FORGOT);
    queryBehavior = async () => ({ rows: [{ id: 9, email_verified_at: null }] });
    const unverified = await post("/api/auth/forgot-password", { email: "new@example.com" });
    assert.equal(unverified.response.status, 200);
    assert.deepEqual(unverified.json, GENERIC_FORGOT);
    assert.equal(handlerClientCalls, 0, "no transaction may run for unknown or unverified addresses");
    assert.equal(stubEmails.length, 0, "no email may send for unknown or unverified addresses");
});

test("forgot for a verified address supersedes and sends a hashed reset link", async () => {
    resetBehaviors();
    queryBehavior = async () => ({ rows: [{ id: 5, email_verified_at: new Date() }] });
    const clientQueries = [];
    let tokenParams;
    clientBehavior = async (...args) => {
        clientQueries.push(args[0]);
        if (/FOR UPDATE/.test(args[0]) && /FROM users/.test(args[0])) {
            return { rows: [{ email_verified_at: new Date() }] };
        }
        if (/SELECT id FROM password_reset_tokens/.test(args[0])) {
            return { rows: [{ id: "00000000-0000-0000-0000-000000000001" }] };
        }
        if (/INSERT INTO password_reset_tokens/.test(args[0])) {
            tokenParams = args[1];
            return { rows: [] };
        }
        return { rows: [] };
    };
    const result = await post("/api/auth/forgot-password", { email: "old@example.com" });
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.json, GENERIC_FORGOT);
    assert.ok(clientQueries.some((sql) => /consumed_reason = 'superseded'/.test(sql)), "old tokens must supersede");
    assert.ok(clientQueries.some((sql) => /INSERT INTO password_reset_tokens/.test(sql)), "a fresh token must insert");
    assert.equal((await waitStubEmails(1)).length, 1);
    const body = JSON.parse(stubEmails[0].body);
    assert.equal(body.from, "Gnosis Test <test@example.invalid>");
    assert.equal(body.to, "old@example.com");
    assert.equal(body.subject, "Reset your Gnosis password");
    const match = body.html.match(/reset-password#token=([A-Za-z0-9_-]{43})/);
    assert.ok(match, "the email must carry a fragment reset link");
    assert.ok(body.text.includes(match[0]), "the text body must carry the same link");
    assert.equal(tokenParams[0], 5);
    assert.deepEqual(
        tokenParams[1],
        crypto.createHash("sha256").update(match[1], "utf8").digest(),
        "the stored value must be the link token's hash, never the token"
    );
    const expiresAt = new Date(tokenParams[2]).getTime();
    const oneHour = 60 * 60 * 1000;
    assert.ok(Math.abs(expiresAt - (Date.now() + oneHour)) < 60 * 1000, "the token must expire in about 1 hour");
});

test("forgot still returns the generic body when the provider is down", async () => {
    resetBehaviors();
    stubMode = "fail";
    queryBehavior = async () => ({ rows: [{ id: 5, email_verified_at: new Date() }] });
    clientBehavior = async (...args) => {
        if (/FOR UPDATE/.test(args[0]) && /FROM users/.test(args[0])) {
            return { rows: [{ email_verified_at: new Date() }] };
        }
        if (/SELECT id FROM password_reset_tokens/.test(args[0])) {
            return { rows: [] };
        }
        return { rows: [] };
    };
    const result = await post("/api/auth/forgot-password", { email: "old@example.com" });
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.json, GENERIC_FORGOT);
    assert.equal((await waitStubEmails(1)).length, 1, "the attempt was made; the failure changed nothing");
});

test("reset rejects malformed tokens and short passwords before the limiter and database", async () => {
    resetBehaviors();
    const beforeQuery = queryMock.mock.calls.length;
    const beforeConnect = connectMock.mock.calls.length;
    const validToken = "a".repeat(43);
    for (const body of [
        { token: "short", password: "a-valid-password" },
        { token: 42, password: "a-valid-password" },
        { token: validToken, password: "short" },
        { token: validToken, password: "" },
    ]) {
        const result = await post("/api/auth/reset-password", body);
        assert.equal(result.response.status, 400);
        assert.equal(result.json.code, "VALIDATION_FAILED");
    }
    assert.equal(queryMock.mock.calls.length, beforeQuery, "invalid reset must cause zero database calls");
    assert.equal(connectMock.mock.calls.length, beforeConnect, "invalid reset must cause zero checkouts");
});

test("reset returns the generic body for unknown, superseded, expired, and used tokens", async () => {
    resetBehaviors();
    const token = "d".repeat(43);
    queryBehavior = async () => ({ rows: [] });
    const unknown = await post("/api/auth/reset-password", { token, password: "a-new-password" });
    assert.equal(unknown.response.status, 400);
    assert.deepEqual(unknown.json, GENERIC_RESET);

    const expired = new Date(Date.now() - 60 * 1000);
    const future = new Date(Date.now() + 60 * 60 * 1000);
    for (const row of [
        { consumed_reason: "superseded", expires_at: future },
        { consumed_reason: "used", expires_at: future },
        { consumed_reason: null, expires_at: expired },
    ]) {
        queryBehavior = async () => ({
            rows: [{ id: "00000000-0000-0000-0000-000000000002", user_id: 5, ...row }],
        });
        clientBehavior = async (...args) => {
            if (/FROM users/.test(args[0])) return { rows: [{ id: 5 }] };
            if (/FROM password_reset_tokens/.test(args[0])) {
                return { rows: [{ id: "00000000-0000-0000-0000-000000000002", ...row }] };
            }
            return { rows: [] };
        };
        const result = await post("/api/auth/reset-password", { token, password: "a-new-password" });
        assert.equal(result.response.status, 400);
        assert.deepEqual(result.json, GENERIC_RESET);
    }
    await assertStubEmailCount(0);
});

test("reset succeeds for a valid token, updates the password, and cannot be replayed", async () => {
    resetBehaviors();
    const token = "e".repeat(43);
    const future = new Date(Date.now() + 60 * 60 * 1000);
    queryBehavior = async (...args) => {
        if (/SELECT email FROM users/.test(args[0])) {
            return { rows: [{ email: "owner@example.com" }] };
        }
        if (/INSERT INTO security_events/.test(args[0])) return { rows: [] };
        return {
            rows: [{ id: "00000000-0000-0000-0000-000000000003", user_id: 5, expires_at: future, used_at: null, consumed_reason: null }],
        };
    };
    let state = "unused";
    let passwordParams;
    const clientQueries = [];
    clientBehavior = async (...args) => {
        clientQueries.push(args[0]);
        if (/FROM users/.test(args[0])) {
            return { rows: [{ id: 5 }] };
        }
        if (/FROM password_reset_tokens/.test(args[0])) {
            return {
                rows: [{
                    id: "00000000-0000-0000-0000-000000000003",
                    expires_at: future,
                    used_at: state === "used" ? new Date() : null,
                    consumed_reason: state === "used" ? "used" : null,
                }],
            };
        }
        if (/UPDATE users SET password_hash/.test(args[0])) {
            passwordParams = args[1];
            state = "used";
            return { rows: [] };
        }
        return { rows: [] };
    };
    const first = await post("/api/auth/reset-password", { token, password: "a-new-password" });
    assert.equal(first.response.status, 200);
    assert.deepEqual(first.json, { reset: true });
    assert.ok(clientQueries.some((sql) => /UPDATE users SET password_hash/.test(sql)));
    assert.ok(clientQueries.some(sql => /UPDATE auth_sessions SET revoked_at/.test(sql)));
    assert.ok(clientQueries.findIndex(sql => /FROM users.*FOR UPDATE/.test(sql))
        < clientQueries.findIndex(sql => /UPDATE auth_sessions/.test(sql)));
    assert.ok(clientQueries.some((sql) => /consumed_reason = 'used'/.test(sql)));
    assert.ok(clientQueries.some((sql) => /consumed_reason = 'superseded'/.test(sql)),
        "other unused tokens for the account must supersede");
    assert.equal(passwordParams[1], 5);
    assert.match(passwordParams[0], /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/, "reset hashes must be Argon2id");
    assert.equal(await verifyPassword("a-new-password", passwordParams[0]), true,
        "the stored hash must match the new password");
    assert.equal(await verifyPassword("the-old-password", passwordParams[0]), false,
        "the stored hash must not match the old password");
    // Exactly one completion notice, to the account owner, with no
    // token or password in it (Phase 8 reset-completion residual).
    assert.equal((await waitStubEmails(1)).length, 1);
    const notice = JSON.parse(stubEmails[0].body);
    assert.equal(notice.to, "owner@example.com");
    assert.equal(notice.subject, "Your Gnosis password was reset");
    assert.match(notice.text, /Your Gnosis password was reset at /);
    assert.ok(notice.text.includes("https://frontend.example.invalid/forgot-password"));
    assert.ok(!`${notice.html}\n${notice.text}`.includes(token));
    assert.ok(!`${notice.html}\n${notice.text}`.includes("a-new-password"));
    clientQueries.length = 0;
    const replay = await post("/api/auth/reset-password", { token, password: "another-password" });
    assert.equal(replay.response.status, 400);
    assert.deepEqual(replay.json, GENERIC_RESET);
    assert.ok(!clientQueries.some((sql) => sql.trim().startsWith("UPDATE")), "a replay must write nothing");
    await assertStubEmailCount(1);
});

test("a completion-notification provider failure does not fail the reset", async () => {
    resetBehaviors();
    stubMode = "fail";
    armSuccessfulReset();
    const result = await post("/api/auth/reset-password",
        { token: "e".repeat(43), password: "a-new-password" });
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.json, { reset: true });
    assert.equal((await waitStubEmails(1)).length, 1, "the attempt was made; the failure changed nothing");
    assert.equal(JSON.parse(stubEmails[0].body).subject, "Your Gnosis password was reset");
});

test("a slow completion notification does not delay the reset response", async () => {
    resetBehaviors();
    stubMode = "slow";
    armSuccessfulReset();
    const started = Date.now();
    const result = await post("/api/auth/reset-password",
        { token: "e".repeat(43), password: "a-new-password" });
    const elapsed = Date.now() - started;
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.json, { reset: true });
    assert.ok(elapsed < 3000,
        `reset must not wait for the dispatched notification, took ${elapsed}ms`);
    assert.equal((await waitStubEmails(1)).length, 1);
});

test("reset rejects a breached password before hashing or updating", async () => {
    // PR3 (N07): the HIBP check runs after the token is known valid and
    // before bcrypt, so a breached password costs no hash and no write.
    resetBehaviors();
    const token = "e".repeat(43);
    const future = new Date(Date.now() + 60 * 60 * 1000);
    queryBehavior = async () => ({
        rows: [{ id: "00000000-0000-0000-0000-000000000003", user_id: 5, expires_at: future, used_at: null, consumed_reason: null }],
    });
    const clientQueries = [];
    clientBehavior = async (...args) => {
        clientQueries.push(args[0]);
        if (/FROM users/.test(args[0])) {
            return { rows: [{ id: 5 }] };
        }
        if (/FROM password_reset_tokens/.test(args[0])) {
            return {
                rows: [{
                    id: "00000000-0000-0000-0000-000000000003",
                    expires_at: future,
                    used_at: null,
                    consumed_reason: null,
                }],
            };
        }
        return { rows: [] };
    };
    const password = "breached-password-1";
    const sha1 = crypto.createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
    breachedRange = { prefix: sha1.slice(0, 5), suffix: sha1.slice(5) };
    try {
        const result = await post("/api/auth/reset-password", { token, password });
        assert.equal(result.response.status, 400);
        assert.deepEqual(result.json, {
            error: "This password has appeared in a data breach. Choose a different password.",
            code: "VALIDATION_FAILED",
        });
        assert.ok(!clientQueries.some((sql) => sql.trim().startsWith("UPDATE")),
            "a breached password must write nothing");
    } finally {
        breachedRange = null;
    }
    await assertStubEmailCount(0);
});

test("reset and forgot database failures are controlled 500s", async () => {
    resetBehaviors();
    const token = "f".repeat(43);
    const failed = await post("/api/auth/reset-password", { token, password: "a-new-password" });
    assert.equal(failed.response.status, 500);
    assert.deepEqual(failed.json, { error: "Something went wrong.", code: "INTERNAL_ERROR" });
    const forgot = await post("/api/auth/forgot-password", { email: "old@example.com" });
    assert.equal(forgot.response.status, 500);
    assert.deepEqual(forgot.json, { error: "Something went wrong.", code: "INTERNAL_ERROR" });
});

test('a session-revocation failure rolls back password reset without consuming the link', async () => {
    resetBehaviors();
    queryBehavior = async () => ({ rows: [{ id: 'synthetic-reset', user_id: 5 }] });
    clientBehavior = async sql => {
        if (/FROM users/.test(sql)) return { rows: [{ id: 5 }] };
        if (/FROM password_reset_tokens/.test(sql)) return { rows: [{ id: 'synthetic-reset', expires_at: new Date(Date.now() + 60000), consumed_reason: null }] };
        if (/UPDATE auth_sessions/.test(sql)) throw new Error('synthetic revocation failure');
        return { rows: [] };
    };
    const result = await post('/api/auth/reset-password', { token: 'a'.repeat(43), password: 'a-new-password' });
    assert.equal(result.response.status, 500);
    const handler = allClientQueries.slice(allClientQueries.findIndex(sql => /SELECT id FROM users/.test(sql)));
    assert.ok(handler.includes('ROLLBACK'));
    assert.ok(!handler.includes('COMMIT'));
    assert.ok(!handler.some(sql => /UPDATE password_reset_tokens/.test(sql)));
});
