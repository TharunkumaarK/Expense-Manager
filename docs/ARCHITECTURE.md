# Expense Manager Architecture & Modal Audit

## 1. High-Level Data Flow

```text
User UI Event (index.html / js/app.js / js/onboarding.js)
  │
  ├─► Onboarding Flow (OnboardingController)
  │     └─ local draft -> storage.saveData() (deferred cloud push)
  │     └─ Step 4 launch -> storage.markOnboardingCompleted(true) -> pushToSupabase()
  │
  ├─► Financial Mutations (WalletManager + App)
  │     └─ Validation (date, precision, closed month, wallet)
  │     └─ storage.runExclusive(mutator)
  │           ├─ localStorage persist + revision++
  │           └─ enqueueCloudSync() -> pushToSupabase() (CAS / revision check)
  │
  └─► Auth & Cloud Sync (supabaseClient + StorageManager)
        └─ supabaseClient.init() -> onAuthStateChange / getSession()
        └─ storage.syncFromSupabase() -> pull app_state JSONB -> migration preview -> rollover/recovery check
```

## 2. Build, Environments & PWA Caching

- `scripts/build.mjs` compiles all 10 scripts (`supabase-config`, `supabaseClient`, `country-config`, `storage`, `charts`, `wallet`, `onboarding`, `print-report`, `app`, `startup`) + `css/style.css` + vendored `lucide`, `@supabase/supabase-js`, `chart.js`, and `typefaces/*.woff2` into `dist/`.
- Build context is fail-closed:
  - `CONTEXT=production BRANCH=main` -> `prod` config (`xrovzkibilgbpawnunle`).
  - `CONTEXT=branch-deploy|deploy-preview BRANCH=<non-main>` -> `dev` config (`nyetklojxqnawdtrrhma`).
  - Any mismatched/unknown context aborts without writing `dist/`.
- `sw.js` only precaches immutable hashed `assets/*` (anonymous credentials, `redirect: 'error'`) and never caches API auth/rest calls or URLs with tokens.
- `_headers` enforces CSP (`script-src 'self'`, `script-src-attr 'unsafe-inline'`, `connect-src 'self' <supabase https+wss>`).

## 3. Environment Separation Summary

| Environment | Git Branch | Build Context | Supabase Project Ref | Local Storage Key |
|---|---|---|---|---|
| Development / Staging | `test` | `branch-deploy` / `deploy-preview` | `nyetklojxqnawdtrrhma` | `em_connected_v2_dev` |
| Production | `main` | `production` | `xrovzkibilgbpawnunle` | `em_connected_v2` |

## 4. Modal & Overlay Lifecycle Inventory (Phase 1 Audit + Phase 2A Hardening)

