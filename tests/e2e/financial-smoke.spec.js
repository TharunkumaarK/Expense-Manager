import { test, expect } from '@playwright/test';
import { runWithKnownDefect } from '../fixtures/env.js';
import { createMockSupabaseBackend } from '../fixtures/supabase-mock.js';
import { createStandardState } from '../fixtures/state-factories.js';
import { attachConsoleGuard, loginViaUI, navigateToView, openTransactionForm, revealPrivacyValues } from '../fixtures/app-helpers.js';

test.describe('Daily Financial Usage Smoke Suite', () => {
    test('@smoke @mobile @cross-browser creates, edits, deletes expense, logs income, domestic transfer, and international remittance with persistence', async ({ context, page }) => {
        test.setTimeout(45_000);
        const guard = attachConsoleGuard(page);
        const state = createStandardState();
        const backend = createMockSupabaseBackend({ initialCloudState: state });
        await backend.install(context);

        // Auto-accept delete/confirmation dialogs when editing/deleting in UI
        page.on('dialog', dialog => dialog.accept());

        await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });
        await revealPrivacyValues(page);

        // 1. Create Expense (¥5,000 from Salary Account)
        await openTransactionForm(page, 'expense');
        await page.selectOption('#tx-wallet', 'Salary Account');
        await page.fill('#tx-amount', '5000');
        await page.fill('#tx-note', 'E2E Bento Lunch');
        await page.click('#tx-submit-btn');
        await expect(page.locator('#transaction-modal')).not.toHaveClass(/active/);

        // Dashboard Recent Transactions reflects new expense
        await expect(page.locator('#recent-transactions-list')).toContainText('E2E Bento Lunch');

        // 2. Edit Expense (¥5,000 -> ¥8,000) via clicking recent transaction row -> detail/edit
        await page.locator('#recent-transactions-list .dash-recent-row', { hasText: 'E2E Bento Lunch' }).click();
        await expect(page.locator('#transaction-modal')).toHaveClass(/active/);
        await page.fill('#tx-amount', '8000');
        await page.click('#tx-submit-btn');
        await expect(page.locator('#transaction-modal')).not.toHaveClass(/active/);

        // 3. Log Income (+¥50,000 to Salary Account)
        await openTransactionForm(page, 'income');
        await page.selectOption('#tx-wallet', 'Salary Account');
        await page.fill('#tx-amount', '50000');
        await page.fill('#tx-note', 'E2E Side Bonus');
        await page.click('#tx-submit-btn');

        // 4. Domestic Transfer (¥20,000 Salary Account -> Cash)
        await openTransactionForm(page, 'transfer');
        await page.selectOption('#tx-source', 'Salary Account');
        await page.selectOption('#tx-dest', 'Cash');
        await page.fill('#tx-amount', '20000');
        await page.fill('#tx-note', 'E2E ATM Cash');
        await page.click('#tx-submit-btn');

        // 5. International Remittance (¥10,000 -> ₹5,500 Bank Account)
        await openTransactionForm(page, 'remittance');
        await page.selectOption('#tx-source', 'Salary Account');
        await page.selectOption('#tx-dest', 'Bank Account');
        await page.fill('#tx-amount-jpy', '10000');
        await page.fill('#tx-amount-inr', '5500');
        await page.fill('#tx-note', 'E2E Family Remittance');
        await page.click('#tx-submit-btn');

        // Verify visible wallet balances on Wallets view:
        // Salary Account: 200,000 - 8,000 + 50,000 - 20,000 - 10,000 = ¥212,000
        // Cash: 25,000 + 20,000 = ¥45,000
        // Bank Account (IN): 50,000 + 5,500 = ₹55,500
        await navigateToView(page, 'wallets-view');
        await expect(page.locator('#wallets-view .wallet-card', { hasText: 'Salary Account' })).toContainText('212,000');
        await expect(page.locator('#wallets-view .wallet-card', { hasText: 'Cash' })).toContainText('45,000');
        await expect(page.locator('#wallets-view .wallet-card', { hasText: 'Bank Account' })).toContainText('55,500');

        // 6. Delete Expense via Transactions Ledger detail sheet
        await navigateToView(page, 'transactions-view');
        const expenseRow = page.locator('#ledger-timeline-container .ledger-tx-row', { hasText: 'E2E Bento Lunch' });
        await expect(expenseRow).toBeVisible();
        await expenseRow.click();
        await expect(page.locator('#transaction-detail-modal')).toHaveClass(/active/);
        await page.click('#tx-detail-delete-btn');
        await expect(page.locator('#transaction-detail-modal')).not.toHaveClass(/active/);
        await expect(page.locator('#ledger-timeline-container')).not.toContainText('E2E Bento Lunch');

        // Balance after deleting ¥8,000 expense: Salary Account = ¥220,000
        await navigateToView(page, 'wallets-view');
        await expect(page.locator('#wallets-view .wallet-card', { hasText: 'Salary Account' })).toContainText('220,000');

        // 7. Reload and verify persistence
        await page.reload();
        await expect(page.locator('#app-content')).toBeVisible();
        await revealPrivacyValues(page);
        await navigateToView(page, 'wallets-view');
        await expect(page.locator('#wallets-view .wallet-card', { hasText: 'Salary Account' })).toContainText('220,000');
        await expect(page.locator('#wallets-view .wallet-card', { hasText: 'Bank Account' })).toContainText('55,500');
        expect(guard.pageErrors).toEqual([]);
    });

    test('PROD-004: dashboard monthly cash flow includes outgoing & incoming international remittances while keeping transfers neutral', async ({ context, page }, testInfo) => {
        const guard = attachConsoleGuard(page);
        const state = createStandardState();
        const backend = createMockSupabaseBackend({ initialCloudState: state });
        await backend.install(context);

        await runWithKnownDefect(
            test,
            testInfo,
            'PROD-004',
            'renderMonthlySummary() sums only income and expense, excluding outgoing/incoming remittance regional cash flow',
            async () => {
                // Prerequisites: sign in, reveal privacy, record transfer & remittance without error
                await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });
                await revealPrivacyValues(page);

                await openTransactionForm(page, 'transfer');
                await page.selectOption('#tx-source', 'Salary Account');
                await page.selectOption('#tx-dest', 'Cash');
                await page.fill('#tx-amount', '10000');
                await page.click('#tx-submit-btn');
                await expect(page.locator('#transaction-modal')).not.toHaveClass(/active/);

                await openTransactionForm(page, 'remittance');
                await page.selectOption('#tx-source', 'Salary Account');
                await page.selectOption('#tx-dest', 'Bank Account');
                await page.fill('#tx-amount-jpy', '50000');
                await page.fill('#tx-amount-inr', '27500');
                await page.click('#tx-submit-btn');
                await expect(page.locator('#transaction-modal')).not.toHaveClass(/active/);
                expect(guard.pageErrors).toEqual([]);
            },
            async () => {
                const summary = page.locator('#monthly-financial-summary');
                await expect(summary).toContainText('50,000');
                await summary.locator('button.segment-btn', { hasText: 'India' }).click();
                await expect(summary).toContainText('27,500');
            }
        );
    });
});
