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
- `walletManager.getRegionalCashFlow(region, transactions)` reports ordinary income and spending, incoming and outgoing remittances, total inflows and outflows, and net cash flow separately. Callers supply the selected period's ledger. Totals use the recorded currency and amount of each leg and sum in the region's minor units. Each remittance stays a single ledger record.

## 4. Budgets, Rollover & Monthly Closing
- Budgets are enabled/disabled per country independently (`state.budgets[region].enabled`).
- Monthly rollover adjusts the **spending allowance** (`budgets[region].carryover`). Available budget equals the regular budget plus incoming carryover. Unused budget is the available amount less eligible monthly expenses, bounded at zero. The outgoing setting and the explicit recovery decision determine how much carries forward. Wallet balances and regular budget amounts are independent of rollover.
- `getMonthlyClosingPreview(monthKey, nextBudgets)` provides the month, next month, and country projections. `getBudgetRecoveryPreview(option, customAdjustments, carryForward)` provides chronological `unfinalizedMonths` and `monthsPreview` entries, each with a `monthKey` and `countries` keyed by country code. Both previews are read-only.
- Each country projection includes `countryCode`, `currency`, `enabled`, `baseBudget`, `carryoverPrior`, `totalAvailable`, `spent`, `unused`, `rolloverEnabled`, `canChooseRollover`, `rolloverAdded`, `carryDecision`, and `provenance`. Manual closing adds `nextBaseBudget` and `nextTotalAvailable`. Recovery provides the new month and each country's regular budget, incoming carryover, and resulting allowance in `activeMonthSummary`.
- Recovery preserves recorded settings for the tracked month. For missing periods, review requires explicit settings, **Use previous settings** authorizes reuse of known settings, and **Start fresh** resets the new month's incoming carryover while preserving known historical amounts. Unavailable values are `null`, and `missingConfiguration` names the affected months and countries. Disabled countries require no budget decision and still retain actual spending.
- The recovery UI submits the option, adjustments, preview `stateToken`, and optional per-country `carryForward` choices to `commitBudgetRecovery()`. Manual closing accepts the same per-country choice alongside the next regular budget and its preview token. Finalization recomputes the projection inside the existing exclusive mutation coordinator and rejects a changed or already-finalized state.
- Closing a month through `closeCurrentMonth()` or `commitBudgetRecovery()` follows these rules.
  - Reconstructs period-end wallet balances from the available ledger (`reconstructPeriodEndWallets(targetMonthKey)`) by rewinding transactions after `targetMonthKey`. Live wallet balances stay intact. If historical wallet or opening-balance records are incomplete, the derived snapshot has the same limitation.
  - Seals closed months against subsequent edits, additions, or deletions (`isMonthClosed(monthKey)`).
  - Preserves sealed snapshots and the ledger on duplicate finalization. Failed local persistence rolls back the full change. A failed cloud write leaves a pending mutation for the existing synchronization flow.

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
