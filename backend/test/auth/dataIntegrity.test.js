// Phase 5 PR 3: data-integrity checks. Fake pools only — no test
// touches a hosted (or any real) database.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");

const routes = require("../../src/routes/dataIntegrityRoutes");
const { runDataIntegrityChecks } = require("../../src/services/dataIntegrity");
const { sendDataIntegrityAlert, ALERT_KINDS } =
    require("../../src/utils/dataIntegrityAlerts");
const { POLICIES } = require("../../src/utils/rateLimit");

const CRON = "c".repeat(40);
const HEALTH = "h".repeat(40);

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

test("data-integrity gate fails closed unless exactly enabled with a strong secret", () => {
    withEnv({ DATA_INTEGRITY_CRON_ENABLED: undefined }, () => {
        assert.equal(routes.dataIntegrityCronEnabled(), false);
    });
    for (const value of ["false", "TRUE", "1", " true", "yes"]) {
        withEnv({ DATA_INTEGRITY_CRON_ENABLED: value }, () => {
            assert.equal(routes.dataIntegrityCronEnabled(), false, value);
        });
    }
    withEnv({
        DATA_INTEGRITY_CRON_ENABLED: "true",
        CRON_SECRET: CRON,
        DATA_INTEGRITY_HEALTH_SECRET: HEALTH,
    }, () => {
        assert.equal(routes.dataIntegrityCronEnabled(), true);
        const req = header => ({ get: () => header });
        assert.equal(routes.runBearerMatches(req(`Bearer ${CRON}`)), true);
        assert.equal(routes.runBearerMatches(req(`Bearer ${HEALTH}`)), false,
            "health credential cannot invoke a run");
        assert.equal(routes.healthBearerMatches(req(`Bearer ${HEALTH}`)), true);
        assert.equal(routes.healthBearerMatches(req(`Bearer ${CRON}`)), false,
            "scheduler credential cannot use health");
        assert.equal(routes.runBearerMatches(req(undefined)), false);
        assert.equal(routes.healthBearerMatches(req("Bearer wrong")), false);
    });
    withEnv({ CRON_SECRET: "short", DATA_INTEGRITY_HEALTH_SECRET: "short" }, () => {
        const req = header => ({ get: () => header });
        assert.equal(routes.runBearerMatches(req("Bearer short")), false, "weak secret rejected");
        assert.equal(routes.healthBearerMatches(req("Bearer short")), false, "weak health secret rejected");
    });
    withEnv({ CRON_SECRET: undefined, DATA_INTEGRITY_HEALTH_SECRET: undefined }, () => {
        const req = header => ({ get: () => header });
        assert.equal(routes.runBearerMatches(req(`Bearer ${CRON}`)), false);
        assert.equal(routes.healthBearerMatches(req(`Bearer ${HEALTH}`)), false);
    });
    assert.equal(routes.MISSED_RUN_GAP_MS, 36 * 60 * 60 * 1000);
    assert.deepEqual(POLICIES.data_integrity_ip, { windowMs: 60 * 60 * 1000, limit: 10 });
});

// --- check service with stub pools -----------------------------------

function stubPools({ appRows, bibleIds, commentaryIds, failOn = "" } = {}) {
    const ids = bibleIds || Array.from({ length: 66 }, (_, i) => i + 1);
    const appPool = {
        query: async (sql, params) => {
            assert.match(sql, /data_integrity_app_checks/);
            assert.deepEqual(params, [ids]);
            if (failOn === "app") throw Object.assign(new Error("boom"), { code: "XX000" });
            return { rows: appRows };
        },
    };
    const countPool = (bookIds, name) => ({
        query: async (sql) => {
            if (failOn === name) throw Object.assign(new Error("boom"), { code: "XX000" });
            if (sql.includes("SELECT id FROM bible_books")) {
                return { rows: bookIds.map(id => ({ id })) };
            }
            return { rows: [{ violations: 0 }] };
        },
    });
    return {
        appPool,
        biblePool: countPool(ids, "bible"),
        commentaryPool: countPool(commentaryIds || ids, "commentary"),
    };
}

const APP_IDS = [
    "app.orphan_notes", "app.orphan_bookmarks", "app.orphan_highlights",
    "app.orphan_reading_state", "app.orphan_sessions",
    "app.orphan_refresh_tokens", "app.duplicate_emails", "app.orphan_mfa",
    "cross.user_passage_books",
];
const cleanAppRows = () => APP_IDS.map(check_id => ({ check_id, violations: 0 }));

