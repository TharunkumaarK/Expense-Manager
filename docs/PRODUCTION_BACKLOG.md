# Confirmed Production Issue Register

Tracks confirmed production defects and technical stabilization items. Issues marked **Confirmed - Open** are intentionally unresolved in Phase 1 and covered by honest browser regression tests (using Playwright expected-failure annotations linked by issue ID where currently failing) until dedicated fix phases.

---

### PROD-001 — Authentication and email confirmation
- **Priority:** P0
- **Status:** In Progress — App UX Hardened in Phase 2A (Awaiting Live SMTP / Dev Verification)
- **Affected Modules:** `js/supabaseClient.js`, `index.html` (`#auth-screen`, `#reset-password-screen`, `#sync-error-screen`), `css/style.css`
- **Resolution Summary (Phase 2A):**
  - Replaced silent `signInWithPassword` -> `signUp` fallback with explicit **Sign In** / **Create Account** tabs (`#auth-mode-signin`, `#auth-mode-signup`) so wrong passwords in Sign In mode never silently call `signUp`.
  - Added dedicated confirmation-pending panel (`#auth-confirmation-pending`), inline unconfirmed-login resend CTA (`#auth-resend-inline`), `supabase.auth.resend({ type: 'signup', email })` with 60-second cooldown, HTTP 429 rate-limit feedback, and network recovery.
  - Separated email confirmation callback fragments from password recovery (`type=recovery`), added `isInitialized` duplicate-listener guard, structured auth error-code classification, and fixed `#sync-error-signout-btn` (`supabaseClient.handleLogout()`).
- **Remaining Gap:** Real email delivery / SMTP rate limits and clicking live confirmation links must still be verified by the owner against dev Supabase / Netlify preview deployment.

### PROD-002 — False cross-device synchronization conflicts

- **Priority:** P0
- **Status:** Fixed in deterministic Phase 2B.1 coverage. Live development Supabase verification remains pending.
- **Reproduction:** Removing the phone's standalone confirmation metadata caused the old pull to treat its unchanged cache as a local edit when the cloud advanced. The simulation establishes this failure mode. The original production incident's exact cause remains unverified.
- **Resolution:** Persist account-scoped snapshot provenance with local data. Use verified cloud bases for conditional writes, reconcile identical content, and preserve ambiguous or divergent snapshots for review. Realtime deliveries and foreground or reconnect events pull the current row.
- **Compatibility:** An older cache with incomplete provenance can reconcile when its content matches the cloud. Divergent older snapshots without verified lineage still require review.

### PROD-003 — Onboarding account customization modal is invisible
- **Priority:** P0
- **Status:** Fixed in Phase 2A (`tests/e2e/onboarding.spec.js` verified without known-bug exemption)
- **Affected Modules:** `js/onboarding.js` (`openWalletModal`, `hide`), `css/style.css` (`.modal-overlay`, `.onboarding-modal-overlay`), `index.html` (`#onboarding-add-account-modal`)
- **Root Cause:** `js/onboarding.js` previously set `modal.style.display = 'flex'` without `.active`, while `.onboarding-modal-overlay` in `css/style.css` omitted `visibility: visible`.
- **Resolution Summary (Phase 2A):** Removed stale `.onboarding-modal-overlay` `!important` overrides, toggled `.active` alongside `display: flex`, tracked active close callback cleanly across re-renders, added duplicate/empty validation + balance preservation during rename/edit + Escape/backdrop/Cancel/reopen lifecycle + body scroll lock cleanup, and removed expected-failure annotation from `tests/e2e/onboarding.spec.js`.

