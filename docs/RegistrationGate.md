# Public registration release gate

`POST /api/auth/register` is closed unless the backend environment variable
`PUBLIC_REGISTRATION_ENABLED` is exactly `true` (lowercase, no spaces). Missing,
empty, `false`, or any other value stays closed. Closed requests receive HTTP
403 with code `REGISTRATION_CLOSED` before validation, rate limiting, password
screening or hashing, or any database access. Existing sign-in, recovery,
verification, and sessions are unaffected. The public `GET
/api/auth/registration-status` response lets the frontend hide the form; the
POST gate is authoritative and does not trust that response or any client value.

The default for every deployment scope, including Preview and development, is
closed. The `.env.example` value is `false` for clarity; omission is equally
closed. Isolated tests set `true` explicitly. Do not set `true` in a hosted
environment until the owner approves public registration and all launch checks
are complete.

## Launch phase (owner decision 2026-12-19: Phase 1 US-only)

The assessed country/age matrix is wider than the approved launch
scope, so a server-side launch phase decides which matrix groups may
register at all. **Phase 1 is United States 13+ only**: EU/EEA, UK,
Brazil, and India are blocked regardless of the matrix, on either the
geo or the declared-residence signal. The frontend residence selector
is aligned to Phase 1 (United States / another country); the server
enforces the phase independently, so a direct API caller naming any
other country is blocked the same way.

Configuration is the backend environment variable
`REGISTRATION_LAUNCH_PHASE`, parsed exactly and fail-closed:

| Value | Groups enabled |
|---|---|
| unset or empty | `phase1-us-only` (US) — the approved default |
| `phase1-us-only` | US |
| `phase2-us-india` | US, India |
| `phase3-us-india-brazil` | US, India, Brazil |
| `phase4-full-matrix` | US, India, Brazil, EU/EEA, UK |
| anything else | **none — all registration blocked** |

Matching is exact (no trimming, case folding, or aliases). An
unrecognized non-empty value is treated as an operator error — possibly
a mistyped attempt to widen scope — and blocks everyone rather than
silently falling back to a scope the operator did not intend. No
request field can select or widen the phase. The phase that admitted
an account is recorded in the pseudonymous eligibility evidence
(policy version `phased-registration-v1:<phase>`).

Enabling a later phase requires **both** setting the exact value in
that environment **and** the owner's explicit approval after the
phase's legal prerequisites are met; the environment value alone is
never approval, and expanding the frontend selector is part of the
same approved change:

- **Phase 2 (India 18+):** DPDP notice/contact/grievance wording live
  in the published Privacy Policy (substantive DPDP duties commence
  13 May 2027; launch before then still needs the wording live).
- **Phase 3 (Brazil 18+):** Portuguese authoritative
  notice/consent/withdrawal/rights flow, a designated
  Portuguese-capable encarregado/channel (or documented small-agent
  waiver plus Portuguese channel), and a recorded ECA Digital
  likely-access assessment.
- **Phase 4 (EU/EEA 16+, UK 16+):** separate EU and UK Article 27
  representatives appointed and published, processor transfer
  mechanisms verified per processor, and DPIA / Children's-Code
  proportionate assessment recorded.

Until then, leave the variable unset or set to `phase1-us-only` in
every scope. Registration additionally stays closed until
`PUBLIC_REGISTRATION_ENABLED` is exactly `true` in that scope.

## Phased-registration eligibility (Step 7 PR B)

With the gate open, `POST /api/auth/register` next enforces the
country/age matrix (US 13+; EU/EEA 16+; UK 16+; Brazil/India 18+; all
other countries blocked) for the groups the active launch phase
enables, using the most restrictive of the geo country
and the declared residence country, before validation. The geo country
comes only from a signed assertion minted by the frontend proxy
(`frontend/api/auth/_proxy.js`) from the platform geo header on the
browser's connection; the backend never trusts the raw header, which a
direct caller could forge. Both Vercel projects must carry the same
strong `REGISTRATION_GEO_ASSERTION_SECRET` (canonical hex/base64url,
at least 32 bytes) before registration is enabled in any scope: unset
or weak on either side fails closed and every attempt is blocked with
the neutral `REGISTRATION_NOT_AVAILABLE` 403. Blocked attempts are
rate-limited per IP-HMAC and create no user, acceptance, or evidence
rows. Eligible registrations record minimal pseudonymous eligibility
evidence (policy version, country groups, age band, outcome) with the
Terms acceptance evidence and its 4-year retention.