| Element ID | Overlay Class | Open Trigger | Close Trigger | `active` Class | Inline `display` | `Esc` Key | Status / Notes |
|---|---|---|---|---|---|---|---|
| `#onboarding-add-account-modal` | `.modal-overlay.onboarding-modal-overlay` | `onboardingController.openWalletModal()` | Close/Cancel btn, backdrop, `Esc`, submit | Yes (Phase 2A) | `none` ↔ `flex` | Yes (`onboarding.js`) | **Fixed (PROD-003)**: Toggle `.active`, manage body scroll, focus restoration, single lifecycle binding. |
| `#tx-action-selector-modal` | `.modal-overlay.unified-action-overlay` | `app.openUnifiedTransactionSelector()` | `app.closeUnifiedTransactionSelector()`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | Verified. |
| `#transaction-modal` | `.modal-overlay` | `app.openTransactionModal()` | `app.closeModal('transaction-modal')`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | `closeModal()` syncs body scroll & focus return. |
| `#transaction-detail-modal` | `.modal-overlay` | `app.openTransactionDetail()` | `app.closeTransactionDetail()`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | Syncs body scroll lock via `_syncBodyScrollLock()`. |
| `#quick-edit-modal` | `.modal-overlay` | `app.openQuickEditModal()` | `app.closeModal('quick-edit-modal')`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | Open minor a11y item: `role="dialog"` / `aria-modal="true"`. |
| `#add-wallet-modal` | `.modal-overlay` | `app.openAddWalletModal()` | `app.closeModal('add-wallet-modal')`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | Open minor a11y item: `role="dialog"` / `aria-modal="true"`. |
| `#edit-wallet-modal` | `.modal-overlay` | `app.openEditWalletModal()` | `app.closeModal('edit-wallet-modal')`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | Open minor a11y item: `role="dialog"` / `aria-modal="true"`. |
| `#log-emi-modal` | `.modal-overlay` | `app.openLogEmiModal()` | `app.closeModal('log-emi-modal')`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`, Phase 2A) | **Fixed (Task E)**: Safe non-mutating Escape dismissal + body scroll/focus sync. |
| `#color-picker-modal` | `.modal-overlay` | `app.openColorPicker()` | `app.closeModal('color-picker-modal')`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | Open minor a11y item: `role="dialog"`. |
| `#pdf-modal` | `.modal-overlay` | `app.openPdfModal()` | Close button, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | Verified. |
| `#category-manage-modal` | `.modal-overlay` | `app.openCategoryManageModal()` | `app.closeCategoryManageModal()`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`, Phase 2A) | **Fixed (Task E)**: Escape now calls `closeCategoryManageModal()`, clearing `body.style.overflow`. |
| `#overall-budget-modal` | `.modal-overlay` | `app.openOverallBudgetModal()` | `app.closeOverallBudgetModal()`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | Uses `_syncBodyScrollLock()` + focus restore. |
| `#conflict-resolution-modal` | `.modal-overlay` | `app.openConflictResolutionModal()` | `app.closeModal('conflict-resolution-modal')`, `resolveSyncConflict()` | Yes | `none` ↔ `flex` | **Blocked intentionally** | **Fixed (Task E)**: `closeModal()` resets `style.display = 'none'`; Escape blocked so sync conflicts cannot be dismissed silently. |
| `#closing-wizard-modal` | `.closing-modal-backdrop` | `app.openClosingWizard()` | `app.closeClosingWizard()`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`, Phase 2A) | **Fixed (Task E)**: Safe non-mutating Escape dismissal (does not confirm month close). |
| `#budget-recovery-modal` | `.closing-modal-backdrop` | `app.openBudgetRecoveryModal()` | `app.closeBudgetRecoveryModal()`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`, Phase 2A) | **Fixed (Task E)**: Escape dismisses modal cleanly while preserving persistent banner & unmutated state (**PROD-009** responsiveness open). |
| `#focus-overlay` | `.focus-overlay` | `app.openCountryExpansion()` / `openWalletFocus()` | `app.closeFocusOverlay()`, backdrop, `Esc` | Yes | `none` ↔ `flex` | Yes (`app.js`) | Syncs body overflow via `_syncBodyScrollLock()`. |

### Architectural Takeaway on Modals
There are three distinct modal mechanisms in the codebase:
1. `.modal-overlay` (toggled via `.active`, hidden by `opacity: 0; visibility: hidden; pointer-events: none`)
2. `.closing-modal-backdrop` (toggled via `.active`, `z-index: 9999`)
3. `.focus-overlay` + special overlays setting inline `style.display` alongside `.active`

Do not rewrite modal architecture globally without regression coverage for all 16 overlays above. Any modal using `.modal-overlay` **must** manage `.active` (or explicitly override `visibility: visible`).

## 5. Privacy-Safe Diagnostics (`appDiagnostics` + Settings → About)
- Bounded in-memory event ring buffer (`window.appDiagnostics`, max 12 sanitized `{ at, source, code }` events) captures auth, sync, and logout error codes without external analytics beacons.
- `app.buildDiagnosticsReport()` strictly allowlists environment, app version, viewport, navigator connectivity, Service Worker state, boolean/enum auth/onboarding/view/sync states, schema version, last confirmed sync timestamp, and sanitized error codes — marking unavailable fields literally `'unavailable'`.
- Defense-in-depth regex redaction strips any accidental emails, UUIDs, JWTs, `sb_*` / `service_role` keys, or URL credential parameters, and omits wallet names, balances, transactions, and raw `localStorage`.
