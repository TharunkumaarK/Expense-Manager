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

## 4. Modal & Overlay Lifecycle Inventory (Phase 1 Audit)

| Element ID | Overlay Class | Open Trigger | Close Trigger | `active` Class | Inline `display` | `Esc` Key | Known Mismatch / Risk |
|---|---|---|---|---|---|---|---|
| `#onboarding-add-account-modal` | `.modal-overlay.onboarding-modal-overlay` | `onboardingController.openWalletModal()` | `closeModal()`, close/cancel btn, backdrop, `Esc` | **Missing** | `none` ↔ `flex` | Yes (`window`) | **PROD-003**: `.modal-overlay` sets `visibility: hidden`; `.onboarding-modal-overlay` omits `visibility: visible`, making modal invisible (`getComputedStyle().visibility === 'hidden'`). |
| `#tx-action-selector-modal` | `.modal-overlay.unified-action-overlay` | `app.openUnifiedTransactionSelector()` | `app.closeUnifiedTransactionSelector()`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | None observed. |
| `#transaction-modal` | `.modal-overlay` | `app.openTransactionModal()` | `app.closeModal('transaction-modal')`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | `closeModal()` does not reset `document.body.style.overflow`. |
| `#transaction-detail-modal` | `.modal-overlay` | `app.openTransactionDetail()` | `app.closeTransactionDetail()`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | Uses dedicated closer rather than generic `closeModal()`. |
| `#quick-edit-modal` | `.modal-overlay` | `app.openQuickEditModal()` | `app.closeModal('quick-edit-modal')`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | No `role="dialog"` / `aria-modal="true"`. |
| `#add-wallet-modal` | `.modal-overlay` | `app.openAddWalletModal()` | `app.closeModal('add-wallet-modal')`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | No `role="dialog"` / `aria-modal="true"`. |
| `#edit-wallet-modal` | `.modal-overlay` | `app.openEditWalletModal()` | `app.closeModal('edit-wallet-modal')`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | No `role="dialog"` / `aria-modal="true"`. |
| `#log-emi-modal` | `.modal-overlay` | `app.openLogEmiModal()` | `app.closeModal('log-emi-modal')`, backdrop | Yes | CSS controlled | **No** | Omitted from `app.js` `Escape` handler list (`js/app.js:525`). |
| `#color-picker-modal` | `.modal-overlay` | `app.openColorPicker()` | `app.closeModal('color-picker-modal')`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | No `role="dialog"`. |
| `#pdf-modal` | `.modal-overlay` | `app.openPdfModal()` | Inline `classList.remove('active')`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | Inline DOM close instead of `app.closeModal('pdf-modal')`. |
| `#category-manage-modal` | `.modal-overlay` | `app.openCategoryManageModal()` | `app.closeCategoryManageModal()`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | Sets `document.body.style.overflow = 'hidden'`; Escape calls generic `closeModal()` which leaves `overflow: hidden` set! |
| `#overall-budget-modal` | `.modal-overlay` | `app.openOverallBudgetModal()` | `app.closeOverallBudgetModal()`, backdrop, `Esc` | Yes | CSS controlled | Yes (`app.js`) | Dedicated Esc branch clears `document.body.style.overflow`. |
| `#conflict-resolution-modal` | `.modal-overlay` | `app.openConflictResolutionModal()` | `app.closeModal('conflict-resolution-modal')`, `resolveSyncConflict()` | Yes | `none` ↔ `flex` | **No** | Mixed inline `style.display='flex'` + `.active`; `closeModal()` removes `.active` but leaves inline `display: flex`. |
| `#closing-wizard-modal` | `.closing-modal-backdrop` | `app.openClosingWizard()` | `app.closeClosingWizard()`, backdrop | Yes | CSS controlled | **No** | Separate backdrop class (`.closing-modal-backdrop`), omitted from `Escape` handler. |
| `#budget-recovery-modal` | `.closing-modal-backdrop` | `app.openBudgetRecoveryModal()` | `app.closeBudgetRecoveryModal()`, backdrop | Yes | CSS controlled | **No** | **PROD-009**: Separate backdrop, fixed 3-col / 5-col grids (`.recovery-options-group`, `.recovery-country-row`), omitted from `Escape` handler. |
| `#focus-overlay` | `.focus-overlay` | `app.openCountryExpansion()` / `openWalletFocus()` | `app.closeFocusOverlay()`, backdrop, `Esc` | Yes | `none` ↔ `flex` | Yes (`app.js`) | Uses 200ms timeout before `style.display = 'none'` and resets `body.style.overflow`. |

### Architectural Takeaway on Modals
There are three distinct modal mechanisms in the codebase:
1. `.modal-overlay` (toggled via `.active`, hidden by `opacity: 0; visibility: hidden; pointer-events: none`)
2. `.closing-modal-backdrop` (toggled via `.active`, `z-index: 9999`)
3. `.focus-overlay` + special overlays setting inline `style.display` alongside `.active`

Do not rewrite modal architecture globally without regression coverage for all 16 overlays above. Any modal using `.modal-overlay` **must** manage `.active` (or explicitly override `visibility: visible`).
