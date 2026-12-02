import { test, expect } from '@playwright/test';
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

    test('PROD-004 reports exact regional cash flow across remittances, edits, and reload', async ({ context, page }) => {
        test.setTimeout(45_000);
        test.setTimeout(60_000);
        await page.clock.install({ time: new Date('2026-12-20T10:00:00Z') });
        const guard = attachConsoleGuard(page);
        const backend = createMockSupabaseBackend({ initialCloudState: createStandardState({
            currentMonthKey: '2026-12',
            transactions: [
                { id: 'income', type: 'income', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 10000, date: '2026-12-01' },
                { id: 'expense', type: 'expense', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 2500, categoryId: 'jp-food', date: '2026-12-02' },
                { id: 'prior', type: 'remittance', sourceId: 'Salary Account', destId: 'Bank Account', sourceCurrency: 'JPY',
                    destCurrency: 'INR', sourceAmount: 9000, destAmount: 4321.05, exchangeRate: '0.5', date: '2026-11-30' }
            ]
        }) });
        await backend.install(context);
        await page.addInitScript(() => { window.print = () => { window.reportPrintRequested = true; }; });
        page.on('dialog', dialog => dialog.accept());
        await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });
        await revealPrivacyValues(page);

        const summary = page.locator('#monthly-financial-summary');
        async function expectSummary(country, inflows, outflows, net) {
            await summary.getByRole('button', { name: country }).click();
            for (const [label, value] of [['Total Inflows', inflows], ['Total Outflows', outflows], ['Net Cash Flow', net]]) {
                const card = summary.locator('.monthly-stat-card').filter({ has: page.getByText(label, { exact: true }) });
                await expect(card.locator('.monthly-stat-value')).toHaveText(value);
            }
        }
        async function remit(source, destination, sent, received, note) {
            await openTransactionForm(page, 'remittance');
            await page.selectOption('#tx-source', source);
            await page.selectOption('#tx-dest', destination);
            await page.fill('#tx-amount-jpy', sent);
            await page.fill('#tx-amount-inr', received);
            await page.fill('#tx-note', note);
            await page.click('#tx-submit-btn');
            await expect(page.locator('#transaction-modal')).not.toHaveClass(/active/);
        }

        await openTransactionForm(page, 'transfer');
        await page.selectOption('#tx-source', 'Salary Account');
        await page.selectOption('#tx-dest', 'Cash');
        await page.fill('#tx-amount', '10000');
        await page.click('#tx-submit-btn');
        await expectSummary('Japan (¥)', '¥10,000', '¥2,500', '+¥7,500');

        await remit('Salary Account', 'Bank Account', '50000', '27500.75', 'Outgoing remittance');
        await expectSummary('Japan (¥)', '¥10,000', '¥52,500', '¥-42,500');
        await expectSummary('India (₹)', '₹27,500.75', '₹0', '+₹27,500.75');
        await remit('Bank Account', 'Salary Account', '500.25', '850', 'Reverse remittance');
        await expectSummary('Japan (¥)', '¥10,850', '¥52,500', '¥-41,650');
        await expectSummary('India (₹)', '₹27,500.75', '₹500.25', '+₹27,000.5');

        await navigateToView(page, 'analytics-view');
        await expect(page.locator('#jp-kpi-income')).toHaveText('¥10,000');
        await expect(page.locator('#jp-kpi-expenses')).toHaveText('¥2,500');
        await expect(page.locator('#jp-kpi-savings')).toHaveText('-¥41,650');
        await navigateToView(page, 'reports-view');
        async function expectReport(label, value) {
            const card = page.locator('.reports-kpi-card').filter({ has: page.getByText(label, { exact: true }) });
            await expect(card.locator('.reports-kpi-val')).toHaveText(value);
        }
        await expectReport('Total Income', '¥10,000');
        await expectReport('Total Expenses', '¥2,500');
        await expectReport('Net Cash Flow', '¥-41,650');
        await expect(page.locator('.reports-budget-perf-card .budget-stat-item-left strong')).toHaveText('¥2,500');
        await page.selectOption('#report-month-select', '2026-11');
        await expectReport('Net Cash Flow', '¥-9,000');
        await page.selectOption('#report-month-select', '2026-12');
        await page.locator(`button[onclick="app.setReportRegion('IN')"]`).click();
        await expectReport('Total Income', '₹0');
        await expectReport('Total Expenses', '₹0');
        await expectReport('Net Cash Flow', '₹27,000.5');
        await page.locator('.preset-pill-btn[data-preset="this-month"]').click();
        await page.locator('#report-custom-region').selectOption('IN');
        await page.locator('#btn-custom-report-generate').click();
        const customReport = page.locator('#report-custom-results');
        for (const [label, value] of [['Total Inflows', '₹27,500.75'], ['Total Outflows', '₹500.25'], ['Net Cash Flow', '₹27,000.5']]) {
            await expect(customReport.getByText(label, { exact: true }).locator('..').locator('.font-numeric')).toHaveText(value);
        }
        await navigateToView(page, 'settings-view');
        await page.locator('.settings-tab-btn[data-section="data"]').click();
        await page.getByRole('button', { name: 'Download PDF Statement' }).click();
        await page.locator('#pdf-from-month').selectOption('2026-12');
        await page.locator('#pdf-to-month').selectOption('2026-12');
        await page.locator('#pdf-modal').getByRole('button', { name: 'Generate' }).click();
        await expect.poll(() => page.evaluate(() => window.reportPrintRequested)).toBe(true);
        for (const [label, value] of [['Total inflows', '₹27,500.75'], ['Total outflows', '₹500.25'], ['Net cash flow', '₹27,000.5']]) {
            const total = page.locator('#print-container .pdf-region-totals > span').filter({ hasText: label }).filter({ hasText: '₹' });
            await expect(total.locator('b')).toHaveText(value);
        }
        await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));

        await navigateToView(page, 'transactions-view');
        const reverse = page.locator('#ledger-timeline-container .ledger-tx-row', { hasText: 'Reverse remittance' });
        await reverse.click();
        await page.click('#tx-detail-edit-btn');
        await page.fill('#tx-amount-jpy', '600.25');
        await page.fill('#tx-amount-inr', '1000');
        await page.click('#tx-submit-btn');
        await navigateToView(page, 'home-view');
        await expectSummary('Japan (¥)', '¥11,000', '¥52,500', '¥-41,500');

        await navigateToView(page, 'transactions-view');
        await reverse.click();
        await page.click('#tx-detail-delete-btn');
        await expect(reverse).toHaveCount(0);
        await expect.poll(() => backend.getCloudState().transactions.some(tx => tx.note === 'Reverse remittance')).toBe(false);
        await page.reload();
        await expect(page.locator('#app-content')).toBeVisible();
        await revealPrivacyValues(page);
        await expectSummary('Japan (¥)', '¥10,000', '¥52,500', '¥-42,500');
        await expectSummary('India (₹)', '₹27,500.75', '₹0', '+₹27,500.75');
        expect(guard.pageErrors).toEqual([]);
    });
});
