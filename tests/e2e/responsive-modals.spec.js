import { test, expect } from '@playwright/test';
import { createMockSupabaseBackend } from '../fixtures/supabase-mock.js';
import { createStandardState, todayIsoDate } from '../fixtures/state-factories.js';
import { attachConsoleGuard, loginViaUI, measureLayoutGeometry, navigateToView, openTransactionForm } from '../fixtures/app-helpers.js';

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
        expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
        // Escape dismissal of Category Management modal MUST restore document.body.style.overflow
        await page.keyboard.press('Escape');
        await expect(page.locator('#category-manage-modal')).not.toHaveClass(/active/);
        expect(await page.evaluate(() => document.body.style.overflow)).toBe('');

        // Closing Wizard Modal (on Reports view) -> Escape dismisses non-destructively without sealing month
        await navigateToView(page, 'reports-view');
        const closeMonthBtn = page.locator('#btn-open-closing-wizard');
        await expect(closeMonthBtn).toBeVisible();
        await closeMonthBtn.click();
        await expect(page.locator('#closing-wizard-modal')).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#closing-wizard-modal')).not.toHaveClass(/active/);
        expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
        expect(Object.keys(backend.getCloudState()?.closedMonths || {})).toHaveLength(0);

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
        await expect(focusOverlay.locator('#focus-modal-title')).toContainText('Japan');
        await expect(focusOverlay).toContainText('Total Balance');
        await expect(focusOverlay).toContainText('Salary Account');
        await expect(focusOverlay.locator('#focus-type-badge')).toHaveCount(0);
        await expect(focusOverlay.getByText('Country Portfolio', { exact: true })).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(focusOverlay).not.toHaveClass(/active/);

        // 4. Ledger Detail Modal
        await navigateToView(page, 'transactions-view');
        await page.locator('#ledger-timeline-container .ledger-tx-row', { hasText: 'Modal Audit Item' }).click();
        await expect(page.locator('#transaction-detail-modal')).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#transaction-detail-modal')).not.toHaveClass(/active/);
        expect(await page.evaluate(() => document.body.style.overflow)).toBe('');

        expect(guard.pageErrors).toEqual([]);
    });

    test('Task E: Budget Recovery and Log EMI dismiss safely on Escape while Conflict Resolution blocks Escape', async ({ context, page }) => {
        const guard = attachConsoleGuard(page, { allowNetworkErrors: true, allowStatusCodes: [409] });
        const now = new Date();
        const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const prevMonthKey = `${prevMonth.getFullYear()}-${String(prevMonth.getMonth() + 1).padStart(2, '0')}`;

        const state = createStandardState({
            currentMonthKey: prevMonthKey,
            loanConfig: {
                enabled: true,
                country: 'IN',
                currency: '₹',
                walletId: 'SBI Savings',
                principal: 500000,
                monthlyPayment: 15000,
                annualRate: 9.0,
                tenureMonths: 36,
                duesPaid: 2,
                amountPaid: 30000,
                principalPaid: 22500,
                totalInterest: 7500
            }
        });
        const backend = createMockSupabaseBackend({ initialCloudState: state });
        await backend.install(context);

        await loginViaUI(page, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });

        // Budget Recovery modal opens automatically for unfinalized prior month; Escape dismisses safely
        const recoveryModal = page.locator('#budget-recovery-modal');
        await expect(recoveryModal).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(recoveryModal).not.toHaveClass(/active/);
        await expect(page.locator('#budget-recovery-banner')).toBeVisible();
        expect(await page.evaluate(() => document.body.style.overflow)).toBe('');

        // Reconcile recovery cleanly so new transactions & Log EMI work, then open Log EMI on Home -> Escape dismisses non-destructively
        await page.click('#budget-recovery-banner button');
        await expect(recoveryModal).toHaveClass(/active/);
        await page.click('#btn-confirm-recovery');
        await expect(recoveryModal).not.toHaveClass(/active/);

        await expect(page.locator('#log-emi-btn')).toBeVisible();
        await page.click('#log-emi-btn');
        await expect(page.locator('#log-emi-modal')).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#log-emi-modal')).not.toHaveClass(/active/);
        expect(backend.getCloudState().transactions).toHaveLength(0);

        // Create genuine sync conflict via offline local mutation + concurrent remote cloud update -> Escape MUST keep conflict modal open
        backend.offline = true;
        await openTransactionForm(page, 'expense');
        await page.selectOption('#tx-wallet', 'Salary Account');
        await page.fill('#tx-amount', '950');
        await page.fill('#tx-note', 'Offline Conflict Divergence');
        await page.click('#tx-submit-btn');
        await expect(page.locator('#recent-transactions-list')).toContainText('Offline Conflict Divergence');

        backend.setCloudState('11111111-1111-4111-8111-111111111111', createStandardState({
            revision: 8,
            transactions: [
                { id: 'tx-remote-divergence', type: 'expense', walletId: 'Cash', region: 'JP', currency: '¥', amount: 300, categoryId: 'jp-food', date: todayIsoDate(), note: 'Remote Concurrent Write', timestamp: Date.now() }
            ]
        }));
        backend.offline = false;
        await page.reload();

        const conflictModal = page.locator('#conflict-resolution-modal');
        await expect(conflictModal).toHaveClass(/active/, { timeout: 10000 });
        await expect(conflictModal).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(conflictModal).toHaveClass(/active/);
        await expect(conflictModal).toBeVisible();

        expect(guard.pageErrors).toEqual([]);
    });

    test('Task L: Privacy-safe diagnostics preview and copy exclude PII, secrets, and financial payloads', async ({ context, page }) => {
        const guard = attachConsoleGuard(page);
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        const secretNote = 'Secret Salary Bonus 999888';
        const state = createStandardState({
            transactions: [
                { id: 'tx-diag-1', type: 'income', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 420000, categoryId: 'Salary', date: todayIsoDate(), note: secretNote, timestamp: Date.now() }
            ]
        });
        const backend = createMockSupabaseBackend({
            email: 'private.owner@example.test',
            password: 'UltraSecretPassword!123',
            initialCloudState: state
        });
        await backend.install(context);

        await loginViaUI(page, 'private.owner@example.test', 'UltraSecretPassword!123', { expectDestination: 'app' });

        const unsafeValues = [
            'private.owner@example.test', 'UltraSecretPassword!123', 'Salary Account', secretNote,
            '11111111-1111-4111-8111-111111111111', 'https://example.test/#access_token=opaque-token',
            'Abc123Code', 'eyJhbGciOiJIUzI1NiJ9.abc.def'
        ];
        const { swState, buildId } = await page.evaluate(values => {
            for (const value of values) window.appDiagnostics.record(value, value);
            window.appDiagnostics.record('auth.signin', 'invalid_credentials');
            window.app._lastSwState = values[5];
            return {
                swState: window.app.buildDiagnosticsReport(values[5]),
                buildId: document.querySelector('meta[name="expense-build-id"]').content
            };
        }, unsafeValues);
        const worker = await (await page.request.get('/sw.js')).text();
        expect(worker).toContain(`const BUILD_ID = "${buildId}"`);
        expect(swState).toContain('serviceWorker: unavailable');
        expect(swState).not.toContain('opaque-token');
        const unverified = await page.evaluate(() => {
            const key = localStorage.key([...Array(localStorage.length).keys()].find(index =>
                /^em_connected_v2_dev_[a-f0-9-]{36}$/.test(localStorage.key(index))
            ));
            const before = localStorage.getItem(key);
            const state = JSON.parse(before);
            state.revision += 100;
            localStorage.setItem(key, JSON.stringify(state));
            try {
                return window.app.buildDiagnosticsReport();
            } finally {
                localStorage.setItem(key, before);
            }
        });
        expect(unverified).toContain('syncPending: unavailable');

        await navigateToView(page, 'settings-view');
        await page.click('.settings-tab-btn[data-section="about"]');
        await expect(page.locator('#settings-sec-about')).toBeVisible();

        await page.click('#btn-toggle-diagnostics-preview');
        await expect(page.locator('#diagnostics-preview-wrap')).toBeVisible();
        const previewText = await page.locator('#diagnostics-preview-text').textContent();

        // Allowlisted runtime diagnostics present
        expect(previewText).toContain('environment: development');
        expect(previewText).toContain('authStatus: signed_in');
        expect(previewText).toContain('syncStatus:');
        expect(previewText).toContain('schemaVersion:');
        expect(previewText).toContain(`buildId: ${buildId}`);
        expect(previewText).toContain('syncPending: false');
        expect(previewText).toContain('[unknown_source] UNKNOWN_ERROR');
        expect(previewText).toContain('[auth.signin] invalid_credentials');
        for (const value of unsafeValues) expect(previewText).not.toContain(value);

        // Forbidden PII, tokens, keys, and financial records MUST NOT appear
        expect(previewText).not.toContain('private.owner@example.test');
        expect(previewText).not.toContain('UltraSecretPassword');
        expect(previewText).not.toContain('Salary Account');
        expect(previewText).not.toContain('420000');
        expect(previewText).not.toContain(secretNote);
        expect(previewText).not.toContain('sb_publishable_');
        expect(previewText).not.toContain('eyJhbGci');

        // Verify Copy Diagnostics writes identical sanitized output to clipboard
        await page.click('#btn-copy-diagnostics');
        const clipboardText = await page.evaluate(async () => navigator.clipboard.readText());
        expect(clipboardText).toContain('environment: development');
        expect(clipboardText).not.toContain('private.owner@example.test');
        expect(clipboardText).not.toContain(secretNote);
        expect(clipboardText).toContain(`buildId: ${buildId}`);
        await page.locator('.settings-tab-btn[data-section="profile"]').click();
        await page.locator('#settings-view button:has-text("Sign Out")').first().click();
        await expect(page.locator('#auth-screen')).toBeVisible();
        await expect(page.locator('#diagnostics-preview-text')).toBeEmpty();
        expect(await page.evaluate(() => window.appDiagnostics.getEvents())).toEqual([]);

        expect(guard.pageErrors).toEqual([]);
    });
});