test("check service: clean catalogue passes with 16 checks", async () => {
    const result = await runDataIntegrityChecks(stubPools({ appRows: cleanAppRows() }));
    assert.equal(result.ok, true);
    assert.equal(result.checksTotal, 16);
    assert.equal(result.checksFailed, 0);
    assert.ok(result.checks.every(check => check.status === "pass" && check.violations === 0));
    // Sanitized shape only: id/status/violations, nothing else.
    for (const check of result.checks) {
        assert.deepEqual(Object.keys(check).sort(), ["id", "status", "violations"]);
    }
});

test("check service: orphan counts, book-count and alignment drift fail", async () => {
    const rows = cleanAppRows();
    rows[0].violations = 3; // orphan notes
    rows[8].violations = 2; // user passage books
    const bibleIds = Array.from({ length: 65 }, (_, i) => i + 1); // missing one book
    const commentaryIds = [...bibleIds, 999]; // 66 rows, wrong set
    const result = await runDataIntegrityChecks(
        stubPools({ appRows: rows, bibleIds, commentaryIds }));
    assert.equal(result.ok, false);
    const byId = Object.fromEntries(result.checks.map(check => [check.id, check]));
    assert.deepEqual(byId["app.orphan_notes"], { id: "app.orphan_notes", status: "fail", violations: 3 });
    assert.equal(byId["cross.user_passage_books"].violations, 2);
    assert.equal(byId["bible.book_count"].violations, 1);
    assert.equal(byId["commentary.book_count"].status, "pass");
    assert.equal(byId["cross.book_alignment"].violations, 1);
    assert.equal(result.checksFailed, 4);
});

test("check service: query errors mark checks error, never throw the run away", async () => {
    const appDown = await runDataIntegrityChecks(
        stubPools({ appRows: cleanAppRows(), failOn: "app" }));
    assert.equal(appDown.ok, false);
    assert.equal(appDown.checks.filter(check => check.status === "error").length, 9);
    assert.equal(appDown.checksTotal, 16);

    const bibleDown = await runDataIntegrityChecks(
        stubPools({ appRows: cleanAppRows(), failOn: "bible" }));
    assert.equal(bibleDown.ok, false);
    const byId = Object.fromEntries(bibleDown.checks.map(check => [check.id, check]));
    assert.equal(byId["bible.book_count"].status, "error");
    assert.equal(byId["cross.book_alignment"].status, "error");
    assert.equal(byId["cross.user_passage_books"].status, "error",
        "no Bible catalogue means the cross check errors, not mass violations");
});

// --- routes with fake pools ------------------------------------------

