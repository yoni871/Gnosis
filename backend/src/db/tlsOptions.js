// Shared database TLS policy for the application pools and the
// operator scripts that connect with a configured URL
// (scripts/security-alerts.js, scripts/send-legal-notice.js,
// scripts/gen-catalog-delta.js, scripts/migrations/config.js,
// scripts/db/verify-database-security.js). One rule, one place:
// remote hosts must use verified TLS whatever the connection string
// says, and a URL that asks for anything weaker — or that could make
// the actual connection differ from the validated one — fails
// closed before any connection is attempted.
//
// Why parse-and-rebuild, not just an explicit ssl option: pg parses
// the connection string AFTER explicit client options
// (Object.assign({}, config, parse(connectionString))), so anything
// parse() returns overwrites the explicit option. Demonstrated on
// pg 8.23.1 / pg-connection-string 2.14.1:
//   - any non-empty sslmode discards an explicit
//     ssl: { rejectUnauthorized: true } (disable -> plaintext,
//     no-verify -> unverified, require/prefer/verify-ca/verify-full
//     -> {} which verifies only by Node's current default and is
//     scheduled to weaken for prefer/require/verify-ca in pg v9);
//   - duplicate query parameters diverge: URLSearchParams.get()
//     returns the FIRST value while pg acts on the LAST, so
//     ?sslmode=verify-full&sslmode=no-verify passed a first-value
//     guard and connected unverified;
//   - override parameters (host, port, user, password, options,
//     sslrootcert/sslcert/sslkey, ssl, sslnegotiation, replication,
//     ...) redirect the target or replace the trust anchor after
//     validation — including redirecting a nominally loopback-only
//     helper to a remote host via ?host=.
// So this module validates the raw parameter list itself (counting
// occurrences, allowlist only) and secureConnectionConfig() returns
// explicit client fields. Callers must never pass the original
// connection string to pg.
//
// sslmode policy for remote hosts:
//   - disable, no-verify, allow: refused (plaintext, unverified, or
//     plaintext-first semantics).
//   - uselibpqcompat=true with prefer/require/verify-ca: refused
//     (libpq semantics: unverified or identity-unchecked).
//   - require, verify-ca, verify-full, or absent: accepted ONLY by
//     normalization — the parameter is stripped and
//     ssl: { rejectUnauthorized: true } is forced, so certificate
//     AND hostname verification are guaranteed by this code, not by
//     pg's current alias behavior. Neon-style sslmode=require URLs
//     therefore keep working and are upgraded to verify-full
//     semantics (owner direction 2026-12-20, path (a): explicit
//     guarantee, not current-pg alias behavior; path (b) env
//     normalization to verify-full remains available — see
//     docs/DatabaseTlsPolicy.md).
//   - prefer: refused. Its semantics permit plaintext fallback;
//     unlike require it is not needed by Neon-style URLs.
//   - unknown or case-variant values (NO-VERIFY, Disable, ...):
//     refused, so validation and parser semantics cannot drift.
// Loopback stays plain (local development and tests use a
// certificate-less local database), but duplicate/override
// parameters are refused there too: they can redirect a loopback
// URL to a remote host. Error messages name the offending
// parameter/mode only — never the URL, which carries credentials.
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

// The only query parameters a configured database URL may carry.
// Everything else is refused, including every parameter pg honors
// that could redirect the connection or replace the trust anchor:
// host, hostaddr, port, user, password, database, dbname, options,
// ssl, sslnegotiation, sslrootcert, sslcert, sslkey, sslpassword,
// sslcrl, sslcrldir, sslsni, sslcompression, service, passfile,
// replication, client_encoding, statement_timeout, lock_timeout,
// query_timeout, idle_in_transaction_session_timeout,
// fallback_application_name, target_session_attrs,
// load_balance_mode, gssencmode, krbsrvname, keepalives,
// keepalives_idle, ssl_min/max_protocol_version, protocol_version,
// min/max_protocol_version, and any future/unknown parameter.
// channel_binding and connect_timeout are accepted for Neon-style
// URLs; node-postgres ignores both, so they are validated and then
// dropped (connect_timeout is mapped to connectionTimeoutMillis).
const ALLOWED_PARAMS = new Set([
    "application_name",
    "channel_binding",
    "connect_timeout",
    "sslmode",
    "uselibpqcompat",
]);

