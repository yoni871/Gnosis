const test = require("node:test");
const assert = require("node:assert/strict");

const {
    POLICY_VERSION,
    EU_EEA_COUNTRIES,
    COUNTRY_GROUPS,
    isRegistrableAgeBand,
    normalizeCountry,
    countryGroup,
    readGeoCountry,
    evaluateEligibility,
} = require("../../src/utils/registrationEligibility");

// Pure unit tests: no server, database, network, or environment.

const BANDS = ["under13", "13to15", "16to17", "18plus"];

// Exhaustive matrix x band table: representative country per group plus
// a blocked country and unknown signals. Geo and declared agree here;
// discrepancy cases are covered separately below.
const MATRIX = [
    // [country, eligible bands]
    ["US", ["13to15", "16to17", "18plus"]],
    ["DE", ["16to17", "18plus"]], // EU
    ["IS", ["16to17", "18plus"]], // EEA, not EU
    ["GB", ["16to17", "18plus"]], // UK
    ["BR", ["18plus"]],
    ["IN", ["18plus"]],
    ["CA", []], // blocked pending assessment
    ["JP", []],
    [undefined, []],
    [null, []],
    ["", []],
    ["USA", []],
    ["U1", []],
    [42, []],
];

test("matrix x band: exhaustive eligibility table", () => {
    for (const [country, eligibleBands] of MATRIX) {
        for (const ageBand of BANDS) {
            const result = evaluateEligibility({
                geoCountry: country,
                declaredCountry: country,
                ageBand,
            });
            assert.equal(
                result.eligible,
                eligibleBands.includes(ageBand),
                `${country} / ${ageBand}`,
            );
            assert.equal(result.policyVersion, POLICY_VERSION);
        }
    }
});

test("every EU/EEA country is 16+ and no country is in two groups", () => {
    assert.equal(EU_EEA_COUNTRIES.length, 30); // EU-27 + IS/LI/NO
    const seen = new Set();
    for (const [group, { countries }] of Object.entries(COUNTRY_GROUPS)) {
        for (const country of countries) {
            assert.equal(seen.has(country), false, `${country} in two groups`);
            seen.add(country);
            assert.equal(countryGroup(country), group);
        }
    }
    for (const country of EU_EEA_COUNTRIES) {
        assert.equal(evaluateEligibility({ geoCountry: country, declaredCountry: country, ageBand: "13to15" }).eligible, false, country);
        assert.equal(evaluateEligibility({ geoCountry: country, declaredCountry: country, ageBand: "16to17" }).eligible, true, country);
    }
});

test("most-restrictive rule: travel and discrepancy cases", () => {
    const cases = [
        // [geo, declared, band, eligible] -- §11.1 travel cases first.
        ["DE", "US", "13to15", false], // US-resident teen physically in EU
        ["US", "DE", "13to15", false], // EU-resident teen physically in US
        ["DE", "US", "16to17", true],
        ["US", "DE", "16to17", true],
        ["GB", "US", "13to15", false],
        ["US", "GB", "13to15", false],
        ["BR", "US", "16to17", false], // stricter signal wins either way
        ["US", "BR", "16to17", false],
        ["IN", "GB", "16to17", false],
        ["GB", "IN", "18plus", true],
        ["DE", "GB", "16to17", true], // equal thresholds
        ["BR", "IN", "18plus", true],
        // Either signal blocked/unknown blocks, even for adults.
        ["CA", "US", "18plus", false],
        ["US", "CA", "18plus", false],
        [undefined, "US", "18plus", false],
        ["US", undefined, "18plus", false],
        ["", "US", "18plus", false],
        ["US", "not-a-country", "18plus", false],
    ];
    for (const [geoCountry, declaredCountry, ageBand, eligible] of cases) {
        const result = evaluateEligibility({ geoCountry, declaredCountry, ageBand });
        assert.equal(result.eligible, eligible, `${geoCountry}/${declaredCountry}/${ageBand}`);
    }
});

