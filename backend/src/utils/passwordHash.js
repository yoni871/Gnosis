// Password hashing for registration, login, and password reset.
//
// Argon2id is the OWASP first choice (RFC 9106) and hashes every new
// password. Existing bcrypt hashes keep verifying until the account's
// next successful login, which transparently migrates them (see the
// login handler in routes/authRoutes.js): verify the bcrypt hash, issue
// the session, then compare-and-swap the stored hash to Argon2id.
// No mass re-hash is ever needed, and a bcrypt hash is never rejected
// just for being old.
//
// The dummy hash below is a public, non-secret constant: it is the
// value verified against when no account exists for the submitted
// email, so unknown-email logins cost the same password-hash work as
// known-account logins. It is an Argon2id hash (same parameters as a
// real account) rather than the old bcrypt dummy, so that once every
// account has migrated, unknown and known logins take the same time.
// During the transition a known bcrypt account verifies slower than
// the dummy (bcrypt cost 10 measured ~290 ms vs Argon2id ~45 ms on
// this hardware). Phase 2 item 8 closes that gap with a complementary
// dummy verify (verifyLoginPassword below): every login attempt runs
// BOTH an Argon2id verify and a bcrypt compare, in parallel, so the
// wall-clock cost is dominated by the slower algorithm on every path
// — unknown email, Argon2id account, and unmigrated bcrypt account
// alike. The plaintexts behind the dummies are irrelevant — they are
// never real credentials — and the hashes were generated once with
// the parameters below and pasted in.

const argon2 = require("argon2");
const bcrypt = require("bcrypt");

// OWASP Password Storage Cheat Sheet minimums for Argon2id:
// m=19 MiB (19456 KiB), t=2 iterations, p=1 lane. Keep the parameters
// in this one named constant so they are easy to tune later; the
// encoded hash carries them, so verify needs no copy of them.
const ARGON2_OPTIONS = Object.freeze({
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
});

// Public dummy value, never an account credential. Generated once with
// hashPassword("gnosis-unknown-account-dummy") and pasted in.
const UNKNOWN_PASSWORD_HASH = "$argon2id$v=19$m=19456,t=2,p=1$Z6cmDlfqhYA6io47LJLtdQ$k20vhuQ9wz5kbI/i+sx6tNwi+zySZO82AUmcDjQZuxQ";

// Public bcrypt dummy, never an account credential. Generated once with
// bcrypt.hash("gnosis-unknown-account-dummy-bcrypt", 10) — cost 10, the
// cost of every unmigrated legacy hash — and pasted in. It exists only
// so verifyLoginPassword can spend bcrypt-scale time on paths whose
// real verify is Argon2id-scale.
const UNKNOWN_BCRYPT_HASH = "$2b$10$SXLLsAEzP2f2pN9jKm5ivOU82Mf0IjpDvCSGryNOBxcRW23TInuUq";

const ARGON2ID_PREFIX = "$argon2id$";
const BCRYPT_PATTERN = /^\$2[aby]\$\d{2}\$/;

function isArgon2idHash(value) {
    return typeof value === "string" && value.startsWith(ARGON2ID_PREFIX);
}

function isBcryptHash(value) {
    return typeof value === "string" && BCRYPT_PATTERN.test(value);
}

async function hashPassword(password) {
    return argon2.hash(password, ARGON2_OPTIONS);
}

// Verify a password against a stored hash in either format. A stored
// value in neither format fails closed (false) instead of throwing: it
// is not a password the account can ever present, so it behaves exactly
// like a wrong password. A malformed Argon2id value throws (argon2.verify
// rejects it) and callers turn that into a controlled 500, the same
// treatment a corrupt hash got before this migration; a malformed bcrypt
// value simply returns false from bcrypt.compare and fails as a wrong
// password. Either way nothing sensitive leaks.
async function verifyPassword(password, storedHash) {
    if (isArgon2idHash(storedHash)) {
        return argon2.verify(storedHash, password);
    }
    if (isBcryptHash(storedHash)) {
        return bcrypt.compare(password, storedHash);
    }
    return false;
}

// Timing-equalized login verify (Phase 2 item 8). `storedHash` is the
// account's hash, or null/undefined when no account exists for the
// submitted email. Every call runs one Argon2id verify AND one bcrypt
// compare concurrently: whichever algorithm the real hash uses, the
// other runs against its public dummy, and an unknown email runs both
// dummies. Wall-clock is therefore bcrypt-scale (~290 ms) on every
// path, so response timing cannot distinguish unknown email vs
// Argon2id account vs unmigrated bcrypt account. The dummy results
// are discarded; only the real verify decides. A stored value in
// neither format fails closed (false) after both dummies, matching
// verifyPassword. A malformed Argon2id real hash still throws (the
// caller turns it into a controlled 500), but only after the dummy
// work has run, so even that path is not a fast oracle. Dummy-verify
// failures are swallowed: they must never change the verdict.
// `deps` is injectable so unit tests can pin that both algorithms run
// on every path without depending on wall-clock timing.
async function verifyLoginPassword(password, storedHash, deps = {}) {
    const argon2Verify = deps.argon2Verify || ((hash) => argon2.verify(hash, password));
    const bcryptCompare = deps.bcryptCompare || ((hash) => bcrypt.compare(password, hash));
    const argon2Hash = isArgon2idHash(storedHash) ? storedHash : UNKNOWN_PASSWORD_HASH;
    const bcryptHash = isBcryptHash(storedHash) ? storedHash : UNKNOWN_BCRYPT_HASH;
    const [argon2Result, bcryptResult] = await Promise.allSettled([
        argon2Verify(argon2Hash),
        bcryptCompare(bcryptHash),
    ]);
    if (isArgon2idHash(storedHash)) {
        if (argon2Result.status === "rejected") throw argon2Result.reason;
        return argon2Result.value === true;
    }
    if (isBcryptHash(storedHash)) {
        // bcrypt.compare returns false (never throws) for a malformed
        // hash; a rejection here is an internal failure and fails
        // closed as a wrong password, like verifyPassword.
        return bcryptResult.status === "fulfilled" && bcryptResult.value === true;
    }
    return false;
}

module.exports = {
    ARGON2_OPTIONS,
    UNKNOWN_PASSWORD_HASH,
    UNKNOWN_BCRYPT_HASH,
    hashPassword,
    verifyPassword,
    verifyLoginPassword,
    isArgon2idHash,
    isBcryptHash,
};
