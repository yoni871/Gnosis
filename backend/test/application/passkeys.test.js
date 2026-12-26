const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const bcrypt = require("bcrypt");
const crypto = require("node:crypto");
const { contextFromEnvironment, createTestPool } = require("../helpers/application-database");
const { withUser } = require("../../src/db/userContext");
const { startBackend } = require("../helpers/backend-instance");
const context = contextFromEnvironment();
let database, worker;
const password = "synthetic-passkey-password";
const rpId = "frontend.example.invalid";
const origin = "https://frontend.example.invalid";

// --- Minimal CBOR encoder, only for the fixed structures below ---
// (maps, byte strings, text strings, small ints, negative ints).
function cborHead(major, value) {
    if (value < 24) return Buffer.from([(major << 5) | value]);
    if (value < 256) return Buffer.from([(major << 5) | 24, value]);
    const length = Buffer.alloc(2);
    length.writeUInt16BE(value, 0);
    return Buffer.concat([Buffer.from([(major << 5) | 25]), length]);
}
function cborInt(value) {
    return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value);
}
function cborBytes(value) {
    return Buffer.concat([cborHead(2, value.length), value]);
}
function cborText(value) {
    const bytes = Buffer.from(value, "utf8");
    return Buffer.concat([cborHead(3, bytes.length), bytes]);
}
function cborValue(value) {
    if (typeof value === "number") return cborInt(value);
    if (typeof value === "string") return cborText(value);
    if (Buffer.isBuffer(value)) return cborBytes(value);
    throw new Error("Unsupported CBOR value in passkey test helper");
}
function cborMap(pairs) {
    const parts = [cborHead(5, pairs.length)];
    for (const [key, value] of pairs) parts.push(cborValue(key), cborValue(value));
    return Buffer.concat(parts);
}

// --- Synthesized WebAuthn credential ---
// A real P-256 keypair stands in for an authenticator: registration
// builds a fmt:"none" attestation and login builds a signed assertion,
// so the server's verify functions run for real — no library mocking.
function newCredential() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" });
    return {
        id: crypto.randomBytes(16),
        publicKey,
        privateKey,
        x: Buffer.from(jwk.x, "base64url"),
        y: Buffer.from(jwk.y, "base64url"),
    };
}
function clientDataJSON(type, challenge) {
    return Buffer.from(JSON.stringify({ type, challenge, origin }), "utf8");
}
function makeRegistrationResponse(credential, challenge) {
    const rpIdHash = crypto.createHash("sha256").update(rpId).digest();
    const coseKey = cborMap([[1, 2], [3, -7], [-1, 1], [-2, credential.x], [-3, credential.y]]);
    const credentialIdLength = Buffer.alloc(2);
    credentialIdLength.writeUInt16BE(credential.id.length, 0);
    const authData = Buffer.concat([
        rpIdHash,
        Buffer.from([0x45]), // user present | user verified | attested data
        Buffer.alloc(4), // signature counter 0
        Buffer.alloc(16), // aaguid
        credentialIdLength,
        credential.id,
        coseKey,
    ]);
    // The attestation object is built by hand: attStmt is an empty
    // map value, not a byte string, so the generic encoder (which
    // would wrap a nested Buffer as bytes) is not used here.
    const attestation = Buffer.concat([
        cborHead(5, 3),
        cborText("fmt"), cborText("none"),
        cborText("attStmt"), cborHead(5, 0),
        cborText("authData"), cborBytes(authData),
    ]);
    const clientData = clientDataJSON("webauthn.create", challenge);
    return {
        id: credential.id.toString("base64url"),
        rawId: credential.id.toString("base64url"),
        type: "public-key",
        response: {
            attestationObject: attestation.toString("base64url"),
            clientDataJSON: clientData.toString("base64url"),
        },
    };
}
function makeAssertionResponse(credential, challenge, counter, userId, userVerified = true) {
    const rpIdHash = crypto.createHash("sha256").update(rpId).digest();
    const signCount = Buffer.alloc(4);
    signCount.writeUInt32BE(counter, 0);
    const authData = Buffer.concat([rpIdHash, Buffer.from([userVerified ? 0x05 : 0x01]), signCount]);
    const clientData = clientDataJSON("webauthn.get", challenge);
    const signed = Buffer.concat([authData, crypto.createHash("sha256").update(clientData).digest()]);
    const signature = crypto.sign("SHA256", signed, credential.privateKey);
    return {
        id: credential.id.toString("base64url"),
        rawId: credential.id.toString("base64url"),
        type: "public-key",
        response: {
            authenticatorData: authData.toString("base64url"),
            clientDataJSON: clientData.toString("base64url"),
            signature: signature.toString("base64url"),
            userHandle: Buffer.from(String(userId)).toString("base64url"),
        },
    };
}

