# Financial Rules and Invariants

All changes touching `js/wallet.js`, `js/storage.js`, `js/country-config.js`, or `js/app.js` mutations must uphold these invariants.

## 1. Continuous Ledger & Wallet Balances
- Schema v3 stores all transactions in a single continuous chronological array (`state.transactions`), sorted newest-first via `_sortContinuousTransactions()`.
- Real-world wallet balances persist continuously across calendar months and never reset to `0` on month transitions.
- Every wallet mutation (`addExpense`, `addIncome`, `transfer`, `remittance`, `updateTransaction`, `deleteTransaction`, `resetWalletBalance`) must be mathematically invertible: creating then deleting a transaction must restore exact prior wallet balances.
- Deleting a wallet that is referenced in transactions, transfers, or remittances is forbidden to preserve historical referential integrity.

## 2. Precision, Currencies & Dates
- Supported sovereign currencies (`CountryConfig`):
  - `JP` (`¥` JPY): `fractionDigits = 0` (whole yen only).
  - `IN` (`₹` INR): `fractionDigits = 2`.
  - `DE` (`€` EUR): `fractionDigits = 2`.
- `walletManager.isValidAmount(amount, currency)` enforces `Number.isFinite`, positive bounds (`<= 1e12`), and maximum fractional precision matching currency rules.
- Every transaction date must pass strict Gregorian calendar validation via `getTransactionUtcDay(date)` (`YYYY-MM-DD`, valid leap years, valid month/day ranges). Invalid dates (e.g., `2026-02-29`, `2026-02-30`, `2026-04-31`) must be rejected before state mutation.

## 3. Transfers vs. International Remittances
- **Domestic Transfer (`type: 'transfer'`)**: Strictly same-currency wallet-to-wallet movement. Net regional balance and regional cash flow remain unchanged.
- **International Remittance (`type: 'remittance'`)**: Strictly cross-currency movement (`sourceAmount` debited from source wallet, `destAmount` credited to destination wallet). Stored amounts reflect exact entered values (no synthetic FX guesswork). Must never be classified as ordinary earned income or category consumption expenditure.

## 4. Budgets, Rollover & Monthly Closing
- Budgets are enabled/disabled per country independently (`state.budgets[region].enabled`).
- Monthly rollover adjusts **spending limit allowance** (`rolloverCarryover`) only — it never alters actual wallet cash balances or base recurring budgets.
- Opening a closing or budget-recovery preview (`getBudgetRecoveryPreview()`) must be strictly read-only and must never mutate state or `localStorage`.
- Closing a month (`closeCurrentMonth()`, `executeBudgetRecoveryCommit()`):
  - Reconstructs exact period-end wallet balances (`reconstructPeriodEndWallets(targetMonthKey)`) by rewinding transactions after `targetMonthKey`, leaving live wallets untouched.
  - Seals closed months against subsequent edits, additions, or deletions (`isMonthClosed(monthKey)`).
  - Rejects duplicate closure of an already finalized month idempotently.

## 5. Loan Tracker Isolation
- Only explicit loan EMI transactions (`tx.isLoanPayment === true || tx.subType === 'loan_emi'`) may mutate `state.loanConfig` (`duesPaid`, `principalLeft`).
- Ordinary expenses filed under loan categories (e.g., `in-loan`) or matching note substrings (e.g., `"Loan EMI"`) must never modify loan principal or dues counts on create, edit, or delete.
- Overpayment clamping (`Math.min(oldPrincipal, amount)`) records exact `tx.principalReduction` so editing or deleting clamped payments restores exact pre-payment principal.

## 6. Atomic Persistence & Sync Conflict Safety
- Schema migrations and mutations persist to `localStorage` before committing live references; failures roll back in-memory state (`rollbackState()`) with accessors preserved.
- Cloud push (`pushToSupabase()`) defers while `preferences.onboardingCompleted !== true` so incomplete onboarding drafts never pollute cloud rows.
- Persist account-scoped provenance and the snapshot in a single local write. A matching clean record permits adoption of a newer cloud snapshot. Pending mutations carry their confirmed base. Missing or incomplete provenance requires exact content reconciliation or explicit review.
- Writes are conditional on the verified cloud revision. For legacy rows without a JSON revision, match both a null revision and the observed row timestamp. A zero-row result requires a fresh read. Acknowledge only the matching outbound snapshot and keep later local mutations pending.
- Retain pending and ambiguous snapshots through disconnects, reloads, and conflicts. Archive the replaced side before applying an explicit resolution. Realtime notifications trigger an account-scoped pull and cannot directly replace persisted data.
