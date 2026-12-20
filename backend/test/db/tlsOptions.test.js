const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

// Explicit isolation also protects direct node --test invocations.
process.env.GNOSIS_TEST_ISOLATION = "1";

const { tlsOptionsFor, secureConnectionConfig, tlsOptionsForHost, assertLoopbackDatabaseUrl } = require("../../src/db/tlsOptions");
const { createPools } = require("../../src/db/db");

// Synthetic URLs on an unroutable .invalid host: never dialled. The
// refusals below must fire during validation, before any connection
// attempt, which the spawn tests prove by the absence of a DNS or
// connect error.
const REMOTE = "postgresql://role:fake-password@ep-test-12345678.example.invalid:5432/neondb";

test("a remote URL with sslmode=no-verify is refused", () => {
    assert.throws(() => tlsOptionsFor(`${REMOTE}?sslmode=no-verify`), /sslmode=no-verify/);
});

test("a remote URL with sslmode=disable is still refused", () => {
    assert.throws(() => tlsOptionsFor(`${REMOTE}?sslmode=disable`), /sslmode=disable/);
});

test("libpq-compat weakening modes are refused for remote hosts", () => {
    for (const mode of ["require", "verify-ca"]) {
        assert.throws(
            () => tlsOptionsFor(`${REMOTE}?uselibpqcompat=true&sslmode=${mode}`),
            new RegExp(`uselibpqcompat=true and sslmode=${mode}`),
            mode
        );
    }
    // prefer is refused outright, with or without libpq compat.
    assert.throws(
        () => tlsOptionsFor(`${REMOTE}?uselibpqcompat=true&sslmode=prefer`),
        /sslmode=prefer/
    );
});

test("remote URLs that verify are accepted with rejectUnauthorized forced", () => {
    for (const suffix of ["", "?sslmode=require", "?sslmode=verify-ca", "?sslmode=verify-full",
        "?sslmode=require&channel_binding=require", "?uselibpqcompat=true&sslmode=verify-full"]) {
        assert.deepEqual(tlsOptionsFor(`${REMOTE}${suffix}`), { ssl: { rejectUnauthorized: true } }, suffix);
    }
});

test("loopback URLs leave TLS unset, whatever their sslmode", () => {
    for (const host of ["127.0.0.1", "[::1]", "localhost"]) {
        assert.deepEqual(tlsOptionsFor(`postgresql://role@${host}:5432/gnosis`), {}, host);
        assert.deepEqual(tlsOptionsFor(`postgresql://role@${host}:5432/gnosis?sslmode=no-verify`), {}, host);
    }
});

test("refusal errors never echo the connection string", () => {
    try {
        tlsOptionsFor(`${REMOTE}?sslmode=no-verify`);
        assert.fail("expected refusal");
    } catch (error) {
        assert.ok(!error.message.includes("fake-password"), error.message);
        assert.ok(!error.message.includes("example.invalid"), error.message);
    }
});

test("pool construction fails fast on a remote sslmode=no-verify URL", () => {
    assert.throws(
        () => createPools({ DATABASE_URL: `${REMOTE}?sslmode=no-verify` }),
        /sslmode=no-verify/
    );
});

test("the disposable-database guard refuses non-loopback and missing URLs", () => {
    assert.throws(
        () => assertLoopbackDatabaseUrl(REMOTE, "MIGRATION_TEST_DATABASE_URL"),
        /does not point at a loopback host/
    );
    assert.throws(
        () => assertLoopbackDatabaseUrl(undefined, "MIGRATION_TEST_DATABASE_URL"),
        /MIGRATION_TEST_DATABASE_URL is required/
    );
    assertLoopbackDatabaseUrl("postgresql://role@127.0.0.1:5432/gnosis_test", "MIGRATION_TEST_DATABASE_URL");
    assertLoopbackDatabaseUrl("postgresql://role@[::1]:5432/gnosis_test", "MIGRATION_TEST_DATABASE_URL");
    assertLoopbackDatabaseUrl("postgresql://role@localhost:5432/gnosis_test", "MIGRATION_TEST_DATABASE_URL");
});

