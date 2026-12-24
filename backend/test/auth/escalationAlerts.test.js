const { test } = require("node:test");
const assert = require("node:assert/strict");
const { sendEscalation, parseEscalationUrl } = require("../../src/utils/escalationAlerts");

const ENV = { ALERT_ESCALATION_WEBHOOK_URL: "https://push.example.com/topic", ALERT_ENVIRONMENT: "production" };

test("inert when unconfigured", async () => {
    const r = await sendEscalation("checks-failed", "detail", { env: {}, fetchImpl: async () => { throw new Error("must not call"); } });
    assert.deepEqual(r, { sent: false, reason: "not-configured" });
});

test("rejects non-https / credentialed / fragment URLs", () => {
    assert.equal(parseEscalationUrl("http://push.example.com/x"), null);
    assert.equal(parseEscalationUrl("https://user:pass@push.example.com/x"), null);
    assert.equal(parseEscalationUrl("https://push.example.com/x#frag"), null);
    assert.equal(parseEscalationUrl("not a url"), null);
    assert.ok(parseEscalationUrl("https://push.example.com/x"));
});

test("posts fixed sanitized payload, no redirect follow", async () => {
    let seen;
    const r = await sendEscalation("checks-failed", "fixed detail", {
        env: { ...ENV, ALERT_ESCALATION_WEBHOOK_TOKEN: "tok" },
        now: new Date("2026-12-23T00:00:00Z"),
        fetchImpl: async (url, opts) => { seen = { url, opts }; return { ok: true }; },
    });
    assert.deepEqual(r, { sent: true });
    assert.equal(seen.url, "https://push.example.com/topic");
    assert.equal(seen.opts.redirect, "manual");
    assert.equal(seen.opts.headers.Authorization, "Bearer tok");
    assert.deepEqual(JSON.parse(seen.opts.body), {
        source: "gnosis", environment: "production", kind: "checks-failed",
        detail: "fixed detail", at: "2026-12-23T00:00:00.000Z",
    });
});

test("delivery failure and rejection never throw", async () => {
    assert.equal((await sendEscalation("k", "d", { env: ENV, fetchImpl: async () => ({ ok: false }) })).reason, "delivery-failed");
    assert.equal((await sendEscalation("k", "d", { env: ENV, fetchImpl: async () => { throw new Error("down"); } })).reason, "delivery-failed");
});

test("unknown environment label coerced, empty kind refused", async () => {
    let body;
    await sendEscalation("k", "d", { env: { ...ENV, ALERT_ENVIRONMENT: "evil" }, fetchImpl: async (u, o) => { body = JSON.parse(o.body); return { ok: true }; } });
    assert.equal(body.environment, "unknown");
    assert.equal((await sendEscalation("", "d", { env: ENV })).reason, "unknown-kind");
});

const { sendDataIntegrityAlert } = require("../../src/utils/dataIntegrityAlerts");
const { sendRefreshReuseAlert } = require("../../src/utils/refreshReuseAlerts");
const { sendRetentionAlert } = require("../../src/utils/retentionAlerts");

test("wiring: escalation fires even when email unconfigured, contract unchanged", async () => {
    const calls = [];
    const r = await sendDataIntegrityAlert("checks-failed", {
        env: { ALERT_ESCALATION_WEBHOOK_URL: "https://push.example.com/t", ALERT_ENVIRONMENT: "preview" },
        fetchImpl: async (url) => { calls.push(url); return { ok: true }; },
    });
    assert.deepEqual(r, { sent: false, reason: "not-configured" });
    assert.deepEqual(calls, ["https://push.example.com/t"]);
});

test("wiring: email success then escalation, counts never escalated", async () => {
    const bodies = [];
    const r = await sendRefreshReuseAlert("reuse-detected", { reuseCount: 3, affectedUsers: 2 }, {
        env: { RESEND_API_KEY: "k", ALERT_ESCALATION_WEBHOOK_URL: "https://push.example.com/t" },
        fetchImpl: async (url, opts) => { bodies.push([url, opts.body]); return { ok: true }; },
    });
    assert.deepEqual(r, { sent: true, attempts: 1 });
    assert.equal(bodies.length, 2);
    assert.ok(!bodies[1][1].includes("Reuse events"));
});

test("wiring: retention alert escalates with fixed kind/detail only", async () => {
    const calls = [];
    const r = await sendRetentionAlert("sweep-failed", {
        env: { ALERT_ESCALATION_WEBHOOK_URL: "https://push.example.com/t" },
        fetchImpl: async (url, opts) => { calls.push(JSON.parse(opts.body)); return { ok: true }; },
    });
    assert.equal(r.sent, false);
    assert.equal(calls[0].kind, "sweep-failed");
});

// --- email-only delivery (alertEmail via the senders) ---------------

test("email label: environment in subject/body, neutral wording", async () => {
    let body;
    const fetchImpl = async (url, opts) => { body = JSON.parse(opts.body); return { ok: true }; };
    await sendDataIntegrityAlert("checks-failed", {
        env: { RESEND_API_KEY: "k", ALERT_ENVIRONMENT: "production" }, fetchImpl });
    assert.match(body.subject, /^\[Gnosis\]\[production\] Data-integrity alert: checks-failed$/);
    assert.match(body.text, /Environment: production\./);
    assert.doesNotMatch(body.text, /Preview deployment/);
    await sendRetentionAlert("legal-overdue", {
        env: { RESEND_API_KEY: "k" }, fetchImpl });
    assert.match(body.subject, /^\[Gnosis\]\[unknown\] Legal-evidence retention alert: legal-overdue$/);
    assert.match(body.text, /Environment: unknown\./);
    assert.doesNotMatch(body.text, /Preview deployment/);
});

test("email retry: transient failure retried once, message id returned/logged", async () => {
    let calls = 0;
    const logs = [];
    const origLog = console.log;
    console.log = (line) => logs.push(line);
    try {
        const r = await sendDataIntegrityAlert("run-failed", {
            env: { RESEND_API_KEY: "k", ALERT_ENVIRONMENT: "preview" },
            delayImpl: async () => {},
            fetchImpl: async () => {
                calls += 1;
                if (calls === 1) return { ok: false, status: 503 };
                return { ok: true, json: async () => ({ id: "msg_abc-123" }) };
            },
        });
        assert.deepEqual(r, { sent: true, attempts: 2, messageId: "msg_abc-123" });
    } finally {
        console.log = origLog;
    }
    assert.equal(calls, 2);
    assert.ok(logs.some((l) => l.includes("email accepted id=msg_abc-123 attempts=2")));
});

test("email retry: no retry on 4xx, bounded failure after 2 attempts", async () => {
    let calls = 0;
    const rejected = await sendRetentionAlert("sweep-failed", {
        env: { RESEND_API_KEY: "k" },
        delayImpl: async () => {},
        fetchImpl: async () => { calls += 1; return { ok: false, status: 422 }; },
    });
    assert.deepEqual(rejected, { sent: false, reason: "delivery-failed", attempts: 1 });
    assert.equal(calls, 1);
    calls = 0;
    const down = await sendRefreshReuseAlert("run-failed", {}, {
        env: { RESEND_API_KEY: "k" },
        delayImpl: async () => {},
        fetchImpl: async () => { calls += 1; throw new Error("down"); },
    });
    assert.deepEqual(down, { sent: false, reason: "delivery-failed", attempts: 2 });
    assert.equal(calls, 2);
});
