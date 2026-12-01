# Automated Testing & QA Guide

Expense Manager separates automated verification into three distinct layers so fast, offline browser and financial checks run locally and on every CI push without touching live credentials or production data.

## 1. Test Layers

### Layer A — Deterministic Browser Regression Tests (`tests/e2e/*.spec.js`)
- Runs in **Playwright** against a compiled, local static server serving the **development `dist/` build** (`CONTEXT=branch-deploy BRANCH=test`).
- **Environment verification**: Test startup asserts `dist/` bundles contain the development project ref (`nyetklojxqnawdtrrhma`) and **fail closed** if production ref (`xrovzkibilgbpawnunle`) is detected.
- Uses real browser clicks, visible modals, text entry, form submissions, navigation, keyboard interactions (`Escape`), `page.clock` for month transitions, multi-context storage isolation for cross-device sync, and controlled HTTP route interception for Supabase endpoints.
- **No shortcuts**: UI tests interact with rendered controls rather than calling `walletManager.*` or `onboardingController.promptAddWallet(..., 'name')` directly.

### Layer B — Live Development Integration Tests (`tests/integration/*.spec.js`)
- Strictly **opt-in** and connects **only** to the development Supabase project (`nyetklojxqnawdtrrhma`).
- Configured via environment variables (`EM_DEV_TEST_EMAIL`, `EM_DEV_TEST_PASSWORD`, optional secondary account, never hardcoded, never checked into git, never using production user credentials).
- Exits cleanly with an explicit `BLOCKED / SKIPPED (missing dev credentials)` summary when run without credentials — never reports unexecuted live tests as `PASS`.

### Layer C — Existing Financial Engine & Build Verification (`scripts/test-deployment.mjs`, `scratch/test_*.js`, `scratch/test_*.py`)
- **Deployment Gate (`npm run test:deployment`)**: 16 tests verifying context separation (`prod` vs `dev`), fail-closed config validation, reproducible builds, CSP headers, and Service Worker precaching.
- **Core Financial & Integrity Suites** (integrated into `npm run qa:financial`):
  - `scratch/test_final_release_targeted_integrity.js` (101 assertions: F01–F06, 11-step ledger lifecycle)
  - `scratch/test_phase5_final_hotfix.js` (203 assertions: sync concurrency, note fingerprint, queue drain)
  - `scratch/test_budgets_pass4.js`, `scratch/test_wallets_pass5.js`, `scratch/test_wallet_rename_cascading.js`
  - `scratch/test_loan_tracker_logging.js`, `scratch/test_loan_configurable_percentage.js`, `scratch/test_loan_deletion_and_tenure.js`, `scratch/test_loan_region_settings.js`
  - `scratch/test_phase1_final_corrections.js`, `scratch/test_ux_simplification_phase1.js`
  - `scratch/test_phase5_financial_engine.py` (static architecture checks; CDP part skips cleanly when `/opt/google/chrome/google-chrome` is absent)
- **Known Broken / Legacy Scratch Scripts** (excluded from routine `qa`, preserved in `scratch/`):
  - `scratch/test_edge_cases.js` (hangs/times out on HEAD)
  - `scratch/test_phase2_hotfix.js`, `scratch/test_phase2_usability.js`, `scratch/test_phase5_release_candidate_suite.js` (fail on HEAD `046ef8d` due to drift or missing `path` import / fixture path)
  - Legacy Python scripts referencing hardcoded local paths (`/home/tharunkumaark/Downloads/...`, `/tmp/production_export.json`) or `/usr/bin/google-chrome` (broken symlink in container).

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

# Opt-in live dev Supabase integration tests (requires EM_DEV_TEST_EMAIL / EM_DEV_TEST_PASSWORD)
npm run test:integration

# Full deterministic release gate (forbids EXPECTED FAILURE annotations; fails while any PROD blocker remains)
npm run qa:release
```

## 3. Handling Confirmed Production Bugs (`PROD-XXX`)

Tests reproducing confirmed unresolved bugs use Playwright's `markKnownBug(testInfo, 'PROD-XXX', ...)` helper:
- In routine mode (`npm run qa` / `npm run test:e2e`): Playwright executes the real browser steps with `test.fail(...)`, annotating the report visibly with `[known-issue] PROD-XXX`. If the underlying bug suddenly starts passing unexpectedly, Playwright flags an unexpected pass so the annotation is removed; if another assertion regresses before/outside the bug, it still fails CI.
- In strict release gate mode (`RELEASE_GATE=1`, used by `npm run qa:release`): `markKnownBug` does **not** invoke `test.fail()`, so **every unresolved release-blocking defect fails the release gate**.

## 4. Troubleshooting

- **Chromium missing**: Run `npx playwright install chromium` (and `npx playwright install firefox` for Firefox).
- **`dist/` stale or missing**: `playwright.config.js` builds dev `dist/` automatically before starting the test web server, or run `CONTEXT=branch-deploy BRANCH=test npm run build`.
- **Inspecting failed tests**: Run `npm run test:e2e:report` or inspect `test-results/<test>/trace.zip` and failure screenshots via `npx playwright show-trace <path>`.
