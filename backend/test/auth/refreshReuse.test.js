// Phase 7 Req 3 + monitoring reliability: scheduled refresh-token
// reuse monitor with run ledger and dead-man's-switch health.
// Fake pools and fake fetch only — no test touches a real database
// or sends real email.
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
const HEALTH = "h".repeat(40);
const HOUR = 60 * 60 * 1000;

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
    withEnv({
        REFRESH_REUSE_CRON_ENABLED: "true",
        CRON_SECRET: CRON,
        REFRESH_REUSE_HEALTH_SECRET: HEALTH,
    }, () => {
        assert.equal(routes.refreshReuseCronEnabled(), true);
        const req = header => ({ get: () => header });
        assert.equal(routes.bearerMatches(req(`Bearer ${CRON}`)), true);
        assert.equal(routes.runBearerMatches(req(`Bearer ${CRON}`)), true);
        assert.equal(routes.runBearerMatches(req(`Bearer ${HEALTH}`)), false,
            "health credential cannot invoke a run");
        assert.equal(routes.healthBearerMatches(req(`Bearer ${HEALTH}`)), true);
        assert.equal(routes.healthBearerMatches(req(`Bearer ${CRON}`)), false,
            "scheduler credential cannot use health");
        assert.equal(routes.bearerMatches(req("Bearer wrong")), false);
        assert.equal(routes.bearerMatches(req(undefined)), false);
    });
    withEnv({ CRON_SECRET: "short", REFRESH_REUSE_HEALTH_SECRET: "short" }, () => {
        const req = header => ({ get: () => header });
        assert.equal(routes.bearerMatches(req("Bearer short")), false, "weak secret rejected");
        assert.equal(routes.healthBearerMatches(req("Bearer short")), false, "weak health secret rejected");
    });
    withEnv({ CRON_SECRET: undefined, REFRESH_REUSE_HEALTH_SECRET: undefined }, () => {
        const req = header => ({ get: () => header });
        assert.equal(routes.bearerMatches(req(`Bearer ${CRON}`)), false);
        assert.equal(routes.healthBearerMatches(req(`Bearer ${HEALTH}`)), false);
    });
    assert.equal(routes.LOOKBACK_MS, 36 * HOUR);
    assert.equal(routes.MISSED_RUN_GAP_MS, 36 * HOUR);
    assert.deepEqual(POLICIES.refresh_reuse_ip, { windowMs: HOUR, limit: 10 });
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

function buildApp({
    summary,
    fail = false,
    alertImpl,
    previousSuccessAt = null,
    recordError = false,
    healthRow = null,
    healthError = false,
} = {}) {
    const alerts = [];
    const recorded = [];
    const app = express();
    app.use("/api/internal", routes.createRefreshReuseRouter({
        appPool: {
            query: async (sql, params) => {
                if (sql.includes("record_refresh_reuse_run")) {
                    if (recordError) {
                        throw Object.assign(new Error("boom"), { code: "XX000" });
                    }
                    recorded.push(params);
                    return { rows: [{ previous_success_at: previousSuccessAt }] };
                }
                assert.match(sql, /FROM refresh_reuse_runs/);
                if (healthError) {
                    throw Object.assign(new Error("boom"), { code: "XX000" });
                }
                return { rows: healthRow ? [healthRow] : [] };
            },
        },
        summarize: async () => {
            if (fail) throw Object.assign(new Error("boom"), { code: "XX000" });
            return summary;
        },
        sendAlert: alertImpl || (async (kind, s) => { alerts.push([kind, s]); return { sent: true }; }),
        rateLimit: (req, res, next) => next(),
    }));
    return { app, alerts, recorded };
}

async function call(app, headers = {}, pathName = "/api/internal/refresh-reuse") {
    const server = app.listen(0);
    try {
        const { port } = server.address();
        const response = await fetch(`http://127.0.0.1:${port}${pathName}`, { headers });
        return { status: response.status, body: await response.json() };
    } finally {
        server.close();
    }
}