// Loopback Resend stub (the accountNotifications application-test
// pattern): passkey register/remove send the owner notification, and
// the worker honors RESEND_API_BASE_URL only under test isolation.
let emailStub;
const deliveredEmails = [];

test.before(async () => {
    database = await createTestPool(context);
    emailStub = http.createServer((req, res) => {
        res.on("error", () => {});
        let body = "";
        req.on("data", (chunk) => { body += chunk; });
        req.on("end", () => {
            const payload = JSON.parse(body);
            deliveredEmails.push({ to: payload.to, subject: payload.subject });
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ id: "synthetic-resend-id" }));
        });
    });
    await new Promise((resolve) => emailStub.listen(0, "127.0.0.1", resolve));
    process.env.RESEND_API_BASE_URL = `http://127.0.0.1:${emailStub.address().port}`;
    worker = await startBackend(context);
});
// Each test owns its account, so passkeys registered in one test
// can never satisfy (or block) another test's login.
async function createUser(suffix) {
    const address = `passkeys-${suffix}@example.invalid`;
    const result = await database.pool.query(`INSERT INTO users(first_name,last_name,email,password_hash,email_verified_at)
        VALUES ('Passkey','Reader',$1,$2,now()) RETURNING id`, [address, await bcrypt.hash(password, 4)]);
    return { id: result.rows[0].id, email: address };
}
test.beforeEach(async () => { await database.pool.query("DELETE FROM rate_limit_attempts"); });
test.after(async () => {
    if (worker) await worker.stop();
    if (database) await database.close();
    if (emailStub) {
        if (emailStub.closeAllConnections) emailStub.closeAllConnections();
        await new Promise((resolve) => emailStub.close(resolve));
    }
    delete process.env.RESEND_API_BASE_URL;
});

async function post(path, token, body = {}, headers = {}) {
    const response = await fetch(`${worker.url}/api/auth/${path}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "X-Gnosis-Session": "1",
            ...headers,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
    });
    const text = await response.text();
    return {
        status: response.status,
        cookie: response.headers.get("set-cookie")?.split(";")[0],
        data: text ? JSON.parse(text) : null,
    };
}
async function get(path, token) {
    const response = await fetch(`${worker.url}/api/auth/${path}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
    });
    const text = await response.text();
    return { status: response.status, data: text ? JSON.parse(text) : null };
}
const login = (emailAddress, pass = password) =>
    post("login", null, { email: emailAddress, password: pass });
async function profile(token) {
    return (await get("profile", token)).status;
}
async function registerCredential(account, label, credential) {
    const session = await login(account.email);
    assert.equal(session.status, 200);
    const options = await post("passkeys/register/options", session.data.token, { password });
    assert.equal(options.status, 200);
    assert.equal(options.data.rp.id, rpId);
    assert.equal(options.data.challenge.length > 0, true);
    const response = makeRegistrationResponse(credential, options.data.challenge);
    const verified = await post("passkeys/register/verify", session.data.token,
        { label, response });
    assert.equal(verified.status, 201, JSON.stringify(verified.data));
    return verified.data;
}
async function loginWithPasskey(account, credential, counter, headers = {}) {
    const options = await post("passkeys/login/options", null, { email: account.email });
    assert.equal(options.status, 200);
    const response = makeAssertionResponse(credential, options.data.challenge, counter, account.id);
    return post("passkeys/login/verify", null, { response }, headers);
}

