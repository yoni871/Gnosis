// Step 7 phased-registration eligibility core (PR A).
//
// Pure, dependency-free, and not wired into any route yet: PR B adds route
// enforcement and evidence recording. Nothing here reads the environment,
// the database, or the network, and no result of this module may be shown
// to a registrant verbatim -- callers must map every blocked outcome to
// one generic, neutral error so the response is never an oracle for the
// detected country or the applicable age threshold.
//
// Owner-approved matrix (2026-12-18): US 13+; EU/EEA 16+; UK 16+;
// Brazil 18+; India 18+; every other country blocked pending assessment.
// Eligibility uses the MOST RESTRICTIVE of the edge-geo country and the
// declared residence country: either signal blocked or unknown blocks.
// This covers travel in both directions (a US-resident teen registering
// from the EU is blocked by geo; an EU-resident teen registering from
// the US is blocked by declaration) at the cost of temporary false
// blocks, which are the designed failure mode. A VPN exit plus a false
// declaration is not detectable by these signals alone; that residual
// risk is documented in the Step 7 plan and mitigated by Terms,
// rate limits, and acting on actual knowledge -- never by fingerprinting.
//
// Privacy: age is a self-attested band only. No date of birth, raw IP,
// precise location, or stored age band is introduced by this module.

const POLICY_VERSION = "phased-registration-v1";

// Neutral age bands, in ascending order. `minimumAge` is the youngest age
// the band can represent; a band is eligible only when its minimum age
// meets the country threshold, so no band can straddle a threshold.
const AGE_BANDS = Object.freeze({
    under13: Object.freeze({ minimumAge: 0 }),
    "13to15": Object.freeze({ minimumAge: 13 }),
    "16to17": Object.freeze({ minimumAge: 16 }),
    "18plus": Object.freeze({ minimumAge: 18 }),
});

// Bands that may register at all (country matrix permitting). under13 and
// the legacy "13to17" band are rejected: the legacy band straddles the
// 16+ thresholds and cannot prove eligibility anywhere except the US, so
// it fails closed until the frontend ships the finer bands (PR C).
// Registration is disabled in every environment until then.
const REGISTRABLE_AGE_BANDS = Object.freeze(["13to15", "16to17", "18plus"]);

function isRegistrableAgeBand(value) {
    return typeof value === "string" && REGISTRABLE_AGE_BANDS.includes(value);
}

// EU-27 plus EEA (Iceland, Liechtenstein, Norway), ISO 3166-1 alpha-2.
const EU_EEA_COUNTRIES = Object.freeze([
    "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE",
    "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT",
    "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO",
]);

// Versioned matrix as reviewed data. Changing a threshold or a country
// list requires a PR, QA, and a POLICY_VERSION bump -- never an
// environment-only edit.
const COUNTRY_GROUPS = Object.freeze({
    US: Object.freeze({ minimumAge: 13, countries: Object.freeze(["US"]) }),
    EU_EEA: Object.freeze({ minimumAge: 16, countries: EU_EEA_COUNTRIES }),
    UK: Object.freeze({ minimumAge: 16, countries: Object.freeze(["GB"]) }),
    BR: Object.freeze({ minimumAge: 18, countries: Object.freeze(["BR"]) }),
    IN: Object.freeze({ minimumAge: 18, countries: Object.freeze(["IN"]) }),
});

const GROUP_BY_COUNTRY = new Map();
for (const [group, { countries }] of Object.entries(COUNTRY_GROUPS)) {
    for (const country of countries) GROUP_BY_COUNTRY.set(country, group);
}

// Normalize a country signal to an ISO alpha-2 code or null (unknown).
// Anything that is not exactly two ASCII letters is unknown and blocks.
// "UK" is the exceptionally reserved code for the United Kingdom; it is
// the same country as GB, so it normalizes rather than blocks.
function normalizeCountry(value) {
    if (typeof value !== "string") return null;
    const code = value.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) return null;
    return code === "UK" ? "GB" : code;
}

// Group for a normalized country, or null when the country is unknown or
// not in the matrix (blocked pending assessment).
function countryGroup(country) {
    const normalized = normalizeCountry(country);
    if (normalized === null) return null;
    return GROUP_BY_COUNTRY.get(normalized) ?? null;
}

// Read the edge-geo country from request headers, server-side only.
//
// Only Vercel's `x-vercel-ip-country` is consulted. Client-supplied
// country fields and spoofable forwarded headers (x-forwarded-for,
// cf-ipcountry, x-country, ...) are ignored by design. A missing,
// repeated (array), or malformed header is unknown and blocks.
//
// TRUST REQUIREMENT (resolved in PR B): this header is trustworthy
// only at the edge that received the browser's connection. The backend
// sits behind the frontend proxy and can also be reached directly, so
// the register route never reads this header -- it verifies the signed
// geo assertion minted by the frontend proxy instead
// (utils/geoAssertion.js). This reader remains for the pure-core tests
// and as the documented statement of which raw header the proxy signs.
function readGeoCountry(headers) {
    if (headers === null || typeof headers !== "object") return null;
    return normalizeCountry(headers["x-vercel-ip-country"]);
}

// Pure eligibility decision.
//
// Input: { geoCountry, declaredCountry, ageBand } -- raw signals; each is
// normalized/validated here and anything missing or malformed blocks.
// Output: { eligible, policyVersion, countryGroups, effectiveCountryGroup,
// reasonCategory }. `countryGroups` is [geoGroup, declaredGroup] with
// null for blocked/unknown; `effectiveCountryGroup` is the stricter of
// the two (null when either blocks). `reasonCategory` is an internal
// audit category only -- never return it to the registrant.
function evaluateEligibility(input) {
    const { geoCountry, declaredCountry, ageBand } = input ?? {};
    const geoGroup = countryGroup(geoCountry);
    const declaredGroup = countryGroup(declaredCountry);
    const base = {
        eligible: false,
        policyVersion: POLICY_VERSION,
        countryGroups: [geoGroup, declaredGroup],
        effectiveCountryGroup: null,
    };

    if (!isRegistrableAgeBand(ageBand)) {
        return { ...base, reasonCategory: "age_band_invalid" };
    }
    if (geoGroup === null || declaredGroup === null) {
        return { ...base, reasonCategory: "country_blocked_or_unknown" };
    }

    const geoMinimum = COUNTRY_GROUPS[geoGroup].minimumAge;
    const declaredMinimum = COUNTRY_GROUPS[declaredGroup].minimumAge;
    const effectiveMinimum = Math.max(geoMinimum, declaredMinimum);
    const effectiveCountryGroup = geoMinimum >= declaredMinimum ? geoGroup : declaredGroup;

    if (AGE_BANDS[ageBand].minimumAge < effectiveMinimum) {
        return { ...base, effectiveCountryGroup, reasonCategory: "age_below_minimum" };
    }
    return { ...base, eligible: true, effectiveCountryGroup, reasonCategory: "eligible" };
}

module.exports = {
    POLICY_VERSION,
    AGE_BANDS,
    REGISTRABLE_AGE_BANDS,
    EU_EEA_COUNTRIES,
    COUNTRY_GROUPS,
    isRegistrableAgeBand,
    normalizeCountry,
    countryGroup,
    readGeoCountry,
    evaluateEligibility,
};
