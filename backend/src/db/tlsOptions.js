// Shared database TLS policy for the application pools and the
// operator scripts that connect with a configured URL
// (scripts/security-alerts.js). One rule, one place: remote hosts
// must use verified TLS whatever the connection string says, and a
// URL that asks for anything weaker fails closed before any
// connection is attempted.
//
// Why refusal, not just an explicit ssl option: pg parses sslmode
// from the connection string AFTER explicit client options, so
// `sslmode=no-verify` in a configured URL silently replaces
// `ssl: { rejectUnauthorized: true }` with unverified TLS
// (demonstrated on pg 8.23 / pg-connection-string 2.14). The same
// weakening happens for `uselibpqcompat=true` combined with
// `sslmode=prefer|require|verify-ca` (libpq semantics). Bare
// prefer/require/verify-ca currently verify (pg treats them as
// verify-full aliases) and stay accepted; they are scheduled to
// weaken in pg v9, at which point this list must grow or configured
// URLs must move to sslmode=verify-full. The #539 verifier
// (scripts/db/verify-database-security.js) flags the same set.
//
// Loopback stays plain: local development and tests use a
// certificate-less local database. Error messages name the offending
// mode only — never the URL, which carries credentials.
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

function parseDatabaseUrl(url) {
    try {
        return new URL(url);
    } catch {
        throw new Error("Invalid database connection URL.");
    }
}

function isLoopbackHost(hostname) {
    return LOOPBACK_HOSTS.has(hostname.replace(/^\[|\]$/g, ""));
}

const LIBPQ_WEAKENING_MODES = new Set(["prefer", "require", "verify-ca"]);

function tlsOptionsFor(url) {
    const parsed = parseDatabaseUrl(url);
    if (isLoopbackHost(parsed.hostname)) return {};
    const sslmode = parsed.searchParams.get("sslmode");
    if (sslmode === "disable") {
        throw new Error("Refusing a database connection with sslmode=disable.");
    }
    if (sslmode === "no-verify") {
        throw new Error(
            "Refusing a database connection with sslmode=no-verify: " +
            "remote hosts must verify the server certificate."
        );
    }
    if (parsed.searchParams.get("uselibpqcompat") === "true"
        && LIBPQ_WEAKENING_MODES.has(sslmode)) {
        throw new Error(
            `Refusing a database connection with uselibpqcompat=true and sslmode=${sslmode}: ` +
            "remote hosts must verify the server certificate."
        );
    }
    return { ssl: { rejectUnauthorized: true } };
}

// Guard for disposable-test-database helpers that drop and rebuild
// the public schema (scripts/gen-catalog-delta.js): the target must
// be loopback, validated before any client is constructed, so a
// misconfigured URL can never reach a real database. Throws with a
// clear error naming the variable, never the URL.
function assertLoopbackDatabaseUrl(url, envName) {
    if (!url) {
        throw new Error(`${envName} is required and must point at a disposable loopback test database.`);
    }
    const parsed = parseDatabaseUrl(url);
    if (!isLoopbackHost(parsed.hostname)) {
        throw new Error(
            `Refusing to run: ${envName} does not point at a loopback host. ` +
            "This helper drops and rebuilds the public schema and must only " +
            "ever target a disposable local test database."
        );
    }
}

module.exports = { LOOPBACK_HOSTS, tlsOptionsFor, assertLoopbackDatabaseUrl };
