const test = require("node:test");
const assert = require("node:assert/strict");

// Explicit isolation also protects direct node --test invocations. The
// verifier must never read a developer .env or dial a real database here.
process.env.GNOSIS_TEST_ISOLATION = "1";

const {
    RLS_TABLES,
    assessIsolation,
    assessTlsConfiguration,
    collectSnapshot,
    evaluateSnapshot,
    groupTargets,
    resolveProjectTargets,
    verifyDatabaseSecurity,
    verifyTarget,
} = require("../../scripts/db/verify-database-security");

const remote = (host, database = "neondb", role = "runtime") =>
    `postgresql://${role}@${host}:5432/${database}`;

function target(projects, overrides = {}) {
    return {
        projects,
        scope: projects.join("+"),
        url: remote("ep-app.example.invalid"),
        host: "ep-app.example.invalid",
        database: "neondb",
        role: "runtime",
        loopback: false,
        targetKey: "ep-app.example.invalid/neondb",
        ...overrides,
    };
}

function cleanSnapshot(overrides = {}) {
    return {
        identity: {
            session_user: "runtime",
            current_user: "runtime",
            database: "neondb",
        },
        ssl: { ssl: true },
        roles: [{
            rolname: "runtime",
            rolsuper: false,
            rolcreatedb: false,
            rolcreaterole: false,
            rolreplication: false,
            rolbypassrls: false,
        }],
        memberships: [{
            role: "runtime",
            member_of: "gnosis_app",
            member_of_superuser: false,
        }],
        publicGrants: [],
        defaultAclGrants: [],
        columnUpdatePairs: [
            { table_name: "users", column_name: "email_verified_at" },
            { table_name: "user_mfa", column_name: "enrolled" },
        ],
        writePrivileges: [],
        rlsTables: RLS_TABLES.map((tableName) => ({
            table_name: tableName,
            table_owner: "neondb_owner",
            rls_enabled: true,
            rls_forced: true,
            policy_count: 2,
        })),
        ...overrides,
    };
}

function failures(results) {
    return results.filter((entry) => entry.status === "FAIL");
}

test("project targets mirror pool fallback and grouping", () => {
    const fallback = resolveProjectTargets({ DATABASE_URL: remote("ep-one.example.invalid") });
    assert.deepEqual(fallback.map((entry) => entry.project),
        ["app", "bible", "commentary"]);
    assert.equal(groupTargets(fallback).length, 1);
    assert.deepEqual(groupTargets(fallback)[0].projects,
        ["app", "bible", "commentary"]);

    const split = resolveProjectTargets({
        GNOSIS_SPLIT_REQUIRED: "1",
        GNOSIS_APP_DATABASE_URL: remote("ep-app.example.invalid"),
        GNOSIS_BIBLE_DATABASE_URL: remote("ep-bible.example.invalid"),
        GNOSIS_COMMENTARY_DATABASE_URL: remote("ep-commentary.example.invalid"),
    });
    assert.equal(groupTargets(split).length, 3);
});

test("configuration errors exit 2 without connecting", async () => {
    let clients = 0;
    const clientFactory = () => { clients += 1; throw new Error("must not connect"); };

    assert.equal((await verifyDatabaseSecurity({
        env: {}, argv: [], clientFactory,
    })).exitCode, 2);
    assert.equal((await verifyDatabaseSecurity({
        env: { DATABASE_URL: remote("ep-one.example.invalid") },
        argv: ["--expect", "staging"],
        clientFactory,
    })).exitCode, 2);
    assert.equal((await verifyDatabaseSecurity({
        env: {
            GNOSIS_SPLIT_REQUIRED: "1",
            GNOSIS_APP_DATABASE_URL: remote("ep-app.example.invalid"),
        },
        argv: [],
        clientFactory,
    })).exitCode, 2);
    assert.equal((await verifyDatabaseSecurity({
        env: {
            DATABASE_URL:
                `${remote("ep-preview.example.invalid")}?host=ep-production.example.invalid`,
        },
        argv: [],
        clientFactory,
    })).exitCode, 2);
    assert.equal(clients, 0);
});

