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
    assert.deepEqual(r, { sent: true });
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
