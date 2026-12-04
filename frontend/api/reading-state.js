// Same-origin proxy for GET/PUT /api/reading-state (D1 fix, full scope).
//
// The forwarding itself lives in ./auth/_proxy.js, shared with the auth
// proxy (PR #39); see docs/Sessions.md.
import { handleProxy } from "./auth/_proxy.js";

export default async function handler(req, res) {
    await handleProxy(req, res, "reading-state", "", "Service unavailable.");
}
