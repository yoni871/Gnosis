# Provider and data-flow evidence register (prelaunch)

Repository evidence establishes code paths, not hosted settings or contract
terms. The operator must fill the private evidence references below before
making stronger public promises. Store contracts, credentials, account IDs,
and personal details outside this repository.

| Provider / flow | Verified in repository | Still requires operator evidence |
| --- | --- | --- |
| Vercel hosting/API | Frontend and API deployment configuration; request handling | Account/project, region, logs and retention, backups, subprocessors, DPA/terms, deletion path |
| Neon App/Bible/Commentary | Three database pools, App private-data tables, migration/RLS tests | Hosted role and FORCE RLS checks, regions, backups/PITR, logs, retention, DPA/terms, deletion behavior |
| Resend | Verification, reset, and security mail code | Account settings, recipient data/log retention, subprocessors, region, DPA/terms, deletion path |
| Have I Been Pwned | Five-character SHA-1 prefix range request for password screening | Current API terms and provider-side request logging; no full password or digest is intentionally sent |
| ESV API, API.Bible, NLT API | Licensed chapter requests and a chapter cache | Each license's caching, attribution, link, display, API pass-through, location/logging and termination rules |
| Encrypted off-site backups | Repository backup/rehearsal scripts and CI tests | Hosted schedule, destination, access, retention, restore test, deletion timing |

For each row record privately: contract/terms URL and date, processor role,
data categories, region, subprocessors, log and backup periods, deletion route,
security settings, reviewer, evidence date, and unresolved differences. Review
again when a provider or product data flow changes. No provider claim is
verified merely because a public policy names the provider.

Current code search should also be repeated before launch for analytics SDKs,
advertising, AI export, and public-note routes. Provider use of data for its
own purposes cannot be certified from repository code alone.
