// Step 7 PR B: phased-registration eligibility gate for
// POST /api/auth/register. See docs/RegistrationGate.md.
const pool = require("../db/db");
const { internalErrorBody, logAuthFailure } = require("./authErrors");
const { attemptReservation, computeKeyHash, getRateLimitSecret, RATE_LIMITED_BODY } = require("./rateLimit");
const { evaluateEligibility } = require("./registrationEligibility");
const { verifyGeoAssertion } = require("./geoAssertion");

// Step 7 PR B: phased-registration eligibility. Enforcement order on
// POST /register is gate -> eligibility (signed geo assertion + country/
// age matrix) -> validation -> register rate limit -> hashing/DB. The
// eligibility decision itself is pure and touches no database, so an
// eligible-but-invalid request still fails validation with zero
// database calls, exactly as before. A BLOCKED attempt is counted
// per IP-HMAC (register_eligibility_ip) before the neutral 403 is
// returned, so eligibility probing is bounded; once that budget is
// spent the same attempt gets the generic 429 instead. Every blocked
// outcome -- unknown/forged geo, blocked country, declared mismatch,
// under-age band, malformed signals -- returns the one neutral body
// below, creates zero user/acceptance/evidence rows, and reveals
// neither the detected country nor the applicable threshold. The raw
// platform geo header is never read here (see geoAssertion.js): only
// the frontend proxy's signed assertion counts, and a missing or weak
// REGISTRATION_GEO_ASSERTION_SECRET fails closed.
const registrationIneligibleBody = {
    error: "Account registration is not available.",
    code: "REGISTRATION_NOT_AVAILABLE",
};
async function registrationEligibilityRateLimit(req, res, next) {
    const body = req.body !== null && typeof req.body === "object" && !Array.isArray(req.body)
        ? req.body : {};
    const decision = evaluateEligibility({
        geoCountry: verifyGeoAssertion(req.headers),
        declaredCountry: body.declaredCountry,
        ageBand: body.ageRange,
    });
    if (!decision.eligible) {
        try {
            if (!req.ip) throw new Error("Client address is unavailable.");
            const keyHash = computeKeyHash(
                "register_eligibility_ip", [req.ip], getRateLimitSecret());
            const outcome = await attemptReservation(pool, "register_eligibility_ip", keyHash);
            if (!outcome.allowed) {
                return res.status(429)
                    .set("Retry-After", String(outcome.retryAfter))
                    .json(RATE_LIMITED_BODY);
            }
        } catch (error) {
            // Fail closed like every other limiter: a counting-store
            // failure is a generic 500, never an uncounted bypass.
            logAuthFailure("POST /api/auth/register", "rate-limit", error);
            return res.status(500).json(internalErrorBody("register"));
        }
        return res.status(403).json(registrationIneligibleBody);
    }
    // Minimal pseudonymous evidence fields for the acceptance record
    // (see the eligibility-evidence migration): policy version,
    // country groups, age band, outcome. No country code, DOB, raw
    // IP, or precise location is recorded, and nothing is stored on
    // the user row.
    req.eligibility = {
        policyVersion: decision.policyVersion,
        geoCountryGroup: decision.countryGroups[0],
        declaredCountryGroup: decision.countryGroups[1],
        effectiveCountryGroup: decision.effectiveCountryGroup,
        ageBand: body.ageRange,
        outcome: "eligible",
    };
    return next();
}


module.exports = { registrationEligibilityRateLimit, registrationIneligibleBody };
