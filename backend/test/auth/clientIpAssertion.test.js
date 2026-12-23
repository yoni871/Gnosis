// Package B signed client-IP assertion tests (Phase 8 deferral
// condition 2, T4-1 verification section 7). Pure verifier vectors
// plus middleware-level bucket-identity proofs against a fake pool:
// valid assertion keys the asserted IP, every forged/expired/replayed
// variant falls back to req.ip, forged forwarding headers never key
// a bucket, and shared-IP combo policies isolate per email while the
// pure-IP policy shares.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");

process.env.GNOSIS_TEST_ISOLATION = "1";
const synthetic = require("../helpers/syntheticSecrets");
process.env.JWT_SECRET = synthetic.JWT_SECRET;
process.env.RATE_LIMIT_KEY_SECRET = synthetic.RATE_LIMIT_KEY_SECRET;

// Deterministic strong fixture secret (canonical hex, 32 bytes).
const SECRET = crypto.createHash("sha256").update("package-b-client-ip-fixture").digest("hex");
const OTHER_SECRET = crypto.createHash("sha256").update("package-b-other-fixture").digest("hex");
process.env.CLIENT_IP_ASSERTION_SECRET = SECRET;

const pool = require("../../src/db/db");
const {
    canonicalizeIp,
    rateLimitIpKey,
    signClientIpAssertion,
    verifyClientIpAssertion,
    clientIpAssertionBootWarnings,
    MAX_ASSERTION_AGE_SECONDS,
} = require("../../src/utils/clientIpAssertion");
const { createRateLimitMiddleware } = require("../../src/utils/rateLimit");

const NOW = 1_800_000_000;

test.after(async () => {
    await pool.end();
});

test("canonicalizeIp: equivalent spellings fold to one form", () => {
    const vectors = [
        ["192.0.2.1", "192.0.2.1"],
        [" 192.0.2.1 ", "192.0.2.1"],
        ["::ffff:192.0.2.1", "192.0.2.1"],
        ["::ffff:c000:201", "192.0.2.1"],
        ["0:0:0:0:0:ffff:c000:0201", "192.0.2.1"],
        ["2001:0DB8:0000:0000:0000:0000:0000:0001", "2001:db8::1"],
        ["2001:db8:0:1:1:1:1:1", "2001:db8:0:1:1:1:1:1"],
        ["2001:0:0:1:0:0:0:1", "2001:0:0:1::1"],
        ["::1", "::1"],
        ["::", "::"],
        ["fe80::1", "fe80::1"],
    ];
    for (const [input, expected] of vectors) {
        assert.equal(canonicalizeIp(input), expected, input);
    }
});

test("canonicalizeIp: malformed values are rejected", () => {
    for (const input of [null, undefined, 42, {}, [], "", "example.com",
        "192.0.2", "192.0.2.256", "010.0.0.1", "0x01020304",
        "192.0.2.1, 198.51.100.1", "[2001:db8::1]", "fe80::1%eth0",
        "2001:db8:::1", "2001:db8::1::2", "gggg::1"]) {
        assert.equal(canonicalizeIp(input), null, JSON.stringify(input));
    }
});

test("rateLimitIpKey: IPv6 keys on /64, IPv4 and mapped on the address", () => {
    assert.equal(rateLimitIpKey("192.0.2.1"), "192.0.2.1");
    assert.equal(rateLimitIpKey("::ffff:192.0.2.1"), "192.0.2.1");
    // Privacy-extension rotation inside one /64 shares a bucket;
    // a different /64 does not.
    assert.equal(rateLimitIpKey("2001:db8:1:2:3:4:5:6"),
        rateLimitIpKey("2001:db8:1:2:ffff:ffff:ffff:ffff"));
    assert.notEqual(rateLimitIpKey("2001:db8:1:2::1"),
        rateLimitIpKey("2001:db8:1:3::1"));
    assert.equal(rateLimitIpKey("not-an-ip"), null);
    assert.equal(rateLimitIpKey(undefined), null);
});

