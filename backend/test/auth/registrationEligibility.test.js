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
const {
    DEFAULT_LAUNCH_PHASE,
    LAUNCH_PHASES,
    resolveLaunchPhase,
    currentLaunchPhase,
} = require("../../src/utils/registrationLaunchPhase");

// Pure unit tests: no server, database, network, or environment.

// The full assessed matrix is only reachable under the Phase 4 launch
// configuration; the default (Phase 1) enables the US group only.
// Matrix tests below pass Phase 4 explicitly, and the launch-phase
// tests prove the default blocks every other group.
const FULL_MATRIX = "phase4-full-matrix";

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
                launchPhase: FULL_MATRIX,
            });
            assert.equal(
                result.eligible,
                eligibleBands.includes(ageBand),
                `${country} / ${ageBand}`,
            );
            assert.equal(result.policyVersion, `${POLICY_VERSION}:${FULL_MATRIX}`);
            assert.equal(result.launchPhase, FULL_MATRIX);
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
        assert.equal(evaluateEligibility({ geoCountry: country, declaredCountry: country, ageBand: "13to15", launchPhase: FULL_MATRIX }).eligible, false, country);
        assert.equal(evaluateEligibility({ geoCountry: country, declaredCountry: country, ageBand: "16to17", launchPhase: FULL_MATRIX }).eligible, true, country);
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
        const result = evaluateEligibility({ geoCountry, declaredCountry, ageBand, launchPhase: FULL_MATRIX });
        assert.equal(result.eligible, eligible, `${geoCountry}/${declaredCountry}/${ageBand}`);
    }
});

test("effective group is the stricter signal; blocked yields null", () => {
    assert.equal(
        evaluateEligibility({ geoCountry: "US", declaredCountry: "DE", ageBand: "18plus", launchPhase: FULL_MATRIX }).effectiveCountryGroup,
        "EU_EEA",
    );
    assert.equal(
        evaluateEligibility({ geoCountry: "BR", declaredCountry: "US", ageBand: "18plus", launchPhase: FULL_MATRIX }).effectiveCountryGroup,
        "BR",
    );
    const blocked = evaluateEligibility({ geoCountry: "CA", declaredCountry: "US", ageBand: "18plus" });
    assert.equal(blocked.effectiveCountryGroup, null);
    assert.deepEqual(blocked.countryGroups, [null, "US"]);
    assert.equal(blocked.reasonCategory, "country_blocked_or_unknown");
    const tooYoung = evaluateEligibility({ geoCountry: "DE", declaredCountry: "DE", ageBand: "13to15", launchPhase: FULL_MATRIX });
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
    const result = evaluateEligibility({ geoCountry, declaredCountry: "US", ageBand: "16to17", launchPhase: FULL_MATRIX });
    assert.equal(result.eligible, false);
});

test("launch phase config parsing is exact and fail-closed", () => {
    assert.equal(DEFAULT_LAUNCH_PHASE, "phase1-us-only");
    assert.deepEqual(Object.keys(LAUNCH_PHASES), [
        "phase1-us-only", "phase2-us-india",
        "phase3-us-india-brazil", "phase4-full-matrix",
    ]);
    // Unset/empty is the approved Phase 1 default (US only).
    for (const raw of [undefined, null, ""]) {
        const resolved = resolveLaunchPhase(raw);
        assert.equal(resolved.phase, "phase1-us-only", String(raw));
        assert.deepEqual(resolved.enabledGroups, ["US"]);
        assert.equal(resolved.valid, true);
    }
    // Exact phase values enable exactly their cumulative groups.
    assert.deepEqual(resolveLaunchPhase("phase2-us-india").enabledGroups, ["US", "IN"]);
    assert.deepEqual(resolveLaunchPhase("phase3-us-india-brazil").enabledGroups, ["US", "IN", "BR"]);
    assert.deepEqual(resolveLaunchPhase("phase4-full-matrix").enabledGroups,
        ["US", "IN", "BR", "EU_EEA", "UK"]);
    // Anything else -- typos, case/whitespace variants, plausible
    // widening attempts, non-strings -- enables NO group at all.
    for (const raw of ["phase2", "phase5-global", "full-matrix", "all", "true",
        "PHASE1-US-ONLY", " phase1-us-only", "phase1-us-only ", "phase1_us_only",
        "us-only", "US", " ", true, 1, {}, ["phase1-us-only"]]) {
        const resolved = resolveLaunchPhase(raw);
        assert.equal(resolved.phase, null, String(raw));
        assert.deepEqual(resolved.enabledGroups, [], String(raw));
        assert.equal(resolved.valid, false, String(raw));
    }
    assert.equal(currentLaunchPhase({}).phase, "phase1-us-only");
    assert.equal(currentLaunchPhase({ REGISTRATION_LAUNCH_PHASE: "phase2-us-india" }).phase,
        "phase2-us-india");
    assert.equal(currentLaunchPhase(null).phase, "phase1-us-only");
});

