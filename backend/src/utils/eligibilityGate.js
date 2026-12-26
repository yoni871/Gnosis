// Step 7 PR B: phased-registration eligibility gate for
// POST /api/auth/register. See docs/RegistrationGate.md.
const { createRateLimitMiddleware } = require("./rateLimit");
const { evaluateEligibility } = require("./registrationEligibility");
const { LAUNCH_PHASE_ENV_VAR } = require("./registrationLaunchPhase");
const { verifyGeoAssertion } = require("./geoAssertion");

// Step 7 PR B: phased-registration eligibility. Enforcement order on
// POST /register is gate -> eligibility (launch phase + signed geo
// assertion + country/age matrix) -> validation -> register rate
// limit -> hashing/DB. The launch phase is server configuration only
// (REGISTRATION_LAUNCH_PHASE, default Phase 1 US-only; an invalid
// value blocks every group -- see registrationLaunchPhase.js), read
// per request like the registration gate flag. No request field can
// select or widen it. The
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
// Blocked attempts are counted through the standard limiter
// middleware (generic 429 when the budget is spent, generic 500 on
// counting-store failure -- fail closed, never an uncounted bypass).
// It is invoked only on the blocked path, so eligible attempts never
// reserve here and eligible-but-invalid input still fails validation
// with zero database work.
const eligibilityAttemptRateLimit = createRateLimitMiddleware([
    { policy: "register_eligibility_ip", fields: (req, ip) => [ip] },
], "register");
async function registrationEligibilityRateLimit(req, res, next) {
    const body = req.body !== null && typeof req.body === "object" && !Array.isArray(req.body)
        ? req.body : {};
    const decision = evaluateEligibility({
        geoCountry: verifyGeoAssertion(req.headers),
        declaredCountry: body.declaredCountry,
        ageBand: body.ageRange,
        launchPhase: process.env[LAUNCH_PHASE_ENV_VAR],
    });
    if (!decision.eligible) {
        return eligibilityAttemptRateLimit(req, res, async () => {
            await req.rateLimit.finalize("count");
            return res.status(403).json(registrationIneligibleBody);
        });
    }
    // Minimal pseudonymous evidence fields for the acceptance record
    // (see the eligibility-evidence migration): policy version,
    // country groups, age band, outcome. No country code, DOB, raw
    // IP, or precise location is recorded, and nothing is stored on
    // the user row.
    req.eligibility = {
        policyVersion: decision.policyVersion,
        launchPhase: decision.launchPhase,
        geoCountryGroup: decision.countryGroups[0],
        declaredCountryGroup: decision.countryGroups[1],
        effectiveCountryGroup: decision.effectiveCountryGroup,
        ageBand: body.ageRange,
        outcome: "eligible",
    };
    return next();
}


module.exports = { registrationEligibilityRateLimit, registrationIneligibleBody };
