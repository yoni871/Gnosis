const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function checkRecords(root) {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "legal/policy-records.json"), "utf8"));
    const terms = JSON.parse(fs.readFileSync(path.join(root, "shared/terms.json"), "utf8"));
    if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.records)) throw new Error("Invalid legal manifest");
    const seen = new Set();
    for (const record of manifest.records) {
        if (!["terms", "privacy"].includes(record.kind)
            || typeof record.version !== "string" || !record.version
            || !["draft", "effective", "retired"].includes(record.status)
            || (record.status === "draft" && record.effectiveAt !== null)
            || (record.status !== "draft" && !Number.isFinite(Date.parse(record.effectiveAt)))
            || !/^legal\/archives\/[a-zA-Z0-9-]+\/[a-zA-Z0-9-]+\.jsx$/.test(record.archive)
            || !/^[a-f0-9]{64}$/.test(record.sha256)) throw new Error("Invalid policy record");
        const key = `${record.kind}:${record.version}`;
        if (seen.has(key)) throw new Error("Duplicate policy version");
        seen.add(key);
        const actual = crypto.createHash("sha256").update(fs.readFileSync(path.join(root, record.archive))).digest("hex");
        if (actual !== record.sha256) throw new Error(`Policy archive hash mismatch: ${key}`);
    }
    if (!seen.has(`terms:${terms.version}`)) throw new Error("Registration Terms version has no archived record");
    return manifest.records.length;
}

if (require.main === module) {
    try {
        process.stdout.write(`Verified ${checkRecords(path.resolve(__dirname, ".."))} legal policy records\n`);
    } catch (error) {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 1;
    }
}

module.exports = { checkRecords };
