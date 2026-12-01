---
name: financial-integrity-verification
description: >-
  Verify ledger math, currency precision, date boundaries, closing reconstruction, loan
  isolation, and rollback atomicity in Expense Manager.
---

# Financial Integrity Verification Workflow

1. **Review Invariants**: Consult `docs/FINANCIAL_INVARIANTS.md` before modifying `js/wallet.js`, `js/storage.js`, `js/country-config.js`, or financial handlers in `js/app.js`.
2. **Execute Financial Suites**:
   - Run `npm run qa:financial` (executes `test:deployment`, targeted financial integrity suite, sync/hotfix concurrency suite, loan tracker suites, budget/wallet suites, and static engine architecture checks).
3. **Validate Edge Cases**:
   - Zero/negative/overflow amounts and per-country fraction digits (`JPY=0`, `INR=2`, `EUR=2`).
   - Gregorian calendar boundaries (`getTransactionUtcDay`), leap years, and closed-month guards.
   - Reversibility of edits and deletions (including loan overpayments via `principalReduction`).
   - Delayed closing wallet reconstruction (`reconstructPeriodEndWallets`) leaving live wallets untouched.
4. **Syntax & Build Check**: Verify `node --check js/*.js` and `CONTEXT=branch-deploy BRANCH=test npm run build`.
