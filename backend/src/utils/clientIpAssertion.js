// Signed client-IP assertion (Package B, Phase 8 pre-registration gate).
//
// Deployment topology: browser -> frontend Vercel project (same-origin
// /api/auth proxy in frontend/api/auth/_proxy.js) -> backend Vercel
// project. The backend edge overwrites x-forwarded-for / x-real-ip /
// x-vercel-forwarded-for with the connecting address, which for proxied
// requests is the frontend function's egress -- so req.ip on proxied
// auth traffic is not the browser, and per-IP rate-limit buckets are
// shared across all proxied users (or diluted by egress rotation).
//
// The fix mirrors the signed geo assertion (utils/geoAssertion.js):
// the frontend proxy -- the one component that sees the platform-
// asserted browser address on the browser's own connection -- signs
// that address with a shared secret (CLIENT_IP_ASSERTION_SECRET, set
// on both Vercel projects) and forwards three headers:
//
//   x-gnosis-client-ip:        canonical client IP (see canonicalizeIp)
//   x-gnosis-client-timestamp: unix seconds when the assertion was made
//   x-gnosis-client-signature: hex HMAC-SHA256(secret, "v1.<ip>.<ts>")
//
// The proxy strips any client-supplied copies of these headers (and
// the raw platform IP headers) before signing, so a browser cannot
// inject its own assertion, and a direct-to-backend caller cannot
// forge one without the secret. Verification fails closed: any
// failure (secret unset/weak, header missing/repeated/malformed,
// timestamp outside the freshness window, signature mismatch) returns
// null and the rate limiter falls back to req.ip -- never to the
// asserted value, and no unsigned header is ever trusted. Unlike the
// geo assertion, a missing secret does not block requests: it only
// degrades per-IP identity to the pre-Package-B req.ip behaviour,
// which is why boot emits a warning instead of failing fast (see
// clientIpAssertionBootWarnings). Public registration must not open
// until the secret is provisioned on both projects and the live
// proxied-path probe passes (Package B deferral, 2026-12-22).
const crypto = require("node:crypto");
const net = require("node:net");
const { isStrongSecret } = require("./secretStrength");

const CLIENT_IP_HEADER = "x-gnosis-client-ip";
const CLIENT_TIMESTAMP_HEADER = "x-gnosis-client-timestamp";
const CLIENT_SIGNATURE_HEADER = "x-gnosis-client-signature";
// Assertions are minted per proxied request by the proxy, so a short
// window is enough for clock skew plus one request hop. A captured
// assertion cannot be replayed usefully after it expires. Matches the
// geo assertion window.
const MAX_ASSERTION_AGE_SECONDS = 300;

// Parse an IP address into { version: 4, octets } or
// { version: 6, groups } (eight 16-bit groups), or null. Strict:
// net.isIP rejects leading-zero IPv4, partial forms, and hex forms;
// zone ids (fe80::1%eth0) are rejected even though net.isIP accepts
// them, because a zone is interface-local and never a client identity.
function parseIp(value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (trimmed.includes("%")) return null;
    const version = net.isIP(trimmed);
    if (version === 4) {
        return { version: 4, octets: trimmed.split(".").map(Number) };
    }
    if (version !== 6) return null;
    let rest = trimmed.toLowerCase();
    // An embedded dotted-quad tail (::ffff:192.0.2.1) counts as the
    // last two groups.
    let tailGroups = [];
    if (rest.includes(".")) {
        const lastColon = rest.lastIndexOf(":");
        const octets = rest.slice(lastColon + 1).split(".").map(Number);
        tailGroups = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
        rest = rest.slice(0, lastColon);
        // "::ffff:192.0.2.1" leaves "::ffff"; "192.0.2.1" alone is v4.
        if (rest.endsWith(":")) rest += ":";
    }
    const halves = rest.split("::");
    if (halves.length > 2) return null;
    const parseHalf = (half) => (half === "" ? [] : half.split(":").map((g) => parseInt(g, 16)));
    let groups;
    if (halves.length === 2) {
        const left = parseHalf(halves[0]);
        const right = parseHalf(halves[1]);
        const missing = 8 - tailGroups.length - left.length - right.length;
        if (missing < 1) return null;
        groups = [...left, ...Array(missing).fill(0), ...right, ...tailGroups];
    } else {
        groups = [...parseHalf(halves[0]), ...tailGroups];
    }
    if (groups.length !== 8 || groups.some((g) => !Number.isInteger(g) || g < 0 || g > 0xffff)) {
        return null;
    }
    return { version: 6, groups };
}

// IPv4-mapped IPv6 (::ffff:a.b.c.d, in dotted or hex form) is the
// same client as the dotted quad; both must key one bucket.
function mappedIpv4(groups) {
    if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
        return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff];
    }
    return null;
}

function formatIpv6(groups) {
    // Longest run of two or more zero groups compresses to "::"
    // (first such run wins ties); a single zero group never does.
    let bestStart = -1;
    let bestLength = 0;
    for (let i = 0; i < 8;) {
        if (groups[i] !== 0) { i += 1; continue; }
        let j = i;
        while (j < 8 && groups[j] === 0) j += 1;
        if (j - i > bestLength) { bestStart = i; bestLength = j - i; }
        i = j;
    }
    const hex = groups.map((g) => g.toString(16));
    if (bestLength < 2) return hex.join(":");
    const left = hex.slice(0, bestStart).join(":");
    const right = hex.slice(bestStart + bestLength).join(":");
    return `${left}::${right}`;
}

