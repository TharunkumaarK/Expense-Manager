import { test, expect } from '@playwright/test';
import { createMockSupabaseBackend } from '../fixtures/supabase-mock.js';
import { createStandardState, todayIsoDate } from '../fixtures/state-factories.js';
import { attachConsoleGuard, loginViaUI, navigateToView, revealPrivacyValues } from '../fixtures/app-helpers.js';

test.describe('Country Analytics Parity and Granularity', () => {
    test('renders core Japan and India analytics KPIs and charts when both countries active', async ({ context, page }) => {
        const guard = attachConsoleGuard(page);
        const date = todayIsoDate();
        const state = createStandardState({
            transactions: [
                { id: 'tx-jp-1', type: 'expense', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 12000, categoryId: 'jp-food', date, note: 'Supermarket', timestamp: Date.now() },
                { id: 'tx-in-1', type: 'expense', walletId: 'Bank Account', region: 'IN', currency: '₹', amount: 2500, categoryId: 'in-ration', date, note: 'Groceries IN', timestamp: Date.now() },
                { id: 'tx-de-inactive', type: 'expense', region: 'DE', currency: '€', amount: 20.50,
                    categoryId: 'de-groceries', date, note: 'Archived Germany purchase', timestamp: Date.now() }
            ]
        });
        const backend = createMockSupabaseBackend({ initialCloudState: state });
        await backend.install(context);

        await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });
        await revealPrivacyValues(page);
        await navigateToView(page, 'analytics-view');

        await expect(page.locator('#analytics-jp-workspace')).toBeVisible();
        await expect(page.locator('#jp-kpi-expenses')).toContainText('12,000');
        await expect(page.locator('#jp-trend-granularity-control')).toBeVisible();

        await page.click('#analytics-tab-in');
        await expect(page.locator('#analytics-in-workspace')).toBeVisible();
        await expect(page.locator('#in-kpi-expenses')).toContainText('2,500');
        await expect(page.locator('#in-trend-chart')).toBeVisible();
        await expect(page.locator('#analytics-tab-de')).toBeHidden();
        await navigateToView(page, 'transactions-view');
        await page.locator('#ledger-country-filter [data-region="DE"]').click();
        await expect(page.locator('#ledger-timeline-container')).toContainText('Archived Germany purchase');
        expect(guard.pageErrors).toEqual([]);
    });

    test('PROD-005: core category & exclusion analytics remain consistent regardless of budgeting toggle', async ({ context, page }) => {
        const guard = attachConsoleGuard(page);
        const date = todayIsoDate();
        const state = createStandardState({
            budgets: {
                JP: { enabled: false, monthlyTotal: 0, rolloverEnabled: false },
                IN: { enabled: false, monthlyTotal: 0, rolloverEnabled: false },
                DE: { enabled: false, monthlyTotal: 0, rolloverEnabled: false }
            },
            transactions: [
                { id: 'tx-jp-b', type: 'expense', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 9500, categoryId: 'jp-food', date, note: 'Dinner', timestamp: Date.now() },
                { id: 'tx-in-b', type: 'expense', walletId: 'Bank Account', region: 'IN', currency: '₹', amount: 1800, categoryId: 'in-ration', date, note: 'Milk & Veg', timestamp: Date.now() }
            ]
        });
        const backend = createMockSupabaseBackend({ initialCloudState: state });
        await backend.install(context);

        await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });
        await navigateToView(page, 'analytics-view');
        await expect(page.locator('#analytics-jp-workspace')).toBeVisible();
        await page.locator('#jp-category-ranking-list').getByRole('button', { name: /Food & Groceries/ }).click();
        await expect(page.locator('#jp-drilldown-tx-list')).toContainText('Dinner');
        await expect(page.locator('#jp-budget-perf-body')).toBeHidden();
        await page.locator('#analytics-customize-analysis summary').click();
        const groceries = page.locator('#jp-exclusions-chips [data-category-id="jp-food"]');
        await groceries.click();
        await expect(groceries).toHaveClass(/excluded/);
        await expect(page.locator('#jp-category-ranking-list')).toContainText('No category expenses');
        await groceries.click();
        await expect(page.locator('#jp-category-ranking-list')).toContainText('Food & Groceries');
        await page.click('#analytics-tab-in');
        const india = page.locator('#analytics-in-workspace');
        await expect(india).toBeVisible();
        await expect(india).toContainText('Net Cash Flow');
        await expect(india.locator('#in-budget-perf-body')).toBeHidden();
        await india.getByRole('button', { name: /Ration & Groceries/ }).click();
        await expect(india.locator('#in-drilldown-tx-list')).toContainText('Milk & Veg');
        expect(guard.pageErrors).toEqual([]);
    });

    test('PROD-006: spending datasets follow granularity, reporting periods and country changes', async ({ context, page }) => {
        await page.clock.install({ time: new Date('2026-12-10T10:00:00Z') });
        const guard = attachConsoleGuard(page);
        const { wallets } = createStandardState();
        wallets.Euro = { id: 'Euro', name: 'Euro', type: 'bank', region: 'DE', currency: '€', balance: 420 };
        const india = (id, date, amount, type = 'expense') =>
            ({ id, type, date, amount, walletId: 'Bank Account', region: 'IN', currency: '₹', categoryId: 'in-ration' });
        const state = createStandardState({
            currentMonthKey: '2026-12', wallets,
            preferences: { activeCountries: ['JP', 'IN', 'DE'] },
            transactions: [
                india('in-first', '2026-12-01', 25.15), india('in-third', '2026-12-03', 12.3),
                india('in-eighth', '2026-12-08', 6.1), india('in-last-month', '2026-11-20', 17),
                india('ordinary-income', '2026-12-01', 200, 'income'),
                india('domestic-transfer', '2026-12-03', 300, 'transfer'),
                { id: 'incoming', type: 'remittance', date: '2026-12-08', sourceId: 'Salary Account', destId: 'Bank Account',
                    sourceCurrency: '¥', destCurrency: '₹', sourceAmount: 1500, destAmount: 100 },
                { id: 'de-expense', type: 'expense', date: '2026-12-09', region: 'DE', walletId: 'Euro',
                    currency: '€', amount: 23.45, categoryId: 'de-groceries' }
            ]
        });
        const backend = createMockSupabaseBackend({ initialCloudState: state });
        await backend.install(context);
        await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });
        await revealPrivacyValues(page);
        await navigateToView(page, 'analytics-view');

        const trend = region => page.locator(`#${region}-trend-chart`).evaluate(canvas => {
            const chart = window.Chart.getChart(canvas);
            return { data: chart.data.datasets[0].data, label: chart.data.datasets[0].label,
                instanceCount: Object.values(window.Chart.instances).filter(instance => /-trend-chart$/.test(instance.canvas.id)).length };
        });

        await page.click('#analytics-tab-in');
        const granularity = page.locator('#in-trend-granularity-control');
        for (const name of ['Daily', 'Weekly', 'Monthly']) {
            await expect(granularity.getByRole('button', { name, exact: true })).toBeVisible();
        }
        expect((await trend('in')).data).toEqual([25.15, 0, 12.3, 0, 0, 0, 0, 6.1, 0, 0]);
        await granularity.getByRole('button', { name: 'Weekly' }).click();
        expect(await trend('in')).toEqual({ data: [37.45, 6.1], label: 'Spending (₹)', instanceCount: 1 });
        await granularity.getByRole('button', { name: 'Monthly' }).click();
        expect((await trend('in')).data).toEqual([43.55]);
        await expect(page.locator('#in-kpi-income')).toContainText('200');
        await expect(page.locator('#in-kpi-expenses')).toContainText('43.55');
        await expect(page.locator('#in-kpi-savings')).toContainText('256.45');
        await page.getByRole('button', { name: 'Last Month', exact: true }).click();
        expect((await trend('in')).data).toEqual([17]);
        await page.click('#analytics-tab-de');
        await expect(page.locator('#de-trend-granularity-control [data-granularity="monthly"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#de-trend-description')).toHaveText('No expenses in this period.');
        expect(await trend('de')).toEqual({ data: [0], label: 'Spending (€)', instanceCount: 1 });
        await page.getByRole('button', { name: 'This Month', exact: true }).click();
        expect((await trend('de')).data).toEqual([23.45]);
        await expect(page.locator('#de-category-ranking-list')).toContainText('Groceries & Supermarket');
        expect(guard.pageErrors).toEqual([]);
    });
});
