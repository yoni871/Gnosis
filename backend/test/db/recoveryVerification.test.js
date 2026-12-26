const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

// Explicit isolation also protects direct node --test invocations: these
// tests use synthetic bundles and fixture rows only, never a real
// database, bundle, or key.
process.env.GNOSIS_TEST_ISOLATION = "1";

const { PROJECTS, REQUIRED_TABLES, sealBuffer } =
    require("../../scripts/db/encrypted-backup");
const {
    assessManifest,
    computeRecoveryPoint,
    verifyBundleIntegrity,
} = require("../../scripts/db/verify-backup-integrity");
const {
    evaluateStructural,
    resolveTargets,
    summarizeTimings,
} = require("../../scripts/db/recovery-rehearsal");

const KEY = crypto.createHash("sha256").update("synthetic-test-key").digest();
const WRONG_KEY = crypto.createHash("sha256").update("synthetic-wrong-key").digest();
const CHECKED_AT = {
    app: "2026-12-19T00:00:00.000Z",
    bible: "2026-12-19T00:02:00.000Z",
    commentary: "2026-12-19T00:05:00.000Z",
};
const NOW = Date.parse("2026-12-19T06:00:00.000Z");

function manifestFor(artifacts, overrides = {}) {
    const projects = {};
    for (const project of PROJECTS) {
        const counts = {};
        for (const table of REQUIRED_TABLES[project]) counts[table] = "3";
        projects[project] = {
            file: `${project}.dump.gnb`,
            sha256: crypto.createHash("sha256").update(artifacts[project]).digest("hex"),
            checkedAt: CHECKED_AT[project],
            counts,
            forced: project === "app" ? ["notes"] : [],
        };
    }
    return {
        format: 1,
        createdAt: "2026-12-19T00:06:00.000Z",
        projects,
        ...overrides,
    };
}

async function writeBundle(t, { manifestOverrides = {}, omitProjects = [], key = KEY } = {}) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gnosis-recovery-test-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const artifacts = {};
    for (const project of PROJECTS) {
        artifacts[project] = sealBuffer(
            Buffer.from(`synthetic ${project} archive bytes`), key);
        if (!omitProjects.includes(project)) {
            await fs.writeFile(path.join(dir, `${project}.dump.gnb`), artifacts[project]);
        }
    }
    const manifest = manifestFor(artifacts, manifestOverrides);
    await fs.writeFile(
        path.join(dir, "manifest.gnb"),
        sealBuffer(Buffer.from(JSON.stringify(manifest)), key));
    return { dir, manifest, artifacts };
}

const failures = (outcome) =>
    outcome.results.filter((entry) => entry.status === "FAIL");

test("complete synthetic bundle passes integrity verification", async (t) => {
    const { dir } = await writeBundle(t);
    const outcome = await verifyBundleIntegrity(dir, KEY, { now: NOW });
    assert.equal(outcome.exitCode, 0, JSON.stringify(failures(outcome)));
    assert.equal(outcome.recoveryPointMs, Date.parse(CHECKED_AT.app));
    assert.equal(outcome.skewMs, 5 * 60 * 1000);
    assert.equal(outcome.ageMs, 6 * 60 * 60 * 1000);
    for (const project of PROJECTS) {
        assert.ok(outcome.artifacts[project].plaintextBytes > 0);
        assert.match(outcome.artifacts[project].ciphertextSha256, /^[a-f0-9]{64}$/);
    }
});

test("tampered artifact fails checksum and authentication", async (t) => {
    const { dir } = await writeBundle(t);
    const file = path.join(dir, "app.dump.gnb");
    const bytes = await fs.readFile(file);
    bytes[bytes.length - 20] ^= 1; // inside ciphertext, before the tag
    await fs.writeFile(file, bytes);
    const outcome = await verifyBundleIntegrity(dir, KEY, { now: NOW });
    assert.equal(outcome.exitCode, 1);
    assert.ok(failures(outcome).some(
        (entry) => entry.scope === "app" && entry.check === "artifact authentication"));
});

test("truncated artifact fails closed", async (t) => {
    const { dir } = await writeBundle(t);
    const file = path.join(dir, "bible.dump.gnb");
    const bytes = await fs.readFile(file);
    await fs.writeFile(file, bytes.subarray(0, bytes.length - 10));
    const outcome = await verifyBundleIntegrity(dir, KEY, { now: NOW });
    assert.equal(outcome.exitCode, 1);
    assert.ok(failures(outcome).some((entry) => entry.scope === "bible"));
});

