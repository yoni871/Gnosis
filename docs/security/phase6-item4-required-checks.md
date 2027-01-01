# Phase 6 Item #4: proposed required checks

Prepared 2026-12-21. This is a reviewable configuration proposal, not a live
GitHub settings change. Muse Dev 2 owns Item #5 branch protection and the
separate main/production ruleset layout. Item #4 owns only the required status
check entries within those rulesets.

## Required GitHub Actions checks

Use these exact check-run names with GitHub Actions integration ID `15368` in
each branch's separate ruleset. Names are job names, not workflow names.

| Workflow | Required check name | Main now | Production now |
| --- | --- | --- | --- |
| CI | Backend tests | Yes | Yes |
| CI | Offline Bible importer tests | Yes | Yes |
| CI | Encrypted three-project backup and restore rehearsal | Yes | No |
| CI | Frontend tests and build | Yes | Yes |
| CI | PostgreSQL 14 migrations and application tests | Yes | Yes |
| CI | PostgreSQL 18 migrations and application tests | Yes | Yes |
| CI | Browser CSP headers and proxy security | Yes | Yes |
| Security | Dependency advisory gate | Yes | No |
| Security | JavaScript security analysis | Yes | No |

The target set is all nine checks on both branches. Production must first
receive the current Security workflow and CI backup job through an approved
promotion. Until then, production-origin PR branches can lack those three
checks and remain blocked if they are required. PRs targeting production from
branches carrying the current main workflows can run the nine checks, but
that does not establish availability for every production PR.

## Ruleset fragment for each branch

Insert this same rule into each proposed separate branch ruleset, retaining
the branch-specific `conditions` and all Item #5 review/protection rules.
The existing combined ruleset has `strict_required_status_checks_policy: false`;
preserve that value here so this item does not decide Dev 2's update-branch
policy. `do_not_enforce_on_create: false` also preserves the current value.

```json
{
  "type": "required_status_checks",
  "parameters": {
    "do_not_enforce_on_create": false,
    "strict_required_status_checks_policy": false,
    "required_status_checks": [
      { "context": "Backend tests", "integration_id": 15368 },
      { "context": "Offline Bible importer tests", "integration_id": 15368 },
      { "context": "Encrypted three-project backup and restore rehearsal", "integration_id": 15368 },
      { "context": "Frontend tests and build", "integration_id": 15368 },
      { "context": "PostgreSQL 14 migrations and application tests", "integration_id": 15368 },
      { "context": "PostgreSQL 18 migrations and application tests", "integration_id": 15368 },
      { "context": "Browser CSP headers and proxy security", "integration_id": 15368 },
      { "context": "Dependency advisory gate", "integration_id": 15368 },
      { "context": "JavaScript security analysis", "integration_id": 15368 }
    ]
  }
}
```

## Verification and activation gate

- Current main push `0787b616` produced all nine successful GitHub Actions
  checks: CI run `50873023168`, Security run `50873023190`.
- Current production push `c72fece5` produced six successful CI checks in run
  `43064922385`; production has no Security workflow or backup CI job.
- The Security dependency gate runs `node --test scripts/security/audit.test.cjs`
  then `node scripts/security/audit.cjs`. Its PR run `50870101502` passed 7
  tests and full registry audits for backend, frontend and offline importer,
  each with zero unaccepted advisories. Audit registry/parse failures fail
  closed; the test suite exercises that behavior.
- A CI run `50871894370` concluded failure when `Browser CSP headers and proxy
  security` failed. A required check with a failure or missing result must
  block merging; observe this on a test PR before activating the rulesets.
- Confirm both target-branch PR events emit all nine exact names from the
  GitHub Actions app, with successful conclusions. Then Dev 2 can apply the
  separate ruleset layout and Item #4 can add this rule after owner approval.
  Verify a failed check blocks merge and a passing PR is eligible under the
  other ruleset conditions. Do not treat a green workflow summary alone as
  proof that required-check enforcement is active.