const KNOWN_SSLMODES = new Set([
    "disable", "allow", "prefer", "require",
    "verify-ca", "verify-full", "no-verify",
]);
const REFUSED_REMOTE_SSLMODES = new Set(["disable", "no-verify", "allow", "prefer"]);
const LIBPQ_WEAKENING_MODES = new Set(["prefer", "require", "verify-ca"]);
const KNOWN_CHANNEL_BINDING = new Set(["prefer", "require"]);

function parseDatabaseUrl(url) {
    try {
        return new URL(url);
    } catch {
        throw new Error("Invalid database connection URL.");
    }
}

function isLoopbackHost(hostname) {
    return LOOPBACK_HOSTS.has(String(hostname || "").replace(/^\[|\]$/g, "").toLowerCase());
}

// Validate the raw query parameter list: allowlist only, no
// duplicates (pg acts on the last value; a first-value check is a
// bypass), and value checks for the parameters that carry policy.
// Returns a Map of parameter name to its single value.
function validatedParams(parsed) {
    const params = new Map();
    for (const [key, value] of parsed.searchParams) {
        if (!ALLOWED_PARAMS.has(key)) {
            throw new Error(
                `Refusing a database connection with unsupported connection parameter ${key}: ` +
                "it could redirect the connection or replace the TLS trust anchor."
            );
        }
        if (params.has(key)) {
            throw new Error(
                `Refusing a database connection with duplicate connection parameter ${key}: ` +
                "duplicated parameters can bypass TLS validation."
            );
        }
        params.set(key, value);
    }
    const sslmode = params.get("sslmode");
    if (sslmode !== undefined && !KNOWN_SSLMODES.has(sslmode)) {
        throw new Error(
            "Refusing a database connection with an unrecognized sslmode value: " +
            "use sslmode=verify-full for remote hosts."
        );
    }
    const libpqCompat = params.get("uselibpqcompat");
    if (libpqCompat !== undefined && libpqCompat !== "true" && libpqCompat !== "false") {
        throw new Error(
            "Refusing a database connection with an unrecognized uselibpqcompat value."
        );
    }
    const channelBinding = params.get("channel_binding");
    if (channelBinding !== undefined && !KNOWN_CHANNEL_BINDING.has(channelBinding)) {
        throw new Error(
            "Refusing a database connection with channel_binding other than prefer or require."
        );
    }
    const connectTimeout = params.get("connect_timeout");
    if (connectTimeout !== undefined && !/^\d+$/.test(connectTimeout)) {
        throw new Error(
            "Refusing a database connection with a non-numeric connect_timeout."
        );
    }
    const applicationName = params.get("application_name");
    if (applicationName !== undefined
        && (applicationName.length > 128 || /[\u0000-\u001f\u007f]/.test(applicationName))) {
        throw new Error(
            "Refusing a database connection with an invalid application_name."
        );
    }
    return params;
}

function assertRemoteTlsPolicy(params) {
    const sslmode = params.get("sslmode");
    if (REFUSED_REMOTE_SSLMODES.has(sslmode)) {
        throw new Error(
            `Refusing a database connection with sslmode=${sslmode}: ` +
            "remote hosts must verify the server certificate."
        );
    }
    if (params.get("uselibpqcompat") === "true" && LIBPQ_WEAKENING_MODES.has(sslmode)) {
        throw new Error(
            `Refusing a database connection with uselibpqcompat=true and sslmode=${sslmode}: ` +
            "remote hosts must verify the server certificate."
        );
    }
}

