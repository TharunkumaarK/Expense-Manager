import { test, expect } from '@playwright/test';
import { DEV_APP_STORAGE_PREFIX } from '../fixtures/env.js';
import { createMockSupabaseBackend } from '../fixtures/supabase-mock.js';
import { createStandardState } from '../fixtures/state-factories.js';
import { attachConsoleGuard, loginViaUI, measureLayoutGeometry, navigateToView, revealPrivacyValues } from '../fixtures/app-helpers.js';

test.describe('Monthly Closing and Budget Recovery (Deterministic Clock)', () => {
    test('@cross-browser confirms the monthly closing review with rollover without mutating live wallet balances', async ({ context, page }) => {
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
        await expect(wizardModal.getByRole('heading', { name: 'Close October 2026' })).toBeVisible();
        await expect(wizardModal).toContainText('Next available budget');
        await expect(wizardModal.getByRole('heading', { name: 'Close October 2026' })).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(wizardModal.getByRole('button', { name: 'Confirm & close October' })).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(wizardModal.getByRole('button', { name: 'Reveal monetary values' })).toBeFocused();
        await wizardModal.getByRole('button', { name: 'Reveal monetary values' }).click();
        await expect(wizardModal).toContainText('175,000');
        expect(backend.getCloudState().closedMonths).toEqual({});
        await expect(page.locator('#closing-btn-confirm')).toBeVisible();
        await page.click('#closing-btn-confirm');

        await expect(wizardModal).not.toHaveClass(/active/);
        await expect(page.locator('#report-closed-months-list')).toContainText('2026-10');

        // Verify live wallet balance stays ¥200,000 and month advanced to 2026-11
        await revealPrivacyValues(page);
        await navigateToView(page, 'wallets-view');
        await expect(page.locator('#wallets-view .wallet-card', { hasText: 'Salary Account' })).toContainText('200,000');
        await expect.poll(() => backend.getCloudState()?.currentMonthKey).toBe('2026-11');
        expect(backend.getCloudState().closedMonths['2026-10']).toMatchObject({ JPSpent: 25000, JPRolloverAdded: 75000 });
        expect(guard.pageErrors).toEqual([]);
    });

    test('recovers multiple missed months chronologically without preview mutations', async ({ context, page }) => {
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
        await expect(recoveryModal).toContainText('October 2026');
        await expect(recoveryModal).toContainText('November 2026');

        const stateBeforePreview = await page.evaluate((prefix) => {
            const k = Object.keys(localStorage).find(key => key.startsWith(prefix) && !key.includes('_pending_sync') && !key.includes('_sync_meta') && !key.includes('_backup'));
            return localStorage.getItem(k);
        }, DEV_APP_STORAGE_PREFIX);

        // Change preview choices and defer -> state MUST NOT mutate
        await recoveryModal.getByRole('radio', { name: /Use previous settings/ }).check();
        await recoveryModal.getByRole('radio', { name: /Review missed months/ }).check();
        await recoveryModal.getByRole('button', { name: 'Review later' }).click();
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

        await expect(page.locator('#btn-confirm-recovery')).toBeDisabled();
        await recoveryModal.getByRole('radio', { name: /Use previous settings/ }).check();
        await page.click('#btn-confirm-recovery');
        await expect(recoveryModal).not.toHaveClass(/active/);
        await expect(page.locator('#budget-recovery-banner')).toBeHidden();
        await expect.poll(() => backend.getCloudState()?.currentMonthKey).toBe('2026-12');
        const saved = backend.getCloudState();
        expect(saved.closedMonths['2026-10']).toMatchObject({ JPTotalBudget: 80000, JPSpent: 30000, JPRolloverAdded: 50000, INRolloverAdded: 0 });
        expect(saved.closedMonths['2026-11']).toMatchObject({ JPCarryoverPrior: 50000, JPTotalAvailable: 130000, JPSpent: 95000, JPRolloverAdded: 35000 });
        expect(saved.budgets.JP).toMatchObject({ monthlyTotal: 80000, carryover: 35000 });
        expect(saved.transactions).toEqual(staleMultiMonthState.transactions);
        for (const [id, wallet] of Object.entries(staleMultiMonthState.wallets)) {
            expect(saved.wallets[id].balance).toBe(wallet.balance);
        }
        expect(guard.pageErrors).toEqual([]);
    });

    test('commits independent rollover choices for one missed month and retries sync after reload', async ({ context, page }) => {
        await page.clock.install({ time: new Date('2026-12-10T10:00:00Z') });
        const guard = attachConsoleGuard(page, { allowNetworkErrors: true });
        const state = createStandardState({
            currentMonthKey: '2026-11',
            preferences: { activeCountries: ['JP', 'IN', 'DE'] },
            budgets: {
                JP: { enabled: true, monthlyTotal: 40000, carryover: 5000, rolloverEnabled: true },
                IN: { enabled: true, monthlyTotal: 1000.55, rolloverEnabled: true }
            },
            transactions: [
                { id: 'tx-nov', type: 'expense', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 15000, categoryId: 'jp-food', date: '2026-11-18', note: 'November groceries', timestamp: Date.parse('2026-11-18T10:00:00Z') },
                { id: 'tx-in-nov', type: 'expense', walletId: 'Bank Account', region: 'IN', currency: '₹', amount: 350.20, categoryId: 'in-ration', date: '2026-11-17' }
            ]
        });
        const backend = createMockSupabaseBackend({ initialCloudState: state });
        await backend.install(context);
        await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });

        const recovery = page.locator('#budget-recovery-modal');
        const closing = { JPTotalBudget: 40000, JPCarryoverPrior: 5000, JPTotalAvailable: 45000, JPSpent: 15000, JPUnusedBudget: 30000, JPRolloverAdded: 0, INRolloverAdded: 650.35, DERolloverAdded: 0 };
        const localState = () => page.evaluate(prefix => {
            const key = Object.keys(localStorage).find(item => item.startsWith(`${prefix}_`) && /^[a-f0-9-]{36}$/.test(item.slice(prefix.length + 1)));
            return JSON.parse(localStorage.getItem(key));
        }, DEV_APP_STORAGE_PREFIX);
        await expect(recovery).toHaveClass(/active/);
        await expect(recovery.getByRole('heading', { name: 'Hello, December.' })).toBeVisible();
        await expect(recovery.getByLabel('Unused budget for India')).toHaveValue('true');
        await expect(recovery.getByLabel('Unused budget for Germany')).toHaveCount(0);
        await recovery.getByLabel('Unused budget for Japan').selectOption('false');
        await expect(recovery.getByRole('button', { name: 'Confirm & start December' })).toBeEnabled();
        backend.offline = true;
        await page.locator('#btn-confirm-recovery').click();
        await expect(recovery).not.toHaveClass(/active/);
        expect(await localState()).toMatchObject({
            _localSync: { kind: 'pending' },
            currentMonthKey: '2026-12',
            budgets: { JP: { monthlyTotal: 40000, carryover: 0 }, IN: { monthlyTotal: 1000.55, carryover: 650.35 } },
            closedMonths: { '2026-11': closing }
        });
        expect(backend.getCloudState().currentMonthKey).toBe('2026-11');

        await page.reload();
        await expect(page.locator('#app-content')).toBeVisible();
        await expect(recovery).not.toHaveClass(/active/);
        expect((await localState()).closedMonths['2026-11']).toMatchObject(closing);
        backend.offline = false;
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect.poll(() => backend.getCloudState().currentMonthKey).toBe('2026-12');
        const saved = backend.getCloudState();
        expect(saved.closedMonths['2026-11']).toMatchObject(closing);
        expect(saved.transactions).toEqual(state.transactions);
        expect(saved.wallets['Salary Account'].balance).toBe(state.wallets['Salary Account'].balance);
        expect(guard.pageErrors).toEqual([]);
    });

    for (const [width, height] of [[320, 667], [360, 740], [390, 844], [430, 932], [768, 1024], [1280, 800]]) {
        test(`@mobile PROD-009: month review geometry at ${width} × ${height}`, async ({ context, page }) => {
            await page.setViewportSize({ width, height });
            await page.clock.install({ time: new Date('2026-12-05T10:00:00Z') });
            const guard = attachConsoleGuard(page);
            const state = createStandardState({
                currentMonthKey: '2026-10',
                preferences: { activeCountries: ['JP', 'IN', 'DE'] },
                budgets: {
                    JP: { enabled: true, monthlyTotal: 987654321, rolloverEnabled: true },
                    IN: { enabled: true, monthlyTotal: 12345678.91, rolloverEnabled: true },
                    DE: { enabled: true, monthlyTotal: 43210.98, rolloverEnabled: false }
                }
            });
            const backend = createMockSupabaseBackend({ initialCloudState: state });
            await backend.install(context);
            await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });

            async function checkGeometry(selector, confirmId, bodyId) {
                const dialog = page.locator(selector);
                await expect(dialog).toHaveClass(/active/);
                await expect.poll(async () => {
                    const box = await dialog.locator('.closing-modal-footer').boundingBox();
                    return box.y + box.height <= height + 1;
                }).toBe(true);
                const geom = await measureLayoutGeometry(page, { containerSelector: `${selector} .closing-modal-sheet` });
                expect(geom.docOverflow).toBeLessThanOrEqual(1);
                expect(geom.containerReport.overflowX).toBeLessThanOrEqual(1);
                const body = dialog.locator(bodyId);
                expect(await body.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
                await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
                if (width <= 430) expect(await body.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
                const confirm = dialog.locator(confirmId);
                await expect(confirm).toBeInViewport({ ratio: 0.98 });
                const box = await confirm.boundingBox();
                expect(box.x).toBeGreaterThanOrEqual(0);
                expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
            }

            const recovery = page.locator('#budget-recovery-modal');
            await recovery.getByRole('button', { name: 'Reveal monetary values' }).click();
            await recovery.getByText('November 2026 · Settings missing').click();
            const input = recovery.getByRole('spinbutton', { name: 'Regular budget for Germany' });
            await input.fill('43210.98');
            await expect(input).toBeInViewport();
            await checkGeometry('#budget-recovery-modal', '#btn-confirm-recovery', '#budget-recovery-content');
            await recovery.getByRole('radio', { name: /Use previous settings/ }).check();
            await recovery.getByRole('button', { name: 'Confirm & start December' }).click();
            await expect(recovery).not.toHaveClass(/active/);
            await navigateToView(page, 'reports-view');
            await page.locator('#btn-open-closing-wizard').click();
            await checkGeometry('#closing-wizard-modal', '#closing-btn-confirm', '#closing-step-content');
            await page.keyboard.press('Escape');
            await expect(page.locator('#btn-open-closing-wizard')).toBeFocused();
            expect(guard.pageErrors).toEqual([]);
        });
    }
});
