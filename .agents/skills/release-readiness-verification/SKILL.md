---
name: release-readiness-verification
description: >-
  Run release-gate verification, environment isolation checks, and checklist review before
  proposing a merge from test to main.
---

# Release Readiness Verification Workflow

1. **Enforce Release Restrictions**: Never merge into `main`, push to `main`, or deploy production autonomously. Never connect tests to production Supabase.
2. **Run Strict Gates**:
   - `npm run test:deployment` (verifies `prod`/`dev` isolation, fail-closed checks, CSP, SW cache).
   - `npm run qa:financial` (verifies financial engine, rollback, closing, loan, and sync safety).
   - `npm run qa:release` (runs Playwright E2E with `RELEASE_GATE=1`, forbidding expected-failure exemptions).
   - `CONTEXT=production BRANCH=main npm run build` (verifies clean production bundle generation; restore dev `dist/` afterward before local testing).
3. **Review Checklist**: Audit every checkbox in `docs/RELEASE_CHECKLIST.md`, including live dev Supabase integration (`npm run test:integration`) and manual physical-device spot checks.
4. **Report Honestly**: Report `PASS`, `FAIL`, `EXPECTED FAILURE`, `BLOCKED`, or `NOT EXECUTED` explicitly. Present exact artifacts/screenshots/traces and unresolved blockers clearly to the repository owner.