## Sensitive-data consent for private notes (Step 7 PR D)

Private notes can reveal religious beliefs. Accounts whose recorded
eligibility country group is EU/EEA, UK, Brazil, or India must give
separate, unticked, explicit consent (`sensitive-notes-v1`) before
the server stores notes; US accounts are unchanged. Pre-existing
accounts with no recorded group fail closed (notes off) until consent
is recorded. Enforcement is server-side on note create/update
(`403 SENSITIVE_CONSENT_REQUIRED`); reading and deleting notes stay
available. Granting and withdrawing are one authenticated request
each on the same Settings/Notes surface; withdrawal stops new note
saves and offers retain-vs-delete for existing notes. Consent actions
are recorded in the pseudonymous `legal_consent_evidence` ledger
(subject ref, country group, action, version, disposition, timestamp;
no name/email/IP/note content), stamped on account deletion and
purged 4 years later unless a narrow legal hold applies. Operator
step before enabling: apply migration
`20261221000000_sensitive-data-consent` and grant the runtime role
only `SELECT, INSERT, UPDATE` on `sensitive_data_consent_state`
(no grant on `legal_consent_evidence`).

## Launch and rollback runbook (Step 7 PR E)

Registration enablement is a sequence of separate owner approvals; no
step implies the next, and implementation completion never enables
registration by itself.

1. **Legal finalization first:** final Terms/Privacy version and
   effective date approved and archived for the Phase 1 US-only scope
   (owner decisions 2026-12-19 recorded in the legal finalization
   research), operator identity/contact resolved. Drafts stay
   unpublished/noindex until then. Later phases repeat this step for
   their scope before their phase value is set.
2. **Per-environment prerequisites (Preview, then Production
   separately):** database snapshot taken and preserved; pending
   migrations applied in order (including
   `20261220000000` eligibility evidence and
   `20261221000000_sensitive-data-consent`) with exact runtime grants
   verified (consent state `SELECT, INSERT, UPDATE` only; no grant on
   evidence ledgers; PUBLIC none; RLS+FORCE checked); the same strong
   `REGISTRATION_GEO_ASSERTION_SECRET` set on both the frontend and
   API Vercel projects for that scope (unset/weak fails closed);
   `REGISTRATION_LAUNCH_PHASE` unset or exactly `phase1-us-only`
   (any unrecognized value blocks all registration — verify the
   value, do not guess it); retention schedules and health checkers
   active and verified.
3. **Disposable-scope verification:** in an authorized disposable
   Preview scope only, set `PUBLIC_REGISTRATION_ENABLED` to exactly
   `true`, redeploy that scope, and verify end to end with synthetic
   accounts: Phase 1 scope (US 13+ admitted; EU/EEA, UK, Brazil,
   India, and all other countries blocked at every age band, on
   either signal), most-restrictive geo-vs-declared behavior,
   neutral blocked errors, zero user/acceptance/evidence
   rows on block (IP-HMAC rate-limit rows are written by design), sensitive-data consent required/granted/withdrawn, and
   pseudonymous evidence shape. Then close the disposable scope.
4. **Owner enable decision per environment:** explicit owner approval
   naming the environment; set the variable to exactly `true` and
   redeploy that scope only. Production enablement additionally
   requires the Production activation gates (promotion, hosted
   migrations/grants, schedules, monitoring) each separately approved.
