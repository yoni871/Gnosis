const test = require("node:test");
const assert = require("node:assert/strict");
const { dispatchEmailAfterResponse } = require("../../src/utils/emailDispatch");

// Phase 2 item 8: enumeration-sensitive routes dispatch email after
// the response so send timing cannot leak account existence.
test("dispatch runs the task and hands the promise to waitUntil when available", async () => {
    let ran = false;
    let scheduled = null;
    dispatchEmailAfterResponse(async () => { ran = true; }, {
        waitUntil: (promise) => { scheduled = promise; },
    });
    assert.ok(scheduled instanceof Promise, "waitUntil received the send promise");
    await scheduled;
    assert.equal(ran, true);
});

test("dispatch returns immediately without awaiting a slow send", async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let finished = false;
    const started = Date.now();
    dispatchEmailAfterResponse(async () => { await gate; finished = true; }, { waitUntil: null });
    assert.ok(Date.now() - started < 100, "dispatch did not block on the send");
    assert.equal(finished, false);
    release();
    await gate;
});

test("dispatch never throws, even when the task throws synchronously or rejects", async () => {
    dispatchEmailAfterResponse(() => { throw new Error("sync failure"); }, { waitUntil: null });
    dispatchEmailAfterResponse(async () => { throw new Error("async failure"); }, { waitUntil: null });
    // Let the rejection settle; an unhandled rejection would fail
    // the test process.
    await new Promise((resolve) => setImmediate(resolve));
});

test("a waitUntil scheduling failure leaves the send running", async () => {
    let ran = false;
    dispatchEmailAfterResponse(async () => { ran = true; }, {
        waitUntil: () => { throw new Error("scheduler unavailable"); },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(ran, true);
});

test("default dispatch resolves the installed @vercel/functions waitUntil without throwing", async () => {
    // @vercel/functions is a real dependency (approved 2026-12-16);
    // outside a Vercel invocation its waitUntil is a no-op, so the
    // task must still run and dispatch must not throw.
    let ran = false;
    dispatchEmailAfterResponse(async () => { ran = true; });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(ran, true);
});
