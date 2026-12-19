const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { checkRecords } = require("./check-policy-records");

test("draft legal archives match their declared hashes and the registration version", () => {
    assert.equal(checkRecords(path.resolve(__dirname, "..")), 2);
});

test("an archive edit fails verification", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "gnosis-policy-"));
    try {
        fs.mkdirSync(path.join(root, "legal/archives/draft-launch-v1"), { recursive: true });
        fs.mkdirSync(path.join(root, "shared"), { recursive: true });
        fs.writeFileSync(path.join(root, "legal/policy-records.json"), fs.readFileSync(path.join(__dirname, "policy-records.json")));
        fs.writeFileSync(path.join(root, "shared/terms.json"), fs.readFileSync(path.resolve(__dirname, "../shared/terms.json")));
        fs.writeFileSync(path.join(root, "legal/archives/draft-launch-v1/TermsPage.jsx"), "changed");
        assert.throws(() => checkRecords(root), /hash mismatch/);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});
