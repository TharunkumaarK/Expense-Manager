# Confirmed Production Issue Register

Tracks confirmed production defects and technical stabilization items. Issues marked **Confirmed - Open** are intentionally unresolved in Phase 1 and covered by honest browser regression tests (using Playwright expected-failure annotations linked by issue ID where currently failing) until dedicated fix phases.

---

### PROD-001 — Authentication and email confirmation
- **Priority:** P0
- **Status:** Confirmed - Open (Live email delivery partially manual; resend/confirmation UX incomplete)
- **Affected Modules:** `js/supabaseClient.js`, `index.html` (`#auth-screen`, `#reset-password-screen`)
- **Risk:** New users may get stuck without clear confirmation status, resend action, expired-link recovery, or clear distinction between bad password vs unconfirmed email. Currently `handleLogin()` attempts `signInWithPassword` then falls back transparently to `signUp` with no dedicated resend confirmation button.
- **Verification Status:** Deterministic browser coverage (`tests/e2e/auth.spec.js`) verifies form validation, login, bad credentials, signup confirmation banner, password recovery screen, logout, unauthorized gating, and session restore via controlled auth responses. Live dev-Supabase signup confirmation & SMTP delivery remain an opt-in integration / manual release check.
- **Acceptance Criteria:** Explicit signup/confirmation UI states, resend confirmation workflow with rate-limit handling, clear error differentiation (wrong password vs existing unconfirmed account vs expired recovery link), verified end-to-end against real Supabase email flow.

### PROD-002 — False cross-device synchronization conflicts
- **Priority:** P0
- **Status:** Confirmed - Open
- **Affected Modules:** `js/storage.js` (`syncFromSupabase`, `lastConfirmedCloudRevision`, `arePersistedStatesEqual`, `enqueueCloudSync`), `js/app.js` (`openConflictResolutionModal`)
- **Risk:** Opening a second clean/stale device after recording transactions on a primary device can trigger `#conflict-resolution-modal` (specifically when local established/legacy state revision/content heuristics trigger Case C/D) instead of silently adopting authoritative newer confirmed cloud state.
- **Verification Status:** Multi-context Playwright harness (`tests/e2e/sync.spec.js`) tests fresh device load, stale clean device sync, cross-context updates, reconnect, pending edits, and real conflict divergence against controlled remote fixtures. Real multi-device Supabase integration remains opt-in under `tests/integration/`.
- **Acceptance Criteria:** A clean device with no unpushed local mutations automatically adopts newer confirmed cloud state without showing conflict modals; genuine concurrent divergent mutations still stash conflict backups and prompt user resolution; zero silent data loss.

### PROD-003 — Onboarding account customization modal is invisible
- **Priority:** P0
- **Status:** Confirmed - Open (Reproduced in Phase 1 Playwright test as expected failure)
- **Affected Modules:** `js/onboarding.js` (`openWalletModal`, `closeModal`), `css/style.css` (`.modal-overlay`, `.onboarding-modal-overlay`), `index.html` (`#onboarding-add-account-modal`)
- **Root Cause:** `js/onboarding.js:911` sets `modal.style.display = 'flex'` without adding `.active`. `.modal-overlay` in `css/style.css:1794` applies `visibility: hidden`, and `.onboarding-modal-overlay` (`css/style.css:12375`) overrides `opacity` and `pointer-events` but not `visibility`.
- **Risk:** Users cannot add, rename, or customize accounts during onboarding Step 3 without browser console workarounds.
- **Verification Status:** Reproduced via real clicks on Step 3 "Add Account" and account edit buttons in `tests/e2e/onboarding.spec.js` (annotated `PROD-003` expected failure in standard `qa` mode; fails strictly in `RELEASE_GATE=1`).
- **Acceptance Criteria:** Clicking "Add Account" or Edit/row info opens `#onboarding-add-account-modal` with `visibility === 'visible'`, interactive name/type/theme controls, save/cancel/Esc dismissal, and full persistence to `draft.wallets`.

### PROD-004 — Regional remittance cash-flow accounting
- **Priority:** P1
- **Status:** Confirmed - Open (Reproduced in Phase 1 Playwright test as expected failure)
- **Affected Modules:** `js/app.js` (`renderMonthlySummary`, lines 3995-4001), `js/wallet.js`, `js/charts.js`
- **Root Cause:** `renderMonthlySummary()` iterates `activeTxs` and only accumulates `tx.region === region` when `tx.type === 'income' || tx.type === 'expense'`, excluding outgoing/incoming `remittance` flows.
- **Risk:** Dashboard Monthly Cash Flow misstates regional inflow/outflow and net flow whenever money moves internationally between user wallets.
- **Verification Status:** Reproduced via deterministic Playwright test in `tests/e2e/financial-smoke.spec.js` (checking regional Monthly Cash Flow after an international remittance, annotated `PROD-004`).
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
- **Status:** Confirmed - Open (Reproduced in Phase 1 Playwright test)
- **Affected Modules:** `js/storage.js` (`syncFromSupabase` line 1882, plus `.single()` calls at lines 769, 2222, 2356)
- **Root Cause:** `supabaseClient.client.from('app_state').select('state, updated_at').eq('user_id', userId).single()` sends `Accept: application/vnd.pgrst.object+json`, causing PostgREST HTTP `406` (`PGRST116`) when a brand-new user has 0 rows in `app_state`.
- **Risk:** Console/network noise on every first sign-in for genuine new users.
- **Verification Status:** Deterministic browser network test confirms `.single()` header/request pattern and handling of HTTP 406 `PGRST116`.
- **Acceptance Criteria:** Initial optional fetch uses `.maybeSingle()`, eliminating HTTP 406 for 0-row accounts while strictly separating missing-row (`data === null`) from server/RLS errors without relaxing RLS policies.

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
- **Status:** Confirmed - Open
- **Affected Modules:** `js/app.js` (`openBudgetRecoveryModal`, `renderBudgetRecoveryModal`, `setBudgetRecoveryOption`, closing wizard), `js/storage.js` (`getBudgetRecoveryPreview`, `executeBudgetRecoveryCommit`)
- **Risk:** Users encountering an ordinary missed-month transition face opaque accounting jargon ("Unfinalized Accounting Period", "Review Missed Months / Continue Previous / Start Fresh", sparse numeric columns) instead of a clear explanation of prior budget, actual spending, unused budget, carry-forward decision, and resulting new-month available budget.
- **Verification Status:** Regression assertions in `tests/e2e/closing-recovery.spec.js` confirm read-only preview non-mutation, rollover math boundaries, budgeting-disabled country handling, and UI state behavior.
- **Acceptance Criteria:** Plain-language transition UX clearly surfacing previous available budget, actual spent, unused difference, carry-forward choice, and resulting available budget while preserving exact rollover invariants and explicit confirmation.