test("wrong key fails manifest authentication with no partial detail", async (t) => {
    const { dir } = await writeBundle(t);
    const outcome = await verifyBundleIntegrity(dir, WRONG_KEY, { now: NOW });
    assert.equal(outcome.exitCode, 1);
    assert.equal(outcome.manifest, null);
    assert.equal(failures(outcome).length, 1);
    assert.equal(failures(outcome)[0].check, "manifest authentication");
});

test("missing project artifact fails completeness", async (t) => {
    const { dir } = await writeBundle(t, { omitProjects: ["commentary"] });
    const outcome = await verifyBundleIntegrity(dir, KEY, { now: NOW });
    assert.equal(outcome.exitCode, 1);
    assert.ok(failures(outcome).some(
        (entry) => entry.scope === "commentary"
            && entry.check === "artifact authentication"));
});

test("manifest omitting a project fails project completeness", async (t) => {
    const { dir, manifest } = await writeBundle(t);
    delete manifest.projects.commentary;
    await fs.writeFile(
        path.join(dir, "manifest.gnb"),
        sealBuffer(Buffer.from(JSON.stringify(manifest)), KEY));
    const outcome = await verifyBundleIntegrity(dir, KEY, { now: NOW });
    assert.equal(outcome.exitCode, 1);
    assert.ok(failures(outcome).some(
        (entry) => entry.check === "project completeness"));
});

test("manifest omitting a required table fails", async (t) => {
    const { dir, manifest } = await writeBundle(t);
    delete manifest.projects.app.counts.notes;
    await fs.writeFile(
        path.join(dir, "manifest.gnb"),
        sealBuffer(Buffer.from(JSON.stringify(manifest)), KEY));
    const outcome = await verifyBundleIntegrity(dir, KEY, { now: NOW });
    assert.equal(outcome.exitCode, 1);
    assert.ok(failures(outcome).some(
        (entry) => entry.scope === "app" && entry.check === "required tables"));
});

test("over-age bundle fails the RPO gate; within-age passes", async (t) => {
    const { dir } = await writeBundle(t);
    const over = await verifyBundleIntegrity(dir, KEY, {
        now: NOW, maxAgeMs: 5 * 60 * 60 * 1000,
    });
    assert.equal(over.exitCode, 1);
    assert.ok(failures(over).some((entry) => entry.check === "bundle age"));
    const within = await verifyBundleIntegrity(dir, KEY, {
        now: NOW, maxAgeMs: 7 * 60 * 60 * 1000,
    });
    assert.equal(within.exitCode, 0);
});

test("future recovery point fails bundle age", () => {
    const artifacts = Object.fromEntries(
        PROJECTS.map((p) => [p, sealBuffer(Buffer.from("x"), KEY)]));
    const manifest = manifestFor(artifacts);
    const assessed = assessManifest(manifest, {
        now: Date.parse("2026-12-18T00:00:00.000Z"),
    });
    assert.ok(assessed.results.some(
        (entry) => entry.status === "FAIL" && entry.check === "bundle age"));
});

test("recovery point is the oldest snapshot; skew is the spread", () => {
    const artifacts = Object.fromEntries(
        PROJECTS.map((p) => [p, sealBuffer(Buffer.from("x"), KEY)]));
    const { recoveryPointMs, skewMs } = computeRecoveryPoint(manifestFor(artifacts));
    assert.equal(recoveryPointMs, Date.parse(CHECKED_AT.app));
    assert.equal(skewMs, 5 * 60 * 1000);
    const broken = manifestFor(artifacts);
    broken.projects.bible.checkedAt = "not-a-timestamp";
    assert.equal(computeRecoveryPoint(broken).recoveryPointMs, null);
});

