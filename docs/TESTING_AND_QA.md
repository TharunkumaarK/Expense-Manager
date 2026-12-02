# Automated Testing & QA Guide

Expense Manager separates automated verification into three distinct layers so fast, offline browser and financial checks run locally and on every CI push without touching live credentials or production data.

## 1. Test Layers

### Layer A — Deterministic Browser Regression Tests (`tests/e2e/*.spec.js`)
- Runs in **Playwright** against a compiled, local static server serving the **development `dist/` build** (`CONTEXT=branch-deploy BRANCH=test`).
- **Environment verification**: Test startup asserts `dist/` bundles contain the development project ref (`nyetklojxqnawdtrrhma`) and **fail closed** if production ref (`xrovzkibilgbpawnunle`) is detected.
- Uses real browser clicks, visible modals, text entry, form submissions, navigation, keyboard interactions (`Escape`), `page.clock` for month transitions, multi-context storage isolation for cross-device sync, and controlled HTTP route interception for Supabase endpoints.
- **No shortcuts**: UI tests interact with rendered controls rather than calling `walletManager.*` or `onboardingController.promptAddWallet(..., 'name')` directly.

### Layer B — Live Development Integration Tests (`tests/integration/*.spec.js`)
- Connects only to the development Supabase project `nyetklojxqnawdtrrhma`. Node and browser clients validate the exact development origin. Browser coverage uses the freshly compiled development build.
- Provision **two confirmed, disposable development Auth accounts** with no `app_state` row and no other active devices. Set `EM_DEV_TEST_EMAIL`, `EM_DEV_TEST_PASSWORD`, `EM_DEV_TEST_EMAIL_SECONDARY`, and `EM_DEV_TEST_PASSWORD_SECONDARY` in a protected local environment or GitHub Environment. Set `EM_DEV_ALLOW_MUTATIONS=1` only after designating both accounts for synthetic mutations. Keep credentials out of chat, Git, and logs.
- Each scenario confirms ownership and both namespaces start empty. Fixtures use unique synthetic markers and conditional updates. Cleanup verifies the row belongs to the current run before deleting it through the RPC. If cleanup is refused or interrupted, inspect and reset the **disposable development fixtures only** before retrying. Existing rows block setup rather than being replaced.
- Prepare the [discard RPC migration](../supabase/migrations/202612020001_discard_onboarding_draft.sql) in development. Verify schema, function ownership and grants, direct table policies, and the Realtime publication using the [release checklist](RELEASE_CHECKLIST.md). The current initialization path has an absent-row discard race and remains a release blocker.
- Required scenarios cover RLS outcomes, discard eligibility and races, Realtime, foreground refresh, offline persistence and reconciliation, and device/tab auth. Live output reports fixed scenario names and safe observations. Screenshots, traces, videos, request dumps, and ordinary CI uploads are disabled. Missing credentials are **BLOCKED**, and failed, skipped, missing, or expected-failure scenarios cannot produce passing evidence.

### Layer C — Existing Financial Engine & Build Verification (`scripts/test-deployment.mjs`, `scratch/test_*.js`, `scratch/test_*.py`)
- **Deployment Gate (`npm run test:deployment`)**: 16 tests verifying context separation (`prod` vs `dev`), fail-closed config validation, reproducible builds, CSP headers, and Service Worker precaching.
- **Core Financial, Mock Contract & Integrity Suites** (integrated into `npm run qa:financial`):
  - `tests/unit/supabase-mock-contract.test.mjs` (verifies PostgREST PATCH 0-row `200 []`, absent `revision` non-coercion, JWT user isolation, refresh token binding, and resend routes)
  - `scratch/test_final_release_targeted_integrity.js` (101 assertions: F01–F06, 11-step ledger lifecycle)
  - `scratch/test_phase5_final_hotfix.js` (sync concurrency, confirmed snapshots, and note fingerprints)
  - `scratch/test_budgets_pass4.js`, `scratch/test_wallets_pass5.js`, `scratch/test_wallet_rename_cascading.js`
  - `scratch/test_loan_tracker_logging.js`, `scratch/test_loan_configurable_percentage.js`, `scratch/test_loan_deletion_and_tenure.js`, `scratch/test_loan_region_settings.js`
  - `scratch/test_phase1_final_corrections.js`, `scratch/test_ux_simplification_phase1.js`
  - `scratch/test_phase5_financial_engine.py` (static architecture checks and a synthetic legacy ledger in local Chrome, when available)
- **Legacy Scratch Script Triage (Task J Audit):**

