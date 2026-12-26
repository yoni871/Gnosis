// Explicit same-origin proxy for PATCH/DELETE /api/auth/passkeys/:id.
//
// Vercel does not route two-segment paths under /api/auth/ (such as
// /api/auth/passkeys/<id>) to the catch-all [...path].js, so these
// endpoints returned Vercel's plain-text 404 and the browser's
// response.json() threw — the same failure PR #175 fixed for
// /api/auth/mfa/*. This reuses the shared auth proxy in _proxy.js: same
// backend origin, cookie/header forwarding, timeout, and no-redirect
// protections as the login/refresh proxy. No passkey or auth behaviour
// changes.
//
// The sub-path is derived from the request URL and must be exactly
// passkeys/<one segment>; anything else is handed to the proxy as null,
// which returns the JSON 502, never a plain-text page. The two-segment
// ceremony routes (passkeys/register/*, passkeys/login/*) have their own
// route files and never reach this handler.
import { authSubPath, handleAuthProxy } from "../_proxy.js";

export default async function handler(req, res) {
    const subPath = authSubPath(req.url || "");
    const parts = subPath ? subPath.split("/") : [];
    const valid = parts.length === 2 && parts[0] === "passkeys" && parts[1] !== "";
    await handleAuthProxy(req, res, valid ? subPath : null);
}
