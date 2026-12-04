// Same-origin proxy for GET/POST /api/highlights (D1 fix, full scope).
//
// The bare path has no sub-path after /highlights/, and Vercel's [...path].js
// catch-all does not match a bare path, hence this explicit file alongside
// highlights/[...path].js (where one exists). The forwarding itself lives in
// ./auth/_proxy.js, shared with the auth proxy (PR #39); see docs/Sessions.md.
import { handleProxy } from "./auth/_proxy.js";

export default async function handler(req, res) {
    await handleProxy(req, res, "highlights", "", "Service unavailable.");
}