test("TLS assessment requires verified TLS remotely and allows loopback plain", () => {
    const targets = groupTargets(resolveProjectTargets({
        GNOSIS_APP_DATABASE_URL: remote("ep-app.example.invalid"),
        GNOSIS_BIBLE_DATABASE_URL: "postgresql://runtime@127.0.0.1:5432/neondb",
        GNOSIS_COMMENTARY_DATABASE_URL:
            `${remote("ep-commentary.example.invalid")}?sslmode=disable`,
    }));
    const results = assessTlsConfiguration(targets);
    assert.equal(results.find((entry) => entry.scope === "app").status, "PASS");
    assert.equal(results.find((entry) => entry.scope === "bible").status, "PASS");
    const disabled = results.find((entry) => entry.scope === "commentary");
    assert.equal(disabled.status, "FAIL");
    assert.match(disabled.detail, /sslmode=disable/);
});

test("isolation requires distinct split targets and honours environment markers", () => {
    const shared = resolveProjectTargets({
        GNOSIS_SPLIT_REQUIRED: "1",
        GNOSIS_APP_DATABASE_URL: remote("ep-shared.example.invalid"),
        GNOSIS_BIBLE_DATABASE_URL: remote("ep-shared.example.invalid"),
        GNOSIS_COMMENTARY_DATABASE_URL: remote("ep-other.example.invalid"),
    });
    assert.ok(failures(assessIsolation(shared,
        { GNOSIS_SPLIT_REQUIRED: "1" }, {})).some((entry) =>
        /share target/.test(entry.detail)));

    const preview = resolveProjectTargets({
        DATABASE_URL: remote("ep-preview.example.invalid"),
    });
    const marked = assessIsolation(preview, {}, {
        expect: "preview",
        previewHosts: ["ep-preview.example.invalid"],
        productionHosts: ["ep-production.example.invalid"],
    });
    assert.equal(failures(marked).length, 0);

    const contradiction = assessIsolation(preview, {}, {
        expect: "production",
        previewHosts: ["ep-preview.example.invalid"],
        productionHosts: ["ep-production.example.invalid"],
    });
    assert.ok(failures(contradiction).length > 0);

    const unverifiable = assessIsolation(preview, {}, {
        expect: "preview",
        previewHosts: [],
        productionHosts: [],
    });
    assert.ok(failures(unverifiable).some((entry) =>
        /cannot be verified/.test(entry.detail)));
});

test("a clean App snapshot passes privilege, TLS, and RLS checks", () => {
    const results = evaluateSnapshot(cleanSnapshot(), target(["app"]));
    assert.deepEqual(failures(results), []);
    assert.ok(results.some((entry) =>
        entry.check === "sensitive UPDATE pairs" && /2 of 17/.test(entry.detail)));
});

test("privilege findings cover role attributes, memberships, PUBLIC, defaults, and UPDATE pairs", () => {
    const snapshot = cleanSnapshot({
        roles: [{
            rolname: "runtime",
            rolsuper: true,
            rolcreatedb: false,
            rolcreaterole: true,
            rolreplication: false,
            rolbypassrls: true,
        }],
        memberships: [{
            role: "runtime",
            member_of: "neon_superuser",
            member_of_superuser: true,
        }],
        publicGrants: [{
            table_name: "notes",
            column_name: null,
            privilege_type: "SELECT",
        }],
        defaultAclGrants: [{
            owner: "neondb_owner",
            grantee_name: "PUBLIC",
            privilege_type: "SELECT",
        }],
        columnUpdatePairs: [
            { table_name: "users", column_name: "email" },
            { table_name: "auth_refresh_tokens", column_name: "token_hash" },
            { table_name: "users", column_name: "display_name" },
        ],
    });
    const found = failures(evaluateSnapshot(snapshot, target(["app"])));
    const details = found.map((entry) => entry.detail).join("\n");
    assert.match(details, /SUPERUSER, CREATEROLE, BYPASSRLS/);
    assert.match(details, /member of superuser-granting role neon_superuser/);
    assert.match(details, /PUBLIC holds SELECT on notes/);
    assert.match(details, /default ACL .* grants SELECT to PUBLIC/);
    assert.match(details, /UPDATE on users\.email/);
    assert.match(details, /UPDATE on auth_refresh_tokens\.token_hash/);
    assert.match(details, /unexpected UPDATE pair users\.display_name/);
});