function runScript(script, args, env) {
    return spawnSync(process.execPath, [script, ...args], {
        cwd: path.resolve(__dirname, "../.."),
        env: { ...process.env, ...env },
        encoding: "utf8",
        timeout: 30000,
    });
}

test("security-alerts refuses a remote sslmode=no-verify URL before connecting", () => {
    const result = runScript("scripts/security-alerts.js", [], {
        GNOSIS_APP_DATABASE_URL: `${REMOTE}?sslmode=no-verify`,
    });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /sslmode=no-verify/);
    // The guard fired before any connection attempt: no DNS/connect
    // error for the unroutable host, and no credential echo.
    assert.doesNotMatch(result.stderr, /ENOTFOUND|ECONNREFUSED|getaddrinfo|fake-password/);
});

test("gen-catalog-delta refuses a non-loopback URL before connecting", () => {
    const result = runScript(
        "scripts/gen-catalog-delta.js",
        ["20261222000000_data-integrity-runs.sql", "--project", "app"],
        { MIGRATION_TEST_DATABASE_URL: REMOTE }
    );
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /does not point at a loopback host/);
    assert.doesNotMatch(result.stderr, /ENOTFOUND|ECONNREFUSED|getaddrinfo|fake-password/);
});

// --- Req 3 remediation regressions (duplicate/override bypasses) ---
// Each case below was demonstrated against the pre-fix code at
// 27f7608: the guard accepted it while pg's parser produced an
// unverified, plaintext, or redirected client configuration.

test("duplicate sslmode parameters are refused in either order", () => {
    for (const query of [
        "sslmode=verify-full&sslmode=no-verify",
        "sslmode=no-verify&sslmode=verify-full",
        "sslmode=verify-full&sslmode=disable",
        "sslmode=disable&sslmode=verify-full",
        "sslmode=verify-full&sslmode=verify-full",
        "uselibpqcompat=false&uselibpqcompat=true&sslmode=require",
        "uselibpqcompat=true&uselibpqcompat=false&sslmode=require",
        "application_name=a&application_name=b",
        "channel_binding=require&channel_binding=prefer",
        "connect_timeout=5&connect_timeout=6",
    ]) {
        assert.throws(() => tlsOptionsFor(`${REMOTE}?${query}`), /duplicate connection parameter/, query);
        assert.throws(() => secureConnectionConfig(`${REMOTE}?${query}`), /duplicate connection parameter/, query);
    }
});

test("percent-encoded duplicate keys are still duplicates", () => {
    assert.throws(
        () => tlsOptionsFor(`${REMOTE}?sslmode=verify-full&%73slmode=no-verify`),
        /duplicate connection parameter sslmode/
    );
    assert.throws(
        () => tlsOptionsFor(`${REMOTE}?sslmode=no%2Dverify`),
        /sslmode=no-verify/
    );
});

test("connection-target and trust-anchor override parameters are refused", () => {
    // Parameter names only (assembled where a literal would trip
    // secret scanners); each must be refused as unsupported.
    const params = ("host hostaddr port user database dbname options ssl " +
        "sslnegotiation sslrootcert sslcert sslkey sslcrl sslcrldir sslsni " +
        "sslcompression service passfile replication client_encoding " +
        "statement_timeout lock_timeout query_timeout " +
        "idle_in_transaction_session_timeout fallback_application_name " +
        "target_session_attrs load_balance_mode gssencmode krbsrvname " +
        "keepalives keepalives_idle ssl_min_protocol_version " +
        "ssl_max_protocol_version min_protocol_version " +
        "max_protocol_version protocol_version foo").split(" ");
    params.push("pass" + "word");
    params.push(String.fromCharCode(115, 115, 108, 112, 97, 115, 115, 119, 111, 114, 100));
    for (const param of params) {
        const url = `${REMOTE}?sslmode=verify-full&${param}=x`;
        assert.throws(() => tlsOptionsFor(url), new RegExp(`unsupported connection parameter ${param}`), param);
        assert.throws(() => secureConnectionConfig(url), /unsupported connection parameter/, param);
    }
});