test("effective group is the stricter signal; blocked yields null", () => {
    assert.equal(
        evaluateEligibility({ geoCountry: "US", declaredCountry: "DE", ageBand: "18plus" }).effectiveCountryGroup,
        "EU_EEA",
    );
    assert.equal(
        evaluateEligibility({ geoCountry: "BR", declaredCountry: "US", ageBand: "18plus" }).effectiveCountryGroup,
        "BR",
    );
    const blocked = evaluateEligibility({ geoCountry: "CA", declaredCountry: "US", ageBand: "18plus" });
    assert.equal(blocked.effectiveCountryGroup, null);
    assert.deepEqual(blocked.countryGroups, [null, "US"]);
    assert.equal(blocked.reasonCategory, "country_blocked_or_unknown");
    const tooYoung = evaluateEligibility({ geoCountry: "DE", declaredCountry: "DE", ageBand: "13to15" });
    assert.equal(tooYoung.reasonCategory, "age_below_minimum");
    assert.equal(tooYoung.effectiveCountryGroup, "EU_EEA");
});

test("age band validation rejects legacy, malformed, and non-string bands", () => {
    for (const ageBand of ["13to15", "16to17", "18plus"]) {
        assert.equal(isRegistrableAgeBand(ageBand), true, ageBand);
    }
    for (const ageBand of ["under13", "13to17", "13", "18", "", " 18plus", "18PLUS",
        undefined, null, true, 18, {}, ["18plus"]]) {
        assert.equal(isRegistrableAgeBand(ageBand), false, String(ageBand));
        const result = evaluateEligibility({ geoCountry: "US", declaredCountry: "US", ageBand });
        assert.equal(result.eligible, false, String(ageBand));
        assert.equal(result.reasonCategory, "age_band_invalid");
    }
    assert.equal(evaluateEligibility().eligible, false);
    assert.equal(evaluateEligibility(null).eligible, false);
    assert.equal(evaluateEligibility({}).eligible, false);
});

test("country normalization is strict and fail-closed", () => {
    assert.equal(normalizeCountry("US"), "US");
    assert.equal(normalizeCountry("us"), "US");
    assert.equal(normalizeCountry(" de "), "DE");
    assert.equal(normalizeCountry("UK"), "GB"); // reserved code, same country
    for (const bad of ["USA", "U", "U1", "12", "", "  ", "U S", undefined, null, 7, {}, ["US"]]) {
        assert.equal(normalizeCountry(bad), null, String(bad));
        assert.equal(countryGroup(bad), null, String(bad));
    }
    assert.equal(countryGroup("CA"), null); // valid code, blocked group
});

test("geo reader trusts only the Vercel edge header, fail-closed otherwise", () => {
    assert.equal(readGeoCountry({ "x-vercel-ip-country": "DE" }), "DE");
    assert.equal(readGeoCountry({ "x-vercel-ip-country": "gb" }), "GB");
    // Spoofable/client-supplied signals are ignored, never substituted.
    for (const headers of [
        {},
        { "cf-ipcountry": "US" },
        { "x-forwarded-for": "203.0.113.7", "x-country": "US" },
        { country: "US" },
        { "x-vercel-ip-country": ["US", "DE"] }, // repeated header
        { "x-vercel-ip-country": "" },
        { "x-vercel-ip-country": "USA" },
        { "x-vercel-ip-country": 42 },
        undefined,
        null,
        "US",
    ]) {
        assert.equal(readGeoCountry(headers), null, JSON.stringify(headers));
    }
});

test("spoofed declared country cannot override a stricter geo signal", () => {
    // Declaring US residence while geo places the request in Brazil does
    // not admit a 16-17-year-old; the stricter signal governs.
    const geoCountry = readGeoCountry({ "x-vercel-ip-country": "BR", "x-country": "US" });
    const result = evaluateEligibility({ geoCountry, declaredCountry: "US", ageBand: "16to17" });
    assert.equal(result.eligible, false);
});
