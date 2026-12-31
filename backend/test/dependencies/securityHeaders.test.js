const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

// Audit F03 (security headers + CSP), F12 (no-store on private
// responses), N05 (JSON 404 for unmatched /api/*). These tests exercise
// the real app with the database mocked to fail loudly, following
// test/auth/authRoutes.test.js: any request that reaches the database
// throws, so only header/auth behaviour is asserted here. Authenticated
// happy paths are covered by the database-backed application suite.
process.env.GNOSIS_TEST_ISOLATION = "1";
process.env.JWT_SECRET = require('../helpers/syntheticSecrets').JWT_SECRET;
process.env.RATE_LIMIT_KEY_SECRET = require('../helpers/syntheticSecrets').RATE_LIMIT_KEY_SECRET;
process.env.RESEND_API_KEY = "test-key-for-security-headers-222222222222";
process.env.EMAIL_FROM = "Gnosis Test <test@example.invalid>";
process.env.FRONTEND_URL = "https://frontend.example.invalid";

const app = require("../../src/app");
const pool = require("../../src/db/db");
const {
    CONTENT_SECURITY_POLICY,
    INLINE_SCRIPT_SHA256,
} = require("../../src/middleware/securityHeaders");

const queryMock = test.mock.method(pool, "query", async () => {
    throw Object.assign(new Error("Synthetic database failure"), { code: "ECONNREFUSED" });
});
const connectMock = test.mock.method(pool, "connect", async () => {
    throw Object.assign(new Error("Synthetic database failure"), { code: "ECONNREFUSED" });
});

let server;
let baseUrl;

test.before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
    if (server.closeAllConnections) {
        server.closeAllConnections();
    }
    await new Promise((resolve) => server.close(resolve));
    queryMock.mock.restore();
    connectMock.mock.restore();
    await pool.end();
});

async function request(path, options = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
        ...options,
        headers: { Connection: "close", ...options.headers },
    });
    const text = await response.text();
    return { response, text, json: text ? JSON.parse(text) : null };
}