test("registration requires auth and the current password, then stores a passkey", async () => {
    const account = await createUser("register");
    assert.equal((await post("passkeys/register/options", null, { password })).status, 401);
    const session = await login(account.email);
    assert.equal(session.status, 200);
    assert.equal((await post("passkeys/register/options", session.data.token,
        { password: "wrong-password" })).status, 401);
    const credential = newCredential();
    const stored = await registerCredential(account, "MacBook", credential);
    assert.equal(stored.label, "MacBook");
    assert.equal(stored.publicKey, undefined);
    assert.equal(stored.credentialId, undefined);
    const listed = await get("passkeys", session.data.token);
    assert.equal(listed.status, 200);
    assert.equal(listed.data.passkeys.length, 1);
    assert.equal(listed.data.passkeys[0].label, "MacBook");
    assert.equal(listed.data.passkeys[0].flaggedAt, null);
});

test("passkey password confirmation is limited per account", async () => {
    const account = await createUser("password-budget");
    const session = await login(account.email);
    assert.equal(session.status, 200);
    for (let attempt = 0; attempt < 5; attempt++) {
        assert.equal((await post("passkeys/register/options", session.data.token,
            { password: "wrong-password" })).status, 401);
    }
    assert.equal((await post("passkeys/register/options", session.data.token,
        { password: "wrong-password" })).status, 429);
});

test("passkey login issues a working session with no extra step", async () => {
    const account = await createUser("login");
    const credential = newCredential();
    await registerCredential(account, "MacBook", credential);
    // At this base there is no TOTP yet: a passkey login returns a
    // working session directly. The PR #93 (TOTP) rebase adds the
    // assertion that no MFA_REQUIRED step intervenes here — a passkey
    // is the phishing-resistant second factor, so none is stacked on.
    const loggedIn = await loginWithPasskey(account, credential, 1);
    assert.equal(loggedIn.status, 200, JSON.stringify(loggedIn.data));
    assert.ok(loggedIn.data.token);
    assert.ok(loggedIn.cookie);
    assert.equal(await profile(loggedIn.data.token), 200);
});

test("a verified passkey session records the current MFA generation", async () => {
    const account = await createUser("mfa-assurance");
    const credential = newCredential();
    await registerCredential(account, "MFA device", credential);
    const enrolled = await withUser(database.pool, account.id, (client) => client.query(`INSERT INTO user_mfa(user_id,secret_encrypted,enrolled,enrolled_at)
        VALUES ($1,'synthetic-encrypted-secret',TRUE,now()) RETURNING mfa_generation`, [account.id]));
    const loggedIn = await loginWithPasskey(account, credential, 1);
    assert.equal(loggedIn.status, 200, JSON.stringify(loggedIn.data));
    const sessions = await database.pool.query(`SELECT mfa_verified,mfa_generation FROM auth_sessions
        WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1`, [account.id]);
    assert.equal(sessions.rows[0].mfa_verified, true);
    assert.equal(sessions.rows[0].mfa_generation, enrolled.rows[0].mfa_generation);
});

test("a signed assertion without user verification cannot issue a session", async () => {
    const account = await createUser("no-uv");
    const credential = newCredential();
    await registerCredential(account, "Security key", credential);
    const options = await post("passkeys/login/options", null, { email: account.email });
    assert.equal(options.status, 200);
    assert.equal(options.data.userVerification, "required");
    const response = makeAssertionResponse(credential, options.data.challenge, 1, account.id, false);
    const rejected = await post("passkeys/login/verify", null, { response });
    assert.equal(rejected.status, 401);
});

