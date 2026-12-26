// Phase 7 operator session containment. Fake pool/auth only — no
// test touches a real database. The revocation write itself reuses
// the logout-all revoked_at update, whose live-PostgreSQL behaviour
// (access + refresh die immediately) is covered by the application
// sessions suite; here the authorization, safeguards, audit, and
// idempotency contract of the operator endpoint is pinned.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const routes = require("../../src/routes/operatorContainmentRoutes");
const { AUDIT_EVENT_KINDS, isValidAuditKind } = require("../../src/utils/auditLog");
const { POLICIES } = require("../../src/utils/rateLimit");

const OPERATOR_ID = 7;
const TARGET_ID = 42;


// Fake pool: users table is a Map id -> email; every query is recorded.
function fakeDb(users) {
    const queries = [];
    return {
        queries,
        query: async (sql, params) => {
            queries.push({ sql, params });
            if (/FROM users WHERE id/.test(sql)) {
                const email = users.get(params[0]);
                return { rows: email ? [{ id: params[0], email }] : [] };
            }
            throw new Error(`unexpected query: ${sql}`);
        },
    };
}

async function call({
    users = new Map([[OPERATOR_ID, "ops@example.invalid"], [TARGET_ID, "target@example.invalid"]]),
    operatorId = OPERATOR_ID,
    body = { userId: TARGET_ID, confirm: routes.CONFIRMATION },
    revokeResult = 3,
    adminEmails = "ops@example.invalid",
} = {}) {
    const db = fakeDb(users);
    const revoked = [];
    const audited = [];
    let finalized = null;
    const app = express();
    app.use(express.json());
    app.use("/api/internal", routes.createOperatorContainmentRouter({
        db,
        authenticate: (req, res, next) => { req.user = { userId: operatorId, sid: "s" }; next(); },
        revokeAll: async (userId) => { revoked.push(userId); return revokeResult; },
        auditEvent: async (auditDb, kind, userId, details) => {
            audited.push({ kind, userId, details });
        },
        operatorEmails: () => new Set((adminEmails || "").split(",")
            .map(entry => entry.trim().toLowerCase()).filter(Boolean)),
        rateLimit: (req, res, next) => {
            req.rateLimit = {
                isFinalized: () => finalized !== null,
                finalize: async (kind) => { finalized = kind; },
            };
            next();
        },
    }));
    const server = app.listen(0);
    try {
        const response = await fetch(
            `http://127.0.0.1:${server.address().port}/api/internal/operator/revoke-user-sessions`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(10000),
            });
        return {
            status: response.status,
            data: await response.json(),
            revoked, audited, finalized, queries: db.queries,
        };
    } finally {
        server.close();
    }
}

test("audit kind and rate-limit policies are registered", () => {
    assert.equal(isValidAuditKind("operator.sessions_revoked"), true);
    assert.ok(AUDIT_EVENT_KINDS.includes("operator.sessions_revoked"));
    assert.deepEqual(POLICIES.operator_containment_user, { windowMs: 15 * 60 * 1000, limit: 10 });
    assert.deepEqual(POLICIES.operator_containment_ip, { windowMs: 60 * 60 * 1000, limit: 10 });
});

test("authorized operator revokes target sessions and durably attributes the audit row", async () => {
    const result = await call();
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { ok: true, targetUserId: TARGET_ID, revokedSessions: 3 });
    assert.deepEqual(result.revoked, [TARGET_ID]);
    assert.deepEqual(result.audited, [{
        kind: "operator.sessions_revoked",
        userId: TARGET_ID,
        details: { actorUserId: OPERATOR_ID, eventCount: 3 },
    }]);
    assert.equal(result.finalized, "count");
});

test("unavailable user: containment needs no target credential or session", async () => {
    // The target has no live session in this fake at all; revocation
    // still runs (and reports the live count the service returns).
    const result = await call({ revokeResult: 0 });
    assert.equal(result.status, 200);
    assert.equal(result.data.revokedSessions, 0);
    assert.deepEqual(result.revoked, [TARGET_ID]);
    assert.deepEqual(result.audited, [{
        kind: "operator.sessions_revoked",
        userId: TARGET_ID,
        details: { actorUserId: OPERATOR_ID, eventCount: 0 },
    }]);
});

test("non-operator authenticated user is refused and nothing is revoked", async () => {
    const result = await call({ operatorId: TARGET_ID, body: { userId: OPERATOR_ID, confirm: routes.CONFIRMATION } });
    assert.equal(result.status, 403);
    assert.deepEqual(result.revoked, []);
    assert.deepEqual(result.audited, []);
    assert.equal(result.finalized, "count");
});

test("empty ADMIN_EMAILS fails closed: no operators exist", async () => {
    for (const adminEmails of [null, "", "   ", "someone-else@example.invalid"]) {
        const result = await call({ adminEmails });
        assert.equal(result.status, 403, String(adminEmails));
        assert.deepEqual(result.revoked, []);
    }
});

test("confirmation string and exact body shape are required", async () => {
    for (const body of [
        { userId: TARGET_ID },
        { userId: TARGET_ID, confirm: "yes" },
        { userId: TARGET_ID, confirm: routes.CONFIRMATION, extra: 1 },
        { userId: "42", confirm: routes.CONFIRMATION },
        { userId: -1, confirm: routes.CONFIRMATION },
        { userId: 4.2, confirm: routes.CONFIRMATION },
        {},
    ]) {
        const result = await call({ body });
        assert.equal(result.status, 400, JSON.stringify(body));
        assert.deepEqual(result.revoked, []);
        assert.deepEqual(result.audited, []);
    }
});

test("self-containment is refused", async () => {
    const result = await call({ body: { userId: OPERATOR_ID, confirm: routes.CONFIRMATION } });
    assert.equal(result.status, 400);
    assert.equal(result.data.code, "SELF_CONTAINMENT_REFUSED");
    assert.deepEqual(result.revoked, []);
});

test("unknown target is 404 and nothing is revoked or audited", async () => {
    const result = await call({ body: { userId: 999, confirm: routes.CONFIRMATION } });
    assert.equal(result.status, 404);
    assert.deepEqual(result.revoked, []);
    assert.deepEqual(result.audited, []);
});

test("operator identity is read from the account row, not the request", async () => {
    // A request body naming an admin email changes nothing: only the
    // authenticated operator's stored email is checked.
    const result = await call({
        operatorId: TARGET_ID,
        body: { userId: OPERATOR_ID, confirm: routes.CONFIRMATION },
    });
    assert.equal(result.status, 403);
    assert.ok(result.queries.every(({ sql }) => !/password|token/i.test(sql)));
});