test("RLS findings cover missing tables, FORCE, policies, and runtime ownership", () => {
    const rows = cleanSnapshot().rlsTables
        .filter((row) => row.table_name !== "user_terms_acceptances")
        .map((row) => {
            if (row.table_name === "notes") return { ...row, rls_forced: false };
            if (row.table_name === "bookmarks") return { ...row, policy_count: 0 };
            if (row.table_name === "highlights") return { ...row, table_owner: "runtime" };
            return row;
        });
    const found = failures(evaluateSnapshot(
        cleanSnapshot({ rlsTables: rows }), target(["app"])));
    const details = found.map((entry) => entry.detail).join("\n");
    assert.match(details, /user_terms_acceptances is missing/);
    assert.match(details, /notes: RLS not forced/);
    assert.match(details, /bookmarks: no RLS policy/);
    assert.match(details, /highlights: runtime role owns the table/);
});

test("distinct Bible/Commentary targets must be read-only on tables", () => {
    const snapshot = cleanSnapshot({
        writePrivileges: [{ table_name: "bible_verses", privilege_type: "UPDATE" }],
    });
    const found = failures(evaluateSnapshot(snapshot, target(["bible"])));
    assert.ok(found.some((entry) =>
        /bible runtime role holds UPDATE on bible_verses/.test(entry.detail)));
});

test("collectSnapshot runs catalog SELECTs in a read-only transaction and rolls back", async () => {
    const queries = [];
    const client = {
        async query(sql) {
            queries.push(sql);
            if (sql.includes("session_user, current_user")) {
                return { rows: [cleanSnapshot().identity] };
            }
            if (sql.includes("pg_stat_ssl")) return { rows: [{ ssl: true }] };
            if (sql.includes("FROM pg_roles") && sql.includes("rolbypassrls")) {
                return { rows: cleanSnapshot().roles };
            }
            if (sql.includes("pg_policies")) {
                return { rows: cleanSnapshot().rlsTables };
            }
            return { rows: [] };
        },
    };
    const snapshot = await collectSnapshot(client, target(["app"]));
    assert.equal(snapshot.identity.current_user, "runtime");
    assert.equal(queries[0], "BEGIN READ ONLY");
    assert.equal(queries.at(-1), "ROLLBACK");
    assert.ok(queries.every((sql) =>
        !/^\s*(INSERT|UPDATE|DELETE|ALTER|GRANT|REVOKE|CREATE|DROP)\b/i.test(sql)));
});

test("collectSnapshot rolls back when a catalog query fails", async () => {
    const queries = [];
    const client = {
        async query(sql) {
            queries.push(sql);
            if (sql.includes("pg_stat_ssl")) {
                const error = new Error("synthetic failure");
                error.code = "XX000";
                throw error;
            }
            if (sql.includes("session_user, current_user")) {
                return { rows: [cleanSnapshot().identity] };
            }
            return { rows: [] };
        },
    };
    await assert.rejects(() => collectSnapshot(client, target(["app"])), /synthetic/);
    assert.equal(queries.at(-1), "ROLLBACK");
});

test("connection failures report only a safe code, never credentials", async () => {
    const password = ["synthetic", "password"].join("-");
    const url = ["postgresql://runtime:", password,
        "@ep-app.example.invalid:5432/neondb"].join("");
    let config;
    const results = await verifyTarget(target(["app"], { url }), {
        clientFactory(received) {
            config = received;
            return {
                async connect() {
                    const error = new Error(`connect failed ${url}`);
                    error.code = "ECONNREFUSED";
                    throw error;
                },
                async end() {},
            };
        },
    });
    assert.deepEqual(config.ssl, { rejectUnauthorized: true });
    assert.equal(results[0].status, "FAIL");
    assert.match(results[0].detail, /code=ECONNREFUSED/);
    assert.ok(!JSON.stringify(results).includes(password));
    assert.ok(!JSON.stringify(results).includes(url));
});

test("sslmode=disable is a finding and no connection is attempted", async () => {
    let clients = 0;
    const outcome = await verifyDatabaseSecurity({
        env: {
            DATABASE_URL: `${remote("ep-app.example.invalid")}?sslmode=disable`,
        },
        argv: [],
        clientFactory() {
            clients += 1;
            throw new Error("must not connect");
        },
    });
    assert.equal(outcome.exitCode, 1);
    assert.equal(clients, 0);
    assert.ok(outcome.results.some((entry) =>
        entry.status === "FAIL" && /sslmode=disable/.test(entry.detail)));
});

