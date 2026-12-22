// Invite-gated registration allowlist (Phase 7 operator provisioning).
//
// REGISTRATION_ALLOWLIST_EMAILS is a comma-separated list of emails,
// parsed like ADMIN_EMAILS (trim, lowercase, exact match, read per
// request) with one stricter rule: configuration errors fail closed
// for everyone. Unset or empty means no invite mode. A non-empty
// value containing any empty or structurally invalid entry is invalid
// as a whole -- the bad entry is never silently dropped, because a
// mistyped operator list must not quietly become a different list.
// Only a non-empty list whose every entry is a structurally valid
// email (same validator as registration input) enables invite mode,
// and then only for the listed addresses.
//
// The addresses are operator configuration, never returned by any
// endpoint: registration-status reports only that invite mode is on.
const { validateEmailAddress } = require("./authValidation");

function getRegistrationAllowlist() {
    const raw = process.env.REGISTRATION_ALLOWLIST_EMAILS;
    if (typeof raw !== "string" || raw.trim() === "") {
        return { state: "none", emails: new Set() };
    }
    const entries = raw.split(",").map((entry) => entry.trim().toLowerCase());
    for (const entry of entries) {
        if (entry === "" || validateEmailAddress(entry).error) {
            return { state: "invalid", emails: new Set() };
        }
    }
    return { state: "active", emails: new Set(entries) };
}

function isRegistrationAllowlisted(email) {
    if (typeof email !== "string" || email === "") {
        return false;
    }
    const allowlist = getRegistrationAllowlist();
    return allowlist.state === "active" && allowlist.emails.has(email.trim().toLowerCase());
}

module.exports = { getRegistrationAllowlist, isRegistrationAllowlisted };
