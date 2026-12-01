// TEMPORARY diagnostic for the Preview startup outage (Item #3, PR #375).
// Remove after the outage is resolved: delete this file and its two call
// sites (backend/src/app.js, backend/src/server.js). The diagnoseSecret /
// decodeSecret exports in secretStrength.js may be reverted at the same
// time if nothing else uses them.
//
// Purpose: the startup validator fails closed with one generic message,
// so the Vercel logs cannot say WHICH check rejected the effective Preview
// environment. When startup validation fails on a Preview deployment, this
// logs the per-check result for each secret field before the generic error
// is thrown, so the operator can tell a missing value from a bad encoding,
// a short value, a low-variation value, or two identical values.
//
// What is logged: field names, check names, and the words "pass"/"fail"
// ONLY. Never a secret value, length, hash, byte content, or connection
// string: every interpolated token below is a literal field/check name or
// a pass/fail word. The distinctness line compares decoded bytes in memory
// and logs only whether they differ.
//
// Scope: Preview only. Vercel sets VERCEL_ENV=preview on Preview
// deployments; locally and in Production this function is inert. It never
// changes the fail-closed behavior: callers still throw / exit after it
// runs.
const { diagnoseSecret, decodeSecret } = require('./secretStrength');

const FIELDS = ['JWT_SECRET', 'RATE_LIMIT_KEY_SECRET'];

function logSecretValidationResults() {
    if (process.env.VERCEL_ENV !== 'preview') return;
    console.error('secret-diagnostic startup validation failed; per-check results follow (field names and pass/fail only):');
    for (const field of FIELDS) {
        const results = diagnoseSecret(process.env[field]);
        for (const [check, passed] of Object.entries(results)) {
            console.error(`secret-diagnostic ${field} ${check}: ${passed ? 'pass' : 'fail'}`);
        }
    }
    const jwt = decodeSecret(process.env.JWT_SECRET);
    const rate = decodeSecret(process.env.RATE_LIMIT_KEY_SECRET);
    const distinct = !!jwt && !!rate && !jwt.equals(rate);
    console.error(`secret-diagnostic secrets-distinct: ${distinct ? 'pass' : 'fail'}`);
}

module.exports = { logSecretValidationResults };