test("another user's passkey cannot satisfy a challenge or appear in management", async () => {
    const first = await createUser("owner-first");
    const second = await createUser("owner-second");
    const firstCredential = newCredential();
    const secondCredential = newCredential();
    await registerCredential(first, "First device", firstCredential);
    await registerCredential(second, "Second device", secondCredential);
    const options = await post("passkeys/login/options", null, { email: first.email });
    assert.equal(options.status, 200);
    const crossed = makeAssertionResponse(secondCredential, options.data.challenge, 1, second.id);
    assert.equal((await post("passkeys/login/verify", null, { response: crossed })).status, 401);
    const secondSession = await login(second.email);
    assert.equal(secondSession.status, 200);
    const listed = await get("passkeys", secondSession.data.token);
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.data.passkeys.map(item => item.label), ["Second device"]);
});

test("login options are indistinguishable for unknown emails and accounts without passkeys", async () => {
    const unknown = await post("passkeys/login/options", null, { email: "nobody@example.invalid" });
    assert.equal(unknown.status, 200);
    assert.deepEqual(unknown.data.allowCredentials, []);
    const bare = await createUser("bare");
    const none = await post("passkeys/login/options", null, { email: bare.email });
    assert.equal(none.status, 200);
    assert.deepEqual({ ...none.data, challenge: null }, { ...unknown.data, challenge: null });
});

test("a regressed counter flags the credential and the password still works", async () => {
    const account = await createUser("counter");
    const credential = newCredential();
    const stored = await registerCredential(account, "Second device", credential);
    const first = await loginWithPasskey(account, credential, 1);
    assert.equal(first.status, 200);
    // Same counter again: a replay / possible clone. Rejected, and
    // the credential is flagged in the database.
    const replay = await loginWithPasskey(account, credential, 1);
    assert.equal(replay.status, 401);
    assert.deepEqual(replay.data, { error: "Invalid email or password.", code: "INVALID_CREDENTIALS" });
    const flagged = await database.pool.query(
        "SELECT flagged_at FROM user_passkeys WHERE id = $1", [stored.id]);
    assert.ok(flagged.rows[0].flagged_at);
    // Even a forward counter cannot revive a flagged credential.
    const forward = await loginWithPasskey(account, credential, 2);
    assert.equal(forward.status, 401);
    // The flagged credential can be removed with the password, and
    // the account is not stranded: password login still works.
    const session = await login(account.email);
    assert.equal(session.status, 200);
    const removed = await fetch(`${worker.url}/api/auth/passkeys/${stored.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.data.token}` },
        body: JSON.stringify({ password }),
        signal: AbortSignal.timeout(10000),
    });
    assert.equal(removed.status, 204);
    assert.equal((await login(account.email)).status, 200);
});

test("rename and remove work, and removal ends passkey login but not password login", async () => {
    const account = await createUser("manage");
    const credential = newCredential();
    const stored = await registerCredential(account, "Work laptop", credential);
    const session = await login(account.email);
    const renamed = await fetch(`${worker.url}/api/auth/passkeys/${stored.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.data.token}` },
        body: JSON.stringify({ label: "Home laptop" }),
        signal: AbortSignal.timeout(10000),
    });
    assert.equal(renamed.status, 200);
    assert.equal((await renamed.json()).label, "Home laptop");
    const badDelete = await fetch(`${worker.url}/api/auth/passkeys/${stored.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.data.token}` },
        body: JSON.stringify({ password: "wrong-password" }),
        signal: AbortSignal.timeout(10000),
    });
    assert.equal(badDelete.status, 401);
    const removed = await fetch(`${worker.url}/api/auth/passkeys/${stored.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.data.token}` },
        body: JSON.stringify({ password }),
        signal: AbortSignal.timeout(10000),
    });
    assert.equal(removed.status, 204);
    const noCredentials = await post("passkeys/login/options", null, { email: account.email });
    assert.equal(noCredentials.status, 200);
    assert.deepEqual(noCredentials.data.allowCredentials, []);
    assert.equal((await login(account.email)).status, 200);
});

