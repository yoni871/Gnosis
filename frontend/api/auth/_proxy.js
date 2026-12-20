// Shared same-origin auth proxy logic (extracted from [...path].js, PR #39).
//
// The browser calls the frontend's own /api/auth/* (same origin) and this
// forwards the request to the Express API. The refresh cookie is
// SameSite=Strict, HttpOnly and Secure, so the browser only sends it on a
// same-site request; proxying makes the cookie same-origin without weakening
// any of those protections. No endpoint, cookie attribute, or auth behaviour
// changes — only the route the browser uses to reach the API.
//
// Generalized by the D1 proxy fix to also forward the non-auth endpoints
// (Bible, books, translations, and the other frontend services): the
// forwarding core is now prefix-parameterized (handleProxy / subPathFor),
// and handleAuthProxy is a thin wrapper preserving the exact auth
// behaviour, including its 502 message.
//
// The destination is a fixed, configured backend origin (never derived from
// the request), so this is not an open proxy: a caller cannot make the
// function fetch an arbitrary host.
//
// The incoming X-Forwarded-For is forwarded unchanged so the backend's
// IP-based rate limiting still sees the real client address.
//
// This module is a helper, not a route: Vercel ignores files starting with
// "_" in api/, so it is never invoked directly. The catch-all [...path].js
// derives the sub-path from the request URL; the explicit MFA route files
// under mfa/ pass their fixed sub-path (Vercel does not route two-segment
// paths such as /api/auth/mfa/enroll to the catch-all, so those endpoints
// need explicit route files — see the MFA fix PR).
//
// Step 7 PR B (signed geo assertion): this proxy is the one component
// that sees the platform geo header (x-vercel-ip-country) on the
// browser's own connection. For POST /api/auth/register it signs that
// country with REGISTRATION_GEO_ASSERTION_SECRET (shared with the
// backend project; format contract in backend/src/utils/geoAssertion.js)
// and forwards x-gnosis-geo-country/-timestamp/-signature. Client-
// supplied copies of those headers are always stripped, on every
// prefix, so a browser can never inject its own assertion. When the
// secret or the platform country is missing/malformed, no assertion is
// sent and the backend fails closed (registration blocked). The raw
// platform header is not forwarded: the backend never reads it, and
// forwarding it would only invite a future reader to trust it.

import { createHmac } from "node:crypto";

const GEO_ASSERTION_HEADERS = new Set([
    "x-gnosis-geo-country",
    "x-gnosis-geo-timestamp",
    "x-gnosis-geo-signature",
]);

// Mirror of the backend normalization: exactly two ASCII letters,
// UK (exceptionally reserved) normalized to GB, anything else unknown.
function normalizeGeoCountry(value) {
    if (typeof value !== "string") return null;
    const code = value.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) return null;
    return code === "UK" ? "GB" : code;
}

function signGeoAssertionHeaders(reqHeaders) {
    const secret = process.env.REGISTRATION_GEO_ASSERTION_SECRET;
    // The backend rejects weak secrets fail-closed; this length floor
    // only avoids minting assertions that can never verify. Canonical
    // hex/base64url strength validation lives in the backend verifier.
    if (typeof secret !== "string" || secret.length < 43) return null;
    const country = normalizeGeoCountry(reqHeaders?.["x-vercel-ip-country"]);
    if (country === null) return null;
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", secret)
        .update(`v1.${country}.${timestamp}`)
        .digest("hex");
    return {
        "x-gnosis-geo-country": country,
        "x-gnosis-geo-timestamp": String(timestamp),
        "x-gnosis-geo-signature": signature,
    };
}

// Phase 4 resource bound: the proxy previously buffered the complete
// inbound body with no limit before forwarding, so an oversized body
// consumed function memory before the backend's own limit ever ran.
// 100 KiB matches the backend's express.json({ limit: "100kb" })
// exactly, so every body the backend would accept still passes and
// anything larger gets the same controlled 413 the backend returns
// (backend/src/utils/authErrors.js bodyTooLarge), enforced here while
// buffering — the stream is abandoned as soon as the cap is crossed,
// never after the whole body has been read into memory.
export const MAX_PROXY_BODY_BYTES = 100 * 1024;

const HOP_BY_HOP = new Set([
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
]);

