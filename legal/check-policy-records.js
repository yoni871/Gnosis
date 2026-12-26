const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { validateNoticePlan } = require('./notice-plan');

function checkActiveNotices(notices, records) {
    if (!Array.isArray(notices)) throw new Error('Invalid active notice manifest');
    const seen = new Set();
    for (const notice of notices) {
        const allowed = new Set(['kind', 'version', 'noticeAt', 'effectiveAt',
            'ownerApprovalRef', 'website', 'email', 'urgentReason']);
        if (Object.keys(notice).some((key) => !allowed.has(key))) {
            throw new Error('Unexpected active notice field');
        }
        const key = `${notice.kind}:${notice.version}`;
        if (seen.has(key) || notice.website !== true || notice.email !== true) {
            throw new Error('Invalid or duplicate active notice');
        }
        seen.add(key);
        validateNoticePlan({ ...notice, channels: ['website', 'email'] }, records);
    }
}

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
    const notices = JSON.parse(fs.readFileSync(path.join(root, 'legal/active-notices.json'), 'utf8'));
    checkActiveNotices(notices.notices, manifest.records);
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

module.exports = { checkRecords, checkActiveNotices };
