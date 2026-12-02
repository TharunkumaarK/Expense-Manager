# Expense Manager — Repository Engineering & Agent Instructions

This file is the authoritative instruction set for coding agents working in this repository.

## 1. Architecture and Module Boundaries

Expense Manager is a static, zero-framework PWA deployed on Netlify with client-side persistence and Supabase cloud sync.

- **`index.html`**: Single-page DOM shell, auth/onboarding views, dashboard/ledger/budgets/reports/wallets/settings views, and modal/overlay containers.
- **`js/country-config.js`**: Frozen registry (`CountryConfig`) defining supported countries (`JP`, `IN`, `DE`), currencies (`¥`, `₹`, `€`), decimal precision (`0` for JPY; `2` for INR/EUR), starter wallets, and default categories.
- **`js/supabase-config.dev.js` / `js/supabase-config.prod.js` / `js/supabase-config.js`**: Environment configs (`development` = `nyetklojxqnawdtrrhma`, `em_connected_v2_dev`; `production` = `xrovzkibilgbpawnunle`, `em_connected_v2`). Never commit secret/service-role keys.
- **`js/supabaseClient.js`**: Supabase auth lifecycle (`init`, login/signup, password recovery, logout, session transitions, UI screen routing).
- **`js/storage.js`**: `StorageManager` — local storage persistence, schema v3 continuous ledger migration, exclusive mutation serialization (`runExclusive`), revision-based cloud sync (`syncFromSupabase`, `pushToSupabase`, conflict stashing/resolution), monthly closing (`closeCurrentMonth`), rollover/recovery (`checkRollover`, `getBudgetRecoveryPreview`, `executeBudgetRecoveryCommit`).
- **`js/wallet.js`**: `WalletManager` — pure financial mutation engine (`addExpense`, `addIncome`, `transfer`, `remittance`, `updateTransaction`, `deleteTransaction`, `resetWalletBalance`), strict Gregorian date validation (`getTransactionUtcDay`), currency precision (`isValidAmount`), and loan tracking isolation.
- **`js/charts.js`**: Chart.js visual rendering (`renderJpSpendingTrend`, `renderJpCategoryDonut`, `renderInSpendingTrend`, reports charts).
- **`js/onboarding.js`**: `OnboardingController` — 4-step new-user wizard, local draft persistence, `#onboarding-add-account-modal` account customization, and blocking cloud-confirmation gate on completion.
- **`js/print-report.js`**: Print / PDF report builder (`#print-container`).
- **`js/app.js`**: `App` UI controller — navigation, filters, modals/overlays, dashboards, ledger rendering, loan EMI modal (`saveLogEmiPayment`), closing wizard, and budget recovery UI.
- **`js/startup.js`**: DOM initialization, pointer/rim surface feedback, and production build Service Worker registration.
- **`sw.js` & `scripts/build.mjs`**: Build pipeline compiling JS/CSS via `esbuild` into `dist/`, injecting environment config, CSP `_headers`, and SW precache manifest (`BUILD_ID`, `BUILD_ASSETS`).

## 2. Environment Separation & Release Safety

- **`test` branch**: Development and staging (`development` Supabase project `nyetklojxqnawdtrrhma`). All agent development and testing happens on `test` or a working branch created from `test`.
- **`main` branch**: Production (`production` Supabase project `xrovzkibilgbpawnunle`).
- **Strict Prohibitions**:
  - NEVER merge into `main`, push to `main`, or trigger production deployment without explicit owner approval.
  - NEVER connect automated or destructive tests to production Supabase or modify production user financial data.
  - NEVER expose credentials, API secrets, SMTP passwords, tokens, or personal user exports/PII in code, fixtures, logs, or docs.
  - NEVER include `service_role`, `sb_secret_`, or privileged keys in any frontend file or test script.
  - NEVER weaken auth checks, RLS assumptions, fail-closed environment checks, or financial validation just to make tests pass.

## 3. Financial Integrity, Sync & Security Invariants