// Validate a configured URL and return the TLS options for it.
// Callers that still pass the original connection string to pg are
// protected against duplicates/overrides by this validation, but
// should prefer secureConnectionConfig(), which removes the string
// (and its sslmode) from pg's hands entirely.
function tlsOptionsFor(url) {
    const parsed = parseDatabaseUrl(url);
    const params = validatedParams(parsed);
    if (isLoopbackHost(parsed.hostname)) return {};
    assertRemoteTlsPolicy(params);
    return { ssl: { rejectUnauthorized: true } };
}

function decodeComponent(value) {
    try {
        return decodeURIComponent(value);
    } catch {
        throw new Error("Invalid database connection URL.");
    }
}

// Parse a configured URL once, validate it, and return explicit pg
// client fields. The original connection string is never passed to
// pg, so no query parameter can override the validated target or
// TLS configuration. Remote hosts always get verified TLS
// (rejectUnauthorized: true, hostname checked by Node against the
// host below); loopback gets ssl: false explicitly, so PGSSLMODE
// or similar environment fallback cannot change either outcome.
function secureConnectionConfig(url) {
    const parsed = parseDatabaseUrl(url);
    if (!["postgres:", "postgresql:"].includes(parsed.protocol)) {
        throw new Error("Invalid database connection URL: PostgreSQL URL required.");
    }
    const params = validatedParams(parsed);
    const host = parsed.hostname.replace(/^\[|\]$/g, "");
    if (!host) {
        throw new Error("Invalid database connection URL: explicit host required.");
    }
    const loopback = isLoopbackHost(host);
    if (!loopback) assertRemoteTlsPolicy(params);
    const config = {
        host,
        port: parsed.port ? Number(parsed.port) : 5432,
        ssl: loopback ? false : { rejectUnauthorized: true },
    };
    if (parsed.username) config.user = decodeComponent(parsed.username);
    if (parsed.password) config.password = decodeComponent(parsed.password);
    const database = decodeComponent(parsed.pathname.replace(/^\//, ""));
    if (database) config.database = database;
    if (params.has("application_name")) {
        config.application_name = params.get("application_name");
    }
    if (params.has("connect_timeout")) {
        config.connectionTimeoutMillis = Number(params.get("connect_timeout")) * 1000;
    }
    return config;
}

// TLS options for the DB_* fallback path (no URL): a remote
// DB_HOST gets the same verified TLS as a remote URL; loopback
// stays plain. ssl is always explicit so environment fallback
// (PGSSLMODE) cannot weaken or redirect the connection.
function tlsOptionsForHost(hostname) {
    const host = String(hostname || "localhost").trim();
    if (!host || /[\s,@/]/.test(host)) {
        throw new Error("Refusing a database connection with an invalid DB_HOST.");
    }
    return isLoopbackHost(host) ? { ssl: false } : { ssl: { rejectUnauthorized: true } };
}

// Guard for disposable-test-database helpers that drop and rebuild
// the public schema (scripts/gen-catalog-delta.js): the target must
// be loopback, validated before any client is constructed, so a
// misconfigured URL can never reach a real database. Duplicate and
// override parameters (e.g. ?host=<remote>) are refused as well:
// the URL hostname alone does not prove where pg would connect.
// Throws with a clear error naming the variable, never the URL.
function assertLoopbackDatabaseUrl(url, envName) {
    if (!url) {
        throw new Error(`${envName} is required and must point at a disposable loopback test database.`);
    }
    const parsed = parseDatabaseUrl(url);
    validatedParams(parsed);
    if (!isLoopbackHost(parsed.hostname)) {
        throw new Error(
            `Refusing to run: ${envName} does not point at a loopback host. ` +
            "This helper drops and rebuilds the public schema and must only " +
            "ever target a disposable local test database."
        );
    }
}

module.exports = {
    LOOPBACK_HOSTS,
    ALLOWED_PARAMS,
    tlsOptionsFor,
    secureConnectionConfig,
    tlsOptionsForHost,
    assertLoopbackDatabaseUrl,
    isLoopbackHost,
};
