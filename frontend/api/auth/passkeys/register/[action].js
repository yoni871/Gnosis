// Explicit same-origin proxy for POST /api/auth/passkeys/register/options
// and POST /api/auth/passkeys/register/verify.
//
// Vercel does not route multi-segment paths under /api/auth/ to the
// catch-all [...path].js, so these endpoints returned Vercel's plain-text
// 404 and the browser's response.json() threw — the same failure PR #175
// fixed for /api/auth/mfa/*. One dynamic-segment file covers both ceremony
// steps so the frontend deployment stays within Vercel's Hobby-plan limit
// of 12 Serverless Functions. This reuses the shared auth proxy in
// _proxy.js: same backend origin, cookie/header forwarding, timeout, and
// no-redirect protections as the login/refresh proxy. No passkey or auth
// behaviour changes.
//
// Only the two real ceremony actions are forwarded; any other action gets
// the backend's controlled JSON 404, never a plain-text page.
import { handleAuthProxy } from "../../_proxy.js";

const ACTIONS = new Set(["options", "verify"]);

// The backend's controlled 404 body for unmatched /api paths
// (backend/src/utils/authErrors.js: CLIENT_AUTH_RESPONSES.notFound).
const NOT_FOUND_BODY = { error: "Not found.", code: "NOT_FOUND" };

function sendJson(res, status, body) {
    const payload = Buffer.from(JSON.stringify(body));
    res.writeHead(status, {
        "Content-Type": "application/json",
        "Content-Length": payload.length,
        "Cache-Control": "private, no-store",
    });
    res.end(payload);
}

export default async function handler(req, res) {
    let action = "";
    try {
        const parts = new URL(req.url || "", "http://localhost").pathname.split("/").filter(Boolean);
        // Exactly api/auth/passkeys/register/<action>.
        if (parts.length === 5 && parts[0] === "api" && parts[1] === "auth"
            && parts[2] === "passkeys" && parts[3] === "register") {
            action = parts[4];
        }
    } catch {
        action = "";
    }
    if (!ACTIONS.has(action)) {
        sendJson(res, 404, NOT_FOUND_BODY);
        return;
    }
    await handleAuthProxy(req, res, `passkeys/register/${action}`);
}
