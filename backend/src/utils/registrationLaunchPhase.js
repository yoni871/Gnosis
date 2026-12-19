// Registration launch-phase configuration (owner decision 2026-12-19:
// Phase 1 is United States 13+ only; EU/EEA, UK, and Brazil are
// blocked, India is Phase 2). See docs/RegistrationGate.md.
//
// The underlying country/age matrix (registrationEligibility.js)
// describes every assessed group, but a group may register only when
// the active launch phase enables it. The phase is server-side
// configuration only: no client value can select or widen it, and the
// frontend residence selector is aligned to Phase 1 (United States /
// another country) until a later phase is approved.
//
// Fail-closed parsing, mirroring the PUBLIC_REGISTRATION_ENABLED gate:
//   - unset or empty        -> Phase 1 (US only), the approved default
//   - an exact phase value  -> that phase
//   - anything else         -> NO group enabled (all registration
//     blocked). A non-empty unrecognized value is an operator error --
//     possibly a mistyped attempt to widen scope -- so it blocks
//     everyone rather than silently falling back to a scope the
//     operator did not intend. Matching is exact: no trimming, no
//     case folding, no aliases.
//
// Enabling a later phase requires BOTH setting the exact value below
// in the deployment environment AND the owner's explicit approval
// after that phase's legal prerequisites are met (documented per
// phase in docs/RegistrationGate.md). The environment value alone is
// never approval, and this module grants no approval by listing a
// phase. Registration also stays closed until
// PUBLIC_REGISTRATION_ENABLED is exactly "true" in that scope.

const LAUNCH_PHASE_ENV_VAR = "REGISTRATION_LAUNCH_PHASE";

const DEFAULT_LAUNCH_PHASE = "phase1-us-only";

// Enabled country groups per phase, cumulative in launch order:
// Phase 2 adds India, Phase 3 adds Brazil, Phase 4 adds EU/EEA + UK
// (the full assessed matrix). Group names match COUNTRY_GROUPS in
// registrationEligibility.js.
const LAUNCH_PHASES = Object.freeze({
    "phase1-us-only": Object.freeze(["US"]),
    "phase2-us-india": Object.freeze(["US", "IN"]),
    "phase3-us-india-brazil": Object.freeze(["US", "IN", "BR"]),
    "phase4-full-matrix": Object.freeze(["US", "IN", "BR", "EU_EEA", "UK"]),
});

// Resolve a raw configuration value to { phase, enabledGroups, valid }.
// `phase` is null and `enabledGroups` empty when the value is invalid.
function resolveLaunchPhase(rawValue) {
    if (rawValue === undefined || rawValue === null || rawValue === "") {
        return {
            phase: DEFAULT_LAUNCH_PHASE,
            enabledGroups: LAUNCH_PHASES[DEFAULT_LAUNCH_PHASE],
            valid: true,
        };
    }
    if (typeof rawValue === "string"
        && Object.prototype.hasOwnProperty.call(LAUNCH_PHASES, rawValue)) {
        return { phase: rawValue, enabledGroups: LAUNCH_PHASES[rawValue], valid: true };
    }
    return { phase: null, enabledGroups: Object.freeze([]), valid: false };
}

// Resolve from an environment object (process.env by default). Read
// per request by the eligibility gate, like the registration gate
// flag, so tests and redeploys observe the configured value directly.
function currentLaunchPhase(env = process.env) {
    return resolveLaunchPhase(env ? env[LAUNCH_PHASE_ENV_VAR] : undefined);
}

module.exports = {
    LAUNCH_PHASE_ENV_VAR,
    DEFAULT_LAUNCH_PHASE,
    LAUNCH_PHASES,
    resolveLaunchPhase,
    currentLaunchPhase,
};
