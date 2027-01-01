// Step 7 PR D: sensitive-data consent state machine (pure).
// Private notes can reveal religious beliefs. EU/UK: GDPR Art. 9(2)(a)
// explicit consent. Brazil: LGPD Art. 11 specific highlighted consent.
// India: DPDP notice/consent (mechanism built now; counsel timing in
// plan §11.3). US: no equivalent duty, flow unchanged. Accounts with
// no recorded eligibility country group (pre-existing) fail closed as
// UNKNOWN until consent is recorded -- notes stay off, never assumed US.
const CONSENT_VERSION = "sensitive-notes-v1";
const CONSENT_REQUIRED_GROUPS = Object.freeze(["EU_EEA", "UK", "BR", "IN", "UNKNOWN"]);
const KNOWN_GROUPS = Object.freeze(["US", "EU_EEA", "UK", "BR", "IN", "UNKNOWN"]);

function normalizeGroup(value) {
    return KNOWN_GROUPS.includes(value) ? value : "UNKNOWN";
}

// state: { countryGroup, status: 'granted'|'withdrawn'|null, consentVersion }
function evaluateConsent(state = {}) {
    const countryGroup = normalizeGroup(state.countryGroup);
    const required = CONSENT_REQUIRED_GROUPS.includes(countryGroup);
    const granted = state.status === "granted"
        && state.consentVersion === CONSENT_VERSION;
    const withdrawn = state.status === "withdrawn";
    // A recorded withdrawal is respected in every group (including US
    // after relocation) until the user grants again.
    const notesAllowed = granted || (!required && !withdrawn);
    return {
        countryGroup,
        required,
        status: granted ? "granted" : withdrawn ? "withdrawn" : "not_granted",
        consentVersion: CONSENT_VERSION,
        notesAllowed,
    };
}

module.exports = { CONSENT_VERSION, CONSENT_REQUIRED_GROUPS, evaluateConsent, normalizeGroup };
