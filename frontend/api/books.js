// Same-origin proxy for GET /api/books (D1 fix).
//
// The bare path has no sub-path after /books/, and Vercel's [...path].js
// catch-all does not match a bare path, hence this explicit file alongside
// books/[...path].js (where one exists). The forwarding itself lives in
// ./auth/_proxy.js, shared with the auth proxy (PR #39); see docs/Sessions.md.
import { handleProxy } from "./auth/_proxy.js";

export default async function handler(req, res) {
    await handleProxy(req, res, "books", "", "Service unavailable.");
}
