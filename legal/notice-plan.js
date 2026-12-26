const DAY = 24 * 60 * 60 * 1000;

// Planning check only. Delivery and its evidence ledger are separate work.
function validateNoticePlan(plan, records) {
    if (!plan || !Array.isArray(records)) throw new Error("Invalid notice plan");
    const record = records.find((item) => item.kind === plan.kind && item.version === plan.version);
    if (!record || record.status !== "effective" || record.effectiveAt !== plan.effectiveAt) {
        throw new Error("Notice must match an approved effective policy record");
    }
    if (typeof plan.ownerApprovalRef !== "string" || !plan.ownerApprovalRef.trim()) {
        throw new Error("Owner approval evidence is required");
    }
    if (!Array.isArray(plan.channels) || plan.channels.length !== 2
        || !plan.channels.includes("website") || !plan.channels.includes("email")) {
        throw new Error("Website and registered-user email are both required");
    }
    const noticeTime = Date.parse(plan.noticeAt);
    const effectiveTime = Date.parse(plan.effectiveAt);
    if (!Number.isFinite(noticeTime) || !Number.isFinite(effectiveTime) || noticeTime >= effectiveTime) {
        throw new Error("Invalid notice schedule");
    }
    if (effectiveTime - noticeTime < 30 * DAY && !["security", "legal"].includes(plan.urgentReason)) {
        throw new Error("Material changes require 30 days unless an urgent exception is approved");
    }
    if (plan.urgentReason && !["security", "legal"].includes(plan.urgentReason)) {
        throw new Error("Unknown urgent exception");
    }
    return true;
}

module.exports = { validateNoticePlan };
