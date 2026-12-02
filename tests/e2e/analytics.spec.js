import { test, expect } from '@playwright/test';
import { runWithKnownDefect } from '../fixtures/env.js';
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
                { id: 'tx-in-1', type: 'expense', walletId: 'Bank Account', region: 'IN', currency: '₹', amount: 2500, categoryId: 'in-ration', date, note: 'Groceries IN', timestamp: Date.now() }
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
        expect(guard.pageErrors).toEqual([]);
    });

    test('PROD-005: core category & exclusion analytics remain consistent regardless of budgeting toggle', async ({ context, page }, testInfo) => {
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

        await runWithKnownDefect(
            test,
            testInfo,
            'PROD-005',
            'Japan and India use divergent analytics implementations and disabling budgeting gates Japan exclusions/drilldown/category consistency',
            async () => {
                await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });
                await navigateToView(page, 'analytics-view');
                await expect(page.locator('#analytics-jp-workspace')).toBeVisible();
                await page.click('#analytics-tab-in');
                await expect(page.locator('#analytics-in-workspace')).toBeVisible();
                expect(guard.pageErrors).toEqual([]);
            },
            async () => {
                await expect(page.locator('#analytics-in-workspace')).toContainText(/Total Income|Net Savings/i);
            }
        );
    });

    test('PROD-006: India analytics supports daily, weekly, and monthly trend granularity options', async ({ context, page }, testInfo) => {
        const guard = attachConsoleGuard(page);
        const date = todayIsoDate();
        const state = createStandardState({
            transactions: [
                { id: 'tx-in-g1', type: 'expense', walletId: 'Bank Account', region: 'IN', currency: '₹', amount: 3000, categoryId: 'in-ration', date, note: 'Market', timestamp: Date.now() }
            ]
        });
        const backend = createMockSupabaseBackend({ initialCloudState: state });
        await backend.install(context);

        await runWithKnownDefect(
            test,
            testInfo,
            'PROD-006',
            'renderInSpendingTrend() hardcodes weekly granularity and omits daily/weekly/monthly selector controls',
            async () => {
                await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });
                await navigateToView(page, 'analytics-view');
                await page.click('#analytics-tab-in');
                await expect(page.locator('#analytics-in-workspace')).toBeVisible();
                expect(guard.pageErrors).toEqual([]);
            },
            async () => {
                const inGranularity = page.locator('#in-trend-granularity-control');
                await expect(inGranularity).toBeVisible();
                await expect(inGranularity.locator('button', { hasText: 'Daily' })).toBeVisible();
                await expect(inGranularity.locator('button', { hasText: 'Weekly' })).toBeVisible();
                await expect(inGranularity.locator('button', { hasText: 'Monthly' })).toBeVisible();
            }
        );
    });
});