const AUTH = { authorization: `Bearer ${CRON}` };
const HEALTH_AUTH = { authorization: `Bearer ${HEALTH}` };
const ENABLED = {
    REFRESH_REUSE_CRON_ENABLED: "true",
    CRON_SECRET: CRON,
    REFRESH_REUSE_HEALTH_SECRET: HEALTH,
};
const CLEAN = { reuseCount: 0, affectedUsers: 0, latestAt: null };

test("route: gate/bearer failure is 403, nothing recorded, no alert", async () => {
    const { app, alerts, recorded } = buildApp({ summary: CLEAN });
    await withEnvAsync({ REFRESH_REUSE_CRON_ENABLED: undefined, CRON_SECRET: CRON }, async () => {
        assert.equal((await call(app, AUTH)).status, 403);
        assert.equal((await call(app, HEALTH_AUTH, "/api/internal/refresh-reuse/health")).status, 403,
            "gate closed: health is non-200 to the external checker, never a silent pass");
    });
    await withEnvAsync(ENABLED, async () => {
        assert.equal((await call(app)).status, 403);
        assert.equal((await call(app, { authorization: "Bearer wrong" })).status, 403);
        assert.equal((await call(app, HEALTH_AUTH)).status, 403,
            "health credential cannot invoke a run");
        assert.equal((await call(app, AUTH, "/api/internal/refresh-reuse/health")).status, 403,
            "scheduler credential cannot use health");
    });
    assert.deepEqual(alerts, []);
    assert.deepEqual(recorded, []);
});

test("route: clean window 200, ledger clean row, no alert", async () => {
    const { app, alerts, recorded } = buildApp({
        summary: CLEAN,
        previousSuccessAt: new Date(Date.now() - 24 * HOUR),
    });
    await withEnvAsync(ENABLED, async () => {
        const result = await call(app, AUTH);
        assert.equal(result.status, 200);
        assert.deepEqual(result.body, {
            ok: true, outcome: "clean", missedRun: false, ...CLEAN,
        });
    });
    assert.deepEqual(alerts, []);
    assert.equal(recorded.length, 1);
    const [startedAt, finishedAt, outcome, reuseCount, affectedUsers, latestAt] = recorded[0];
    assert.ok(startedAt instanceof Date && finishedAt instanceof Date);
    assert.ok(finishedAt >= startedAt);
    assert.deepEqual([outcome, reuseCount, affectedUsers, latestAt],
        ["clean", 0, 0, null]);
});

test("route: first completed run ever is not a missed run", async () => {
    const { app, alerts } = buildApp({ summary: CLEAN, previousSuccessAt: null });
    await withEnvAsync(ENABLED, async () => {
        const result = await call(app, AUTH);
        assert.equal(result.status, 200);
        assert.equal(result.body.missedRun, false);
    });
    assert.deepEqual(alerts, []);
});

test("route: reuse found 500 + reuse-detected alert, ledger reuse row", async () => {
    const summary = { reuseCount: 2, affectedUsers: 1, latestAt: "2026-12-20T00:00:00.000Z" };
    const { app, alerts, recorded } = buildApp({
        summary,
        previousSuccessAt: new Date(Date.now() - 24 * HOUR),
    });
    await withEnvAsync(ENABLED, async () => {
        const result = await call(app, AUTH);
        assert.equal(result.status, 500);
        assert.deepEqual(result.body, {
            ok: false, outcome: "reuse", missedRun: false, ...summary,
        });
        assert.doesNotMatch(JSON.stringify(result.body), /user_id|token_hash/);
    });
    assert.deepEqual(alerts, [["reuse-detected", summary]]);
    assert.deepEqual(recorded[0].slice(2),
        ["reuse", 2, 1, "2026-12-20T00:00:00.000Z"]);
});