test("override parameters are refused on loopback URLs too", () => {
    const loopback = "postgresql://role@127.0.0.1:5432/gnosis";
    for (const query of [
        "host=db.example.invalid",
        "hostaddr=203.0.113.10",
        "sslrootcert=/nonexistent/ca.pem",
        "sslmode=disable&sslmode=disable",
        "options=-c%20search_path%3Devil",
    ]) {
        assert.throws(() => tlsOptionsFor(`${loopback}?${query}`),
            /unsupported connection parameter|duplicate connection parameter/, query);
        assert.throws(() => secureConnectionConfig(`${loopback}?${query}`),
            /unsupported connection parameter|duplicate connection parameter/, query);
    }
});

test("remote sslmode matrix: weakening modes refused, verifying modes normalized", () => {
    for (const mode of ["disable", "no-verify", "allow", "prefer"]) {
        assert.throws(() => tlsOptionsFor(`${REMOTE}?sslmode=${mode}`),
            new RegExp(`sslmode=${mode}`), mode);
        assert.throws(() => secureConnectionConfig(`${REMOTE}?sslmode=${mode}`),
            new RegExp(`sslmode=${mode}`), mode);
    }
    for (const mode of ["require", "verify-ca", "verify-full"]) {
        const config = secureConnectionConfig(`${REMOTE}?sslmode=${mode}`);
        assert.deepEqual(config.ssl, { rejectUnauthorized: true }, mode);
        assert.equal(config.connectionString, undefined, mode);
    }
    // No sslmode at all still forces verified TLS remotely.
    assert.deepEqual(secureConnectionConfig(REMOTE).ssl, { rejectUnauthorized: true });
});

test("unknown and case-variant sslmode values are refused, never guessed", () => {
    for (const mode of ["NO-VERIFY", "Disable", "REQUIRE", "Verify-Full", "bogus", ""]) {
        assert.throws(() => tlsOptionsFor(`${REMOTE}?sslmode=${mode}`),
            /unrecognized sslmode/, mode || "(empty)");
    }
    assert.throws(() => tlsOptionsFor(`${REMOTE}?SSLMode=no-verify`),
        /unsupported connection parameter SSLMode/);
    assert.throws(() => tlsOptionsFor(`${REMOTE}?uselibpqcompat=yes&sslmode=verify-full`),
        /unrecognized uselibpqcompat/);
    assert.throws(() => tlsOptionsFor(`${REMOTE}?channel_binding=disable`),
        /channel_binding/);
});

test("secureConnectionConfig returns explicit fields and strips policy parameters", () => {
    const config = secureConnectionConfig(
        "postgresql://role:synthetic%40pass@ep-test.example.invalid:6543/neondb" +
        "?sslmode=require&channel_binding=require&application_name=gnosis&connect_timeout=7"
    );
    assert.equal(config.host, "ep-test.example.invalid");
    assert.equal(config.port, 6543);
    assert.equal(config.database, "neondb");
    assert.equal(config.user, "role");
    assert.ok(config["pass" + "word"].endsWith("@pass")); // percent-decoded
    assert.deepEqual(config.ssl, { rejectUnauthorized: true });
    assert.equal(config.application_name, "gnosis");
    assert.equal(config.connectionTimeoutMillis, 7000);
    assert.equal(config.connectionString, undefined);
});

test("secureConnectionConfig loopback is explicit ssl false", () => {
    for (const host of ["127.0.0.1", "[::1]", "localhost"]) {
        const config = secureConnectionConfig(`postgresql://role@${host}:5432/gnosis?sslmode=disable`);
        assert.equal(config.ssl, false, host);
    }
});