1. **Continuous Ledger**: Transactions live in a unified chronological continuous ledger (`schemaVersion >= 3`), sorted descending by date/timestamp. Monthly closing seals historical spending snapshots without erasing wallet balances.
2. **Fail-Closed Validation**: Reject non-finite, zero/negative (where disallowed), excessive precision (more than `fractionDigits`), invalid Gregorian dates (`getTransactionUtcDay`), and closed-month mutations before state changes occur.
3. **Rollback & Atomicity**: Mutations in `StorageManager.runExclusive()` must persist cleanly or roll back in-memory state with history getters and budget accessors intact (`rollbackState()`).
4. **Loan Isolation**: Only transactions explicitly flagged with `isLoanPayment === true || subType === 'loan_emi'` with `principalReduction` metadata may alter `loanConfig`.
5. **Sync Safety & Account Isolation**: Distinguish genuine local pending edits (`pendingSync` / verified unconfirmed mutations) from default or migration state (`localRev > lastConfirmedCloudRevision` alone does not prove a user mutation occurred); verify cloud preconditions with `.maybeSingle()` and fail closed on fetch/write errors; never overwrite unconfirmed remote or local edits silently (require explicit conflict resolution and preserve archival conflict backups); isolate localStorage keys by active `storageKey` and `currentUserId`; clear transient session/modal/search state on logout; and never write incomplete onboarding drafts to Supabase before explicit launch confirmation.

## 4. Visual Identity & Responsive Design

- Preserve the Obsidian glassmorphism aesthetic, Geist & Playfair typefaces, monochrome Lucide icons, and sovereign currency tokens in `css/style.css`.
- Verify responsive UI changes at minimum across `320px`, `360px`, `390px`, `430px`, `768px`, and Desktop (`1280px+`) without horizontal overflow, clipped monetary figures, or unreachable controls.
- Avoid cosmetic redesigns or unrelated UI rewrites outside task scope.

## 5. Mandatory Debugging & Regression Testing Workflow

When investigating bugs or implementing fixes, agents MUST follow this discipline:

1. **Reproduce First**: Confirm the bug against the real rendered UI (or exact failing financial unit) before editing code.
2. **Real Browser Proof Required**: Passing static source string checks or invoking internal JS methods directly (such as `onboardingController.promptAddWallet(region, 'Name')` or `walletManager.addExpense()`) **does not prove** user-facing UI works. User-facing behavior must be tested via real clicks, visible dialogs, form fills, keyboard actions, and DOM geometry/visibility checks against the compiled `dist/` build in Playwright.
3. **Narrow Scope**: Make minimal, surgical changes. Do not perform unrelated refactoring, framework migrations, database rewrites, or endless optimization loops.
4. **Honest Reporting**: Clearly distinguish `PASS`, `FAIL`, `EXPECTED FAILURE` (explicitly linked to a `PROD-XXX` issue ID in `docs/PRODUCTION_BACKLOG.md`), `BLOCKED`, and `NOT EXECUTED`. Never delete failing tests, skip assertions silently, or fake green CI results. `npm run qa:release` forbids expected failures (`RELEASE_GATE=1`).
5. **Conclude Concisely**: Report changed files, exact commands run, observed pass/fail counts, reproduction/regression evidence, and remaining risks.

## 6. Reusable Project Workflows (Skills)

Check and follow the project workflow skills in `.agents/skills/`:
- `.agents/skills/bug-investigation/SKILL.md`
- `.agents/skills/regression-testing/SKILL.md`
- `.agents/skills/financial-integrity-verification/SKILL.md`
- `.agents/skills/release-readiness-verification/SKILL.md`

See `docs/` for architecture (`docs/ARCHITECTURE.md`), financial invariants (`docs/FINANCIAL_INVARIANTS.md`), the active production issue register (`docs/PRODUCTION_BACKLOG.md`), QA commands (`docs/TESTING_AND_QA.md`), and release gates (`docs/RELEASE_CHECKLIST.md`).

## 7. Context and Execution Efficiency

- Inspect only files and documentation relevant to the current task.
- Locate exact symbols and call sites using targeted searches before reading large files.
- Do not perform full-repository audits unless explicitly requested.
- Load only the project skills required for the current implementation.
- Reuse existing utilities, architecture, fixtures, and regression tests.
- Avoid reading generated bundles, dependency directories, historical reports, and obsolete scratch files unless directly necessary.
- Run targeted regression tests during implementation and the broader QA suite at the final integration checkpoint.
- Inspect relevant failure excerpts rather than repeatedly loading complete test logs.
- Do not perform unrelated refactoring or speculative optimization.
- Prioritize correctness, financial integrity, and security over minimizing token consumption when they conflict.
- Report changed files, actual test results, unresolved blockers, and necessary owner actions concisely.
- Stop when the defined acceptance criteria are satisfied. Do not initiate additional optimization cycles.
- Before declaring implementation complete, inspect the final Git diff against the starting commit. Verify that no previously implemented safeguards, regression tests, or required functionality were accidentally reverted during subsequent debugging.