### PROD-004 — Regional remittance cash-flow accounting
- **Priority:** P1
- **Status:** Resolved in Phase 3A
- **Affected Modules:** `js/wallet.js` (`getRegionalCashFlow`), `js/app.js` (dashboard, Japan analytics, reports), `js/print-report.js`
- **Root Cause:** `renderMonthlySummary()` iterates `activeTxs` and only accumulates `tx.region === region` when `tx.type === 'income' || tx.type === 'expense'`, excluding outgoing/incoming `remittance` flows.
- **Risk:** Dashboard Monthly Cash Flow misstates regional inflow/outflow and net flow whenever money moves internationally between user wallets.
- **Verification:** The normal `PROD-004` browser regression in `tests/e2e/financial-smoke.spec.js` checks exact labeled totals, both remittance directions, domestic transfer neutrality, reporting period and currency, PDF output, edits, deletion, and reload.
- **Acceptance Criteria:** Outgoing remittances count toward source country's regional cash outflow (`sourceAmount`), incoming remittances count toward destination country's regional cash inflow (`destAmount`), domestic transfers stay cash-flow neutral, and remittances never pollute earned income or category budgets.

### PROD-005 — Inconsistent country analytics
- **Priority:** P2
- **Status:** Confirmed - Open (Tracked in `tests/e2e/analytics.spec.js`)
- **Affected Modules:** `js/app.js` (`renderJapanAnalytics`, `renderIndiaAnalytics`, `switchAnalyticsCountry`), `index.html` (`#analytics-view`)
- **Risk:** Japan and India use separate analytics codepaths and DOM cards; enabling/disabling budgeting can hide or alter core analytics (`openCategoryDrilldown` and category exclusions check `storage.isBudgetEnabled('JP')`).
- **Verification Status:** Tracked in browser regression suite verifying core spending/cash-flow analytics visibility when budgeting is disabled.
- **Acceptance Criteria:** Core cash-flow and spending analytics remain accessible for all active countries regardless of per-country budgeting toggle state.

### PROD-006 — Hardcoded Indian chart granularity
- **Priority:** P2
- **Status:** Confirmed - Open (Reproduced in Phase 1 Playwright test as expected failure)
- **Affected Modules:** `js/charts.js` (`renderInSpendingTrend`, line 326), `js/app.js` (`renderIndiaAnalytics`), `index.html`
- **Root Cause:** `charts.renderInSpendingTrend()` calls `this.getSpendingTrendSeries(transactions, 'weekly')` unconditionally and has no daily/weekly/monthly granularity selector like Japan (`#jp-trend-granularity-control`).
- **Risk:** Users managing INR cannot switch trend granularity between daily, weekly, and monthly views.
- **Verification Status:** Browser test in `tests/e2e/analytics.spec.js` verifies missing India granularity selector (`PROD-006`).
- **Acceptance Criteria:** India analytics exposes daily, weekly, and monthly granularity controls matching Japan parity.

### PROD-007 — Wallet and country balance popup styling
- **Priority:** P3
- **Status:** Confirmed - Open (Tracked in `tests/e2e/responsive-modals.spec.js`)
- **Affected Modules:** `index.html` (`#focus-type-badge` "Country Portfolio" at line 3196), `js/app.js` (`openCountryExpansion`, `openWalletFocus`), `css/style.css`
- **Risk:** Minor visual inconsistency (redundant rectangular badge label inside the focus overlay header).
- **Verification Status:** Documented and covered by focus-overlay visibility/layout checks.
- **Acceptance Criteria:** Redundant rectangular metadata badge simplified or removed cleanly without redesigning the focus overlay.

### PROD-008 — Unnecessary HTTP 406 for new users
- **Priority:** P3
- **Status:** Fixed in Phase 2A (`tests/e2e/auth.spec.js` verified without known-bug exemption)
- **Affected Modules:** `js/storage.js` (all `app_state` single-row queries including `syncFromSupabase`)
- **Resolution Summary (Phase 2A):** Replaced `.single()` with `.maybeSingle()` on `app_state` queries and explicitly separated PostgREST/Supabase errors (`if (error)` -> fail closed `SYNC_FAILED` / error propagation) from legitimate zero-row results (`data === null`). Verified via real browser assertions checking array `Accept` headers and zero HTTP 406 responses.