// Phase 2 item 7: a passkey login records its device exactly like a
// password login. Before the fix, recordLoginDevice ran only on the
// password path, so passkey accounts got no new-device detection,
// audit event, or notification email.
test("passkey login from a new device records it and emits login.new_device once", async () => {
    const account = await createUser("device");
    const credential = newCredential();
    await registerCredential(account, "Device phone", credential);
    const events = async () => (await database.pool.query(
        "SELECT id FROM security_events WHERE user_id = $1 AND kind = 'login.new_device'", [account.id])).rows.length;
    const devices = async () => (await withUser(database.pool, account.id, (client) => client.query(
        "SELECT id FROM known_login_devices WHERE user_id = $1", [account.id]))).rows.length;
    const eventsBefore = await events();
    const devicesBefore = await devices();
    const loggedIn = await loginWithPasskey(account, credential, 1, { "User-Agent": "PasskeyDeviceTest/1.0" });
    assert.equal(loggedIn.status, 200, JSON.stringify(loggedIn.data));
    assert.equal(await events(), eventsBefore + 1);
    assert.equal(await devices(), devicesBefore + 1);
    // The same device again: session issued, no second event.
    const again = await loginWithPasskey(account, credential, 2, { "User-Agent": "PasskeyDeviceTest/1.0" });
    assert.equal(again.status, 200, JSON.stringify(again.data));
    assert.equal(await events(), eventsBefore + 1);
    assert.equal(await devices(), devicesBefore + 1);
});

// Phase 8 passkey-removal review: removal revokes every other
// session in the delete transaction (current kept), a foreign id is
// the same 404 as an unknown id, and register/remove each send
// exactly one owner notification email.
test("removal revokes other sessions, keeps current, cross-user is 404, one email each", async () => {
    const account = await createUser("removal-effects");
    const other = await createUser("removal-effects-other");
    const credential = newCredential();
    // Passkey subjects only: the setup logins also send new-device
    // emails to the same stub, which are not this test's subject.
    const emailsFor = (address) => deliveredEmails.filter(
        (email) => email.to === address && email.subject.includes("passkey"));
    const stored = await registerCredential(account, "Removal phone", credential);
    assert.deepEqual(emailsFor(account.email).map((email) => email.subject),
        ["A passkey was added to your Gnosis account"]);

    const current = await login(account.email);
    const victim = await login(account.email);
    assert.equal(current.status, 200);
    assert.equal(victim.status, 200);
    assert.equal(await profile(victim.data.token), 200);

    // Another account cannot remove it: same 404 as an unknown id,
    // and the credential and sessions are untouched.
    const otherSession = await login(other.email);
    assert.equal(otherSession.status, 200);
    const crossed = await fetch(`${worker.url}/api/auth/passkeys/${stored.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${otherSession.data.token}` },
        body: JSON.stringify({ password }),
        signal: AbortSignal.timeout(10000),
    });
    assert.equal(crossed.status, 404);
    assert.equal((await crossed.json()).code, "PASSKEY_NOT_FOUND");
    assert.equal(await profile(victim.data.token), 200);
    assert.equal(emailsFor(account.email).length, 1);

    const removed = await fetch(`${worker.url}/api/auth/passkeys/${stored.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${current.data.token}` },
        body: JSON.stringify({ password }),
        signal: AbortSignal.timeout(10000),
    });
    assert.equal(removed.status, 204);
    // The other session is revoked; the removing session stays live.
    assert.equal(await profile(victim.data.token), 403);
    assert.equal(await profile(current.data.token), 200);
    assert.deepEqual(emailsFor(account.email).map((email) => email.subject), [
        "A passkey was added to your Gnosis account",
        "A passkey was removed from your Gnosis account",
    ]);
});
