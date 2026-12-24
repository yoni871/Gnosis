// New-device email-code step-up (Phase 9 suspicious-login step-up).
//
// The uncovered cell this closes: password login, non-MFA account,
// unseen device — a stolen password alone previously received a
// session with only an after-the-fact new-device email. With
// NEW_DEVICE_STEP_UP_ENABLED exactly "true" (utils/stepUpChallenge),
// the login route issues a challenge here instead of a session; the
// 6-digit code is emailed to the account address and the session is
// issued only when the code is presented at POST
// /api/auth/step-up/verify. MFA-enrolled accounts already step up
// via TOTP and passkey login is a possession factor, so neither
// path comes here.
//
// The challenge lifecycle mirrors mfaService.issueMfaChallenge /
// verifyMfaChallenge deliberately: user-row lock, credential binding
// (the challenge stores the password hash login verified and dies if
// the password changes or resets first), supersede-on-reissue so one
// challenge is live per account, single-use consumption, and session
// issuance inside the verification transaction. The differences are
// the emailed code: only its challenge-bound hash is stored
// (utils/stepUpChallenge), wrong codes increment a database attempts
// counter capped at STEP_UP_MAX_ATTEMPTS (the rate limiter is the
// other bound), and resend supersedes the challenge and issues a
// fresh token + code rather than updating code/expiry columns in
// place — the runtime role therefore needs no UPDATE on code_hash or
// expires_at (docs/DatabasePermissions.md).
//
// login_step_up_challenges is a documented RLS exclusion, like
// mfa_challenges: verification looks the owner up by token hash
// before any user context can exist. The RLS context is set as soon
// as the owner is known, before session issuance touches RLS tables.
//
// Nothing here logs a token, a code, a hash, or an address. The raw
// code leaves this module exactly once, in the return value the
// route hands to the email sender.

const { audit } = require("../utils/auditLog");
const { setUserContext } = require("../db/userContext");
const sessions = require("./sessionService");
const {
    STEP_UP_TTL_MS,
    STEP_UP_MAX_ATTEMPTS,
    generateStepUpToken,
    hashStepUpToken,
    generateStepUpCode,
    hashStepUpCode,
    matchesStepUpCode,
} = require("../utils/stepUpChallenge");

