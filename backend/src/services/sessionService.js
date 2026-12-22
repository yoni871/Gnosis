const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const pool = require('../db/db');
const passwordHash = require('../utils/passwordHash');
const { setUserContext } = require('../db/userContext');
const { audit } = require('../utils/auditLog');
const { computeKeyHash, getRateLimitSecret, POLICIES } = require('../utils/rateLimit');
const { isAdminEmail } = require('../utils/adminAuth');
const ACCESS_SECONDS = 15 * 60;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE = 'gnosisRefresh';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const fresh = () => crypto.randomBytes(32).toString('hex');
const valid = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function accessToken(session) {
    return jwt.sign({ userId: session.user_id, sid: session.id }, process.env.JWT_SECRET,
        { algorithm: 'HS256', expiresIn: ACCESS_SECONDS, issuer: 'gnosis', audience: 'gnosis-api' });
}
async function transaction(work) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally { client.release(); }
}
async function createSessionInTransaction(client, userId, verifiedPasswordHash, mfaVerified = false) {
    const session = { id: crypto.randomUUID(), user_id: userId };
    const token = accessToken(session);
    const refresh = fresh();
    // Reset locks this same user row before changing the password and
    // revoking sessions. Recheck the credential that login verified after
    // acquiring the lock; never issue from a stale password snapshot.
    const result = await client.query(
        'SELECT password_hash, email FROM users WHERE id = $1 FOR UPDATE', [userId]);
    if (typeof verifiedPasswordHash !== 'string'
        || result.rows[0]?.password_hash !== verifiedPasswordHash) return null;
    // RLS: set the context before the user_mfa read below. This function
    // is also called from verifyMfaChallenge inside that transaction,
    // where the context is already set to the same value — setting it
    // twice on the same client is harmless.
    await setUserContext(client, userId);
    const mfa = await client.query('SELECT enrolled, mfa_generation FROM user_mfa WHERE user_id = $1', [userId]);
    if (!mfaVerified && (mfa.rows[0]?.enrolled || isAdminEmail(result.rows[0].email))) return null;
    if (mfaVerified && (!mfa.rows[0]?.enrolled || !mfa.rows[0].mfa_generation)) return null;
    await client.query('INSERT INTO auth_sessions(id, user_id, expires_at, mfa_verified, mfa_generation) VALUES ($1, $2, $3, $4, $5)',
        [session.id, userId, new Date(Date.now() + SESSION_MS), mfaVerified, mfaVerified ? mfa.rows[0].mfa_generation : null]);
    await client.query('INSERT INTO auth_refresh_tokens(token_hash, session_id) VALUES ($1, $2)', [hash(refresh), session.id]);
    return { token, refresh };
}
async function createSession(userId, verifiedPasswordHash) {
    const created = await transaction(async client =>
        createSessionInTransaction(client, userId, verifiedPasswordHash));
    return created;
}
async function createPasskeySessionInTransaction(client, userId) {
    // A verified assertion with user verification is the fresh credential.
    // Lock the account before reading its current MFA generation so a
    // concurrent reset or MFA change cannot issue a stale session.
    const session = { id: crypto.randomUUID(), user_id: userId };
    const token = accessToken(session);
    const refresh = fresh();
    const result = await client.query('SELECT email, email_verified_at FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const account = result.rows[0];
    if (!account?.email_verified_at) return null;
    // RLS: set the context before the user_mfa read below.
    await setUserContext(client, userId);
    const mfa = await client.query('SELECT enrolled, mfa_generation FROM user_mfa WHERE user_id = $1', [userId]);
    const enrolled = mfa.rows[0]?.enrolled === true;
    if (isAdminEmail(account.email) && !enrolled) return null;
    if (enrolled && !mfa.rows[0].mfa_generation) return null;
    await client.query('INSERT INTO auth_sessions(id, user_id, expires_at, mfa_verified, mfa_generation) VALUES ($1, $2, $3, $4, $5)',
        [session.id, userId, new Date(Date.now() + SESSION_MS), enrolled, enrolled ? mfa.rows[0].mfa_generation : null]);
    await client.query('INSERT INTO auth_refresh_tokens(token_hash, session_id) VALUES ($1, $2)', [hash(refresh), session.id]);
    return { token, refresh };
}
async function rotateSession(refresh) {
    if (!valid(refresh)) return null;
    const outcome = await transaction(async client => {
        // Lock the family first. A concurrent rotation rechecks used_at after waiting.
        const result = await client.query(`SELECT s.* FROM auth_sessions s
            JOIN auth_refresh_tokens t ON t.session_id = s.id WHERE t.token_hash = $1 FOR UPDATE OF s`, [hash(refresh)]);
        const session = result.rows[0];
        if (!session || session.revoked_at || new Date(session.expires_at) <= new Date()) return null;
        // RLS: the user is known only after the session lookup above;
        // set the context before the LEFT JOIN user_mfa read below.
        await setUserContext(client, session.user_id);
        const account = await client.query(`SELECT u.email, m.enrolled, m.mfa_generation FROM users u
            LEFT JOIN user_mfa m ON m.user_id = u.id WHERE u.id = $1`, [session.user_id]);
        if (!account.rows[0] || (isAdminEmail(account.rows[0].email)
            && (!account.rows[0].enrolled || !session.mfa_verified || !session.mfa_generation
                || session.mfa_generation !== account.rows[0].mfa_generation))) return null;
        const current = await client.query('SELECT used_at FROM auth_refresh_tokens WHERE token_hash = $1', [hash(refresh)]);
        if (!current.rows[0] || current.rows[0].used_at) {
            await client.query('UPDATE auth_sessions SET revoked_at = now() WHERE id = $1', [session.id]);
            // Reuse is reported to the caller instead of audited here:
            // the audit row must land after this revocation commits, and
            // only rotateSession can tell reuse apart from an expired or
            // revoked session (both also return null).
            return { reused: true, userId: session.user_id };
        }
        // The family row is already locked: count and issue in this SAME
        // transaction so rotation/IP changes cannot evade a stable family budget.
        const key = computeKeyHash('refresh_family', [session.id], getRateLimitSecret());
        const reserved = await client.query("INSERT INTO rate_limit_attempts(key_hash,policy) VALUES ($1,'refresh_family') RETURNING id", [key]);
        const counted = await client.query(`SELECT COUNT(*)::int AS count, MIN(attempted_at) AS oldest FROM rate_limit_attempts
            WHERE key_hash=$1 AND policy='refresh_family' AND attempted_at > now()-($2 * INTERVAL '1 millisecond')`,
            [key, POLICIES.refresh_family.windowMs]);
        const budget = counted.rows[0];
        if (!Number.isInteger(budget?.count)) throw new Error('Invalid refresh budget state.');
        if (budget.count > POLICIES.refresh_family.limit) {
            await client.query('DELETE FROM rate_limit_attempts WHERE id=$1', [reserved.rows[0].id]);
            return { limited: true, retryAfter: Math.max(1, Math.ceil((new Date(budget.oldest).getTime()
                + POLICIES.refresh_family.windowMs - Date.now()) / 1000)) };
        }
        const token = accessToken(session);
        const replacement = fresh();
        await client.query('UPDATE auth_refresh_tokens SET used_at = now() WHERE token_hash = $1', [hash(refresh)]);
        await client.query('INSERT INTO auth_refresh_tokens(token_hash, session_id) VALUES ($1, $2)', [hash(replacement), session.id]);
        return { rotated: { token, refresh: replacement, expiresAt: session.expires_at } };
    });
    if (outcome && outcome.reused) {
        // Best-effort, after the revocation committed. audit() never
        // throws, so a failed insert cannot change the 401 response.
        await audit(pool, 'refresh_token.reused', outcome.userId);
        return null;
    }
    // PR #90: a family-budget exceedance is returned as-is (not unwrapped
    // via outcome.rotated) so the route can answer 429 with Retry-After.
    // Without this the rebase's outcome wrapper swallowed the limit and
    // the route saw undefined (a 401) instead of the 429.
    if (outcome && outcome.limited) {
        return outcome;
    }
    return outcome ? outcome.rotated : null;
}
async function revokeRefresh(refresh) {
    if (valid(refresh)) await pool.query(`UPDATE auth_sessions SET revoked_at = now()
        WHERE id = (SELECT session_id FROM auth_refresh_tokens WHERE token_hash = $1)`, [hash(refresh)]);
}
async function revokeAccess(header) {
    const match = /^Bearer ([^ ]+)$/.exec(header || '');
    if (!match) return;
    let claims;
    try {
        // An expired, signed credential may revoke its session, never authorize work.
        claims = jwt.verify(match[1], process.env.JWT_SECRET, { algorithms: ['HS256'],
            issuer: 'gnosis', audience: 'gnosis-api', ignoreExpiration: true });
    } catch { return; }
    if (!Number.isInteger(claims.userId) || typeof claims.sid !== 'string'
        || !/^[a-f0-9-]{36}$/.test(claims.sid)) return;
    await pool.query('UPDATE auth_sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2', [claims.sid, claims.userId]);
}
// Operator containment (Phase 7): revoke every live session of the
// target account and return how many were revoked. Live means not
// already revoked and not past absolute expiry — expired sessions are
// already dead for both access and refresh, so counting them would
// overstate the containment. Idempotent: a repeat call returns 0.
// Authorization, confirmation, rate limiting, and audit live in
// routes/operatorContainmentRoutes.js; this is only the write, using
// the same revoked_at update the app role already performs for
// logout-all (no migration or grant change).
async function revokeAllUserSessions(userId) {
    const result = await pool.query(`UPDATE auth_sessions SET revoked_at = now()
        WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
        RETURNING id`, [userId]);
    return result.rows.length;
}
function readCookie(req) {
    const cookies = (req.headers.cookie || '').split(';').map(part => part.trim());
    const matches = cookies.filter(part => part.startsWith(`${COOKIE}=`));
    return matches.length === 1 ? matches[0].slice(COOKIE.length + 1) : null;
}
function setCookie(res, refresh, expiresAt = new Date(Date.now() + SESSION_MS)) {
    res.cookie(COOKIE, refresh, { httpOnly: true, secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict', path: '/api/auth', expires: new Date(expiresAt) });
}
function clearCookie(res) {
    res.clearCookie(COOKIE, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/api/auth' });
}
// Session/device management (T2.5): the session rows carry no device
// metadata (no user agent, no IP is recorded), so the list identifies a
// session only by when it was created and when it expires. Never return
// token material: refresh-token hashes live in auth_refresh_tokens and
// are never selected here. Revoked sessions older than 30 days are
// excluded so the list does not accumulate indefinitely; a recently
// revoked session stays visible so the user can see what they revoked.
async function listSessions(userId) {
    const result = await pool.query(`SELECT id, created_at, expires_at, revoked_at FROM auth_sessions
        WHERE user_id = $1 AND (revoked_at IS NULL OR revoked_at > now() - interval '30 days')
        ORDER BY created_at DESC`, [userId]);
    return result.rows;
}
// Revoke one session, owned by this user only. Returns true when a live
// session was revoked; false when the id does not exist, is already
// revoked, or belongs to another user — all three share the same
// outcome, so the caller answers 404 without leaking which case hit.
async function revokeSession(userId, sessionId) {
    const result = await pool.query(`UPDATE auth_sessions SET revoked_at = now()
        WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING id`, [sessionId, userId]);
    return result.rows.length > 0;
}
// Authenticated password change. Mirrors the reset flow's guarantees
// without logging the user out of the device they changed from: the
// password hash is updated and every OTHER session is revoked, so a
// stolen session on another device dies with the old password while
// the current session keeps working.
//
// Lock order matches createSession: verify the current password and
// hash the new one before any lock, then recheck the stored hash after
// locking the user row, so a concurrent reset (or another change) that
// lands first makes this one fail instead of resurrecting a stale hash.
// Returns 'ok' or 'invalid' (wrong current password, or the stored hash
// changed between verification and locking); database/password-hash
// failures throw and become controlled 500s in the route.
//
// Argon2id (PR #96): the current password verifies against either an
// Argon2id hash or a legacy bcrypt hash (passwordHash.verifyPassword),
// so a migrated account's correct password verifies; the new password
// is always hashed with Argon2id (passwordHash.hashPassword). The change
// itself migrates a bcrypt account to Argon2id — no separate migration
// step is needed, since the stored hash is replaced in the transaction.
async function changePassword(userId, currentPassword, newPassword, currentSessionId) {
    const row = await pool.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
    const stored = row.rows[0]?.password_hash;
    if (typeof stored !== 'string') return 'invalid';
    if (!await passwordHash.verifyPassword(currentPassword, stored)) return 'invalid';
    const hashed = await passwordHash.hashPassword(newPassword);
    return transaction(async client => {
        const locked = await client.query(
            'SELECT password_hash FROM users WHERE id = $1 FOR UPDATE', [userId]);
        if (locked.rows[0]?.password_hash !== stored) return 'invalid';
        await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hashed, userId]);
        await client.query(`UPDATE auth_sessions SET revoked_at = now()
            WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`, [userId, currentSessionId]);
        return 'ok';
    });
}
// Custom header requires a preflight; exact Origin checking also blocks sibling origins.
function browserSessionRequest(req, res, next) {
    const origin = req.headers.origin;
    if (req.headers['x-gnosis-session'] !== '1' || (origin && origin !== new URL(process.env.FRONTEND_URL).origin)) {
        return res.status(403).json({ error: 'Invalid session request.', code: 'SESSION_REQUEST_INVALID' });
    }
    next();
}
module.exports = { ACCESS_SECONDS, SESSION_MS, createSession, createSessionInTransaction, createPasskeySessionInTransaction, rotateSession, revokeRefresh,
    revokeAccess, readCookie, setCookie, clearCookie, browserSessionRequest, hash,
    listSessions, revokeSession, revokeAllUserSessions, changePassword };
