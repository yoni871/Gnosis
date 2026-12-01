// Accept only canonical encodings of at least 32 bytes. This rejects plain
// passphrases and obvious low-variation placeholders, but no validator can
// prove how a value was generated. Hosted entropy requires operator evidence.
const MIN_SECRET_BYTES = 32;
const HEX_RE = /^(?:[0-9a-fA-F]{2}){32,}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const PLACEHOLDER_RE = /placeholder|change.?me|synthetic|example|password|secret|test/i;

// Decode a canonical hex or base64url encoding, requiring an exact
// round-trip. This answers only "is it a canonical encoding": the
// placeholder and minimum-length gates are applied separately by
// secretBytes / diagnoseSecret, so a failure can be attributed to the
// check that actually failed.
function decodeSecret(value) {
    if (typeof value !== 'string') return null;
    if (HEX_RE.test(value)) return Buffer.from(value, 'hex');
    if (!BASE64URL_RE.test(value)) return null;
    const decoded = Buffer.from(value, 'base64url');
    if (decoded.toString('base64url') !== value) return null;
    return decoded;
}

function secretBytes(value) {
    if (typeof value !== 'string' || PLACEHOLDER_RE.test(value)) return null;
    const decoded = decodeSecret(value);
    if (!decoded) return null;
    // HEX_RE already guarantees at least 32 bytes; base64url needs the check.
    if (!HEX_RE.test(value) && decoded.length < MIN_SECRET_BYTES) return null;
    return decoded;
}

function hasShortPeriod(bytes) {
    for (let period = 1; period <= 16; period++) {
        if (bytes.every((byte, index) => byte === bytes[index % period])) return true;
    }
    return false;
}

function isStrongSecret(value) {
    const bytes = secretBytes(value);
    if (!bytes || bytes.length < MIN_SECRET_BYTES) return false;
    // Reject repetitions, encoded human-readable placeholders, and short
    // repeating blocks. These are conservative hygiene checks, not an
    // entropy estimate or a substitute for CSPRNG generation evidence.
    if (new Set(bytes).size < 16) return false;
    if (bytes.every(byte => byte >= 32 && byte <= 126)) return false;
    if (hasShortPeriod(bytes)) return false;
    return true;
}

function hasDistinctStrongSecrets(jwtSecret, rateLimitSecret) {
    if (!isStrongSecret(jwtSecret) || !isStrongSecret(rateLimitSecret)) return false;
    return !secretBytes(jwtSecret).equals(secretBytes(rateLimitSecret));
}

// Per-check breakdown of isStrongSecret, for the temporary Preview startup
// diagnostic (see secretDiagnostics.js). Every result is a boolean keyed by
// check name; no value, length, hash, or byte content is ever returned.
function diagnoseSecret(value) {
    const present = typeof value === 'string' && value.length > 0;
    const notPlaceholder = typeof value === 'string' && !PLACEHOLDER_RE.test(value);
    const decoded = decodeSecret(value);
    const canonicalEncoding = decoded !== null;
    const minBytes = !!decoded && decoded.length >= MIN_SECRET_BYTES;
    const distinctBytes = !!decoded && new Set(decoded).size >= 16;
    const notAllPrintable = !!decoded && !decoded.every(byte => byte >= 32 && byte <= 126);
    const noShortPeriod = !!decoded && !hasShortPeriod(decoded);
    return { present, notPlaceholder, canonicalEncoding, minBytes, distinctBytes, notAllPrintable, noShortPeriod };
}

module.exports = { isStrongSecret, hasDistinctStrongSecrets, decodeSecret, diagnoseSecret, MIN_SECRET_BYTES };
