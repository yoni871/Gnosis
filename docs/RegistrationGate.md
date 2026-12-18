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