test("RTO summary computes phases and per-project durations", () => {
    const timings = summarizeTimings({
        start: 1000,
        integrityDone: 3000,
        restoreDone: 13000,
        verifiedDone: 15000,
        projectRestoreStart: { app: 3000, bible: 8000, commentary: 11000 },
        projectRestored: { app: 8000, bible: 11000, commentary: 13000 },
        projectVerifyStart: { app: 13000, bible: 13500, commentary: 13000 },
        projectVerified: { app: 13500, bible: 14000, commentary: 14500 },
    });
    assert.equal(timings.integrityMs, 2000);
    assert.equal(timings.restoreMs, 10000);
    assert.equal(timings.postRestoreVerifyMs, 2000);
    assert.equal(timings.rtoMs, 14000);
    assert.equal(timings.projects.app.restoreMs, 5000);
    assert.equal(timings.projects.commentary.verifyMs, 1500);
    assert.equal(summarizeTimings({ start: 0 }).rtoMs, null);
});

test("rehearsal targets refuse non-loopback and duplicates", () => {
    const loopback = (db) => `postgresql://restore:synthetic@127.0.0.1:55433/${db}`;
    const env = {
        GNOSIS_RESTORE_APP_URL: loopback("app_target"),
        GNOSIS_RESTORE_BIBLE_URL: loopback("bible_target"),
        GNOSIS_RESTORE_COMMENTARY_URL: loopback("commentary_target"),
    };
    assert.equal(resolveTargets(env).runtime, null);
    assert.throws(() => resolveTargets({
        ...env,
        GNOSIS_RESTORE_APP_URL:
            "postgresql://restore:synthetic@db.example.invalid/app_target",
    }), /loopback/);
    assert.throws(() => resolveTargets({
        ...env, GNOSIS_RESTORE_BIBLE_URL: loopback("app_target"),
    }), /distinct/);
    assert.throws(() => resolveTargets({
        ...env,
        GNOSIS_REHEARSAL_RUNTIME_APP_URL: loopback("app_target"),
    }), /all three/);
    assert.throws(() => resolveTargets({
        ...env,
        GNOSIS_REHEARSAL_RUNTIME_APP_URL: loopback("other_db"),
        GNOSIS_REHEARSAL_RUNTIME_BIBLE_URL: loopback("bible_target"),
        GNOSIS_REHEARSAL_RUNTIME_COMMENTARY_URL: loopback("commentary_target"),
    }), /same loopback database/);
});

function cleanStructuralRows() {
    const { RLS_TABLES } = require("../../scripts/db/verify-database-security");
    return {
        publicGrants: [],
        defaultAclGrants: [],
        rlsTables: RLS_TABLES.map((table_name) => ({
            table_name,
            table_owner: "restore_admin",
            rls_enabled: true,
            rls_forced: true,
            policy_count: 1,
        })),
    };
}

test("structural post-restore checks pass on a clean restored App", () => {
    const results = evaluateStructural(
        cleanStructuralRows(), "app", { forced: ["notes"] });
    assert.deepEqual(results.filter((e) => e.status === "FAIL"), []);
});

test("structural checks catch PUBLIC grants, default ACLs, lost FORCE", () => {
    const rows = cleanStructuralRows();
    rows.publicGrants = [{
        table_name: "notes", column_name: null, privilege_type: "SELECT",
    }];
    rows.defaultAclGrants = [{
        owner: "restore_admin", grantee_name: "PUBLIC", privilege_type: "SELECT",
    }];
    rows.rlsTables = rows.rlsTables.map((row) =>
        row.table_name === "notes" ? { ...row, rls_forced: false } : row);
    const results = evaluateStructural(rows, "app", { forced: ["notes"] });
    const failed = results.filter((e) => e.status === "FAIL")
        .map((e) => e.check);
    assert.ok(failed.includes("post-restore PUBLIC grants"));
    assert.ok(failed.includes("post-restore default privileges"));
    assert.ok(failed.includes("post-restore row-level security"));
    assert.ok(failed.includes("post-restore FORCE RLS vs manifest"));
});

test("structural checks catch a missing RLS table and missing policy", () => {
    const rows = cleanStructuralRows();
    rows.rlsTables = rows.rlsTables
        .filter((row) => row.table_name !== "user_mfa")
        .map((row) => row.table_name === "bookmarks"
            ? { ...row, policy_count: 0 } : row);
    const results = evaluateStructural(rows, "app", { forced: [] });
    const details = results.filter((e) => e.status === "FAIL")
        .map((e) => e.detail).join("\n");
    assert.match(details, /user_mfa is missing/);
    assert.match(details, /bookmarks: no RLS policy/);
});