test("route: missed-run gap over 36h escalates even on a clean window", async () => {
    const { app, alerts, recorded } = buildApp({
        summary: CLEAN,
        previousSuccessAt: new Date(Date.now() - 48 * HOUR),
    });
    await withEnvAsync(ENABLED, async () => {
        const result = await call(app, AUTH);
        assert.equal(result.status, 500);
        assert.equal(result.body.ok, false);
        assert.equal(result.body.outcome, "clean");
        assert.equal(result.body.missedRun, true);
    });
    assert.deepEqual(alerts.map(a => a[0]), ["missed-run"]);
    assert.equal(recorded[0][2], "clean", "the recovering run is still recorded");
});

test("route: reuse after a missed-run gap fires both alerts", async () => {
    const summary = { reuseCount: 1, affectedUsers: 1, latestAt: "2026-12-20T00:00:00.000Z" };
    const { app, alerts } = buildApp({
        summary,
        previousSuccessAt: new Date(Date.now() - 72 * HOUR),
    });
    await withEnvAsync(ENABLED, async () => {
        const result = await call(app, AUTH);
        assert.equal(result.status, 500);
        assert.equal(result.body.missedRun, true);
    });
    assert.deepEqual(alerts.map(a => a[0]), ["reuse-detected", "missed-run"]);
});

test("route: missed-run boundary is strict — exactly 36h is not missed, 36h+1ms is", async () => {
    const now = Date.parse("2026-12-22T04:47:00.000Z");
    const realNow = Date.now;
    Date.now = () => now;
    try {
        for (const [gapMs, expectedStatus, expectedMissed] of [
            [36 * HOUR - 1, 200, false],
            [36 * HOUR, 200, false],
            [36 * HOUR + 1, 500, true],
        ]) {
            const { app, alerts } = buildApp({
                summary: CLEAN,
                previousSuccessAt: new Date(now - gapMs),
            });
            await withEnvAsync(ENABLED, async () => {
                const result = await call(app, AUTH);
                assert.equal(result.status, expectedStatus, `gap ${gapMs}`);
                assert.equal(result.body.missedRun, expectedMissed, `gap ${gapMs}`);
            });
            assert.deepEqual(alerts.map(a => a[0]),
                expectedMissed ? ["missed-run"] : [], `gap ${gapMs}`);
        }
    } finally {
        Date.now = realNow;
    }
});

test("route: DB failure 500 + run-failed alert + failed ledger row, no silent pass", async () => {
    const { app, alerts, recorded } = buildApp({ fail: true });
    await withEnvAsync(ENABLED, async () => {
        const result = await call(app, AUTH);
        assert.equal(result.status, 500);
        assert.equal(result.body.code, "REFRESH_REUSE_FAILED");
        assert.doesNotMatch(JSON.stringify(result.body), /boom/);
    });
    assert.deepEqual(alerts.map(a => a[0]), ["run-failed"]);
    assert.equal(recorded.length, 1);
    assert.deepEqual(recorded[0].slice(2), ["failed", null, null, null],
        "failed outcome stores NULL counts, never a false zero");
});

test("route: DB down for both check and ledger still alerts and 500s", async () => {
    const { app, alerts } = buildApp({ fail: true, recordError: true });
    await withEnvAsync(ENABLED, async () => {
        const result = await call(app, AUTH);
        assert.equal(result.status, 500);
        assert.equal(result.body.code, "REFRESH_REUSE_FAILED");
    });
    assert.deepEqual(alerts.map(a => a[0]), ["run-failed"]);
});

test("route: ledger write failure after a clean check is a run failure, not a pass", async () => {
    const { app, alerts } = buildApp({ summary: CLEAN, recordError: true });
    await withEnvAsync(ENABLED, async () => {
        const result = await call(app, AUTH);
        assert.equal(result.status, 500);
        assert.equal(result.body.code, "REFRESH_REUSE_FAILED");
    });
    assert.deepEqual(alerts.map(a => a[0]), ["run-failed"]);
});

