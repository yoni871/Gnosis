// Same-origin proxy for /api/notes/* (D1 fix, full scope) — single-note GET, PATCH, and DELETE.
//
// The browser calls the frontend's own /api/notes/* (same origin) and this
// function forwards the request to the Express API. Only the route the
// browser uses to reach the API changes — no endpoint, response, or auth
// behaviour changes. The forwarding itself lives in ../auth/_proxy.js,
// shared with the auth proxy (PR #39); see docs/Sessions.md.
import { handleProxy, subPathFor } from "../auth/_proxy.js";

export default async function handler(req, res) {
    await handleProxy(req, res, "notes", subPathFor("notes", req.url || ""), "Service unavailable.");
}
