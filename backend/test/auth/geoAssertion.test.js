// Step 7 PR B: signed geo assertion unit tests. Pure module -- no
// server, no database. Every failure mode must return null (unknown
// country, registration blocked), never throw and never distinguish
// reasons.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
    signGeoAssertion,
    verifyGeoAssertion,
    MAX_ASSERTION_AGE_SECONDS,
} = require("../../src/utils/geoAssertion");
const { GEO_ASSERTION_SECRET } = require("../helpers/syntheticSecrets");

const NOW = 1_800_000_000;

test("roundtrip: a fresh assertion verifies to its country", () => {
    for (const country of ["US", "DE", "BR", "IN", "CA"]) {
        const headers = signGeoAssertion(country, GEO_ASSERTION_SECRET, NOW);
        assert.equal(verifyGeoAssertion(headers, GEO_ASSERTION_SECRET, NOW), country);
    }
    // UK is the exceptionally reserved code; it normalizes to GB on
    // both sides so the signature still verifies.
    const uk = signGeoAssertion("UK", GEO_ASSERTION_SECRET, NOW);
    assert.equal(uk["x-gnosis-geo-country"], "GB");
    assert.equal(verifyGeoAssertion(uk, GEO_ASSERTION_SECRET, NOW), "GB");
    // Lowercase/whitespace platform values normalize before signing.
    const lower = signGeoAssertion(" us ", GEO_ASSERTION_SECRET, NOW);
    assert.equal(verifyGeoAssertion(lower, GEO_ASSERTION_SECRET, NOW), "US");
});

test("fail closed: unset or weak secret never verifies", () => {
    const headers = signGeoAssertion("US", GEO_ASSERTION_SECRET, NOW);
    for (const secret of [undefined, null, "", "short", "x".repeat(64),
        "placeholder-placeholder-placeholder-placeholder-12"]) {
        assert.equal(verifyGeoAssertion(headers, secret, NOW), null, String(secret));
    }
    assert.equal(signGeoAssertion("US", "short", NOW), null);
    assert.equal(signGeoAssertion("USA", GEO_ASSERTION_SECRET, NOW), null);
    assert.equal(signGeoAssertion(null, GEO_ASSERTION_SECRET, NOW), null);
});

test("fail closed: missing, repeated, or malformed headers", () => {
    const good = signGeoAssertion("US", GEO_ASSERTION_SECRET, NOW);
    const cases = [
        null, undefined, "headers", {},
        { ...good, "x-gnosis-geo-country": undefined },
        { ...good, "x-gnosis-geo-country": ["US", "DE"] },
        { ...good, "x-gnosis-geo-country": "USA" },
        { ...good, "x-gnosis-geo-country": "U1" },
        { ...good, "x-gnosis-geo-timestamp": undefined },
        { ...good, "x-gnosis-geo-timestamp": "soon" },
        { ...good, "x-gnosis-geo-timestamp": "-5" },
        { ...good, "x-gnosis-geo-timestamp": "1.5" },
        { ...good, "x-gnosis-geo-signature": undefined },
        { ...good, "x-gnosis-geo-signature": "zz" },
        { ...good, "x-gnosis-geo-signature": good["x-gnosis-geo-signature"].toUpperCase() },
        { ...good, "x-gnosis-geo-signature": "0".repeat(64) },
    ];
    for (const headers of cases) {
        assert.equal(verifyGeoAssertion(headers, GEO_ASSERTION_SECRET, NOW), null,
            JSON.stringify(headers));
    }
});

test("fail closed: tampered country or timestamp breaks the signature", () => {
    const good = signGeoAssertion("DE", GEO_ASSERTION_SECRET, NOW);
    assert.equal(verifyGeoAssertion(
        { ...good, "x-gnosis-geo-country": "US" }, GEO_ASSERTION_SECRET, NOW), null);
    assert.equal(verifyGeoAssertion(
        { ...good, "x-gnosis-geo-timestamp": String(NOW - 1) }, GEO_ASSERTION_SECRET, NOW), null);
    // A signature minted under a different secret never verifies.
    const other = crypto.createHash("sha256").update("other-fixture").digest("hex");
    const foreign = signGeoAssertion("US", other, NOW);
    assert.equal(verifyGeoAssertion(foreign, GEO_ASSERTION_SECRET, NOW), null);
});

test("freshness window: stale and far-future assertions are rejected", () => {
    const at = (ts) => signGeoAssertion("US", GEO_ASSERTION_SECRET, ts);
    assert.equal(verifyGeoAssertion(at(NOW - MAX_ASSERTION_AGE_SECONDS),
        GEO_ASSERTION_SECRET, NOW), "US");
    assert.equal(verifyGeoAssertion(at(NOW + MAX_ASSERTION_AGE_SECONDS),
        GEO_ASSERTION_SECRET, NOW), "US");
    assert.equal(verifyGeoAssertion(at(NOW - MAX_ASSERTION_AGE_SECONDS - 1),
        GEO_ASSERTION_SECRET, NOW), null);
    assert.equal(verifyGeoAssertion(at(NOW + MAX_ASSERTION_AGE_SECONDS + 1),
        GEO_ASSERTION_SECRET, NOW), null);
});

test("the raw platform header alone proves nothing", () => {
    assert.equal(verifyGeoAssertion(
        { "x-vercel-ip-country": "US" }, GEO_ASSERTION_SECRET, NOW), null);
});