// Issue a challenge for a password-verified login. Returns
// { challenge, code } — the token for the login response, the code
// for the email — or null when the credential changed between
// verification and issuance (no challenge issued, exactly like
// issueMfaChallenge). Any still-unused challenge is superseded
// first, so exactly one is live.
async function issueStepUpChallenge(db, userId, verifiedPasswordHash) {
    if (typeof verifiedPasswordHash !== "string" || verifiedPasswordHash === "") {
        throw new TypeError("issueStepUpChallenge requires the verified password hash.");
    }
    const { token, tokenHash } = generateStepUpToken();
    const code = generateStepUpCode();
    const codeHash = hashStepUpCode(tokenHash, code);
    const expiresAt = new Date(Date.now() + STEP_UP_TTL_MS);
    const client = await db.connect();
    try {
        await client.query("BEGIN");
        await setUserContext(client, userId);
        const locked = await client.query(
            "SELECT id, password_hash FROM users WHERE id = $1 FOR UPDATE", [userId]);
        if (!locked.rows[0] || locked.rows[0].password_hash !== verifiedPasswordHash) {
            await client.query("ROLLBACK");
            return null;
        }
        await client.query("DELETE FROM login_step_up_challenges WHERE user_id = $1", [userId]);
        await client.query(
            `INSERT INTO login_step_up_challenges(user_id, token_hash, code_hash, password_hash, expires_at)
             VALUES ($1, $2, $3, $4, $5)`,
            [userId, tokenHash, codeHash, verifiedPasswordHash, expiresAt]);
        await client.query("COMMIT");
        return { challenge: token, code };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

// Cancel a just-issued challenge (the route calls this when the code
// email cannot be sent: no session was issued and the user cannot
// complete a challenge whose code never arrived, so the row must not
// linger as a guessable target). Best-effort by contract of the
// caller; throws only on database failure, which the route logs.
async function cancelStepUpChallenge(db, challengeToken) {
    const tokenHash = hashStepUpToken(challengeToken);
    await db.query(
        "DELETE FROM login_step_up_challenges WHERE token_hash = $1 AND consumed_reason IS NULL",
        [tokenHash]);
}

// Resend: supersede the presented challenge and issue a fresh token
// + code bound to the same verified credential. Returns
// { challenge, code, email, userId } for the route to email and hand
// back to the browser, or null when the presented challenge is
// unknown, expired, consumed, or its credential has changed. The
// attempts cap is not reset in any useful sense: the per-account
// verify bucket bounds total guesses across challenges, and the new
// code goes to the account mailbox either way.
async function resendStepUpChallenge(db, challengeToken) {
    const tokenHash = hashStepUpToken(challengeToken);
    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const owner = await client.query(
            "SELECT user_id FROM login_step_up_challenges WHERE token_hash = $1", [tokenHash]);
        if (!owner.rows[0]) {
            await client.query("ROLLBACK");
            return null;
        }
        const userId = owner.rows[0].user_id;
        await setUserContext(client, userId);
        const userResult = await client.query(
            "SELECT id, email, password_hash FROM users WHERE id = $1 FOR UPDATE", [userId]);
        const challengeResult = await client.query(
            `SELECT id, password_hash, expires_at, consumed_reason
             FROM login_step_up_challenges WHERE token_hash = $1 FOR UPDATE`,
            [tokenHash]);
        const challenge = challengeResult.rows[0];
        const user = userResult.rows[0];
        if (!user || !challenge || challenge.consumed_reason !== null
            || new Date(challenge.expires_at) <= new Date()
            || challenge.password_hash !== user.password_hash) {
            await client.query("ROLLBACK");
            return null;
        }
        const fresh = generateStepUpToken();
        const code = generateStepUpCode();
        const codeHash = hashStepUpCode(fresh.tokenHash, code);
        const expiresAt = new Date(Date.now() + STEP_UP_TTL_MS);
        await client.query("DELETE FROM login_step_up_challenges WHERE user_id = $1", [userId]);
        await client.query(
            `INSERT INTO login_step_up_challenges(user_id, token_hash, code_hash, password_hash, expires_at)
             VALUES ($1, $2, $3, $4, $5)`,
            [userId, fresh.tokenHash, codeHash, challenge.password_hash, expiresAt]);
        await client.query("COMMIT");
        return { challenge: fresh.token, code, email: user.email, userId };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

// Verify a challenge + emailed code and issue the session atomically.
// Every failure is the same { ok: false } — unknown, expired, used,
// superseded, attempts-exceeded, credential-changed, and wrong code
// are indistinguishable to the caller. A wrong code increments the
// attempts counter in its own committed update (rolling it back
// would make the cap meaningless); reaching the cap consumes the
// challenge. Audit: login.step_up_failed on a wrong code against a
// live challenge, login.step_up_verified on success.
async function verifyStepUpChallenge(db, challengeToken, code) {
    const tokenHash = hashStepUpToken(challengeToken);
    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const owner = await client.query(
            "SELECT user_id FROM login_step_up_challenges WHERE token_hash = $1", [tokenHash]);
        if (!owner.rows[0]) {
            await client.query("ROLLBACK");
            return { ok: false };
        }
        const userId = owner.rows[0].user_id;
        await setUserContext(client, userId);
        const userResult = await client.query(
            "SELECT id, password_hash FROM users WHERE id = $1 FOR UPDATE", [userId]);
        const challengeResult = await client.query(
            `SELECT id, user_id, code_hash, password_hash, attempts, expires_at, consumed_reason
             FROM login_step_up_challenges WHERE token_hash = $1 FOR UPDATE`,
            [tokenHash]);
        const challenge = challengeResult.rows[0];
        const user = userResult.rows[0];
        if (!user || !challenge || challenge.user_id !== userId
            || challenge.consumed_reason !== null
            || new Date(challenge.expires_at) <= new Date()) {
            await client.query("ROLLBACK");
            return { ok: false };
        }
        // Credential binding: a password change/reset (or a migration
        // that landed after issuance) kills the challenge, exactly as
        // in verifyMfaChallenge.
        if (challenge.password_hash !== user.password_hash) {
            await client.query(
                `UPDATE login_step_up_challenges
                 SET used_at = now(), consumed_reason = 'superseded' WHERE id = $1`,
                [challenge.id]);
            await client.query("COMMIT");
            return { ok: false };
        }
        if (!matchesStepUpCode(tokenHash, code, challenge.code_hash)) {
            const attempts = challenge.attempts + 1;
            if (attempts >= STEP_UP_MAX_ATTEMPTS) {
                await client.query(
                    `UPDATE login_step_up_challenges
                     SET attempts = $2, used_at = now(), consumed_reason = 'attempts_exceeded'
                     WHERE id = $1`,
                    [challenge.id, attempts]);
            } else {
                await client.query(
                    "UPDATE login_step_up_challenges SET attempts = $2 WHERE id = $1",
                    [challenge.id, attempts]);
            }
            await client.query("COMMIT");
            await audit(db, "login.step_up_failed", userId);
            return { ok: false };
        }
        await client.query(
            `UPDATE login_step_up_challenges
             SET used_at = now(), consumed_reason = 'used' WHERE id = $1`,
            [challenge.id]);
        // Session issuance inside the same transaction, bound to the
        // verified credential under the user lock, like MFA verify.
        // mfaVerified stays false: an emailed code is mailbox control,
        // not an MFA factor, and must not mint an MFA-assured session.
        const session = await sessions.createSessionInTransaction(
            client, userId, challenge.password_hash, false);
        if (!session) {
            await client.query("ROLLBACK");
            return { ok: false };
        }
        await client.query("COMMIT");
        await audit(db, "login.step_up_verified", userId);
        await audit(db, "login.success", userId);
        return { ok: true, session, userId };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

module.exports = {
    issueStepUpChallenge,
    cancelStepUpChallenge,
    resendStepUpChallenge,
    verifyStepUpChallenge,
};