function assertSecurityHeaders(result) {
    const headers = result.response.headers;
    assert.equal(headers.get("content-security-policy"), CONTENT_SECURITY_POLICY);
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.equal(headers.get("x-frame-options"), "SAMEORIGIN");
    assert.equal(headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.equal(headers.get("permissions-policy"), "camera=(), microphone=(), geolocation=()");
    assert.equal(headers.get("cross-origin-opener-policy"), "same-origin");
    // Audit F03: the framework must not be advertised.
    assert.equal(headers.get("x-powered-by"), null);
}

function assertPrivateNoStore(result) {
    assert.equal(result.response.headers.get("cache-control"), "private, no-store");
}

// Structural script inventory for frontend/index.html. Walks the markup
// tag by tag -- skipping comments, respecting quoted attribute values,
// and treating script content as raw text up to its close tag -- instead
// of pattern-matching tags, so a ">" inside an attribute value or a
// script-looking string inside a comment cannot skew the result.
// Returns one { attributes, body, openingTag } per script element, with
// attribute names lowercased (first occurrence wins, as in HTML parsing).
function parseScriptElements(html) {
    const isSpace = (ch) => ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
    const isNameChar = (ch) =>
        (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") ||
        (ch >= "0" && ch <= "9") || ch === "-";
    const scripts = [];
    let i = 0;
    while (i < html.length) {
        const lt = html.indexOf("<", i);
        if (lt === -1) break;
        if (html.startsWith("<!--", lt)) {
            const commentEnd = html.indexOf("-->", lt + 4);
            if (commentEnd === -1) break;
            i = commentEnd + 3;
            continue;
        }
        const first = html[lt + 1] || "";
        const isLetter = (first >= "a" && first <= "z") || (first >= "A" && first <= "Z");
        if (!isLetter) {
            // Closing tag, doctype, or a stray "<" in text.
            i = lt + 1;
            continue;
        }
        let nameEnd = lt + 1;
        while (nameEnd < html.length && isNameChar(html[nameEnd])) nameEnd++;
        const tagName = html.slice(lt + 1, nameEnd).toLowerCase();

        const attributes = new Map();
        let j = nameEnd;
        while (j < html.length && html[j] !== ">") {
            while (j < html.length && (isSpace(html[j]) || html[j] === "/")) j++;
            if (j >= html.length || html[j] === ">") break;
            const attrStart = j;
            while (j < html.length && !isSpace(html[j]) &&
                html[j] !== "=" && html[j] !== ">" && html[j] !== "/") j++;
            const attrName = html.slice(attrStart, j).toLowerCase();
            while (j < html.length && isSpace(html[j])) j++;
            let attrValue = "";
            if (html[j] === "=") {
                j++;
                while (j < html.length && isSpace(html[j])) j++;
                const quote = html[j];
                if (quote === '"' || quote === "'") {
                    const valueEnd = html.indexOf(quote, j + 1);
                    attrValue = html.slice(j + 1, valueEnd === -1 ? html.length : valueEnd);
                    j = valueEnd === -1 ? html.length : valueEnd + 1;
                } else {
                    const valueStart = j;
                    while (j < html.length && !isSpace(html[j]) && html[j] !== ">") j++;
                    attrValue = html.slice(valueStart, j);
                }
            }
            if (attrName && !attributes.has(attrName)) attributes.set(attrName, attrValue);
        }
        if (tagName !== "script") {
            i = j + 1;
            continue;
        }
        const bodyStart = j + 1;
        let closeStart = -1;
        for (let search = bodyStart; ;) {
            const candidate = html.indexOf("</", search);
            if (candidate === -1) break;
            const after = html[candidate + 8] || "";
            if (html.slice(candidate + 2, candidate + 8).toLowerCase() === "script" &&
                (after === ">" || after === "/" || isSpace(after))) {
                closeStart = candidate;
                break;
            }
            search = candidate + 2;
        }
        scripts.push({
            attributes,
            body: closeStart === -1 ? html.slice(bodyStart) : html.slice(bodyStart, closeStart),
            openingTag: html.slice(lt, Math.min(j + 1, html.length)),
        });
        if (closeStart === -1) break;
        const closeEnd = html.indexOf(">", closeStart);
        i = closeEnd === -1 ? html.length : closeEnd + 1;
    }
    return scripts;
}

test("health endpoint carries the full security header set and no X-Powered-By", async () => {
    const result = await request("/");
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.json, { message: "Bible commentary API is running!" });
    assertSecurityHeaders(result);
});

test("credentialed CORS allows only the configured frontend origin", async () => {
    const allowed = await request("/api/auth/profile", {
        headers: { Origin: "https://frontend.example.invalid" },
    });
    assert.equal(allowed.response.headers.get("access-control-allow-origin"),
        "https://frontend.example.invalid");
    assert.equal(allowed.response.headers.get("access-control-allow-credentials"), "true");

    for (const origin of ["https://evil.example.invalid", "null", "https://frontend.example.invalid.evil.invalid"]) {
        const rejected = await request("/api/auth/profile", { headers: { Origin: origin } });
        assert.equal(rejected.response.headers.get("access-control-allow-origin"), null, origin);
        assert.equal(rejected.response.status, 401);
    }

    const preflight = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example.invalid", "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "x-gnosis-session" },
    });
    assert.equal(preflight.headers.get("access-control-allow-origin"), null);
});

test("CSP is enforced with a hash for the one inline script, not unsafe-inline", () => {
    assert.match(CONTENT_SECURITY_POLICY, /script-src 'self' 'sha256-[A-Za-z0-9+/=]+'/);
    // script-src must never carry 'unsafe-inline': the single inline
    // script is allowed by hash instead. style-src may carry it (React
    // inline style attributes); assert the two directives separately so
    // a future relaxation of script-src fails loudly.
    const scriptSrc = CONTENT_SECURITY_POLICY.match(/script-src ([^;]+)/)[1];
    assert.ok(!scriptSrc.includes("unsafe-inline"), scriptSrc);
    assert.ok(!CONTENT_SECURITY_POLICY.includes("Content-Security-Policy-Report-Only"));
    assert.match(CONTENT_SECURITY_POLICY, /frame-ancestors 'self'/);
    assert.match(CONTENT_SECURITY_POLICY, /object-src 'none'/);
});

