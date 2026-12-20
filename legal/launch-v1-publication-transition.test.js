const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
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

// Owner merge/publication approval 2026-12-19 9:11 PM CST (head
// e65d7cc6); the transition commit records this actual publication
// timestamp (not backdated to the printed December 19, 2026 date).
// Publication takes effect on merge to main (Preview); registration
// remains disabled and Production is untouched.
const PUBLISHED_AT = "2026-12-20T03:11:43.638Z";

const PAGES = {
    terms: "frontend/src/pages/TermsPage.jsx",
    privacy: "frontend/src/pages/PrivacyPage.jsx",
};
const ARCHIVES = {
    terms: "legal/archives/launch-v1-terms/TermsPage.jsx",
    privacy: "legal/archives/launch-v1-privacy/PrivacyPage.jsx",
};

test("current launch-v1 state is published (effective on merge)", () => {
    assert.equal(PRINTED_EFFECTIVE_DATE, "December 19, 2026");
    for (const kind of ["terms", "privacy"]) {
        const page = read(PAGES[kind]);
        assert.equal(page, read(ARCHIVES[kind]), `${kind} archive must match page`);
        assert.ok(page.includes(`Version launch-v1. Effective ${PRINTED_EFFECTIVE_DATE}.`));
        assert.ok(!page.includes(BANNER), `${kind} banner removed`);
        assert.ok(!page.includes("Not yet in effect"), `${kind} not-in-effect text removed`);
        assert.ok(!page.includes("noindex"), `${kind} no longer noindex`);
        assert.ok(!page.includes("[EFFECTIVE DATE]"), `${kind} placeholder replaced`);
    }
    const manifest = JSON.parse(read("legal/policy-records.json"));
    const launchV1 = manifest.records.filter((r) => r.version === "launch-v1");
    assert.equal(launchV1.length, 2);
    for (const record of launchV1) {
        assert.equal(record.status, "effective");
        assert.equal(record.effectiveAt, PUBLISHED_AT);
        assert.equal(record.printedEffectiveDate, "2026-12-19");
        assert.equal(record.sha256, sha256(read(record.archive)));
    }
    // Older draft records are untouched by the transition.
    for (const record of manifest.records.filter((r) => r.version !== "launch-v1")) {
        assert.equal(record.status, "draft");
        assert.equal(record.effectiveAt, null);
    }
    // No material-change notice is triggered by initial publication;
    // active notices stay empty and no notice was sent.
    assert.deepEqual(JSON.parse(read("legal/active-notices.json")), { notices: [] });
    assert.equal(JSON.parse(read("shared/terms.json")).version, "launch-v1");
    // Sitemap lists both now-indexable pages.
    const generator = read("frontend/scripts/generate-sitemap.js");
    assert.ok(generator.includes('"/privacy", "/terms"'));
    const sitemap = read("frontend/public/sitemap.xml");
    assert.ok(sitemap.includes("<loc>https://studygnosis.com/privacy</loc>"));
    assert.ok(sitemap.includes("<loc>https://studygnosis.com/terms</loc>"));
});

test("published tree passes the real record checker", () => {
    assert.equal(checkRecords(root), 4);
});

test("transition fails closed on the already-published state", () => {
    for (const kind of ["terms", "privacy"]) {
        assert.throws(() => publishPolicySource(read(PAGES[kind]), kind), /exactly one/);
    }
    assert.throws(
        () => publishPolicyRecords(JSON.parse(read("legal/policy-records.json")), PUBLISHED_AT, {
            terms: "0".repeat(64),
            privacy: "0".repeat(64),
        }),
        /not an unpublished draft/,
    );
    assert.throws(
        () => publishPolicyRecords(JSON.parse(read("legal/policy-records.json")), "not-a-date", {}),
        /valid timestamp/,
    );
    const generator = read("frontend/scripts/generate-sitemap.js");
    assert.throws(() => publishSitemapGenerator(generator), /exactly one/);
});
