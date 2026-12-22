// Phase 7 Req 3: scheduled refresh-token reuse monitor. Fake pools
// and fake fetch only — no test touches a real database or sends
// real email.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");

const routes = require("../../src/routes/refreshReuseRoutes");
const { summarizeRecentReuse } = require("../../src/utils/securityAlerts");
const { sendRefreshReuseAlert, ALERT_KINDS } =
    require("../../src/utils/refreshReuseAlerts");
const { POLICIES } = require("../../src/utils/rateLimit");

const CRON = "c".repeat(40);

function withEnv(values, fn) {
    const saved = { ...process.env };
    try {
        for (const [key, value] of Object.entries(values)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        return fn();
    } finally {
        process.env = saved;
    }
}

async function withEnvAsync(values, fn) {
    const saved = { ...process.env };
    try {
        for (const [key, value] of Object.entries(values)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        return await fn();
    } finally {
        process.env = saved;
    }
}

test("gate fails closed unless exactly enabled with a strong secret", () => {
    withEnv({ REFRESH_REUSE_CRON_ENABLED: undefined }, () => {
        assert.equal(routes.refreshReuseCronEnabled(), false);
    });
    for (const value of ["false", "TRUE", "1", " true", "yes"]) {
        withEnv({ REFRESH_REUSE_CRON_ENABLED: value }, () => {
            assert.equal(routes.refreshReuseCronEnabled(), false, value);
        });
    }
    withEnv({ REFRESH_REUSE_CRON_ENABLED: "true", CRON_SECRET: CRON }, () => {
        assert.equal(routes.refreshReuseCronEnabled(), true);
        const req = header => ({ get: () => header });
        assert.equal(routes.bearerMatches(req(`Bearer ${CRON}`)), true);
        assert.equal(routes.bearerMatches(req("Bearer wrong")), false);
        assert.equal(routes.bearerMatches(req(undefined)), false);
    });
    withEnv({ CRON_SECRET: "short" }, () => {
        const req = header => ({ get: () => header });
        assert.equal(routes.bearerMatches(req("Bearer short")), false, "weak secret rejected");
    });
    withEnv({ CRON_SECRET: undefined }, () => {
        const req = header => ({ get: () => header });
        assert.equal(routes.bearerMatches(req(`Bearer ${CRON}`)), false);
    });
    assert.equal(routes.LOOKBACK_MS, 36 * 60 * 60 * 1000);
    assert.deepEqual(POLICIES.refresh_reuse_ip, { windowMs: 60 * 60 * 1000, limit: 10 });
});

test("summarizeRecentReuse returns counts/timestamp only, sanitized query", async () => {
    let seenSql = "";
    let seenParams = null;
    const db = {
        query: async (sql, params) => {
            seenSql = sql;
            seenParams = params;
            return { rows: [{ reuse_count: 3, affected_users: 2, latest_at: new Date("2026-12-20T00:00:00Z") }] };
        },
    };
    const since = new Date("2026-12-19T00:00:00Z");
    const summary = await summarizeRecentReuse(db, { since });
    assert.deepEqual(summary, {
        reuseCount: 3, affectedUsers: 2, latestAt: "2026-12-20T00:00:00.000Z",
    });
    assert.match(seenSql, /count\(\*\)/);
    assert.match(seenSql, /count\(DISTINCT user_id\)/);
    assert.doesNotMatch(seenSql, /SELECT user_id/);
    assert.deepEqual(seenParams, ["refresh_token.reused", since]);

    const empty = await summarizeRecentReuse(
        { query: async () => ({ rows: [{ reuse_count: 0, affected_users: 0, latest_at: null }] }) },
        { since });
    assert.deepEqual(empty, { reuseCount: 0, affectedUsers: 0, latestAt: null });
    await assert.rejects(() => summarizeRecentReuse(null), TypeError);
});

// --- route behavior with fakes ---------------------------------------

function buildApp({ summary, fail = false, alertImpl } = {}) {
    const alerts = [];
    const app = express();
    app.use("/api/internal", routes.createRefreshReuseRouter({
        appPool: {},
        summarize: async () => {
            if (fail) throw Object.assign(new Error("boom"), { code: "XX000" });
            return summary;
        },
        sendAlert: alertImpl || (async (kind, s) => { alerts.push([kind, s]); return { sent: true }; }),
        rateLimit: (req, res, next) => next(),
    }));
    return { app, alerts };
}

async function call(app, headers = {}) {
    const server = app.listen(0);
    try {
        const { port } = server.address();
        const response = await fetch(`http://127.0.0.1:${port}/api/internal/refresh-reuse`, { headers });
        return { status: response.status, body: await response.json() };
    } finally {
        server.close();
    }
}

const AUTH = { authorization: `Bearer ${CRON}` };
const ENABLED = { REFRESH_REUSE_CRON_ENABLED: "true", CRON_SECRET: CRON };

test("route: gate/bearer failure is 403, no alert", async () => {
    const { app, alerts } = buildApp({ summary: { reuseCount: 0, affectedUsers: 0, latestAt: null } });
    await withEnvAsync({ REFRESH_REUSE_CRON_ENABLED: undefined, CRON_SECRET: CRON }, async () => {
        assert.equal((await call(app, AUTH)).status, 403);
    });
    await withEnvAsync(ENABLED, async () => {
        assert.equal((await call(app)).status, 403);
        assert.equal((await call(app, { authorization: "Bearer wrong" })).status, 403);
    });
    assert.deepEqual(alerts, []);
});

test("route: clean window 200 counts, no alert", async () => {
    const { app, alerts } = buildApp({ summary: { reuseCount: 0, affectedUsers: 0, latestAt: null } });
    await withEnvAsync(ENABLED, async () => {
        const result = await call(app, AUTH);
        assert.equal(result.status, 200);
        assert.deepEqual(result.body, { ok: true, reuseCount: 0, affectedUsers: 0, latestAt: null });
    });
    assert.deepEqual(alerts, []);
});

test("route: reuse found 500 + reuse-detected alert with counts only", async () => {
    const summary = { reuseCount: 2, affectedUsers: 1, latestAt: "2026-12-20T00:00:00.000Z" };
    const { app, alerts } = buildApp({ summary });
    await withEnvAsync(ENABLED, async () => {
        const result = await call(app, AUTH);
        assert.equal(result.status, 500);
        assert.deepEqual(result.body, { ok: false, ...summary });
    });
    assert.deepEqual(alerts, [["reuse-detected", summary]]);
});

test("route: DB failure 500 + run-failed alert, no silent pass", async () => {
    const { app, alerts } = buildApp({ fail: true });
    await withEnvAsync(ENABLED, async () => {
        const result = await call(app, AUTH);
        assert.equal(result.status, 500);
        assert.equal(result.body.code, "REFRESH_REUSE_FAILED");
    });
    assert.deepEqual(alerts.map(a => a[0]), ["run-failed"]);
});

test("route: alert-send failure does not mask the 500", async () => {
    const summary = { reuseCount: 1, affectedUsers: 1, latestAt: "2026-12-20T00:00:00.000Z" };
    const { app } = buildApp({
        summary,
        alertImpl: async () => ({ sent: false, reason: "delivery-failed" }),
    });
    await withEnvAsync(ENABLED, async () => {
        assert.equal((await call(app, AUTH)).status, 500);
    });
});

// --- alert module -----------------------------------------------------

test("alerts: fixed text, counts only, fallback sender, override, log-only", async () => {
    assert.deepEqual(Object.keys(ALERT_KINDS).sort(), ["reuse-detected", "run-failed"]);
    let sent = null;
    const fetchImpl = async (url, options) => {
        sent = { url, options };
        return { ok: true };
    };
    const summary = { reuseCount: 2, affectedUsers: 1, latestAt: "2026-12-20T00:00:00.000Z" };
    const result = await sendRefreshReuseAlert("reuse-detected", summary, {
        fetchImpl,
        env: { RESEND_API_KEY: "test-key" },
    });
    assert.deepEqual(result, { sent: true });
    const payload = JSON.parse(sent.options.body);
    assert.ok(payload.from, "DEFAULT_EMAIL_FROM fallback");
    assert.deepEqual(payload.to, ["studygnosis.general@gmail.com"]);
    assert.match(payload.text, /Reuse events: 2; affected users: 1/);
    assert.doesNotMatch(payload.text, /user_id|token_hash/);

    const override = await sendRefreshReuseAlert("run-failed", {}, {
        fetchImpl,
        env: {
            RESEND_API_KEY: "test-key",
            EMAIL_FROM: "alerts@example.com",
            REFRESH_REUSE_ALERT_EMAIL: "ops@example.com",
        },
    });
    assert.deepEqual(override, { sent: true });
    const payload2 = JSON.parse(sent.options.body);
    assert.equal(payload2.from, "alerts@example.com");
    assert.deepEqual(payload2.to, ["ops@example.com"]);

    assert.deepEqual(
        await sendRefreshReuseAlert("reuse-detected", summary, { fetchImpl, env: {} }),
        { sent: false, reason: "not-configured" });
    assert.deepEqual(
        await sendRefreshReuseAlert("bogus", {}, { fetchImpl, env: { RESEND_API_KEY: "k" } }),
        { sent: false, reason: "unknown-kind" });
    assert.deepEqual(
        await sendRefreshReuseAlert("run-failed", {}, {
            fetchImpl: async () => { throw new Error("down"); },
            env: { RESEND_API_KEY: "k" },
        }),
        { sent: false, reason: "delivery-failed" });
});

test("schedule entry ships inert in backend/vercel.json", () => {
    const config = JSON.parse(fs.readFileSync(
        path.join(__dirname, "..", "..", "vercel.json"), "utf8"));
    assert.deepEqual(config.schedules["refresh-reuse"], {
        schedule: "47 4 * * *",
        timezone: "UTC",
        path: "/api/internal/refresh-reuse",
        requestMethod: "GET",
    });
});