// Prefixes whose responses carry per-user private data and must never be
// cached: auth (sessions) plus the user-private non-auth prefixes
// (notes, bookmarks, highlights, reading-state). Every other prefix
// serves public reference data that is legitimately cacheable.
const PRIVATE_PREFIXES = new Set([
    "auth",
    "notes",
    "bookmarks",
    "highlights",
    "reading-state",
]);

export function backendBaseUrl() {
    // Preferred: an explicit server-side backend origin.
    const explicit = process.env.GNOSIS_API_BASE_URL;
    if (explicit) return safeBackendBaseUrl(explicit);
    // Fallback: the same VITE_API_URL the browser build uses. It carries a
    // trailing /api (frontend services append paths like /auth/login), so
    // strip that segment to recover the backend origin.
    const vite = process.env.VITE_API_URL;
    if (vite) return safeBackendBaseUrl(vite.replace(/\/api\/?$/, ""));
    return null;
}

function safeBackendBaseUrl(raw) {
    try {
        const url = new URL(raw);
        const localHttp = url.protocol === "http:" && process.env.NODE_ENV !== "production"
            && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
        if (url.protocol !== "https:" && !localHttp) return null;
        if (url.username || url.password || url.search || url.hash) return null;
        return url.href.replace(/\/+$/, "");
    } catch {
        return null;
    }
}

// The sub-path after /api/auth/ (path only, no query string), or null when
// the URL is not under /api/auth/ or is a traversal attempt.
export function authSubPath(requestUrl) {
    return subPathFor("auth", requestUrl);
}

// The sub-path after /api/<prefix>/ (path only, no query string), or null
// when the URL is not under the prefix or is a traversal attempt.
export function subPathFor(prefix, requestUrl) {
    let url;
    try {
        url = new URL(requestUrl, "http://localhost");
    } catch {
        return null;
    }
    const fullPrefix = `/api/${prefix}/`;
    if (!url.pathname.startsWith(fullPrefix)) {
        return null;
    }
    const sub = url.pathname.slice(fullPrefix.length);
    if (!sub) {
        return null;
    }
    // Reject path traversal so the proxied path can never escape /api/<prefix>/.
    if (sub.split("/").includes("..")) {
        return null;
    }
    return sub;
}

function sendJson(res, status, body) {
    const payload = Buffer.from(JSON.stringify(body));
    res.writeHead(status, {
        "Content-Type": "application/json",
        "Content-Length": payload.length,
        "Cache-Control": "private, no-store",
    });
    res.end(payload);
}

// Reject an oversized body with the backend's 413 shape. Ordering
// matters on a real socket: destroying the request first tears down
// the connection and the client sees ECONNRESET instead of the 413
// (caught by QA + the browser security spec). So pause inbound flow,
// send the response with Connection: close, and only destroy the
// request stream once the response has finished flushing.
function rejectOversizedBody(req, res) {
    if (typeof req.pause === "function") req.pause();
    const payload = Buffer.from(JSON.stringify({
        error: "Request body too large.",
        code: "BODY_TOO_LARGE",
    }));
    res.writeHead(413, {
        "Content-Type": "application/json",
        "Content-Length": payload.length,
        "Cache-Control": "private, no-store",
        Connection: "close",
    });
    if (typeof res.once === "function" && typeof req.destroy === "function") {
        res.once("finish", () => req.destroy());
    }
    res.end(payload);
}

// Forward one request to the backend auth endpoint at /api/auth/<subPath>.
// The query string (if any) is taken from the incoming request URL. All
// failures here return JSON, never a plain-text page, so the browser's
// response.json() never throws a parse error on a proxy failure.
export async function handleAuthProxy(req, res, subPath) {
    return handleProxy(req, res, "auth", subPath, "Authentication service unavailable.");
}

