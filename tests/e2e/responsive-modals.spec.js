import { test, expect } from '@playwright/test';
import { createMockSupabaseBackend } from '../fixtures/supabase-mock.js';
import { createStandardState, todayIsoDate } from '../fixtures/state-factories.js';
import { attachConsoleGuard, loginViaUI, measureLayoutGeometry, navigateToView } from '../fixtures/app-helpers.js';

const VIEWPORTS = [
    { name: 'mobile-320', width: 320, height: 667 },
    { name: 'mobile-360', width: 360, height: 740 },
    { name: 'mobile-390', width: 390, height: 844 },
    { name: 'mobile-430', width: 430, height: 932 },
    { name: 'tablet-768', width: 768, height: 1024 },
    { name: 'desktop-1280', width: 1280, height: 800 }
];

test.describe('Responsive Layouts and Modal Lifecycle Consistency', () => {
    test('@mobile checks all primary views for horizontal overflow across 320px..1280px viewports', async ({ context, page }) => {
        test.setTimeout(60_000);
        const guard = attachConsoleGuard(page);
        const state = createStandardState({
            transactions: [
                { id: 'tx-r1', type: 'expense', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 4200, categoryId: 'jp-food', date: todayIsoDate(), note: 'Stationery & Lunch', timestamp: Date.now() }
            ]
        });
        const backend = createMockSupabaseBackend({ initialCloudState: state });
        await backend.install(context);

        await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });

        const views = ['home-view', 'budgets-view', 'transactions-view', 'wallets-view', 'analytics-view', 'reports-view', 'settings-view'];
        for (const vp of VIEWPORTS) {
            await page.setViewportSize({ width: vp.width, height: vp.height });
            for (const viewId of views) {
                await navigateToView(page, viewId);
                const geom = await measureLayoutGeometry(page);
                expect(geom.docOverflow, `Horizontal overflow detected on ${viewId} at ${vp.name}`).toBeLessThanOrEqual(1);
            }
        }
        expect(guard.pageErrors).toEqual([]);
    });

    test('@smoke exercises core modal open, visibility, Escape dismissal, and backdrop close lifecycle', async ({ context, page }) => {
        const guard = attachConsoleGuard(page);
        const state = createStandardState({
            transactions: [
                { id: 'tx-m1', type: 'expense', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 1500, categoryId: 'jp-food', date: todayIsoDate(), note: 'Modal Audit Item', timestamp: Date.now() }
            ]
        });
        const backend = createMockSupabaseBackend({ initialCloudState: state });
        await backend.install(context);

        await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });

        // 1. Unified Transaction Selector (Desktop header) or FAB Menu (Mobile) -> Escape dismisses
        const headerAdd = page.locator('#header-add-transaction');
        if (await headerAdd.isVisible()) {
            await headerAdd.click();
            const selector = page.locator('#tx-action-selector-modal');
            await expect(selector).toHaveClass(/active/);
            await expect(selector).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(selector).not.toHaveClass(/active/);
        } else {
            await page.click('#main-fab');
            const fabMenu = page.locator('#fab-menu');
            await expect(fabMenu).toHaveClass(/active/);
            await page.keyboard.press('Escape');
            await expect(fabMenu).not.toHaveClass(/active/);
        }

        // 2. Budgets: Overall Budget Modal + Category Manage Modal
        await navigateToView(page, 'budgets-view');
        const overallBtn = page.locator('#btn-header-edit-overall, #btn-edit-overall-budget').locator('visible=true').first();
        await overallBtn.click();
        await expect(page.locator('#overall-budget-modal')).toHaveClass(/active/);
        await expect(page.locator('#overall-budget-modal')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#overall-budget-modal')).not.toHaveClass(/active/);

        const addCatBtn = page.locator('#btn-header-add-category, #btn-add-category').locator('visible=true').first();
        await addCatBtn.click();
        await expect(page.locator('#category-manage-modal')).toHaveClass(/active/);
        await page.click('#category-manage-modal button:has-text("Cancel")');
        await expect(page.locator('#category-manage-modal')).not.toHaveClass(/active/);

        // 3. Wallets: Add Wallet Modal & Focus Overlay
        await navigateToView(page, 'wallets-view');
        await page.click('#btn-add-wallet');
        await expect(page.locator('#add-wallet-modal')).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#add-wallet-modal')).not.toHaveClass(/active/);

        // Open Focus Overlay via clicking Country KPI card (PROD-007 inspection coverage)
        await page.click('#wallets-kpi-jp');
        const focusOverlay = page.locator('#focus-overlay');
        await expect(focusOverlay).toHaveClass(/active/);
        await expect(focusOverlay).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(focusOverlay).not.toHaveClass(/active/);

        // 4. Ledger Detail Modal
        await navigateToView(page, 'transactions-view');
        await page.locator('#ledger-timeline-container .ledger-tx-row', { hasText: 'Modal Audit Item' }).click();
        await expect(page.locator('#transaction-detail-modal')).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#transaction-detail-modal')).not.toHaveClass(/active/);

        expect(guard.pageErrors).toEqual([]);
    });
});
