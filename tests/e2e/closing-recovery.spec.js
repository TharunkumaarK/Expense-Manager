import { test, expect } from '@playwright/test';
import { DEV_APP_STORAGE_PREFIX, runWithKnownDefect } from '../fixtures/env.js';
import { createMockSupabaseBackend } from '../fixtures/supabase-mock.js';
import { createStandardState } from '../fixtures/state-factories.js';
import { attachConsoleGuard, loginViaUI, measureLayoutGeometry, navigateToView, revealPrivacyValues } from '../fixtures/app-helpers.js';

test.describe('Monthly Closing and Budget Recovery (Deterministic Clock)', () => {
    test('@cross-browser completes normal 5-step monthly closing wizard with rollover without mutating live wallet balances', async ({ context, page }) => {
        await page.clock.install({ time: new Date('2026-10-20T10:00:00Z') });
        const guard = attachConsoleGuard(page);

        const octState = createStandardState({
            currentMonthKey: '2026-10',
            transactions: [
                { id: 'tx-oct-1', type: 'expense', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 25000, categoryId: 'jp-food', date: '2026-10-12', note: 'October Groceries', timestamp: Date.parse('2026-10-12T10:00:00Z') }
            ]
        });
        const backend = createMockSupabaseBackend({ initialCloudState: octState });
        await backend.install(context);

        await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });

        // Open Monthly Closing Wizard from Reports view
        await navigateToView(page, 'reports-view');
        await page.click('button:has-text("Close Current Month"), button[onclick*="openClosingWizard"]');

        const wizardModal = page.locator('#closing-wizard-modal');
        await expect(wizardModal).toHaveClass(/active/);
        await expect(wizardModal).toContainText('2026-10');

        // Step 1 -> Step 2 -> Step 3 -> Step 4 -> Step 5 -> Confirm
        for (let step = 1; step <= 4; step++) {
            await page.click('#closing-btn-next');
        }
        await expect(page.locator('#closing-btn-confirm')).toBeVisible();
        await page.click('#closing-btn-confirm');

        await expect(wizardModal).not.toHaveClass(/active/);
        await expect(page.locator('#report-closed-months-list')).toContainText('2026-10');

        // Verify live wallet balance stays ¥200,000 and month advanced to 2026-11
        await revealPrivacyValues(page);
        await navigateToView(page, 'wallets-view');
        await expect(page.locator('#wallets-view .wallet-card', { hasText: 'Salary Account' })).toContainText('200,000');
        expect(backend.getCloudState()?.currentMonthKey).toBe('2026-11');
        expect(guard.pageErrors).toEqual([]);
    });

    test('triggers missed-month budget recovery for 1 missed month and multi-month gaps without preview mutating state', async ({ context, page }) => {
        // Current clock is Dec 2026, while user last closed before Oct 2026 -> missed Oct & Nov (2 months)
        await page.clock.install({ time: new Date('2026-12-10T10:00:00Z') });
        const guard = attachConsoleGuard(page);

        const staleMultiMonthState = createStandardState({
            currentMonthKey: '2026-10',
            budgets: {
                JP: { enabled: true, monthlyTotal: 80000, rolloverEnabled: true },
                IN: { enabled: false, monthlyTotal: 0, rolloverEnabled: false }, // Disabled country test
                DE: { enabled: false, monthlyTotal: 0, rolloverEnabled: false }
            },
            transactions: [
                { id: 'tx-oct', type: 'expense', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 30000, categoryId: 'jp-food', date: '2026-10-15', note: 'Oct Expense', timestamp: Date.parse('2026-10-15T10:00:00Z') },
                { id: 'tx-nov', type: 'expense', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 95000, categoryId: 'jp-food', date: '2026-11-18', note: 'Nov Overspend', timestamp: Date.parse('2026-11-18T10:00:00Z') }
            ]
        });
        const backend = createMockSupabaseBackend({ initialCloudState: staleMultiMonthState });
        await backend.install(context);

        await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });

        // Budget Recovery Modal opens automatically with multi-month unfinalized period
        const recoveryModal = page.locator('#budget-recovery-modal');
        await expect(recoveryModal).toHaveClass(/active/);
        await expect(recoveryModal).toContainText('2026-10');
        await expect(recoveryModal).toContainText('2026-11');

        const stateBeforePreview = await page.evaluate((prefix) => {
            const k = Object.keys(localStorage).find(key => key.startsWith(prefix) && !key.includes('_pending_sync') && !key.includes('_sync_meta') && !key.includes('_backup'));
            return localStorage.getItem(k);
        }, DEV_APP_STORAGE_PREFIX);

        // Switch preview option cards and dismiss ("Remind Me Later") -> state MUST NOT mutate
        await page.locator('.recovery-option-card', { hasText: 'Continue Previous' }).click();
        await page.locator('.recovery-option-card', { hasText: 'Review Missed Months' }).click();
        await page.click('#budget-recovery-modal button:has-text("Remind Me Later")');
        await expect(recoveryModal).not.toHaveClass(/active/);

        const stateAfterCancel = await page.evaluate((prefix) => {
            const k = Object.keys(localStorage).find(key => key.startsWith(prefix) && !key.includes('_pending_sync') && !key.includes('_sync_meta') && !key.includes('_backup'));
            return localStorage.getItem(k);
        }, DEV_APP_STORAGE_PREFIX);
        expect(stateAfterCancel).toBe(stateBeforePreview);

        // Banner remains visible; reopen and confirm recovery
        await expect(page.locator('#budget-recovery-banner')).toBeVisible();
        await page.locator('#budget-recovery-banner button').click();
        await expect(recoveryModal).toHaveClass(/active/);

        await page.click('#btn-confirm-recovery');
        await expect(recoveryModal).not.toHaveClass(/active/);
        await expect(page.locator('#budget-recovery-banner')).toBeHidden();
        expect(backend.getCloudState()?.currentMonthKey).toBe('2026-12');
        expect(Object.keys(backend.getCloudState()?.closedMonths || {})).toEqual(expect.arrayContaining(['2026-10', '2026-11']));
        expect(guard.pageErrors).toEqual([]);
    });

    test('@mobile PROD-009: budget recovery modal renders cleanly on 320px/360px/390px viewports without horizontal overflow or clipped controls', async ({ context, page }, testInfo) => {
        await page.clock.install({ time: new Date('2026-12-05T10:00:00Z') });
        const guard = attachConsoleGuard(page);
        const state = createStandardState({
            currentMonthKey: '2026-11',
            budgets: {
                JP: { enabled: true, monthlyTotal: 90000, rolloverEnabled: true },
                IN: { enabled: true, monthlyTotal: 40000, rolloverEnabled: true },
                DE: { enabled: false, monthlyTotal: 0, rolloverEnabled: false }
            }
        });
        const backend = createMockSupabaseBackend({ initialCloudState: state });
        await backend.install(context);

        await runWithKnownDefect(
            test,
            testInfo,
            'PROD-009',
            '.recovery-options-group (3-col) and .recovery-country-row (5-col) lack mobile breakpoints, causing cramped/overflowing layout inside #budget-recovery-modal',
            async () => {
                await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });
                await expect(page.locator('#budget-recovery-modal')).toHaveClass(/active/);
                expect(guard.pageErrors).toEqual([]);
            },
            async () => {
                for (const width of [320, 360, 390]) {
                    await page.setViewportSize({ width, height: 740 });
                    const geom = await measureLayoutGeometry(page, { containerSelector: '.budget-recovery-sheet' });
                    expect(geom.docOverflow).toBeLessThanOrEqual(1);
                    expect(geom.containerReport.overflowX).toBeLessThanOrEqual(1);

                    const bodyOverflowX = await page.locator('#budget-recovery-content').evaluate(el => el.scrollWidth - el.clientWidth);
                    expect(bodyOverflowX).toBeLessThanOrEqual(1);

                    const confirmBox = await page.locator('#btn-confirm-recovery').boundingBox();
                    expect(confirmBox).toBeTruthy();
                    expect(confirmBox.x + confirmBox.width).toBeLessThanOrEqual(width + 1);
                    expect(confirmBox.y + confirmBox.height).toBeLessThanOrEqual(740 + 1);
                }
            }
        );
    });
});