| Script | Observation on Phase 2A `test` HEAD | Root Cause | Disposition |
|---|---|---|---|
| `scratch/test_edge_cases.js` | Passes all 6 financial assertions, then process hangs | `StorageManager.initSyncChannel()` opens a Node `BroadcastChannel` keeping the event loop open without `process.exit(0)` | Covered in `test_final_release_targeted_integrity.js`; left untouched for historical audit |
| `scratch/test_phase2_hotfix.js` | Fails (`ReferenceError: FinancialPrintReport is not defined`) | Harness loads `js/app.js` without `js/print-report.js` added in later Phase 4/5 print work | Obsolete harness; superseded by `qa:financial` + E2E specs |
| `scratch/test_phase2_usability.js` | Fails assertion `1.4: Explains same-currency transfers should not be recorded as income` | Legacy onboarding/copy expectation later simplified | Superseded by `test_phase1_final_corrections.js` & `test_ux_simplification_phase1.js` |
| `scratch/test_phase5_release_candidate_suite.js` | Fails (`ReferenceError: path is not defined`) & expects `/tmp/ExpenseManager_Production_Export_2026-11-16.json` | Missing `path` import + hardcoded personal temp export fixture | Never import personal `/tmp` exports; superseded by `test_final_release_targeted_integrity.js` |
| Legacy `.py` CDP scripts (`test_mobile_qa.py`, etc.) | Hardcode local Chrome paths (`/usr/bin/google-chrome`, `/opt/google/chrome/...`) or Downloads exports | One-off container-local manual audit scripts | Superseded by Playwright `tests/e2e/responsive-modals.spec.js` & `tests/e2e/closing-recovery.spec.js` |

## 2. Owner Commands

```bash
# Routine daily verification (build dev dist + deployment tests + financial checks + deterministic Playwright E2E)
npm run qa

# Playwright E2E tests only (against compiled dev dist/)
npm run test:e2e

# Interactive Playwright UI inspector
npm run test:e2e:ui

# Open the Playwright HTML report
npm run test:e2e:report

# Financial integrity & deployment gate suite only
npm run qa:financial

# Check JS syntax independently for each application, script, test, and configuration module
npm run check:syntax

# Optional live dev integration. With missing prerequisites it prints BLOCKED and exits 0.
EM_DEV_ALLOW_MUTATIONS=1 npm run test:integration

# Required live evidence for the exact clean candidate. Missing prerequisites fail.
EM_DEV_ALLOW_MUTATIONS=1 REQUIRE_LIVE_INTEGRATION=1 npm run test:integration

# Full deterministic release gate (forbids EXPECTED FAILURE, skipped tests, and .only; fails while any PROD blocker remains)
npm run qa:release
```

## 3. Handling Confirmed Production Bugs (`PROD-XXX`) & Prerequisite Isolation

Tests reproducing confirmed unresolved bugs use Playwright's `runWithKnownDefect(test, testInfo, 'PROD-XXX', ...)` or `markKnownBug(test, testInfo, 'PROD-XXX', ...)` in `tests/fixtures/env.js`:
- `runWithKnownDefect()` executes shared setup/prerequisites **before** calling `markKnownBug()`, ensuring login, setup, or data corruption failures still fail CI immediately rather than being masked as expected failures.
- In routine mode (`npm run qa` / `npm run test:e2e`, CI job `Development QA`): Playwright executes with `test.fail(...)`, annotating the report visibly with `[known-issue] PROD-XXX`.
- In strict release gate mode (`RELEASE_GATE=1`, CI job `Production Release Gate` for PRs targeting `main`, and local `npm run qa:release`): `markKnownBug` is disabled and `scripts/run-qa-release.mjs` parses `test-results/results.json` to reject any expected failure (`expectedStatus === 'failed'`), skipped test, or failure. Note: inside this container environment Chromium runs cleanly while Firefox (`seccomp clone ENOSYS`) and WebKit (missing root system libs) run in CI `ubuntu-latest`.

## 4. Troubleshooting

- **Chromium missing**: Run `npx playwright install chromium` (and `npx playwright install firefox` for Firefox).
- **`dist/` stale or missing**: `playwright.config.js` builds dev `dist/` automatically before starting the test web server, or run `CONTEXT=branch-deploy BRANCH=test npm run build`.
- **Inspecting failed tests**: Run `npm run test:e2e:report` or inspect `test-results/<test>/trace.zip` and failure screenshots via `npx playwright show-trace <path>`.
