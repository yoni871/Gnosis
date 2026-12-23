// New-device email-code step-up challenge material (Phase 9
// suspicious-login step-up).
//
// Shape mirrors the MFA challenge (utils/mfaChallenge.js): a 32-byte
// base64url token returned in the login response, SHA-256 hash only
// in the database, 10-minute TTL, single-use. The second factor here
// is a 6-digit code emailed to the account address — mailbox control,
// the same trust anchor as password reset. Only a hash of the code is
// stored, bound to the challenge token hash so a code hash lifted
// from one challenge cannot be replayed against another, and the
// comparison is constant-time. Nothing here logs a token, a code, or
// a hash.

const crypto = require("node:crypto");

const STEP_UP_TOKEN_BYTES = 32;
const STEP_UP_TTL_MS = 10 * 60 * 1000;
const STEP_UP_MAX_ATTEMPTS = 5;
// 32 random bytes encode to 43 base64url characters (no padding).
const STEP_UP_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const STEP_UP_CODE_PATTERN = /^[0-9]{6}$/;

// SHA-256 of a 32-byte random token, not a password: the input is
// high-entropy, so a fast hash is the correct storage shape. Reuses
// the MFA challenge token hash so there is one implementation (and
// one already-reviewed CodeQL false positive) for the pattern.
const { hashMfaChallengeToken } = require("./mfaChallenge");
const hashStepUpToken = hashMfaChallengeToken;

function generateStepUpToken() {
    const token = crypto.randomBytes(STEP_UP_TOKEN_BYTES).toString("base64url");
    return { token, tokenHash: hashStepUpToken(token) };
}

// Uniform over 000000–999999 (crypto.randomInt is rejection-sampled,
// so no modulo bias toward low codes).
function generateStepUpCode() {
    return String(crypto.randomInt(0, 1000000)).padStart(6, "0");
}

// The stored code hash: SHA-256 over the challenge token hash and the
// code, length-prefixed by construction (the token hash is a fixed
// 32 bytes). Binding to the token hash means the same 6-digit code
// hashes differently on every challenge.
function hashStepUpCode(tokenHash, code) {
    return crypto.createHash("sha256").update(tokenHash).update(code, "utf8").digest();
}

function matchesStepUpCode(tokenHash, code, storedCodeHash) {
    if (!Buffer.isBuffer(storedCodeHash) || storedCodeHash.length !== 32) return false;
    const candidate = hashStepUpCode(tokenHash, code);
    return crypto.timingSafeEqual(candidate, storedCodeHash);
}

// Structural gates: only well-formed input reaches the limiter or the
// database. Malformed input is a validation failure (400, no quota
// consumed); a well-formed but wrong code is a generic 401 that does
// count against the verify limit.
function isValidStepUpTokenFormat(value) {
    return typeof value === "string" && STEP_UP_TOKEN_PATTERN.test(value);
}

function isValidStepUpCodeFormat(value) {
    return typeof value === "string" && STEP_UP_CODE_PATTERN.test(value);
}

// Exact-"true" gate, mirroring PUBLIC_REGISTRATION_ENABLED: anything
// else (unset, "1", "TRUE", a typo) leaves step-up off and login on
// today's detection-only behaviour, so merging is behaviour-neutral
// until the operator enables it per environment.
function stepUpEnabled(env = process.env) {
    return env.NEW_DEVICE_STEP_UP_ENABLED === "true";
}

module.exports = {
    STEP_UP_TOKEN_BYTES,
    STEP_UP_TTL_MS,
    STEP_UP_MAX_ATTEMPTS,
    generateStepUpToken,
    hashStepUpToken,
    generateStepUpCode,
    hashStepUpCode,
    matchesStepUpCode,
    isValidStepUpTokenFormat,
    isValidStepUpCodeFormat,
    stepUpEnabled,
};