test("certificate-weakening sslmodes are findings and no connection is attempted", async () => {
    for (const query of [
        "sslmode=no-verify",
        "uselibpqcompat=true&sslmode=require",
        "uselibpqcompat=true&sslmode=verify-ca",
    ]) {
        let clients = 0;
        const outcome = await verifyDatabaseSecurity({
            env: {
                DATABASE_URL: `${remote("ep-app.example.invalid")}?${query}`,
            },
            argv: [],
            clientFactory() {
                clients += 1;
                throw new Error("must not connect");
            },
        });
        assert.equal(outcome.exitCode, 1, query);
        assert.equal(clients, 0, query);
        assert.ok(outcome.results.some((entry) =>
            entry.status === "FAIL"
            && /must verify the server certificate/.test(entry.detail)), query);
    }
});

test("split verification connects once per distinct target and can pass", async () => {
    const connectedHosts = [];
    const clientFactory = (config) => {
        const host = config.host;
        connectedHosts.push(host);
        return {
            async connect() {},
            async end() {},
            async query(sql) {
                if (sql.includes("session_user, current_user")) {
                    return { rows: [cleanSnapshot().identity] };
                }
                if (sql.includes("pg_stat_ssl")) return { rows: [{ ssl: true }] };
                if (sql.includes("FROM pg_roles") && sql.includes("rolbypassrls")) {
                    return { rows: cleanSnapshot().roles };
                }
                if (sql.includes("pg_policies")) {
                    return { rows: cleanSnapshot().rlsTables };
                }
                if (sql.includes("has_column_privilege")) {
                    return { rows: cleanSnapshot().columnUpdatePairs };
                }
                return { rows: [] };
            },
        };
    };

    const outcome = await verifyDatabaseSecurity({
        env: {
            GNOSIS_SPLIT_REQUIRED: "1",
            GNOSIS_APP_DATABASE_URL: remote("ep-app.example.invalid"),
            GNOSIS_BIBLE_DATABASE_URL: remote("ep-bible.example.invalid"),
            GNOSIS_COMMENTARY_DATABASE_URL: remote("ep-commentary.example.invalid"),
            GNOSIS_PREVIEW_DATABASE_HOSTS:
                "ep-app.example.invalid,ep-bible.example.invalid,ep-commentary.example.invalid",
        },
        argv: ["--expect", "preview"],
        clientFactory,
    });

    assert.equal(outcome.exitCode, 0, JSON.stringify(failures(outcome.results), null, 2));
    assert.deepEqual(connectedHosts, [
        "ep-app.example.invalid",
        "ep-bible.example.invalid",
        "ep-commentary.example.invalid",
    ]);
});

test("duplicate sslmode is a FAIL finding and no connection is attempted", async () => {
    for (const query of [
        "sslmode=verify-full&sslmode=no-verify",
        "sslmode=verify-full&sslmode=disable",
        "uselibpqcompat=false&uselibpqcompat=true&sslmode=require",
    ]) {
        let clients = 0;
        const outcome = await verifyDatabaseSecurity({
            env: { DATABASE_URL: `${remote("ep-app.example.invalid")}?${query}` },
            argv: [],
            clientFactory() {
                clients += 1;
                throw new Error("must not connect");
            },
        });
        assert.equal(outcome.exitCode, 1, query);
        assert.equal(clients, 0, query);
        assert.ok(outcome.results.some((entry) =>
            entry.status === "FAIL"
            && /duplicate connection parameter/.test(entry.detail)), query);
    }
});

test("pg_stat_ssl is bounded INFO for remote hosts, never PASS proof or FAIL", () => {
    for (const ssl of [{ ssl: true }, { ssl: false }, {}]) {
        const results = evaluateSnapshot(cleanSnapshot({ ssl }), target(["app"]));
        const live = results.find((entry) => entry.check === "live TLS session");
        assert.equal(live.status, "INFO", JSON.stringify(ssl));
        assert.match(live.detail, /bounded|inconclusive/);
        assert.deepEqual(failures(results), [], JSON.stringify(ssl));
    }
});

test("verifier connects with explicit fields, never the original string", async () => {
    let config;
    const results = await verifyTarget(target(["app"], {
        url: `${remote("ep-app.example.invalid")}?sslmode=require&channel_binding=require`,
    }), {
        clientFactory(received) {
            config = received;
            return {
                async connect() {
                    const error = new Error("synthetic");
                    error.code = "ECONNREFUSED";
                    throw error;
                },
                async end() {},
            };
        },
    });
    assert.equal(config.connectionString, undefined);
    assert.equal(config.host, "ep-app.example.invalid");
    assert.deepEqual(config.ssl, { rejectUnauthorized: true });
    assert.equal(results[0].status, "FAIL");
});