test("roundtrip: a fresh assertion verifies to its canonical IP", () => {
    for (const ip of ["192.0.2.1", "2001:db8::1", "::ffff:198.51.100.7"]) {
        const headers = signClientIpAssertion(ip, SECRET, NOW);
        assert.equal(verifyClientIpAssertion(headers, SECRET, NOW), canonicalizeIp(ip));
    }
    // Equivalent spelling of the signed address still verifies.
    const headers = signClientIpAssertion("192.0.2.1", SECRET, NOW);
    assert.equal(verifyClientIpAssertion(
        { ...headers, "x-gnosis-client-ip": "::ffff:c000:201" }, SECRET, NOW), "192.0.2.1");
});

test("fail closed: unset or weak secret never verifies", () => {
    const headers = signClientIpAssertion("192.0.2.1", SECRET, NOW);
    for (const secret of [null, "", "short", "x".repeat(64)]) {
        assert.equal(verifyClientIpAssertion(headers, secret, NOW), null, String(secret));
    }
    // Unset environment secret (the default parameter) also fails closed.
    const saved = process.env.CLIENT_IP_ASSERTION_SECRET;
    delete process.env.CLIENT_IP_ASSERTION_SECRET;
    try {
        assert.equal(verifyClientIpAssertion(headers, undefined, NOW), null);
    } finally {
        process.env.CLIENT_IP_ASSERTION_SECRET = saved;
    }
    assert.equal(signClientIpAssertion("192.0.2.1", "short", NOW), null);
    assert.equal(signClientIpAssertion("not-an-ip", SECRET, NOW), null);
});

test("fail closed: forged, cross-IP, and malformed assertions", () => {
    const good = signClientIpAssertion("192.0.2.1", SECRET, NOW);
    const cases = [
        null, undefined, "headers", {},
        // Assertion for IP-A cannot key IP-B's bucket.
        { ...good, "x-gnosis-client-ip": "198.51.100.9" },
        { ...good, "x-gnosis-client-ip": undefined },
        { ...good, "x-gnosis-client-ip": ["192.0.2.1", "198.51.100.9"] },
        { ...good, "x-gnosis-client-ip": "192.0.2.1, 198.51.100.9" },
        { ...good, "x-gnosis-client-timestamp": undefined },
        { ...good, "x-gnosis-client-timestamp": "soon" },
        { ...good, "x-gnosis-client-timestamp": String(NOW - 1) },
        { ...good, "x-gnosis-client-signature": undefined },
        { ...good, "x-gnosis-client-signature": "0".repeat(64) },
        { ...good, "x-gnosis-client-signature": good["x-gnosis-client-signature"].toUpperCase() },
        signClientIpAssertion("192.0.2.1", OTHER_SECRET, NOW),
    ];
    for (const headers of cases) {
        assert.equal(verifyClientIpAssertion(headers, SECRET, NOW), null,
            JSON.stringify(headers));
    }
});

test("freshness window: expired, replayed, and far-future assertions are rejected", () => {
    const at = (ts) => signClientIpAssertion("192.0.2.1", SECRET, ts);
    assert.equal(verifyClientIpAssertion(at(NOW - MAX_ASSERTION_AGE_SECONDS), SECRET, NOW),
        "192.0.2.1");
    assert.equal(verifyClientIpAssertion(at(NOW - MAX_ASSERTION_AGE_SECONDS - 1), SECRET, NOW),
        null);
    assert.equal(verifyClientIpAssertion(at(NOW + MAX_ASSERTION_AGE_SECONDS + 1), SECRET, NOW),
        null);
});

test("boot warnings: missing/weak/reused secret and hosted trust-proxy off", () => {
    assert.equal(clientIpAssertionBootWarnings({}, 1).length, 1);
    assert.match(clientIpAssertionBootWarnings({}, 1)[0], /CLIENT_IP_ASSERTION_SECRET/);
    assert.equal(clientIpAssertionBootWarnings(
        { CLIENT_IP_ASSERTION_SECRET: "short" }, 1).length, 1);
    assert.equal(clientIpAssertionBootWarnings(
        { CLIENT_IP_ASSERTION_SECRET: SECRET }, 1).length, 0);
    assert.match(clientIpAssertionBootWarnings(
        { CLIENT_IP_ASSERTION_SECRET: SECRET, JWT_SECRET: SECRET }, 1)[0], /reuses/);
    const hosted = clientIpAssertionBootWarnings(
        { CLIENT_IP_ASSERTION_SECRET: SECRET, VERCEL: "1" }, false);
    assert.equal(hosted.length, 1);
    assert.match(hosted[0], /TRUST_PROXY/);
    // Test processes run without the secret on purpose: stay silent.
    assert.deepEqual(clientIpAssertionBootWarnings(
        { GNOSIS_TEST_ISOLATION: "1" }, false), []);
});

