// Post-response email dispatch for enumeration-sensitive routes
// (Phase 2 item 8): register, resend-verification, forgot-password.
//
// Those routes return byte-identical generic bodies whether or not
// the account exists, but only the account-exists path sends email.
// Awaiting the provider call before responding leaked account
// existence through response timing (a Resend round-trip vs none).
// Dispatching the send after the response removes that signal: the
// handler schedules the send and returns the generic body
// immediately, on every path.
//
// Reliability on Vercel: a serverless function may be frozen once
// the response is sent, so a bare fire-and-forget promise is not
// guaranteed to run to completion. The supported mechanism is
// waitUntil() from @vercel/functions (approved and installed
// 2026-12-16), which keeps the invocation alive until the promise
// settles. Outside a Vercel invocation waitUntil is a no-op and the
// promise simply runs on the long-lived process; if the package
// ever fails to resolve, dispatch falls back to fire-and-forget.
// The token row is already committed before dispatch, and a lost
// send is recoverable through the resend flow.
//
// Failure discipline mirrors the previous awaited sends: the send
// task logs its own failure (route + kind only) and never throws
// into the handler; the response is identical either way.

let cachedWaitUntil;
let waitUntilResolved = false;

function resolveWaitUntil() {
    if (!waitUntilResolved) {
        waitUntilResolved = true;
        try {
            cachedWaitUntil = require("@vercel/functions").waitUntil;
        } catch {
            // Installed dependency; a resolution failure must still
            // never break dispatch — fall back to fire-and-forget.
            cachedWaitUntil = undefined;
        }
    }
    return typeof cachedWaitUntil === "function" ? cachedWaitUntil : undefined;
}

// Schedule `task` (a function returning a promise) to run after the
// response. Never throws and never blocks the caller. `deps.waitUntil`
// is injectable so unit tests can pin the scheduling behaviour;
// pass null to force the fire-and-forget fallback. Without deps the
// real @vercel/functions waitUntil is resolved.
function dispatchEmailAfterResponse(task, deps = {}) {
    let promise;
    try {
        promise = Promise.resolve(task());
    } catch {
        // The task's own error handling logs send failures; a
        // synchronous throw here must still never reach the handler.
        return;
    }
    // The task logs its own failures; this catch only guarantees no
    // unhandled rejection can escape into the process.
    promise.catch(() => {});
    const waitUntil = "waitUntil" in deps ? deps.waitUntil : resolveWaitUntil();
    if (typeof waitUntil === "function") {
        try {
            waitUntil(promise);
        } catch {
            // Scheduling failure leaves the fire-and-forget promise
            // running; the response is unaffected either way.
        }
    }
}

module.exports = { dispatchEmailAfterResponse };