5. **Rollback/disable (any environment, no approval chain needed to
   close):** remove `PUBLIC_REGISTRATION_ENABLED` or set it to
   `false` and redeploy; verify status reports disabled and a direct
   register POST returns 403 `REGISTRATION_CLOSED`. To narrow scope
   without closing registration, set `REGISTRATION_LAUNCH_PHASE` back
   to `phase1-us-only` (or remove it) and redeploy. Existing
   accounts, login, and study data are unaffected. Geo-secret,
   consent, or invalid-phase failures fail closed on their own; do
   not weaken them to restore registration. Snapshot restore is a
   last resort requiring separate owner approval.

## Preview verification before launch

1. With the Preview variable absent or `false`, open `/register`. The page
   must say registration is closed and show no form; Terms and Privacy links
   must work. Send a direct valid `POST /api/auth/register` and verify HTTP
   403 `REGISTRATION_CLOSED`. Verify no user or acceptance row was created.
2. In an authorized disposable Preview scope only, set the backend variable
   to exactly `true` and redeploy that scope. Confirm the status endpoint
   reports `enabled: true`, the form appears, and a synthetic registration
   follows the existing verification and Terms acceptance flow. Keep Production
   closed. A frontend setting or request body field cannot open the gate.
3. Roll back by removing the variable or setting it to `false`, then redeploy.
   Repeat the direct POST and page checks. Existing accounts continue to work.

Before enabling Production, complete a documented legal/risk review and obtain
explicit owner approval for the final Terms and Privacy Policy,
operator identity/contact, age policy, effective
date, and approved Terms version. Verify the App migration and runtime grants
on hosted Neon, FORCE RLS and isolation, email delivery, rate limiting and
proxy configuration, security-event retention operations in Production (Preview retention verified complete 2026-12-18; Production verification separate), green CI, and
independent QA. This repository change does not approve or perform those steps.
Qualified legal advice is recommended for unresolved interpretations; a
lawyer's signature is not automatically required by statute to open registration.

## Invite-gated registration (operator provisioning)

While public registration is off, `REGISTRATION_ALLOWLIST_EMAILS` can
admit specific invited addresses without any public window. It is a
comma-separated list parsed like `ADMIN_EMAILS` (trim, lowercase,
exact match, read per request), with stricter failure handling:

| Configuration | Mode |
|---|---|
| `PUBLIC_REGISTRATION_ENABLED` exactly `true` | public (allowlist ignored) |
| public off, allowlist unset/empty | closed for everyone |
| public off, allowlist non-empty, every entry a valid email | invite-only for listed addresses |
| public off, allowlist contains any empty/invalid entry | **closed for everyone** (invalid entry poisons the list; never silently dropped) |

In invite mode the request runs the normal chain — eligibility,
validation, per-IP rate limit — and membership is decided after those
member-independent checks, before breached-password screening, hashing,
or any account database access. A non-allowlisted attempt counts toward
the register rate limit and receives the byte-identical 403
`REGISTRATION_CLOSED` body used when fully closed, so the response does
not reveal allowlist membership. Password security, Terms acceptance
and legal evidence, eligibility, and email verification are unchanged
for invited registrations. `GET /api/auth/registration-status` returns
`{ "enabled": false, "inviteOnly": true }` in invite mode (never the
addresses); public and closed responses are unchanged. The register
page shows the form in invite-only mode with neutral copy; the server
decides membership.

### Preview activation and rollback (each step owner-approved)

1. Set `REGISTRATION_ALLOWLIST_EMAILS` on gnosis-api **Preview only**
   to the invited operator email(s); redeploy Preview.
   `PUBLIC_REGISTRATION_ENABLED` stays unset/`false` throughout.
2. Verify status returns `{"enabled":false,"inviteOnly":true}` and a
   non-allowlisted registration POST is refused 403
   `REGISTRATION_CLOSED`.
3. The invited owner registers through the normal UI, verifies email,
   and completes any MFA enrollment.
4. **Rollback/close:** remove `REGISTRATION_ALLOWLIST_EMAILS` and
   redeploy; verify status returns `{"enabled":false}` with no
   `inviteOnly`, a registration POST is refused, and a read-only audit
   shows only the invited account(s) created in the window. Closing
   needs no approval chain; existing accounts are unaffected.