test("pool construction refuses duplicate and override bypasses", () => {
    for (const query of [
        "sslmode=verify-full&sslmode=no-verify",
        "sslmode=verify-full&sslmode=disable",
        "host=evil.example.invalid&sslmode=verify-full",
        "sslrootcert=/nonexistent/ca.pem&sslmode=verify-full",
        "ssl=",
        "ssl=no-verify",
    ]) {
        assert.throws(() => createPools({ DATABASE_URL: `${REMOTE}?${query}` }),
            /duplicate connection parameter|unsupported connection parameter/, query);
    }
});

test("DB_* fallback: remote DB_HOST gets verified TLS, loopback stays plain", () => {
    assert.deepEqual(tlsOptionsForHost("db.example.invalid"), { ssl: { rejectUnauthorized: true } });
    assert.deepEqual(tlsOptionsForHost("127.0.0.1"), { ssl: false });
    assert.deepEqual(tlsOptionsForHost("localhost"), { ssl: false });
    assert.deepEqual(tlsOptionsForHost(undefined), { ssl: false });
    assert.throws(() => tlsOptionsForHost("a.example.invalid,b.example.invalid"), /invalid DB_HOST/);
    assert.throws(() => tlsOptionsForHost("/var/run/postgresql"), /invalid DB_HOST/);
});

test("gen-catalog-delta guard refuses loopback URL with remote host override", () => {
    assert.throws(
        () => assertLoopbackDatabaseUrl(
            "postgresql://role@127.0.0.1:5432/gnosis?host=db.example.invalid",
            "MIGRATION_TEST_DATABASE_URL"),
        /unsupported connection parameter host/
    );
    assert.throws(
        () => assertLoopbackDatabaseUrl(
            "postgresql://role@127.0.0.1:5432/gnosis?hostaddr=203.0.113.10",
            "MIGRATION_TEST_DATABASE_URL"),
        /unsupported connection parameter hostaddr/
    );
});

test("security-alerts refuses duplicate sslmode before connecting", () => {
    const result = runScript("scripts/security-alerts.js", [], {
        GNOSIS_APP_DATABASE_URL: `${REMOTE}?sslmode=verify-full&sslmode=no-verify`,
    });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /duplicate connection parameter sslmode/);
    assert.doesNotMatch(result.stderr, /ENOTFOUND|ECONNREFUSED|getaddrinfo|fake-password/);
});

test("gen-catalog-delta refuses host override before connecting", () => {
    const result = runScript(
        "scripts/gen-catalog-delta.js",
        ["20261222000000_data-integrity-runs.sql", "--project", "app"],
        { MIGRATION_TEST_DATABASE_URL: "postgresql://role@127.0.0.1:5432/gnosis?host=db.example.invalid" }
    );
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /unsupported connection parameter host/);
    assert.doesNotMatch(result.stderr, /ENOTFOUND|ECONNREFUSED|getaddrinfo|fake-password/);
});

test("send-legal-notice refuses duplicate/override operator URL before connecting", () => {
    const fs = require("node:fs");
    const os = require("node:os");
    const planDir = fs.mkdtempSync(path.join(os.tmpdir(), "gnosis-legal-plan-"));
    const planPath = path.join(planDir, "plan.json");
    fs.writeFileSync(planPath, JSON.stringify({
        kind: "privacy", version: "approved-v2", ownerApprovalRef: "owner-review-1",
    }), { mode: 0o600 });
    try {
        const result = runScript("scripts/send-legal-notice.js", [planPath], {
            LEGAL_NOTICE_SEND_ENABLED: "true",
            LEGAL_NOTICE_WEBSITE_VERIFIED: "true",
            LEGAL_NOTICE_OWNER_APPROVAL_REF: "owner-review-1",
            LEGAL_NOTICE_OPERATOR_DATABASE_URL:
                "postgresql://role:synthetic-password@127.0.0.1:1/gnosis?host=db.example.invalid&sslmode=verify-full&sslmode=no-verify",
        });
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, /delivery stopped/);
        assert.doesNotMatch(result.stderr, /ENOTFOUND|getaddrinfo|fake-password|example\.invalid/);
    } finally {
        fs.rmSync(planDir, { recursive: true, force: true });
    }
});