test("route: alert-send failure or a throwing sender does not mask the 500", async () => {
    const summary = { reuseCount: 1, affectedUsers: 1, latestAt: "2026-12-20T00:00:00.000Z" };
    for (const alertImpl of [
        async () => ({ sent: false, reason: "delivery-failed" }),
        async () => { throw Object.assign(new Error("down"), { code: "XX000" }); },
    ]) {
        const { app, recorded } = buildApp({ summary, alertImpl });
        await withEnvAsync(ENABLED, async () => {
            assert.equal((await call(app, AUTH)).status, 500);
        });
        assert.equal(recorded[0][2], "reuse",
            "ledger row stands so health escalates even if email is lost");
    }
    // Missed-run alert failure also keeps the 500.
    const { app } = buildApp({
        summary: CLEAN,
        previousSuccessAt: new Date(Date.now() - 48 * HOUR),
        alertImpl: async () => { throw new Error("down"); },
    });
    await withEnvAsync(ENABLED, async () => {
        assert.equal((await call(app, AUTH)).status, 500);
    });
});

// --- health endpoint --------------------------------------------------

test("health: 200 only when latest run clean and completed within 36h", async () => {
    const now = Date.now();
    const cases = [
        // [healthRow, expectedStatus, expectedStale]
        [{ outcome: "clean", finished_at: new Date(now - HOUR), last_success_at: new Date(now - HOUR) }, 200, false],
        [{ outcome: "reuse", finished_at: new Date(now - HOUR), last_success_at: new Date(now - HOUR) }, 500, false],
        [{ outcome: "failed", finished_at: new Date(now - HOUR), last_success_at: new Date(now - 25 * HOUR) }, 500, false],
        [{ outcome: "failed", finished_at: new Date(now - HOUR), last_success_at: null }, 500, true],
        [{ outcome: "clean", finished_at: new Date(now - 48 * HOUR), last_success_at: new Date(now - 48 * HOUR) }, 500, true],
        [{ outcome: "reuse", finished_at: new Date(now - 48 * HOUR), last_success_at: new Date(now - 48 * HOUR) }, 500, true],
        [null, 500, true],
    ];
    for (const [healthRow, expected, stale] of cases) {
        const { app } = buildApp({ summary: CLEAN, healthRow });
        await withEnvAsync(ENABLED, async () => {
            const result = await call(app, HEALTH_AUTH, "/api/internal/refresh-reuse/health");
            assert.equal(result.status, expected, JSON.stringify(healthRow));
            assert.equal(result.body.ok, expected === 200);
            assert.equal(result.body.stale, stale, JSON.stringify(healthRow));
            assert.equal(result.body.outcome, healthRow ? healthRow.outcome : null);
            assert.doesNotMatch(JSON.stringify(result.body),
                /user_id|token|reuseCount|affectedUsers/);
        });
    }
});

test("health: stale boundary is strict — exactly 36h is fresh, 36h+1ms is stale", async () => {
    const now = Date.parse("2026-12-22T04:47:00.000Z");
    const realNow = Date.now;
    Date.now = () => now;
    try {
        for (const [gapMs, expectedStatus, expectedStale] of [
            [36 * HOUR, 200, false],
            [36 * HOUR + 1, 500, true],
        ]) {
            const at = new Date(now - gapMs);
            const { app } = buildApp({
                summary: CLEAN,
                healthRow: { outcome: "clean", finished_at: at, last_success_at: at },
            });
            await withEnvAsync(ENABLED, async () => {
                const result = await call(app, HEALTH_AUTH, "/api/internal/refresh-reuse/health");
                assert.equal(result.status, expectedStatus, `gap ${gapMs}`);
                assert.equal(result.body.stale, expectedStale, `gap ${gapMs}`);
                assert.equal(result.body.lastSuccessAt, at.toISOString());
            });
        }
    } finally {
        Date.now = realNow;
    }
});