test("Phase 1 default: US 13+ only, EU/UK/BR/IN blocked regardless of matrix", () => {
    // No launchPhase input at all = the Phase 1 default.
    for (const ageBand of ["13to15", "16to17", "18plus"]) {
        const result = evaluateEligibility({ geoCountry: "US", declaredCountry: "US", ageBand });
        assert.equal(result.eligible, true, ageBand);
        assert.equal(result.launchPhase, "phase1-us-only");
        assert.equal(result.policyVersion, `${POLICY_VERSION}:phase1-us-only`);
        assert.equal(result.effectiveCountryGroup, "US");
    }
    assert.equal(evaluateEligibility({ geoCountry: "US", declaredCountry: "US", ageBand: "under13" }).eligible, false);
    // Every matrix group outside Phase 1 blocks at every band, on
    // either signal -- including adults who satisfy the matrix.
    for (const country of ["DE", "IS", "GB", "UK", "BR", "IN"]) {
        for (const ageBand of BANDS) {
            for (const signals of [
                { geoCountry: country, declaredCountry: country },
                { geoCountry: "US", declaredCountry: country },
                { geoCountry: country, declaredCountry: "US" },
            ]) {
                const result = evaluateEligibility({ ...signals, ageBand });
                assert.equal(result.eligible, false,
                    `${signals.geoCountry}/${signals.declaredCountry}/${ageBand}`);
                if (ageBand !== "under13") {
                    assert.equal(result.reasonCategory, "launch_phase_blocked");
                    assert.equal(result.effectiveCountryGroup, null);
                }
            }
        }
    }
    // Explicit Phase 1 behaves identically to the default.
    assert.equal(evaluateEligibility({
        geoCountry: "IN", declaredCountry: "IN", ageBand: "18plus",
        launchPhase: "phase1-us-only",
    }).eligible, false);
});

test("later phases enable only their groups, matrix still applies", () => {
    const at = (launchPhase, geoCountry, declaredCountry, ageBand) =>
        evaluateEligibility({ geoCountry, declaredCountry, ageBand, launchPhase }).eligible;
    // Phase 2: India 18+ joins; Brazil/EU/UK stay blocked.
    assert.equal(at("phase2-us-india", "IN", "IN", "18plus"), true);
    assert.equal(at("phase2-us-india", "IN", "IN", "16to17"), false); // matrix minimum
    assert.equal(at("phase2-us-india", "US", "IN", "16to17"), false); // most restrictive
    assert.equal(at("phase2-us-india", "IN", "US", "18plus"), true);
    assert.equal(at("phase2-us-india", "BR", "BR", "18plus"), false);
    assert.equal(at("phase2-us-india", "DE", "DE", "18plus"), false);
    assert.equal(at("phase2-us-india", "GB", "GB", "18plus"), false);
    // Phase 3: Brazil 18+ joins; EU/UK stay blocked.
    assert.equal(at("phase3-us-india-brazil", "BR", "BR", "18plus"), true);
    assert.equal(at("phase3-us-india-brazil", "BR", "BR", "16to17"), false);
    assert.equal(at("phase3-us-india-brazil", "DE", "DE", "18plus"), false);
    assert.equal(at("phase3-us-india-brazil", "GB", "GB", "18plus"), false);
    // Phase 4: full matrix.
    assert.equal(at(FULL_MATRIX, "DE", "DE", "16to17"), true);
    assert.equal(at(FULL_MATRIX, "GB", "GB", "16to17"), true);
    // No phase ever admits a non-matrix country or unknown signal.
    for (const phase of Object.keys(LAUNCH_PHASES)) {
        assert.equal(at(phase, "CA", "CA", "18plus"), false, phase);
        assert.equal(at(phase, undefined, "US", "18plus"), false, phase);
        assert.equal(at(phase, "US", undefined, "18plus"), false, phase);
    }
});

test("invalid launch phase config blocks every group, including US", () => {
    for (const launchPhase of ["phase2", "all", "PHASE1-US-ONLY", " phase1-us-only", true, 42]) {
        const result = evaluateEligibility({
            geoCountry: "US", declaredCountry: "US", ageBand: "18plus", launchPhase,
        });
        assert.equal(result.eligible, false, String(launchPhase));
        assert.equal(result.reasonCategory, "launch_phase_invalid");
        assert.equal(result.launchPhase, null);
        assert.equal(result.effectiveCountryGroup, null);
    }
});