// Forward one request to the backend endpoint at /api/<prefix>/<subPath>
// (or /api/<prefix> when subPath is empty, for bare endpoints such as
// /api/books). Same forwarding behaviour as the auth proxy: method, body,
// and headers forwarded (minus hop-by-hop, Host, Content-Length); query
// string forwarded; 15s timeout; redirects never followed; Set-Cookie
// passed through via getSetCookie(); all failures return JSON
// { error: unavailableMessage }, never a plain-text page.
export async function handleProxy(req, res, prefix, subPath, unavailableMessage) {
    const base = backendBaseUrl();
    // subPath == null (not under the prefix, or a traversal attempt) is a
    // 502; an empty-string subPath is legitimate (bare endpoints such as
    // /api/books), so the guard must NOT reject it. The auth wrapper never
    // passes an empty subPath (authSubPath returns null for it), so auth
    // behaviour is unchanged.
    if (!base || subPath == null) {
        sendJson(res, 502, { error: unavailableMessage, code: "UPSTREAM_UNAVAILABLE" });
        return;
    }

    let query = "";
    try {
        query = new URL(req.url || "", "http://localhost").search || "";
    } catch {
        // No query string to forward.
    }
    const target = subPath
        ? `${base}/api/${prefix}/${subPath}${query}`
        : `${base}/api/${prefix}${query}`;

    // A declared Content-Length over the cap is rejected before any
    // buffering; the streaming check below still applies when the
    // header is absent, understated, or chunked encoding is used.
    const declaredLength = Number(req.headers?.["content-length"]);
    if (Number.isInteger(declaredLength) && declaredLength > MAX_PROXY_BODY_BYTES) {
        rejectOversizedBody(req, res);
        return;
    }

    const chunks = [];
    let bodyBytes = 0;
    for await (const chunk of req) {
        bodyBytes += chunk.length;
        if (bodyBytes > MAX_PROXY_BODY_BYTES) {
            // Stop reading here so the rest of an oversized body is
            // never buffered; rejectOversizedBody pauses the stream
            // and destroys it only after the 413 has flushed.
            rejectOversizedBody(req, res);
            return;
        }
        chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);

    const headers = {};
    for (const [name, value] of Object.entries(req.headers || {})) {
        const lower = name.toLowerCase();
        if (HOP_BY_HOP.has(lower)) {
            continue;
        }
        // fetch sets Host and Content-Length for the upstream request.
        if (lower === "host" || lower === "content-length") {
            continue;
        }
        // Step 7 PR B: never forward client-supplied geo assertion
        // headers (only this proxy may mint them, below) or the raw
        // platform geo header (the backend must never trust it).
        if (GEO_ASSERTION_HEADERS.has(lower) || lower === "x-vercel-ip-country") {
            continue;
        }
        headers[name] = value;
    }

    // Mint the signed geo assertion for registration attempts only.
    if (prefix === "auth" && subPath === "register" && req.method === "POST") {
        const assertion = signGeoAssertionHeaders(req.headers);
        if (assertion) Object.assign(headers, assertion);
    }

    let upstream;
    try {
        upstream = await fetch(target, {
            method: req.method,
            headers,
            body: body.length ? body : undefined,
            signal: AbortSignal.timeout(15000),
            // Never follow a redirect automatically: a redirect target could
            // be another origin, and the refresh cookie must not be carried
            // there. The backend does not redirect auth endpoints.
            redirect: "manual",
        });
    } catch {
        sendJson(res, 502, { error: unavailableMessage, code: "UPSTREAM_UNAVAILABLE" });
        return;
    }

    // Responses for private prefixes are never cached, including upstream
    // errors and responses from an unexpectedly misconfigured backend:
    // auth (sessions) and the user-private non-auth prefixes (notes,
    // bookmarks, highlights, reading-state) all carry per-user data.
    // The remaining prefixes serve public reference data that is
    // legitimately cacheable, so they keep the upstream caching headers.
    const isPrivate = PRIVATE_PREFIXES.has(prefix);
    const responseHeaders = isPrivate ? { "Cache-Control": "private, no-store" } : {};
    for (const [name, value] of upstream.headers.entries()) {
        const lower = name.toLowerCase();
        if (HOP_BY_HOP.has(lower)) {
            continue;
        }
        // Set-Cookie is forwarded separately below: entries() can merge
        // multiple cookies into one comma-joined value, which corrupts the
        // Expires attribute. getSetCookie() keeps each cookie intact.
        if (lower === "set-cookie") {
            continue;
        }
        if (lower === "cache-control" && isPrivate) {
            continue;
        }
        responseHeaders[name] = value;
    }
    const setCookies = typeof upstream.headers.getSetCookie === "function"
        ? upstream.headers.getSetCookie()
        : [];
    if (setCookies.length) {
        responseHeaders["Set-Cookie"] = setCookies;
    }

    const payload = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, responseHeaders);
    res.end(payload);
}
