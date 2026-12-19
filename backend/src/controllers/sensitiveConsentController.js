// Step 7 PR D: sensitive-data consent endpoints. Granting and
// withdrawing live on the same surface with the same ease (one
// authenticated request each; no email step). The server records the
// consent version itself -- a client-supplied version is only a
// freshness check so a stale page cannot grant under old wording.
const pool = require("../db/db");
const { withUser } = require("../db/userContext");
const { CONSENT_VERSION } = require("../utils/sensitiveConsent");
const {
    readConsentState, grantConsent, withdrawConsent,
} = require("../services/sensitiveConsentService");
const { logControllerError } = require("../utils/authErrors");

function publicState(state) {
    return {
        required: state.required,
        status: state.status,
        consentVersion: state.consentVersion,
        notesAllowed: state.notesAllowed,
        grantedAt: state.grantedAt,
        withdrawnAt: state.withdrawnAt,
        notesDisposition: state.notesDisposition,
        ...(state.deletedNotes !== undefined
            ? { deletedNotes: state.deletedNotes } : {}),
    };
}

const getSensitiveConsent = async (req, res) => {
    try {
        const state = await withUser(pool, req.user.userId,
            (client) => readConsentState(client, req.user.userId));
        return res.status(200).json(publicState(state));
    } catch (error) {
        logControllerError("consent.get", "database", error);
        return res.status(500).json({ error: "Failed to load consent state." });
    }
};

const grantSensitiveConsent = async (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    // Separate, unticked, explicit: only a literal true grants, and
    // only under the current server wording version.
    if (body.consent !== true || body.consentVersion !== CONSENT_VERSION) {
        return res.status(400).json({
            error: "Explicit consent is required.",
            code: "SENSITIVE_CONSENT_INVALID",
        });
    }
    try {
        const state = await withUser(pool, req.user.userId,
            (client) => grantConsent(client, req.user.userId));
        return res.status(200).json(publicState(state));
    } catch (error) {
        logControllerError("consent.grant", "database", error);
        return res.status(500).json({ error: "Failed to record consent." });
    }
};

const withdrawSensitiveConsent = async (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    if (!["retain", "delete"].includes(body.notesDisposition)) {
        return res.status(400).json({
            error: "Choose whether to retain or delete your existing notes.",
            code: "SENSITIVE_CONSENT_INVALID",
        });
    }
    try {
        const state = await withUser(pool, req.user.userId,
            (client) => withdrawConsent(
                client, req.user.userId, body.notesDisposition));
        return res.status(200).json(publicState(state));
    } catch (error) {
        logControllerError("consent.withdraw", "database", error);
        return res.status(500).json({ error: "Failed to withdraw consent." });
    }
};

module.exports = {
    getSensitiveConsent, grantSensitiveConsent, withdrawSensitiveConsent,
};
