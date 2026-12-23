// Lightweight new-device/IP detection for roadmap T2.6.
//
// On a successful login, every login route calls recordLoginDevice()
// with the request's IP and user-agent: password login
// (routes/authRoutes.js), MFA-completed login (routes/mfaRoutes.js),
// and passkey login (routes/passkeyRoutes.js) — Phase 2 item 7
// closed the gap where the latter two bypassed detection entirely.
// If this user has never logged in from that combination before,
// the device is recorded and the audit
// event `login.new_device` is emitted (see docs/SecurityEvents.md);
// if it has been seen, only its last_seen_at is refreshed and nothing
// is emitted. Recording itself never blocks or challenges a login.
// The Phase 9 email-code step-up (services/stepUpService.js) splits
// detection from recording via isKnownDevice() below: with
// NEW_DEVICE_STEP_UP_ENABLED exactly "true", a password login for a
// non-MFA account from an unseen device must prove mailbox control
// before a session is issued. With the flag off (the default), the
// Phase 2 closure behaviour stands: detection + notification only.
//
// A new device also notifies the user by email (roadmap PR3,
// services/accountNotifications.js): notifyNewDeviceLogin runs after
// the audit insert, best-effort, and can never change the login
// outcome. The route holds no notification logic — it still calls
// recordLoginDevice() and nothing else.
//
// What is stored: one row per (user, device) in known_login_devices.
// The device key is an HMAC-SHA256 of the IP + user-agent under the
// dedicated RATE_LIMIT_KEY_SECRET, using the same length-prefixed
// encoding as backend/src/utils/rateLimit.js (computeKeyHash with the
// "known_login_device" policy namespace), so the stored value is
// neither a raw IP nor a raw user-agent, and never a plain hash (which
// is dictionary reversible). No IP, user-agent, email, password, or
// token is ever stored by this module. A device key cannot be reversed
// into an IP or user-agent without the secret, and the secret is never
// read from anywhere except process.env at call time.
//
// Failure discipline: best-effort, always. A missing secret, a
// database failure, or a missing client address is logged as one safe
// line (code only, never a message, stack, or request value) and the
// login keeps its original 200 response. Detection must never break
// login.

const { audit } = require("../utils/auditLog");
const { withUser } = require("../db/userContext");
const { computeKeyHash, getRateLimitSecret } = require("../utils/rateLimit");
const { notifyNewDeviceLogin } = require("./accountNotifications");

const DEVICE_KEY_POLICY = "known_login_device";

// The HMAC input. `ip` and `userAgent` are strings; an absent
// user-agent is the empty string (a client that sends none still gets
// a stable key for its IP). Exported for unit tests, which pin the
// key against rateLimit.computeKeyHash directly.
function computeDeviceKey(ip, userAgent, secret) {
    return computeKeyHash(DEVICE_KEY_POLICY, [ip, userAgent], secret);
}

// Record this login's device for the user. Returns { isNew: true }
// when the device was unseen (and `login.new_device` was emitted),
// { isNew: false } when it was already known, or when detection was
// skipped or failed. NEVER throws and NEVER changes the login outcome.
// `deps.notifyNewDevice` defaults to the real account-notification
// sender and is injectable so unit tests never touch the provider.
async function recordLoginDevice(db, userId, ip, userAgent, { notifyNewDevice = notifyNewDeviceLogin } = {}) {
    try {
        if (!Number.isInteger(userId)) return { isNew: false };
        // Without a client address there is nothing to key a device on;
        // skip silently rather than collapsing every address-less login
        // into one shared device.
        if (typeof ip !== "string" || ip === "") return { isNew: false };
        const secret = getRateLimitSecret();
        const deviceKey = computeDeviceKey(ip, typeof userAgent === "string" ? userAgent : "", secret);
        // Insert-first, so concurrent first logins from the same new
        // device cannot double-emit: exactly the inserter sees a row
        // and audits; the loser refreshes last_seen_at instead.
        // RLS: both known_login_devices queries run under the user's
        // context, each in its own short transaction.
        const inserted = await withUser(db, userId, (client) => client.query(
            `INSERT INTO known_login_devices(user_id, device_key)
             VALUES ($1, $2)
             ON CONFLICT (user_id, device_key) DO NOTHING RETURNING id`,
            [userId, deviceKey]
        ));
        if (inserted.rows.length === 1) {
            // Best-effort, after the device row committed. audit()
            // never throws, so a failed insert cannot change the 200.
            await audit(db, "login.new_device", userId);
            // PR3: notify the user that a new device signed in.
            // Guarded separately so a notification failure is one
            // safe log line and can never flip the isNew result or
            // the login response.
            try {
                await notifyNewDevice(db, userId);
            } catch (error) {
                const code = error && typeof error.code === "string" ? error.code : "none";
                console.error(`[login-devices] notify failed kind=login.new_device code=${code}`);
            }
            return { isNew: true };
        }
        await withUser(db, userId, (client) => client.query(
            `UPDATE known_login_devices SET last_seen_at = now()
             WHERE user_id = $1 AND device_key = $2`,
            [userId, deviceKey]
        ));
        return { isNew: false };
    } catch (error) {
        const code = error && typeof error.code === "string" ? error.code : "none";
        console.error(`[login-devices] record failed code=${code}`);
        return { isNew: false };
    }
}

// Read-only known-device check for the step-up gate, split from
// recording so the login route can decide BEFORE issuing a session
// (recordLoginDevice runs after issuance and must stay best-effort).
// Returns true when this (user, device key) has been seen, false
// when it has not, and null when the check cannot be made (no client
// address, missing secret, database failure). The caller owns the
// failure discipline: with step-up enabled, null must fail closed to
// a challenge, never to a bare session — an attacker who can break
// detection must not thereby skip the second factor. Never throws;
// failures log one safe line (code only), like recording.
async function isKnownDevice(db, userId, ip, userAgent) {
    try {
        if (!Number.isInteger(userId)) return null;
        if (typeof ip !== "string" || ip === "") return null;
        const secret = getRateLimitSecret();
        const deviceKey = computeDeviceKey(ip, typeof userAgent === "string" ? userAgent : "", secret);
        // RLS: known_login_devices is a FORCE RLS table; read under
        // the user's context exactly like the recording queries.
        const found = await withUser(db, userId, (client) => client.query(
            `SELECT 1 FROM known_login_devices
             WHERE user_id = $1 AND device_key = $2`,
            [userId, deviceKey]
        ));
        return found.rows.length === 1;
    } catch (error) {
        const code = error && typeof error.code === "string" ? error.code : "none";
        console.error(`[login-devices] known check failed code=${code}`);
        return null;
    }
}

module.exports = { DEVICE_KEY_POLICY, computeDeviceKey, recordLoginDevice, isKnownDevice };