// ---------------------------------------------------------------------------
// Middleware bucket identity. Fake pool captures the key hash of every
// reservation insert, mirroring rateLimit.test.js.
// ---------------------------------------------------------------------------

class FakeClient {
    constructor(seenKeys) {
        this.seenKeys = seenKeys;
    }

    async query(sql, params = []) {
        if (sql.includes("pg_try_advisory_xact_lock")) {
            return { rows: [{ locked: true }] };
        }
        if (sql.includes("INSERT INTO rate_limit_attempts")) {
            this.seenKeys.push({ policy: params[1], key: params[0].toString("hex") });
            return { rows: [{ id: crypto.randomUUID() }] };
        }
        if (sql.includes("SELECT COUNT(*)")) {
            return { rows: [{ count: 1, oldest: new Date() }] };
        }
        if (sql.includes("rate_limit_sweep_state")) {
            return { rows: [{ last_swept_at: new Date() }] };
        }
        return { rows: [] };
    }

    release() {}
}

async function runLimiterApp({ trustProxy = 1, specs, requests }) {
    const seenKeys = [];
    const connectMock = test.mock.method(pool, "connect",
        async () => new FakeClient(seenKeys));
    const queryMock = test.mock.method(pool, "query", async () => ({ rows: [] }));
    const app = express();
    app.set("trust proxy", trustProxy);
    app.use(express.json());
    const middleware = createRateLimitMiddleware(specs, "login");
    app.use("/t", middleware, (req, res) => res.json({ ok: true }));
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    try {
        for (const request of requests) {
            const response = await fetch(`${baseUrl}/t`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Connection: "close",
                    ...request.headers,
                },
                body: JSON.stringify(request.body ?? { email: "user@example.com" }),
            });
            assert.equal(response.status, 200);
            await response.text();
        }
    } finally {
        if (server.closeAllConnections) server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        connectMock.mock.restore();
        queryMock.mock.restore();
    }
    return seenKeys;
}

const loginSpecs = [
    { policy: "login_ip_email", fields: (req, ip) => [ip, req.body.email] },
    { policy: "login_ip", fields: (req, ip) => [ip] },
];
const keysFor = (seen, policy) => seen.filter((s) => s.policy === policy).map((s) => s.key);
const nowSeconds = () => Math.floor(Date.now() / 1000);

test("valid assertion keys the asserted IP, not req.ip", async () => {
    const seen = await runLimiterApp({
        specs: loginSpecs,
        requests: [
            // Same req.ip (platform entry 203.0.113.7), two browsers.
            { headers: { "X-Forwarded-For": "203.0.113.7",
                ...signClientIpAssertion("192.0.2.1", SECRET, nowSeconds()) } },
            { headers: { "X-Forwarded-For": "203.0.113.7",
                ...signClientIpAssertion("198.51.100.9", SECRET, nowSeconds()) } },
            // Same browser, different egress: same bucket.
            { headers: { "X-Forwarded-For": "203.0.113.8",
                ...signClientIpAssertion("::ffff:192.0.2.1", SECRET, nowSeconds()) } },
        ],
    });
    const ipKeys = keysFor(seen, "login_ip");
    assert.equal(ipKeys.length, 3);
    assert.notEqual(ipKeys[0], ipKeys[1]);
    assert.equal(ipKeys[0], ipKeys[2], "mapped spelling of the asserted IP keys together");
});

