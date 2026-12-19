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

## Phased-registration eligibility (Step 7 PR B)

With the gate open, `POST /api/auth/register` next enforces the
country/age matrix (US 13+; EU/EEA 16+; UK 16+; Brazil/India 18+; all
other countries blocked) using the most restrictive of the geo country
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
   effective date approved and archived, counsel determinations on the
   phased matrix/geo/targeting recorded, operator identity/contact
   resolved. Drafts stay unpublished/noindex until then.
2. **Per-environment prerequisites (Preview, then Production
   separately):** database snapshot taken and preserved; pending
   migrations applied in order (including
   `20261220000000` eligibility evidence and
   `20261221000000_sensitive-data-consent`) with exact runtime grants
   verified (consent state `SELECT, INSERT, UPDATE` only; no grant on
   evidence ledgers; PUBLIC none; RLS+FORCE checked); the same strong
   `REGISTRATION_GEO_ASSERTION_SECRET` set on both the frontend and
   API Vercel projects for that scope (unset/weak fails closed);
   retention schedules and health checkers active and verified.
3. **Disposable-scope verification:** in an authorized disposable
   Preview scope only, set `PUBLIC_REGISTRATION_ENABLED` to exactly
   `true`, redeploy that scope, and verify end to end with synthetic
   accounts: matrix allow/block per country group (US 13+, EU/EEA
   16+, UK 16+, Brazil/India 18+, others blocked), most-restrictive
   geo-vs-declared behavior, neutral blocked errors, zero user/acceptance/evidence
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
   register POST returns 403 `REGISTRATION_CLOSED`. Existing
   accounts, login, and study data are unaffected. Geo-secret or
   consent failures fail closed on their own; do not weaken them to
   restore registration. Snapshot restore is a last resort requiring
   separate owner approval.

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
