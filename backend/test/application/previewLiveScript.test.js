// Mock-server tests for backend/scripts/test-preview-live.js (Phase 9
// frozen-head soak script). Loopback only: no Preview, no database, no
// real credentials. The mock records every request so tests can prove
// the script never registers an account and cleans up its writes.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { spawn } = require("node:child_process");
const path = require("node:path");

const SCRIPT = path.join(__dirname, "..", "..", "scripts", "test-preview-live.js");
const EMAIL = "synthetic@example.invalid";
const PASSWORD = "synthetic-password-1";

const EXPECT_ENV = {
    EXPECT_BOOKS: "2", EXPECT_GEN1_VERSES: "3", EXPECT_GEN1_KJV_VERSES: "3",
    EXPECT_LORD_TOTAL: "5", EXPECT_FAITH_BIBLE_TOTAL: "2",
    EXPECT_OL_GEN1: "6", EXPECT_OL_GEN1_VERSE1: "2", EXPECT_OL_PHIL3: "4",
    EXPECT_OL_GEN2_AVAILABLE: "1", EXPECT_COMMENTARIES: "2",
    EXPECT_COMMENTARY_FAITH_MIN: "1", EXPECT_ESV_OBADIAH_VERSES: "2",
};

function startMock({ registrationEnabled = false } = {}) {
    const calls = [];
    const state = { notes: [], revoked: false, reading: null };
    const words = n => Array.from({ length: n }, () => ({ text: "w" }));
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, "http://127.0.0.1");
        const p = url.pathname;
        let body = "";
        req.on("data", c => { body += c; });
        req.on("end", () => {
            const json = body ? JSON.parse(body) : {};
            calls.push(`${req.method} ${p}`);
            const send = (status, obj) => {
                res.writeHead(status, { "Content-Type": "application/json" });
                res.end(JSON.stringify(obj));
            };
            const authed = req.headers.authorization === "Bearer tok" && !state.revoked;
            if (p === "/") return send(200, { message: "Bible commentary API is running" });
            if (p === "/api/books") return send(200, [{ id: 1, name: "Genesis" }, { id: 2, name: "Exodus" }]);
            if (p === "/api/bible/Genesis/1/BSB" || p === "/api/bible/Genesis/1/KJV" || p === "/api/bible/Genesis/1/ESV")
                return send(200, { verses: [{}, {}, {}] });
            if (p === "/api/bible/Obadiah/1/ESV") return send(200, { verses: [{}, {}] });
            if (p.startsWith("/api/bible/NoSuchBook")) return send(404, { error: "not found" });
            if (p === "/api/books/1/chapters/1/commentaries") return send(200, [{ id: 1 }]);
            if (p === "/api/search/bible")
                return url.searchParams.get("q") === "Lord"
                    ? send(200, { total: 5, results: [{}], hasMore: true })
                    : send(200, { total: 2, results: [{}, {}], hasMore: false });
            if (p === "/api/search/commentary") return send(200, [{ excerpt: "faith" }]);
            if (p === "/api/original-language/Genesis/1")
                return url.searchParams.get("endVerse")
                    ? send(200, { available: true, language: "Hebrew", verses: [{ words: words(3) }, { words: words(3) }] })
                    : send(200, { available: true, language: "Hebrew", verses: [{ words: words(2) }] });
            if (p === "/api/original-language/Philippians/3")
                return send(200, { available: true, language: "Greek", verses: [{ words: words(4) }] });
            if (p === "/api/original-language/Genesis/2")
                return send(200, { available: true, verses: [{ words: words(1) }] });
            if (p.startsWith("/api/original-language/NoSuchBook")) return send(404, { error: "not found" });
            if (p === "/api/translations")
                return send(200, ["BSB", "WEB", "ASV", "KJV"].map(abbreviation => ({ abbreviation })));
            if (p === "/api/commentaries") return send(200, [{ id: 3 }, { id: 4 }]);
            if (p === "/api/auth/registration-status") return send(200, { enabled: registrationEnabled });
            if (p === "/api/internal/data-integrity/health") return send(403, { error: "Forbidden." });
            if (p === "/api/auth/register") return send(403, { error: "closed", code: "REGISTRATION_CLOSED" });
            if (p === "/api/auth/login")
                return json.email === EMAIL && json.password === PASSWORD
                    ? send(200, { token: "tok" })
                    : send(401, { error: "Invalid email or password." });
            if (p === "/api/auth/forgot-password") return send(200, { message: "generic" });
            if (!authed) return send(req.headers.authorization ? 403 : 401, { error: "unauthorized" });
            if (p === "/api/auth/profile") return send(200, { id: 1, email: EMAIL });
            if (p === "/api/auth/mfa/status") return send(200, { enabled: false });
            if (p === "/api/auth/passkeys") return send(200, { passkeys: [] });
            if (p === "/api/auth/sessions") return send(200, { sessions: [{ id: 1, current: true }] });
            if (p === "/api/auth/logout-all") { state.revoked = true; return send(204, {}); }
            if (p === "/api/notes" && req.method === "POST") {
                if (json.bookId === 999) return send(400, { error: "Unknown book." });
                state.notes.push({ id: 11, content: json.content });
                return send(201, { id: 11 });
            }
            if (p === "/api/notes") return send(200, state.notes);
            if (p === "/api/notes/11" && req.method === "PATCH") return send(200, { id: 11 });
            if (p === "/api/notes/11" && req.method === "DELETE") {
                state.notes = state.notes.filter(n => n.id !== 11);
                return send(200, {});
            }
            if (p === "/api/bookmarks" && req.method === "POST")
                return json.bookId === 999 ? send(400, { error: "Unknown book." }) : send(201, { id: 21 });
            if (p === "/api/bookmarks/21") return send(200, { id: 21 });
            if (p === "/api/highlights" && req.method === "POST") {
                if (json.bookId === 999) return send(400, { error: "Unknown book." });
                if (json.verses.some(v => v.chapter === 1 && v.verse === 99))
                    return send(400, { error: "One or more selected verses do not exist." });
                return send(200, [{ id: 31 }, { id: 32 }]);
            }
            if (p.startsWith("/api/highlights/")) return send(200, {});
            if (p === "/api/reading-state" && req.method === "PUT") {
                if (json.bookId === 999) return send(400, { error: "The book does not exist." });
                if (json.translation === "NOPE") return send(400, { error: "The translation does not exist." });
                state.reading = { book: "Genesis", chapter_number: 1, translation: "BSB" };
                return send(200, {});
            }
            if (p === "/api/reading-state") return send(200, state.reading || {});
            return send(404, { error: `unmocked ${req.method} ${p}` });
        });
    });
    return new Promise(resolve => {
        server.listen(0, "127.0.0.1", () =>
            resolve({ server, calls, state, api: `http://127.0.0.1:${server.address().port}` }));
    });
}