test("every executable inline script in frontend/index.html is allowed by the CSP hash", () => {
    const html = fs.readFileSync(
        path.resolve(__dirname, "../../../frontend/index.html"),
        "utf8"
    );
    const scripts = parseScriptElements(html);
    assert.ok(scripts.length > 0, "expected scripts in frontend/index.html");
    // External scripts are covered by 'self'; JSON-LD is data and never runs.
    for (const { attributes, body, openingTag } of scripts) {
        const type = (attributes.get("type") || "").trim().toLowerCase();
        if (attributes.has("src") || type === "application/ld+json") continue;
        const hash = crypto.createHash("sha256").update(body, "utf8").digest("base64");
        assert.equal(hash, INLINE_SCRIPT_SHA256, `CSP blocks this inline script: ${openingTag.slice(0, 120)}`);
    }
    assert.ok(CONTENT_SECURITY_POLICY.includes(`'sha256-${INLINE_SCRIPT_SHA256}'`));
});

test("unmatched /api/* GET returns controlled JSON 404, not Express HTML", async () => {
    const result = await request("/api/does-not-exist");
    assert.equal(result.response.status, 404);
    assert.match(result.response.headers.get("content-type") || "", /application\/json/);
    assert.deepEqual(result.json, { error: "Not found.", code: "NOT_FOUND" });
    assert.ok(!result.text.includes("<!DOCTYPE"), result.text);
    assert.ok(!result.text.includes("Cannot GET"), result.text);
    assertSecurityHeaders(result);
});

test("unmatched /api/* POST returns the same controlled JSON 404", async () => {
    const result = await request("/api/does-not-exist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
    });
    assert.equal(result.response.status, 404);
    assert.deepEqual(result.json, { error: "Not found.", code: "NOT_FOUND" });
    assertSecurityHeaders(result);
});

test("private endpoints carry no-store even on unauthenticated errors", async () => {
    for (const path of [
        "/api/auth/profile",
        "/api/auth/mfa/status",
        "/api/auth/passkeys",
        "/api/notes",
        "/api/bookmarks",
        "/api/highlights",
        "/api/reading-state",
    ]) {
        const result = await request(path);
        assert.equal(result.response.status, 401, path);
        assert.deepEqual(result.json, {
            error: "Access token required.",
            code: "TOKEN_REQUIRED",
        });
        assertPrivateNoStore(result);
        assertSecurityHeaders(result);
    }
});

test("public reference endpoint keeps its intentional public caching", async () => {
    // /api/books sets its public Cache-Control before the handler runs,
    // so the header survives even though the mocked database fails.
    const result = await request("/api/books");
    assert.equal(result.response.status, 500);
    assert.match(result.response.headers.get("cache-control") || "", /^public, max-age=/);
    assert.ok(
        !(result.response.headers.get("cache-control") || "").includes("no-store"),
        "public caching must not become no-store"
    );
    assertSecurityHeaders(result);
});

test("frontend vercel.json carries the same CSP as the backend", () => {
    const vercel = JSON.parse(
        fs.readFileSync(path.resolve(__dirname, "../../../frontend/vercel.json"), "utf8")
    );
    const catchAll = vercel.headers.find((entry) => entry.source === "/(.*)");
    assert.ok(catchAll, "expected a /(.*) headers entry in frontend/vercel.json");
    const csp = catchAll.headers.find((header) => header.key === "Content-Security-Policy");
    assert.ok(csp, "expected a CSP header in frontend/vercel.json");
    assert.equal(csp.value, CONTENT_SECURITY_POLICY);
    const keys = catchAll.headers.map((header) => header.key);
    for (const key of [
        "X-Content-Type-Options",
        "X-Frame-Options",
        "Referrer-Policy",
        "Permissions-Policy",
        "Cross-Origin-Opener-Policy",
    ]) {
        assert.ok(keys.includes(key), `missing ${key} in frontend/vercel.json`);
    }
});
