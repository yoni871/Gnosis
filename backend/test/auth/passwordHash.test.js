const test = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcrypt");
const {
    ARGON2_OPTIONS,
    UNKNOWN_PASSWORD_HASH,
    hashPassword,
    verifyPassword,
    isArgon2idHash,
    isBcryptHash,
} = require("../../src/utils/passwordHash");

const PASSWORD = "correct horse battery staple";

test("hashPassword produces an Argon2id hash with the OWASP parameters", async () => {
    const hash = await hashPassword(PASSWORD);
    assert.match(hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    assert.equal(ARGON2_OPTIONS.type, 2, "argon2.argon2id");
    assert.equal(ARGON2_OPTIONS.memoryCost, 19456, "19 MiB");
    assert.equal(ARGON2_OPTIONS.timeCost, 2);
    assert.equal(ARGON2_OPTIONS.parallelism, 1);
    assert.equal(await verifyPassword(PASSWORD, hash), true);
    assert.equal(await verifyPassword("wrong password", hash), false);
    assert.notEqual(hash, PASSWORD, "never store the password itself");
});

test("verifyPassword accepts bcrypt cost-10 and cost-12 hashes", async () => {
    for (const cost of [10, 12]) {
        const hash = await bcrypt.hash(PASSWORD, cost);
        assert.equal(isBcryptHash(hash), true);
        assert.equal(isArgon2idHash(hash), false);
        assert.equal(await verifyPassword(PASSWORD, hash), true);
        assert.equal(await verifyPassword("wrong password", hash), false);
    }
});

test("verifyPassword fails closed for a stored value in neither format", async () => {
    for (const stored of ["synthetic-hash", "scrypt:...", "", null, undefined, 42, {}]) {
        assert.equal(await verifyPassword(PASSWORD, stored), false);
    }
    assert.equal(isArgon2idHash("synthetic-hash"), false);
    assert.equal(isBcryptHash("synthetic-hash"), false);
});

test("verifyPassword throws for a malformed Argon2id value", async () => {
    // A corrupt Argon2id string keeps the pre-migration behaviour: the
    // caller turns the throw into a controlled 500, exactly as a corrupt
    // bcrypt hash was treated before.
    await assert.rejects(verifyPassword(PASSWORD, "$argon2id$garbage"));
});

test("verifyPassword fails closed for a malformed bcrypt value", async () => {
    // Native bcrypt.compare returns false (never throws) for a malformed
    // hash, so a corrupt bcrypt string behaves exactly like a wrong
    // password rather than a server error.
    assert.equal(await verifyPassword(PASSWORD, "$2b$10$tooshort"), false);
});

test("the unknown-account dummy is an Argon2id hash with the same parameters", async () => {
    assert.match(UNKNOWN_PASSWORD_HASH, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    assert.equal(isArgon2idHash(UNKNOWN_PASSWORD_HASH), true);
    // The dummy's plaintext is irrelevant and never a real credential;
    // it only has to cost the same work as a real account's hash.
    assert.equal(await verifyPassword("gnosis-unknown-account-dummy", UNKNOWN_PASSWORD_HASH), true);
    assert.equal(await verifyPassword("anything-else", UNKNOWN_PASSWORD_HASH), false);
});

test("verify time stays well under a second", async () => {
    const hash = await hashPassword(PASSWORD);
    const started = Date.now();
    assert.equal(await verifyPassword(PASSWORD, hash), true);
    const elapsed = Date.now() - started;
    // Measured ~45 ms on this hardware; the bound is deliberately loose
    // (shared CI runners are slower) — it guards against a parameter
    // typo (e.g. an extra zero on memory or iterations), not against
    // ordinary machine variation.
    assert.ok(elapsed < 1000, `Argon2id verify took ${elapsed} ms`);
});

test("unknown-account and known-account verification do not obviously diverge", async () => {
    const known = await hashPassword(PASSWORD);
    const startedDummy = Date.now();
    await verifyPassword("whatever-password", UNKNOWN_PASSWORD_HASH);
    const dummyMs = Date.now() - startedDummy;
    const startedKnown = Date.now();
    await verifyPassword(PASSWORD, known);
    const knownMs = Date.now() - startedKnown;
    // Coarse smoke check only: both paths run the same algorithm with
    // the same parameters, so they must stay in the same order of
    // magnitude. (A known bcrypt account is slower during the
    // transition — see passwordHash.js — but that gap closes as
    // accounts migrate and is rate-limited to 5 attempts per 15 min.)
    assert.ok(Math.abs(dummyMs - knownMs) < 500, `dummy ${dummyMs} ms vs known ${knownMs} ms`);
});

// Phase 2 item 8: complementary dummy verify. Structural tests pin
// that BOTH algorithms run on every login path (the timing property
// follows from bcrypt-scale work always being present); verdict
// tests pin that only the real hash decides.
const {
    UNKNOWN_BCRYPT_HASH,
    verifyLoginPassword,
} = require("../../src/utils/passwordHash");

function recordingDeps(results = {}) {
    const calls = [];
    return {
        calls,
        deps: {
            argon2Verify: async (hash) => {
                calls.push(["argon2", hash]);
                if (results.argon2Error) throw results.argon2Error;
                return results.argon2 ?? false;
            },
            bcryptCompare: async (hash) => {
                calls.push(["bcrypt", hash]);
                if (results.bcryptError) throw results.bcryptError;
                return results.bcrypt ?? false;
            },
        },
    };
}

test("verifyLoginPassword runs both algorithms against both dummies for an unknown email", async () => {
    const { calls, deps } = recordingDeps({ argon2: true, bcrypt: true });
    // Even if the submitted password matches a dummy plaintext, an
    // unknown email can never verify.
    assert.equal(await verifyLoginPassword("whatever", null, deps), false);
    assert.deepEqual(calls.sort(), [
        ["argon2", UNKNOWN_PASSWORD_HASH],
        ["bcrypt", UNKNOWN_BCRYPT_HASH],
    ]);
});

test("verifyLoginPassword pairs a real Argon2id verify with the bcrypt dummy", async () => {
    const real = await hashPassword(PASSWORD);
    const { calls, deps } = recordingDeps({ argon2: true, bcrypt: false });
    assert.equal(await verifyLoginPassword(PASSWORD, real, deps), true);
    assert.deepEqual(calls.sort(), [
        ["argon2", real],
        ["bcrypt", UNKNOWN_BCRYPT_HASH],
    ]);
});

test("verifyLoginPassword pairs a real bcrypt compare with the Argon2id dummy", async () => {
    const real = await bcrypt.hash(PASSWORD, 10);
    const { calls, deps } = recordingDeps({ argon2: false, bcrypt: true });
    assert.equal(await verifyLoginPassword(PASSWORD, real, deps), true);
    assert.deepEqual(calls.sort(), [
        ["argon2", UNKNOWN_PASSWORD_HASH],
        ["bcrypt", real],
    ]);
});

test("verifyLoginPassword verdict comes only from the real hash", async () => {
    const argon2Real = await hashPassword(PASSWORD);
    const bcryptReal = await bcrypt.hash(PASSWORD, 10);
    // Dummy matching (true) must not rescue a wrong real password.
    assert.equal(await verifyLoginPassword("wrong", argon2Real,
        recordingDeps({ argon2: false, bcrypt: true }).deps), false);
    assert.equal(await verifyLoginPassword("wrong", bcryptReal,
        recordingDeps({ argon2: true, bcrypt: false }).deps), false);
    // A stored value in neither format fails closed after both dummies.
    const { calls, deps } = recordingDeps({ argon2: true, bcrypt: true });
    assert.equal(await verifyLoginPassword(PASSWORD, "synthetic-hash", deps), false);
    assert.equal(calls.length, 2);
});

test("verifyLoginPassword with real hashes: correct and wrong on every path", async () => {
    const argon2Real = await hashPassword(PASSWORD);
    const bcryptReal = await bcrypt.hash(PASSWORD, 10);
    assert.equal(await verifyLoginPassword(PASSWORD, argon2Real), true);
    assert.equal(await verifyLoginPassword("wrong password", argon2Real), false);
    assert.equal(await verifyLoginPassword(PASSWORD, bcryptReal), true);
    assert.equal(await verifyLoginPassword("wrong password", bcryptReal), false);
    assert.equal(await verifyLoginPassword(PASSWORD, null), false);
    assert.equal(await verifyLoginPassword("gnosis-unknown-account-dummy", null), false);
    assert.equal(await verifyLoginPassword("gnosis-unknown-account-dummy-bcrypt", null), false);
});

test("verifyLoginPassword still throws for a malformed Argon2id hash, after the dummy work", async () => {
    const { calls, deps } = recordingDeps({ argon2Error: new Error("malformed") });
    await assert.rejects(verifyLoginPassword(PASSWORD, "$argon2id$garbage", deps));
    assert.equal(calls.length, 2, "bcrypt dummy ran before the throw");
});

test("the bcrypt dummy is a cost-10 bcrypt hash", async () => {
    assert.match(UNKNOWN_BCRYPT_HASH, /^\$2b\$10\$/);
    assert.equal(isBcryptHash(UNKNOWN_BCRYPT_HASH), true);
});