async function withServer(router, fn) {
    const app = express();
    app.use("/api/internal", router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        return await fn(base);
    } finally {
        if (server.closeAllConnections) server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
}

const passThrough = (req, res, next) => next();
const cleanResult = {
    ok: true,
    checksTotal: 16,
    checksFailed: 0,
    checks: [{ id: "app.orphan_notes", status: "pass", violations: 0 }],
};

function routeDeps({ previousSuccessAt = null, result = cleanResult, healthRow = null,
    recordError = false } = {}) {
    const alerts = [];
    const recorded = [];
    return {
        alerts,
        recorded,
        deps: {
            rateLimit: passThrough,
            runChecks: async () => result,
            sendAlert: async kind => { alerts.push(kind); return { sent: true }; },
            appPool: {
                query: async (sql, params) => {
                    if (sql.includes("record_data_integrity_run")) {
                        if (recordError) {
                            throw Object.assign(new Error("boom"), { code: "XX000" });
                        }
                        recorded.push(params);
                        return { rows: [{ previous_success_at: previousSuccessAt }] };
                    }
                    return { rows: healthRow ? [healthRow] : [] };
                },
            },
        },
    };
}

async function call(base, pathName, secret) {
    const response = await fetch(`${base}${pathName}`, {
        headers: secret ? { authorization: `Bearer ${secret}` } : {},
    });
    return { status: response.status, body: await response.json() };
}

test("run endpoint: gate, credential separation, pass/fail/missed/error paths", async () => {
    const saved = { ...process.env };
    try {
        process.env.CRON_SECRET = CRON;
        process.env.DATA_INTEGRITY_HEALTH_SECRET = HEALTH;

        // Gate closed: even the right secret is refused, nothing runs.
        delete process.env.DATA_INTEGRITY_CRON_ENABLED;
        {
            const { deps, recorded } = routeDeps();
            await withServer(routes.createDataIntegrityRouter(deps), async base => {
                assert.equal((await call(base, "/api/internal/data-integrity", CRON)).status, 403);
                assert.equal((await call(base, "/api/internal/data-integrity/health", HEALTH)).status, 403);
            });
            assert.equal(recorded.length, 0);
        }

        process.env.DATA_INTEGRITY_CRON_ENABLED = "true";
        // Wrong/short/absent and cross-credentials refused both ways.
        {
            const { deps } = routeDeps();
            await withServer(routes.createDataIntegrityRouter(deps), async base => {
                assert.equal((await call(base, "/api/internal/data-integrity", undefined)).status, 403);
                assert.equal((await call(base, "/api/internal/data-integrity", "x".repeat(40))).status, 403);
                assert.equal((await call(base, "/api/internal/data-integrity", HEALTH)).status, 403);
                assert.equal((await call(base, "/api/internal/data-integrity/health", CRON)).status, 403);
            });
        }
        // Clean run: 200, recorded, no alerts, sanitized body.
        {
            const { deps, alerts, recorded } = routeDeps({
                previousSuccessAt: new Date(Date.now() - 24 * 3600 * 1000),
            });
            await withServer(routes.createDataIntegrityRouter(deps), async base => {
                const res = await call(base, "/api/internal/data-integrity", CRON);
                assert.equal(res.status, 200);
                assert.equal(res.body.ok, true);
                assert.equal(res.body.missedRun, false);
                assert.doesNotMatch(JSON.stringify(res.body),
                    /user_id|email|content|Bearer/);
            });
            assert.deepEqual(alerts, []);
            assert.equal(recorded.length, 1);
            assert.equal(recorded[0][2], true);
            assert.equal(JSON.parse(recorded[0][5])[0].id, "app.orphan_notes");
        }
        // Failing checks: 500 + checks-failed alert.
        {
            const failing = { ...cleanResult, ok: false, checksFailed: 1 };
            const { deps, alerts } = routeDeps({ result: failing });
            await withServer(routes.createDataIntegrityRouter(deps), async base => {
                const res = await call(base, "/api/internal/data-integrity", CRON);
                assert.equal(res.status, 500);
                assert.equal(res.body.ok, false);
            });
            assert.deepEqual(alerts, ["checks-failed"]);
        }
        // Missed-run gap: 500 + missed-run alert even when checks pass.
        {
            const { deps, alerts } = routeDeps({
                previousSuccessAt: new Date(Date.now() - 48 * 3600 * 1000),
            });
            await withServer(routes.createDataIntegrityRouter(deps), async base => {
                const res = await call(base, "/api/internal/data-integrity", CRON);
                assert.equal(res.status, 500);
                assert.equal(res.body.missedRun, true);
            });
            assert.deepEqual(alerts, ["missed-run"]);
        }
        // Record failure: 500 + run-failed alert, sanitized error body.
        {
            const { deps, alerts } = routeDeps({ recordError: true });
            await withServer(routes.createDataIntegrityRouter(deps), async base => {
                const res = await call(base, "/api/internal/data-integrity", CRON);
                assert.equal(res.status, 500);
                assert.equal(res.body.code, "DATA_INTEGRITY_FAILED");
                assert.doesNotMatch(JSON.stringify(res.body), /boom/);
            });
            assert.deepEqual(alerts, ["run-failed"]);
        }
    } finally {
        process.env = saved;
    }
});

test("health endpoint: ok only when latest run ok and within 36h", async () => {
    const saved = { ...process.env };
    try {
        process.env.DATA_INTEGRITY_CRON_ENABLED = "true";
        process.env.CRON_SECRET = CRON;
        process.env.DATA_INTEGRITY_HEALTH_SECRET = HEALTH;
        const now = Date.now();
        const cases = [
            [{ ok: true, finished_at: new Date(now - 3600e3), last_success_at: new Date(now - 3600e3) }, 200],
            [{ ok: false, finished_at: new Date(now - 3600e3), last_success_at: new Date(now - 25 * 3600e3) }, 500],
            [{ ok: true, finished_at: new Date(now - 48 * 3600e3), last_success_at: new Date(now - 48 * 3600e3) }, 500],
            [null, 500],
        ];
        for (const [healthRow, expected] of cases) {
            const { deps } = routeDeps({ healthRow });
            await withServer(routes.createDataIntegrityRouter(deps), async base => {
                const res = await call(base, "/api/internal/data-integrity/health", HEALTH);
                assert.equal(res.status, expected);
                assert.equal(res.body.ok, expected === 200);
                assert.doesNotMatch(JSON.stringify(res.body), /user_id|email|content/);
            });
        }
    } finally {
        process.env = saved;
    }
});

test("data-integrity alert email is sanitized; unknown/unconfigured never throw", async () => {
    let captured;
    const fetchImpl = async (url, options) => {
        captured = { url, body: JSON.parse(options.body) };
        return { ok: true };
    };
    const env = { RESEND_API_KEY: "test-key", EMAIL_FROM: "Gnosis <alerts@example.invalid>" };
    for (const kind of Object.keys(ALERT_KINDS)) {
        const result = await sendDataIntegrityAlert(kind, { fetchImpl, env });
        assert.equal(result.sent, true, kind);
        assert.deepEqual(captured.body.to, ["studygnosis.general@gmail.com"]);
        assert.match(captured.body.subject, new RegExp(kind));
        assert.doesNotMatch(captured.body.text, /user_id|Bearer|test-key|violations/);
    }
    // D1 regression: EMAIL_FROM unset falls back to DEFAULT_EMAIL_FROM
    // (documented default config), so alerts still send.
    const fallback = await sendDataIntegrityAlert("checks-failed",
        { fetchImpl, env: { RESEND_API_KEY: "test-key" } });
    assert.equal(fallback.sent, true);
    assert.equal(captured.body.from, "Gnosis <noreply@mail.studygnosis.com>");
    // No API key at all: still log-only not-configured, never throws.
    assert.deepEqual(await sendDataIntegrityAlert("checks-failed", { fetchImpl, env: {} }),
        { sent: false, reason: "not-configured" });
    assert.deepEqual(await sendDataIntegrityAlert("bogus", { fetchImpl, env }),
        { sent: false, reason: "unknown-kind" });
    const failingFetch = async () => { throw new Error("down"); };
    assert.deepEqual(await sendDataIntegrityAlert("run-failed", { fetchImpl: failingFetch, env }),
        { sent: false, reason: "delivery-failed", attempts: 2 });
});

test("migration is definer-scoped, fail-closed on RLS, and records sanitized runs", () => {
    const sql = fs.readFileSync(path.join(__dirname,
        "../../../database/migrations/app/20261222000000_data-integrity-runs.sql"), "utf8");
    assert.match(sql, /CREATE TABLE data_integrity_runs/);
    assert.match(sql, /SECURITY DEFINER/);
    assert.match(sql, /rolbypassrls OR rolsuper/);
    assert.match(sql, /REVOKE ALL ON data_integrity_runs FROM PUBLIC/);
    assert.match(sql, /REVOKE ALL ON FUNCTION data_integrity_app_checks\(INTEGER\[\]\) FROM PUBLIC/);
    assert.match(sql, /REVOKE ALL ON FUNCTION record_data_integrity_run\(TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER, JSONB\) FROM PUBLIC/);
    assert.match(sql, /pg_advisory_xact_lock\(hashtext\('data_integrity_runs'\)\)/);
    assert.doesNotMatch(sql, /^\s*GRANT /m, "no GRANT statements in migrations");
    assert.match(sql, /-- Down Migration/);
    assert.match(sql, /DROP TABLE data_integrity_runs/);
    // Schedule ships in vercel.json but activation is the env gate.
    const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, "../../vercel.json"), "utf8"));
    assert.deepEqual(vercel.schedules["data-integrity"], {
        schedule: "17 4 * * *", timezone: "UTC",
        path: "/api/internal/data-integrity", requestMethod: "GET",
    });
    const route = fs.readFileSync(path.join(__dirname,
        "../../src/routes/dataIntegrityRoutes.js"), "utf8");
    assert.match(route, /router\.get\("\/data-integrity", rateLimit,/);
    assert.match(route, /router\.get\("\/data-integrity\/health", rateLimit,/);
});

