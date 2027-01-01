const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// Explicit isolation also protects direct node --test invocations. The
// verifier must never read a developer .env or dial a real database here.
process.env.GNOSIS_TEST_ISOLATION = "1";

const {
    EXPECTED_SENSITIVE_UPDATE_PAIRS,
    RLS_TABLES,
    evaluateSnapshot,
} = require("../../scripts/db/verify-database-security");

function target(projects) {
    return {
        projects,
        scope: projects.join("+"),
        url: "postgresql://runtime@ep-app.example.invalid:5432/neondb",
        host: "ep-app.example.invalid",
        database: "neondb",
        role: "runtime",
        loopback: false,
        targetKey: "ep-app.example.invalid/neondb",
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
        memberships: [],
        publicGrants: [],
        publicFunctionExecute: [],
        publicDatabaseAcl: [],
        defaultAclGrants: [],
        columnUpdatePairs: [],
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

function failures(results, check) {
    return results.filter((entry) =>
        entry.status === "FAIL" && (!check || entry.check === check));
}

test("PUBLIC EXECUTE on a search-vector trigger function is a finding", () => {
    const results = evaluateSnapshot(cleanSnapshot({
        publicFunctionExecute: [{
            function_name: "update_bible_search_vector",
            arguments: "",
        }],
    }), target(["app"]));
    const found = failures(results, "PUBLIC function EXECUTE");
    assert.equal(found.length, 1);
    assert.match(found[0].detail, /update_bible_search_vector\(\)/);
});

test("no PUBLIC function EXECUTE passes", () => {
    const results = evaluateSnapshot(cleanSnapshot(), target(["bible"]));
    const entry = results.find((row) => row.check === "PUBLIC function EXECUTE");
    assert.equal(entry.status, "PASS");
});

test("PostgreSQL-default PUBLIC database/schema rights are findings", () => {
    const results = evaluateSnapshot(cleanSnapshot({
        publicDatabaseAcl: [
            { object_kind: "database", object_name: "neondb", privilege_type: "CONNECT" },
            { object_kind: "database", object_name: "neondb", privilege_type: "TEMPORARY" },
            { object_kind: "schema", object_name: "public", privilege_type: "USAGE" },
        ],
    }), target(["app"]));
    const found = failures(results, "PUBLIC database/schema rights");
    assert.equal(found.length, 3);
    assert.match(found[0].detail, /CONNECT on database neondb/);
    assert.match(found[2].detail, /USAGE on schema public/);
});

test("the excess-pair Preview shape fails Q4b; the converted 20-pair shape passes", () => {
    const excess = [
        "user_mfa.created_at",
        "user_mfa.user_id",
        "mfa_recovery_codes.id",
        "mfa_recovery_codes.user_id",
        "mfa_recovery_codes.code_hash",
        "mfa_recovery_codes.code_salt",
        "mfa_recovery_codes.created_at",
    ];
    const toRows = (pairs) => pairs.map((pair) => {
        const [table_name, column_name] = pair.split(".");
        return { table_name, column_name };
    });

    const before = evaluateSnapshot(cleanSnapshot({
        columnUpdatePairs: toRows([...EXPECTED_SENSITIVE_UPDATE_PAIRS, ...excess]),
    }), target(["app"]));
    assert.equal(failures(before, "sensitive UPDATE pairs").length, excess.length);

    const after = evaluateSnapshot(cleanSnapshot({
        columnUpdatePairs: toRows([...EXPECTED_SENSITIVE_UPDATE_PAIRS]),
    }), target(["app"]));
    assert.equal(failures(after).length, 0);
    const entry = after.find((row) => row.check === "sensitive UPDATE pairs");
    assert.match(entry.detail, /20 of 20 expected pairs present/);
});

test("conversion migration grants exactly the Q4b user_mfa/recovery columns", () => {
    const sql = fs.readFileSync(path.resolve(
        __dirname,
        "../../../database/migrations/app/20261223000000_permission-findings.sql",
    ), "utf8");
    const up = sql.split("-- Down Migration")[0];

    const userMfaGrant = up.match(/GRANT UPDATE \(([\s\S]*?)\)'\s*\|\| ' ON public\.user_mfa/);
    assert.ok(userMfaGrant, "user_mfa column grant present");
    const granted = [...userMfaGrant[1].matchAll(/[a-z_]+/g)]
        .map((match) => match[0])
        .sort();
    const expected = [...EXPECTED_SENSITIVE_UPDATE_PAIRS]
        .filter((pair) => pair.startsWith("user_mfa."))
        .map((pair) => pair.slice("user_mfa.".length))
        .sort();
    assert.deepEqual(granted, expected);

    assert.match(up, /GRANT UPDATE \(used_at\) ON public\.mfa_recovery_codes/);
    assert.match(up, /REVOKE UPDATE ON public\.user_mfa FROM %I/);
    assert.match(up, /REVOKE UPDATE ON public\.mfa_recovery_codes FROM %I/);
    // Conditional on the roles existing: a no-op where they do not.
    assert.match(up, /ARRAY\['gnosis_app', 'gnosis_preview_app_next'\]/);
    assert.match(up, /REVOKE EXECUTE ON FUNCTION public\.update_bible_search_vector\(\) FROM PUBLIC/);
    assert.match(up, /REVOKE EXECUTE ON FUNCTION public\.update_commentary_search_vector\(\) FROM PUBLIC/);
    // Database-level PUBLIC rights are an operator step, not migration SQL.
    assert.doesNotMatch(up, /REVOKE (CONNECT|TEMP|USAGE)/);
});
