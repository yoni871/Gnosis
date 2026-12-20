const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { checkRecords } = require("./check-policy-records");
const {
    PRINTED_EFFECTIVE_DATE,
    BANNER,
    publishPolicySource,
    publishSitemapGenerator,
    publishPolicyRecords,
} = require("./launch-v1-publication-transition");

const root = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

const PAGES = {
    terms: "frontend/src/pages/TermsPage.jsx",
    privacy: "frontend/src/pages/PrivacyPage.jsx",
};
const ARCHIVES = {
    terms: "legal/archives/launch-v1-terms/TermsPage.jsx",
    privacy: "legal/archives/launch-v1-privacy/PrivacyPage.jsx",
};

test("current launch-v1 state is dated but unpublished", () => {
    assert.equal(PRINTED_EFFECTIVE_DATE, "December 19, 2026");
    for (const kind of ["terms", "privacy"]) {
        const page = read(PAGES[kind]);
        assert.equal(page, read(ARCHIVES[kind]), `${kind} archive must match page`);
        assert.ok(page.includes(BANNER), `${kind} keeps not-in-effect banner`);
        assert.ok(page.includes('robots="noindex, nofollow"'), `${kind} stays noindex`);
        assert.ok(!page.includes("[EFFECTIVE DATE]"), `${kind} placeholder replaced`);
    }
    const manifest = JSON.parse(read("legal/policy-records.json"));
    for (const record of manifest.records.filter((r) => r.version === "launch-v1")) {
        assert.equal(record.status, "draft");
        assert.equal(record.effectiveAt, null);
        assert.equal(record.printedEffectiveDate, "2026-12-19");
        assert.equal(record.sha256, sha256(read(record.archive)));
    }
    assert.deepEqual(JSON.parse(read("legal/active-notices.json")), { notices: [] });
    assert.equal(JSON.parse(read("shared/terms.json")).version, "launch-v1");
    // Sitemap inconsistency is resolved at publication, not before:
    // /privacy listed while noindex, /terms not yet listed.
    const generator = read("frontend/scripts/generate-sitemap.js");
    assert.ok(generator.includes('"/privacy"'));
    assert.ok(!generator.includes('"/terms"'));
});

test("simulated publication transition yields a consistent published state", () => {
    const publishedAt = "2027-01-15T00:00:00.000Z"; // synthetic; operator supplies the real time
    const published = {};
    for (const kind of ["terms", "privacy"]) {
        published[kind] = publishPolicySource(read(PAGES[kind]), kind);
        assert.ok(!published[kind].includes("Not yet in effect"));
        assert.ok(!published[kind].includes("noindex"));
        assert.ok(published[kind].includes(`Effective ${PRINTED_EFFECTIVE_DATE}.`));
        assert.ok(!published[kind].includes("[EFFECTIVE DATE]"));
    }
    const generator = publishSitemapGenerator(read("frontend/scripts/generate-sitemap.js"));
    assert.ok(generator.includes('"/privacy", "/terms"'));

    const manifest = publishPolicyRecords(
        JSON.parse(read("legal/policy-records.json")),
        publishedAt,
        { terms: sha256(published.terms), privacy: sha256(published.privacy) },
    );
    for (const record of manifest.records.filter((r) => r.version === "launch-v1")) {
        assert.equal(record.status, "effective");
        assert.equal(record.effectiveAt, publishedAt);
    }

    // The simulated published tree passes the real record checker.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gnosis-launch-v1-"));
    try {
        for (const record of manifest.records) {
            const dest = path.join(tmp, record.archive);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(
                dest,
                record.version === "launch-v1" ? published[record.kind] : read(record.archive),
            );
        }
        fs.mkdirSync(path.join(tmp, "legal"), { recursive: true });
        fs.mkdirSync(path.join(tmp, "shared"), { recursive: true });
        fs.writeFileSync(path.join(tmp, "legal/policy-records.json"), JSON.stringify(manifest));
        fs.writeFileSync(path.join(tmp, "legal/active-notices.json"), read("legal/active-notices.json"));
        fs.writeFileSync(path.join(tmp, "shared/terms.json"), read("shared/terms.json"));
        assert.equal(checkRecords(tmp), manifest.records.length);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("transition fails closed on already-published or drifted sources", () => {
    const published = publishPolicySource(read(PAGES.terms), "terms");
    assert.throws(() => publishPolicySource(published, "terms"), /exactly one/);
    assert.throws(() => publishPolicySource(read(PAGES.terms).replace(BANNER, "x"), "terms"), /exactly one/);
    assert.throws(
        () => publishPolicyRecords(JSON.parse(read("legal/policy-records.json")), "not-a-date", {}),
        /valid timestamp/,
    );
    const generator = read("frontend/scripts/generate-sitemap.js");
    assert.throws(() => publishSitemapGenerator(publishSitemapGenerator(generator)), /exactly one/);
});
