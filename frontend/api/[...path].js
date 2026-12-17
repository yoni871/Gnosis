// Same-origin proxy for every non-auth /api endpoint (D1 consolidation).
//
// Replaces the 14 per-prefix route files added by PR #406 with a single
// catch-all, so the frontend Preview deployment fits Vercel's Hobby-plan
// limit of 12 Serverless Functions (11 auth + this 1 = 12, exactly at the limit). The browser
// calls the frontend's own /api/* (same origin) and this function forwards
// the request to the Express API. Only the route the browser uses to reach
// the API changes — no endpoint, response, or auth behaviour changes. The
// forwarding itself lives in ./auth/_proxy.js, shared with the auth proxy
// (PR #39); see docs/Sessions.md.
//
// Routing: the prefix is the first path segment after /api/, the sub-path
// is the rest (empty for bare paths such as /api/books). Only the prefixes
// the frontend actually calls are forwarded (see PROXIED_PREFIXES); any
// other prefix gets the backend's controlled JSON 404, exactly as the
// backend returns for unmatched /api paths — never a plain-text page.
//
// Auth precedence: Vercel routes /api/auth/* to the more specific
// frontend/api/auth/[...path].js, not to this catch-all (more specific
// routes match before broader ones — see Vercel's own routing code, and
// the repo's MFA precedent, where the api/auth/mfa/ directory shadows the
// parent catch-all for /api/auth/mfa/*). As defense in depth, if this
// catch-all ever sees an /api/auth/* request, it delegates to the auth
// handler (handleAuthProxy) so the behaviour is byte-identical to the
// auth function.
import { authSubPath, handleAuthProxy, handleProxy, subPathFor } from "./auth/_proxy.js";

// The /api prefixes the frontend calls, and the only ones this catch-all
// forwards. (Derived from the 14 route files this file replaces; see the
// D1 spec at ~/workspace/dev2-proxy-spec/spec.md §5b.)
const PROXIED_PREFIXES = new Set([
    "bible",
    "books",
    "translations",
    "commentaries",
    "search",
    "notes",
    "bookmarks",
    "highlights",
    "original-language",
    "reading-state",
]);

// The backend's controlled 404 body for unmatched /api paths
// (backend/src/utils/authErrors.js: CLIENT_AUTH_RESPONSES.notFound).
const NOT_FOUND_BODY = { error: "Not found.", code: "NOT_FOUND" };

// Local JSON responder. Mirrors sendJson in ./auth/_proxy.js (kept local
// so _proxy.js stays untouched by this change).
function sendJson(res, status, body) {
    const payload = Buffer.from(JSON.stringify(body));
    res.writeHead(status, {
        "Content-Type": "application/json",
        "Content-Length": payload.length,
    });
    res.end(payload);
}

export default async function handler(req, res) {
    const requestUrl = req.url || "";
    // Raw path segments, without normalization: new URL() would silently
    // resolve ".." segments, which could move a traversal attempt into a
    // different prefix. Splitting the raw path keeps the traversal visible
    // so subPathFor rejects it (it returns null, and handleProxy 502s) —
    // exactly as the per-prefix catch-all files did.
    const rawSegments = requestUrl.split("?")[0].split("/").filter(Boolean);
    if (rawSegments[0] !== "api") {
        sendJson(res, 404, NOT_FOUND_BODY);
        return;
    }
    const prefix = rawSegments[1];
    if (!prefix) {
        // Bare /api — no endpoint.
        sendJson(res, 404, NOT_FOUND_BODY);
        return;
    }
    if (prefix === "auth") {
        // Defensive guard: auth paths belong to the dedicated auth proxy.
        // Vercel routes /api/auth/* to frontend/api/auth/[...path].js, but
        // if this catch-all ever sees one, delegate so the behaviour is
        // byte-identical to the auth function (same handler, same 502
        // message on failure).
        await handleAuthProxy(req, res, authSubPath(requestUrl));
        return;
    }
    if (!PROXIED_PREFIXES.has(prefix)) {
        sendJson(res, 404, NOT_FOUND_BODY);
        return;
    }
    // Bare paths (e.g. /api/books) have no segments after the prefix, so
    // the sub-path is "". Nested paths take the sub-path from subPathFor,
    // which returns null on a traversal attempt — and handleProxy 502s on
    // a null sub-path, exactly as the per-prefix catch-all files did.
    const rest = rawSegments.slice(2);
    const subPath = rest.length === 0 ? "" : subPathFor(prefix, requestUrl);
    await handleProxy(req, res, prefix, subPath, "Service unavailable.");
}