test("forged, expired, and unsigned assertions fall back to req.ip", async () => {
    const forged = signClientIpAssertion("192.0.2.1", OTHER_SECRET, nowSeconds());
    const expired = signClientIpAssertion("192.0.2.1", SECRET,
        nowSeconds() - MAX_ASSERTION_AGE_SECONDS - 60);
    const tampered = { ...signClientIpAssertion("192.0.2.1", SECRET, nowSeconds()),
        "x-gnosis-client-ip": "198.51.100.9" };
    const seen = await runLimiterApp({
        specs: loginSpecs,
        requests: [
            { headers: { "X-Forwarded-For": "203.0.113.7" } },
            { headers: { "X-Forwarded-For": "203.0.113.7", ...forged } },
            { headers: { "X-Forwarded-For": "203.0.113.7", ...expired } },
            { headers: { "X-Forwarded-For": "203.0.113.7", ...tampered } },
            { headers: { "X-Forwarded-For": "203.0.113.7",
                "x-gnosis-client-ip": "192.0.2.1" } },
        ],
    });
    const ipKeys = keysFor(seen, "login_ip");
    assert.equal(ipKeys.length, 5);
    for (const key of ipKeys.slice(1)) {
        assert.equal(key, ipKeys[0], "never the asserted value, always req.ip");
    }
});

test("missing assertion secret falls back to req.ip", async () => {
    const saved = process.env.CLIENT_IP_ASSERTION_SECRET;
    delete process.env.CLIENT_IP_ASSERTION_SECRET;
    try {
        const seen = await runLimiterApp({
            specs: loginSpecs,
            requests: [
                { headers: { "X-Forwarded-For": "203.0.113.7" } },
                { headers: { "X-Forwarded-For": "203.0.113.7",
                    ...signClientIpAssertion("192.0.2.1", SECRET, nowSeconds()) } },
            ],
        });
        const ipKeys = keysFor(seen, "login_ip");
        assert.equal(ipKeys[0], ipKeys[1]);
    } finally {
        process.env.CLIENT_IP_ASSERTION_SECRET = saved;
    }
});

test("forged x-real-ip / x-vercel-forwarded-for direct are ignored", async () => {
    const seen = await runLimiterApp({
        specs: loginSpecs,
        requests: [
            { headers: { "X-Forwarded-For": "203.0.113.7",
                "X-Real-IP": "192.0.2.1", "X-Vercel-Forwarded-For": "192.0.2.1" } },
            { headers: { "X-Forwarded-For": "203.0.113.7",
                "X-Real-IP": "198.51.100.9", "X-Vercel-Forwarded-For": "198.51.100.9" } },
            { headers: { "X-Forwarded-For": "192.0.2.1, 203.0.113.7" } },
        ],
    });
    const ipKeys = keysFor(seen, "login_ip");
    assert.equal(ipKeys[0], ipKeys[1]);
    assert.equal(ipKeys[0], ipKeys[2], "spoofed leftmost XFF entry is ignored at hop 1");
});

test("IPv6 asserted addresses bucket by /64", async () => {
    const seen = await runLimiterApp({
        specs: loginSpecs,
        requests: [
            { headers: { ...signClientIpAssertion("2001:db8:1:2::1", SECRET, nowSeconds()) } },
            { headers: { ...signClientIpAssertion("2001:db8:1:2:ffff::9", SECRET, nowSeconds()) } },
            { headers: { ...signClientIpAssertion("2001:db8:1:3::1", SECRET, nowSeconds()) } },
        ],
    });
    const ipKeys = keysFor(seen, "login_ip");
    assert.equal(ipKeys[0], ipKeys[1]);
    assert.notEqual(ipKeys[0], ipKeys[2]);
});

test("shared IP: combo policies isolate per email, pure-IP policy shares", async () => {
    const assertion = signClientIpAssertion("192.0.2.1", SECRET, nowSeconds());
    const seen = await runLimiterApp({
        specs: loginSpecs,
        requests: [
            { headers: { ...assertion }, body: { email: "a@example.com" } },
            { headers: { ...assertion }, body: { email: "b@example.com" } },
        ],
    });
    const comboKeys = keysFor(seen, "login_ip_email");
    const ipKeys = keysFor(seen, "login_ip");
    assert.notEqual(comboKeys[0], comboKeys[1], "combo isolates the two users");
    assert.equal(ipKeys[0], ipKeys[1], "pure-IP bucket is shared (documented)");
});