test("orphan_entries counts missing commentary/dangling source, not NULL source (D2)", async () => {
    const sqlSeen = [];
    const pools = stubPools({ appRows: cleanAppRows() });
    const inner = pools.commentaryPool.query;
    pools.commentaryPool = { query: async (sql) => { sqlSeen.push(sql); return inner(sql); } };
    const result = await runDataIntegrityChecks(pools);
    assert.equal(result.ok, true);
    const orphanSql = sqlSeen.find(sql => sql.includes("commentary_entries"));
    assert.ok(orphanSql, "orphan_entries query issued");
    // NULL source_id is schema-legal: only a non-null source that is
    // missing from sources counts, alongside a missing commentary.
    assert.match(orphanSql, /c\.source_id IS NOT NULL/);
    assert.doesNotMatch(orphanSql, /JOIN sources/);
});

test("search-path migration pins pg_temp last on both definer functions (D3)", () => {
    const sql = fs.readFileSync(path.join(__dirname,
        "../../../database/migrations/app/20261224000000_data-integrity-search-path.sql"), "utf8");
    assert.match(sql, /ALTER FUNCTION data_integrity_app_checks\(INTEGER\[\]\)\s+SET search_path = public, pg_temp;/);
    assert.match(sql, /ALTER FUNCTION record_data_integrity_run\(TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, INTEGER, INTEGER, JSONB\)\s+SET search_path = public, pg_temp;/);
    assert.match(sql, /-- Down Migration/);
    assert.doesNotMatch(sql, /^\s*GRANT /m, "no GRANT statements in migrations");
});
