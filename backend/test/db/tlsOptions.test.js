const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

// Explicit isolation also protects direct node --test invocations.
process.env.GNOSIS_TEST_ISOLATION = "1";

const { tlsOptionsFor, assertLoopbackDatabaseUrl } = require("../../src/db/tlsOptions");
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
    for (const mode of ["prefer", "require", "verify-ca"]) {
        assert.throws(
            () => tlsOptionsFor(`${REMOTE}?uselibpqcompat=true&sslmode=${mode}`),
            new RegExp(`uselibpqcompat=true and sslmode=${mode}`),
            mode
        );
    }
});

test("remote URLs that verify are accepted with rejectUnauthorized forced", () => {
    for (const suffix of ["", "?sslmode=require", "?sslmode=verify-full", "?sslmode=prefer"]) {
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