// Canonical string form of an IP address, or null when malformed:
// dotted decimal for IPv4 (including IPv4-mapped IPv6), compressed
// lowercase for IPv6. This is the form signed in the assertion and
// the form the frontend proxy must produce -- the format is the
// contract; change it in both places (frontend/api/auth/_proxy.js).
function canonicalizeIp(value) {
    const parsed = parseIp(value);
    if (parsed === null) return null;
    if (parsed.version === 4) return parsed.octets.join(".");
    const mapped = mappedIpv4(parsed.groups);
    if (mapped !== null) return mapped.join(".");
    return formatIpv6(parsed.groups);
}

// Rate-limit bucket identity for an IP address, or null when
// malformed. IPv4 keys on the full address. IPv6 keys on the /64
// prefix: privacy-extension rotation inside one /64 must not dilute
// per-IP buckets, and a /64 is the smallest allocation a client
// network normally controls. The "/64" suffix keeps the key space
// disjoint from any full-address form.
function rateLimitIpKey(value) {
    const parsed = parseIp(value);
    if (parsed === null) return null;
    if (parsed.version === 4) return parsed.octets.join(".");
    const mapped = mappedIpv4(parsed.groups);
    if (mapped !== null) return mapped.join(".");
    return `${parsed.groups.slice(0, 4).map((g) => g.toString(16)).join(":")}::/64`;
}

function assertionMessage(canonicalIp, timestampSeconds) {
    return `v1.${canonicalIp}.${timestampSeconds}`;
}

// Sign an assertion. Used by tests; the frontend proxy implements the
// same format with node:crypto (it cannot import backend code).
function signClientIpAssertion(ip, secret, timestampSeconds) {
    const canonicalIp = canonicalizeIp(ip);
    if (canonicalIp === null || !isStrongSecret(secret)
        || !Number.isSafeInteger(timestampSeconds)) {
        return null;
    }
    const signature = crypto.createHmac("sha256", secret)
        .update(assertionMessage(canonicalIp, timestampSeconds))
        .digest("hex");
    return {
        [CLIENT_IP_HEADER]: canonicalIp,
        [CLIENT_TIMESTAMP_HEADER]: String(timestampSeconds),
        [CLIENT_SIGNATURE_HEADER]: signature,
    };
}

// Verify request headers and return the asserted canonical IP, or
// null for every failure mode (the caller then falls back to req.ip).
// Never throws and never distinguishes failure reasons. The presented
// IP is canonicalized before verification, so equivalent spellings of
// the signed address verify and key identically, while any other
// address breaks the signature.
function verifyClientIpAssertion(headers, secret = process.env.CLIENT_IP_ASSERTION_SECRET,
    nowSeconds = Math.floor(Date.now() / 1000)) {
    if (headers === null || typeof headers !== "object") return null;
    if (!isStrongSecret(secret)) return null;
    const canonicalIp = canonicalizeIp(headers[CLIENT_IP_HEADER]);
    if (canonicalIp === null) return null;
    const timestampRaw = headers[CLIENT_TIMESTAMP_HEADER];
    if (typeof timestampRaw !== "string" || !/^\d{1,12}$/.test(timestampRaw)) return null;
    const timestamp = Number(timestampRaw);
    if (!Number.isSafeInteger(timestamp)
        || Math.abs(nowSeconds - timestamp) > MAX_ASSERTION_AGE_SECONDS) {
        return null;
    }
    const signatureRaw = headers[CLIENT_SIGNATURE_HEADER];
    if (typeof signatureRaw !== "string" || !/^[a-f0-9]{64}$/.test(signatureRaw)) return null;
    const expected = crypto.createHmac("sha256", secret)
        .update(assertionMessage(canonicalIp, timestamp))
        .digest();
    const presented = Buffer.from(signatureRaw, "hex");
    if (presented.length !== expected.length
        || !crypto.timingSafeEqual(presented, expected)) {
        return null;
    }
    return canonicalIp;
}

// Boot-time configuration warnings (never fail-fast: a missing secret
// degrades per-IP identity to req.ip, it must not take auth down).
// Pure function of the environment so it is unit-testable; app.js
// logs each warning once at import. Test processes intentionally run
// without the secret, so they stay silent.
function clientIpAssertionBootWarnings(env = process.env, trustProxy = undefined) {
    if (env.GNOSIS_TEST_ISOLATION === "1") return [];
    const warnings = [];
    if (!isStrongSecret(env.CLIENT_IP_ASSERTION_SECRET)) {
        warnings.push(
            "CLIENT_IP_ASSERTION_SECRET is unset or weak: signed client-IP "
            + "assertions cannot verify, so per-IP rate limits on proxied "
            + "auth traffic key on the frontend egress (req.ip), not the "
            + "browser. Provision the same strong secret on both Vercel "
            + "projects before opening public registration.");
    } else if (env.CLIENT_IP_ASSERTION_SECRET === env.JWT_SECRET
        || env.CLIENT_IP_ASSERTION_SECRET === env.RATE_LIMIT_KEY_SECRET
        || env.CLIENT_IP_ASSERTION_SECRET === env.REGISTRATION_GEO_ASSERTION_SECRET) {
        warnings.push(
            "CLIENT_IP_ASSERTION_SECRET reuses another server secret; "
            + "provision a distinct value on both Vercel projects.");
    }
    if (env.VERCEL && trustProxy === false) {
        warnings.push(
            "VERCEL is set but TRUST_PROXY is disabled: req.ip is the "
            + "platform edge address, so direct per-IP rate limits do not "
            + "bind per client. Set TRUST_PROXY=1 on the backend project.");
    }
    return warnings;
}

module.exports = {
    CLIENT_IP_HEADER,
    CLIENT_TIMESTAMP_HEADER,
    CLIENT_SIGNATURE_HEADER,
    MAX_ASSERTION_AGE_SECONDS,
    canonicalizeIp,
    rateLimitIpKey,
    signClientIpAssertion,
    verifyClientIpAssertion,
    clientIpAssertionBootWarnings,
};
