// Signed geo assertion (Step 7 PR B).
//
// Deployment topology: browser -> frontend Vercel project (same-origin
// /api/auth proxy in frontend/api/auth/_proxy.js) -> backend Vercel
// project. The platform geo header (x-vercel-ip-country) therefore
// describes the browser's connection at the FRONTEND edge; by the time
// the request reaches the backend, that header may describe the proxy
// egress instead, and a caller who reaches the backend origin directly
// could forge it outright. The raw header is never trusted here.
//
// Instead the frontend proxy -- the one component that actually sees
// the platform header on the browser's connection -- signs the country
// with a shared secret (REGISTRATION_GEO_ASSERTION_SECRET, set on both
// Vercel projects) and forwards three headers:
//
//   x-gnosis-geo-country:   ISO alpha-2 country (UK normalized to GB)
//   x-gnosis-geo-timestamp: unix seconds when the assertion was made
//   x-gnosis-geo-signature: hex HMAC-SHA256(secret, "v1.<CC>.<ts>")
//
// The proxy strips any client-supplied copies of these headers before
// signing, so a browser cannot inject its own assertion. Verification
// here fails closed (returns null = unknown country = registration
// blocked) when the secret is unset or weak, any header is missing,
// repeated, or malformed, the timestamp is outside the freshness
// window, or the signature does not match. Registration therefore
// cannot be enabled safely until the secret is configured on both
// projects; with the gate closed (the default everywhere) this module
// is never reached.
const crypto = require("node:crypto");
const { normalizeCountry } = require("./registrationEligibility");
const { isStrongSecret } = require("./secretStrength");

const GEO_COUNTRY_HEADER = "x-gnosis-geo-country";
const GEO_TIMESTAMP_HEADER = "x-gnosis-geo-timestamp";
const GEO_SIGNATURE_HEADER = "x-gnosis-geo-signature";
// Assertions are minted per registration attempt by the proxy, so a
// short window is enough for clock skew plus one request hop. A
// captured assertion cannot be replayed usefully after it expires.
const MAX_ASSERTION_AGE_SECONDS = 300;

function assertionMessage(country, timestampSeconds) {
    return `v1.${country}.${timestampSeconds}`;
}

// Sign an assertion. Used by tests; the frontend proxy implements the
// same format with node:crypto (it cannot import backend code). The
// format string above is the contract -- change it in both places.
function signGeoAssertion(country, secret, timestampSeconds) {
    const normalized = normalizeCountry(country);
    if (normalized === null || !isStrongSecret(secret)
        || !Number.isSafeInteger(timestampSeconds)) {
        return null;
    }
    const signature = crypto.createHmac("sha256", secret)
        .update(assertionMessage(normalized, timestampSeconds))
        .digest("hex");
    return {
        [GEO_COUNTRY_HEADER]: normalized,
        [GEO_TIMESTAMP_HEADER]: String(timestampSeconds),
        [GEO_SIGNATURE_HEADER]: signature,
    };
}

// Verify request headers and return the asserted country, or null
// (unknown -> blocked) for every failure mode. Never throws and never
// distinguishes failure reasons to the caller: the route maps null to
// the same neutral response as any other ineligible attempt.
function verifyGeoAssertion(headers, secret = process.env.REGISTRATION_GEO_ASSERTION_SECRET,
    nowSeconds = Math.floor(Date.now() / 1000)) {
    if (headers === null || typeof headers !== "object") return null;
    if (!isStrongSecret(secret)) return null;
    const country = normalizeCountry(headers[GEO_COUNTRY_HEADER]);
    if (country === null) return null;
    const timestampRaw = headers[GEO_TIMESTAMP_HEADER];
    if (typeof timestampRaw !== "string" || !/^\d{1,12}$/.test(timestampRaw)) return null;
    const timestamp = Number(timestampRaw);
    if (!Number.isSafeInteger(timestamp)
        || Math.abs(nowSeconds - timestamp) > MAX_ASSERTION_AGE_SECONDS) {
        return null;
    }
    const signatureRaw = headers[GEO_SIGNATURE_HEADER];
    if (typeof signatureRaw !== "string" || !/^[a-f0-9]{64}$/.test(signatureRaw)) return null;
    const expected = crypto.createHmac("sha256", secret)
        .update(assertionMessage(country, timestamp))
        .digest();
    const presented = Buffer.from(signatureRaw, "hex");
    if (presented.length !== expected.length
        || !crypto.timingSafeEqual(presented, expected)) {
        return null;
    }
    return country;
}

module.exports = {
    GEO_COUNTRY_HEADER,
    GEO_TIMESTAMP_HEADER,
    GEO_SIGNATURE_HEADER,
    MAX_ASSERTION_AGE_SECONDS,
    signGeoAssertion,
    verifyGeoAssertion,
};