test("health: query failure is 500, never a silent pass", async () => {
    const { app } = buildApp({ summary: CLEAN, healthError: true });
    await withEnvAsync(ENABLED, async () => {
        const result = await call(app, HEALTH_AUTH, "/api/internal/refresh-reuse/health");
        assert.equal(result.status, 500);
        assert.equal(result.body.ok, false);
        assert.equal(result.body.code, "REFRESH_REUSE_HEALTH_FAILED");
        assert.doesNotMatch(JSON.stringify(result.body), /boom/);
    });
});

// --- alert module -----------------------------------------------------

test("alerts: fixed text, counts only, fallback sender, override, log-only", async () => {
    assert.deepEqual(Object.keys(ALERT_KINDS).sort(),
        ["missed-run", "reuse-detected", "run-failed"]);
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
    assert.deepEqual(result, { sent: true, attempts: 1 });
    const payload = JSON.parse(sent.options.body);
    assert.ok(payload.from, "DEFAULT_EMAIL_FROM fallback");
    assert.deepEqual(payload.to, ["studygnosis.general@gmail.com"]);
    assert.match(payload.text, /Reuse events: 2; affected users: 1/);
    assert.doesNotMatch(payload.text, /user_id|token_hash/);

    for (const kind of ["missed-run", "run-failed"]) {
        const sentKind = await sendRefreshReuseAlert(kind, {}, {
            fetchImpl,
            env: {
                RESEND_API_KEY: "test-key",
                EMAIL_FROM: "alerts@example.com",
                REFRESH_REUSE_ALERT_EMAIL: "ops@example.com",
            },
        });
        assert.deepEqual(sentKind, { sent: true, attempts: 1 }, kind);
        const payloadKind = JSON.parse(sent.options.body);
        assert.equal(payloadKind.from, "alerts@example.com");
        assert.deepEqual(payloadKind.to, ["ops@example.com"]);
        assert.match(payloadKind.subject, new RegExp(kind));
        assert.doesNotMatch(payloadKind.text, /Reuse events:|user_id|test-key/);
    }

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
        { sent: false, reason: "delivery-failed", attempts: 2 });
});

test("migration is definer-scoped, sanitized, and records all outcomes", () => {
    const sql = fs.readFileSync(path.join(__dirname,
        "../../../database/migrations/app/20261225000000_refresh-reuse-runs.sql"), "utf8");
    assert.match(sql, /CREATE TABLE refresh_reuse_runs/);
    assert.match(sql, /outcome IN \('clean', 'reuse', 'failed'\)/);
    assert.match(sql, /SECURITY DEFINER/);
    assert.match(sql, /SET search_path = public, pg_temp/);
    assert.match(sql, /REVOKE ALL ON refresh_reuse_runs FROM PUBLIC/);
    assert.match(sql, /REVOKE ALL ON FUNCTION record_refresh_reuse_run\(TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INTEGER, INTEGER, TIMESTAMPTZ\) FROM PUBLIC/);
    assert.match(sql, /pg_advisory_xact_lock\(hashtext\('refresh_reuse_runs'\)\)/);
    assert.match(sql, /WHERE outcome IN \('clean', 'reuse'\)/);
    assert.doesNotMatch(sql, /user_id|token_hash|refresh_token(?!-)/, "no user ids or token material in the ledger");
    assert.doesNotMatch(sql, /^\s*GRANT /m, "no GRANT statements in migrations");
    assert.match(sql, /-- Down Migration/);
    assert.match(sql, /DROP TABLE refresh_reuse_runs/);
    const route = fs.readFileSync(path.join(__dirname,
        "../../src/routes/refreshReuseRoutes.js"), "utf8");
    assert.match(route, /router\.get\("\/refresh-reuse", rateLimit,/);
    assert.match(route, /router\.get\("\/refresh-reuse\/health", rateLimit,/);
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
