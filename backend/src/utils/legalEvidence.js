// Minimal pseudonymous legal-notice evidence recording (Phase 3
// Step 6). Acceptance evidence is created by a database trigger in
// the registration transaction; notice/delivery evidence is appended
// here through the owner-owned record_legal_notice_evidence()
// function (EXECUTE-only for the runtime role; no table grant, no
// read/update/delete path).
//
// Evidence is deliberately minimal: policy kind/version, channel,
// delivery status, a pseudonymous subject reference for email
// notices, and a SHA-256 hash of any provider message reference.
// Names, raw email addresses, IP addresses, and study content are
// rejected by validation and have no column to land in. Records are
// retained for 4 years, then deleted by the daily
// purge_legal_evidence() sweep unless a narrowly scoped legal hold
// applies (docs/LegalPolicyVersionsAndNotices.md).
const crypto = require("crypto");

const POLICY_KINDS = new Set(["terms", "privacy"]);
const CHANNEL_STATUSES = {
    website: new Set(["published", "failed"]),
    email: new Set(["sent", "delivered", "failed"]),
};
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateNoticeEvidence(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new Error("Notice evidence must be an object.");
    }
    const allowed = new Set(["policyKind", "policyVersion", "channel",
        "subjectRef", "deliveryStatus", "providerMessageId"]);
    for (const key of Object.keys(input)) {
        if (!allowed.has(key)) throw new Error(`Notice evidence field is not permitted: ${key}`);
    }
    const { policyKind, policyVersion, channel, subjectRef, deliveryStatus,
        providerMessageId } = input;
    if (!POLICY_KINDS.has(policyKind)) throw new Error("Notice evidence policy kind is invalid.");
    if (typeof policyVersion !== "string" || !policyVersion.trim()
        || policyVersion.length > 200) {
        throw new Error("Notice evidence policy version is invalid.");
    }
    if (!CHANNEL_STATUSES[channel] || !CHANNEL_STATUSES[channel].has(deliveryStatus)) {
        throw new Error("Notice evidence channel/status combination is invalid.");
    }
    if (channel === "website" && subjectRef != null) {
        throw new Error("Website notice evidence carries no subject reference.");
    }
    if (channel === "email" && (typeof subjectRef !== "string"
        || !UUID_PATTERN.test(subjectRef))) {
        throw new Error("Email notice evidence requires a pseudonymous subject reference.");
    }
    if (providerMessageId != null
        && (typeof providerMessageId !== "string" || !providerMessageId
            || providerMessageId.length > 500)) {
        throw new Error("Notice evidence provider reference is invalid.");
    }
    return {
        policyKind,
        policyVersion: policyVersion.trim(),
        channel,
        subjectRef: subjectRef || null,
        deliveryStatus,
        providerRefHash: providerMessageId
            ? crypto.createHash("sha256").update(providerMessageId).digest("hex")
            : null,
    };
}

// `db` is a pg pool or client. The insert is append-only; the
// database generates the notice timestamp.
async function recordNoticeEvidence(db, input) {
    const evidence = validateNoticeEvidence(input);
    await db.query(
        "SELECT record_legal_notice_evidence($1, $2, $3, $4, $5, $6)",
        [evidence.policyKind, evidence.policyVersion, evidence.channel,
            evidence.subjectRef, evidence.deliveryStatus, evidence.providerRefHash]
    );
    return evidence;
}

module.exports = { recordNoticeEvidence, validateNoticeEvidence };