function run(args, env = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [SCRIPT, ...args], {
            env: { PATH: process.env.PATH, ...EXPECT_ENV, ...env },
        });
        let stdout = "", stderr = "";
        child.stdout.on("data", d => { stdout += d; });
        child.stderr.on("data", d => { stderr += d; });
        child.on("error", reject);
        child.on("close", status => resolve({ status, stdout, stderr }));
    });
}

test("explicit --api is required; env fallback is not accepted", async () => {
    const r = await run(["--full"], { GNOSIS_PREVIEW_API: "http://127.0.0.1:9" });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /explicit --api/);
});

test("--full with synthetic credentials passes, never registers, cleans up", async () => {
    const mock = await startMock();
    try {
        const r = await run(["--full", "--api", mock.api, "--timeout-ms", "60000"], {
            GNOSIS_PREVIEW_TEST_EMAIL: EMAIL, GNOSIS_PREVIEW_TEST_PASSWORD: PASSWORD,
        });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(r.stdout, /PASS F1 registration disabled/);
        assert.match(r.stdout, /PASS F2d profile/);
        assert.match(r.stdout, /PASS F3f notes cleanup verified/);
        assert.match(r.stdout, /0 failed, 1 skipped/); // S15 no --web
        assert.ok(!mock.calls.some(c => c.includes("/api/auth/register")), mock.calls.join("\n"));
        assert.equal(mock.state.notes.length, 0);
    } finally { mock.server.close(); }
});

test("registration enabled:true fails the checkpoint", async () => {
    const mock = await startMock({ registrationEnabled: true });
    try {
        const r = await run(["--smoke", "--api", mock.api]);
        assert.equal(r.status, 1, r.stdout);
        assert.match(r.stdout, /FAIL S16 registration disabled/);
    } finally { mock.server.close(); }
});

test("--full without credentials SKIPs authenticated section and exits 1", async () => {
    const mock = await startMock();
    try {
        const r = await run(["--full", "--api", mock.api]);
        assert.equal(r.status, 1, r.stdout);
        assert.match(r.stdout, /SKIP F2 login synthetic account/);
        assert.match(r.stdout, /AUTHENTICATED SECTION SKIPPED/);
        assert.ok(!mock.calls.some(c => c.includes("/api/notes")), mock.calls.join("\n"));
    } finally { mock.server.close(); }
});

test("--print-expect captures observed baseline counts read-only", async () => {
    const mock = await startMock();
    try {
        const r = await run(["--print-expect", "--api", mock.api]);
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(r.stdout, /export EXPECT_BOOKS=2/);
        assert.match(r.stdout, /export EXPECT_LORD_TOTAL=5/);
        assert.match(r.stdout, /export EXPECT_COMMENTARIES=2/);
        assert.ok(mock.calls.every(c => c.startsWith("GET ")), mock.calls.join("\n"));
    } finally { mock.server.close(); }
});