### PROD-009 — Monthly closing and budget recovery responsiveness
- **Priority:** P1
- **Status:** Confirmed - Open (Reproduced at 320px/360px/390px viewports in `tests/e2e/closing-recovery.spec.js`)
- **Affected Modules:** `css/style.css` (`.closing-modal-backdrop`, `.closing-modal-sheet`, `.budget-recovery-sheet`, `.recovery-options-group`, `.recovery-country-row`), `index.html`, `js/app.js`
- **Root Cause:** `.recovery-options-group` (`grid-template-columns: repeat(3, 1fr)`) and `.recovery-country-row` (`grid-template-columns: 140px 1fr 1fr 1fr 1fr`) have no mobile `@media (max-width: ...)` collapse rules inside `css/style.css`, forcing horizontal overflow/cramped columns on mobile viewports (`320px`, `360px`, `390px`).
- **Risk:** Users opening missed-month budget recovery on a phone encounter horizontal clipping, cramped inputs, or obstructed action buttons.
- **Verification Status:** Reproduced across mobile viewports (`320px`, `360px`, `390px`, `430px`) in `tests/e2e/closing-recovery.spec.js` checking horizontal overflow, button reachability, and scroll accessibility (`PROD-009`).
- **Acceptance Criteria:** Both `#closing-wizard-modal` and `#budget-recovery-modal` render cleanly down to `320px` with zero horizontal overflow, readable multi-column-collapsed rows, working vertical scroll, and unobstructed confirmation/cancel buttons.

### PROD-010 — Confusing monthly closing and rollover workflow
- **Priority:** P1
- **Status:** Financial calculations and state transitions corrected in Phase 3A. Presentation and interaction remain open for Phase 3B.
- **Affected Modules:** `js/app.js` (closing wizard and recovery modal), `js/storage.js` (`getBudgetRecoveryPreview`, `commitBudgetRecovery`, `getMonthlyClosingPreview`)
- **Risk:** Users encountering an ordinary missed-month transition face opaque accounting jargon ("Unfinalized Accounting Period", "Review Missed Months / Continue Previous / Start Fresh", sparse numeric columns) instead of a clear explanation of prior budget, actual spending, unused budget, carry-forward decision, and resulting new-month available budget.
- **Verification:** `tests/e2e/closing-recovery.spec.js` and `scratch/test_final_release_targeted_integrity.js` cover read-only previews, rollover boundaries, disabled budgeting, missing history, and pending recovery after a cloud failure. The financial preview contract is documented in [Financial Rules and Invariants](FINANCIAL_INVARIANTS.md#4-budgets-rollover--monthly-closing).
- **Acceptance Criteria:** Plain-language transition UX clearly surfacing previous available budget, actual spent, unused difference, carry-forward choice, and resulting available budget while preserving exact rollover invariants and explicit confirmation.


### PROD-011 — Onboarding exit and draft management

- **Priority:** P1
- **Status:** Initialization/discard fence implemented with deterministic coverage. Live cloud discard remains **BLOCKED** pending migration application and development verification.
- The server serializes initialization and discard by account and advances the generation after successful discard, including when no row exists. The client preserves the original generation on retry and reload. The RPC protects completed and historical records even if their current payload resembles a draft.
- The mandatory integration suite checks cross-account access, direct table permissions, stale and fresh initialization, and discard races. Follow the [ordered development setup](RELEASE_CHECKLIST.md#2-required-live-development-evidence). Live credentials and schema evidence were unavailable; live RLS, Realtime, SMTP, and Safari/PWA remain outstanding.

### Outstanding Phase 2A review

- Verify live development SMTP delivery and password recovery links. Phase 2B.2 covered the recovery flow and persisted logout with mocks.
- Verify real account isolation using live development Supabase RLS tests.
