import { test, expect } from '@playwright/test';
import { DEV_APP_STORAGE_PREFIX, markKnownBug } from '../fixtures/env.js';
import { createMockSupabaseBackend } from '../fixtures/supabase-mock.js';
import { createStandardState, todayIsoDate } from '../fixtures/state-factories.js';
import { attachConsoleGuard, loginViaUI, navigateToView, openTransactionForm, revealPrivacyValues } from '../fixtures/app-helpers.js';

test.describe('Cross-Device Synchronization (Independent Browser Contexts)', () => {
    test('loads authoritative cloud state on a fresh second context and syncs updates across contexts', async ({ browser }) => {
        const backend = createMockSupabaseBackend({
            initialCloudState: createStandardState({ revision: 1 })
        });

        const contextA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const contextB = await browser.newContext({ viewport: { width: 390, height: 844 } });
        await backend.install(contextA);
        await backend.install(contextB);

        const pageA = await contextA.newPage();
        const pageB = await contextB.newPage();
        const guardA = attachConsoleGuard(pageA);
        const guardB = attachConsoleGuard(pageB);

        try {
            // Device A (PC) signs in and records an expense (¥15,000) -> cloud rev advances
            await loginViaUI(pageA, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });
            await openTransactionForm(pageA, 'expense');
            await pageA.selectOption('#tx-wallet', 'Salary Account');
            await pageA.fill('#tx-amount', '15000');
            await pageA.fill('#tx-note', 'PC Groceries Sync');
            await pageA.click('#tx-submit-btn');

            await expect.poll(() => backend.getCloudState()?.transactions?.length || 0).toBe(1);
            await expect.poll(() => backend.getCloudState()?.revision || 0).toBeGreaterThan(1);

            // Device B (fresh phone context) logs in -> receives Device A's committed transaction without conflict modal
            await loginViaUI(pageB, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });
            await revealPrivacyValues(pageB);
            await expect(pageB.locator('#conflict-resolution-modal')).not.toHaveClass(/active/);
            await expect(pageB.locator('#recent-transactions-list')).toContainText('PC Groceries Sync');

            await navigateToView(pageB, 'wallets-view');
            await expect(pageB.locator('#wallets-view .wallet-card', { hasText: 'Salary Account' })).toContainText('185,000');

            // Device A logs another expense; Device B reloads (stale clean device) -> adopts newer cloud state
            await openTransactionForm(pageA, 'expense');
            await pageA.selectOption('#tx-wallet', 'Cash');
            await pageA.fill('#tx-amount', '2000');
            await pageA.fill('#tx-note', 'PC Second Entry');
            await pageA.click('#tx-submit-btn');
            await expect.poll(() => backend.getCloudState()?.transactions?.length || 0).toBe(2);

            await pageB.reload();
            await expect(pageB.locator('#app-content')).toBeVisible();
            await expect(pageB.locator('#conflict-resolution-modal')).not.toHaveClass(/active/);
            await expect(pageB.locator('#recent-transactions-list')).toContainText('PC Second Entry');

            expect(guardA.pageErrors).toEqual([]);
            expect(guardB.pageErrors).toEqual([]);
        } finally {
            await contextA.close();
            await contextB.close();
        }
    });

    test('preserves local edits offline, detects genuine divergence on reconnect, and shows conflict dialog without data loss', async ({ browser }) => {
        const initial = createStandardState({ revision: 2 });
        const backend = createMockSupabaseBackend({ initialCloudState: initial });

        const contextPC = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const contextPhone = await browser.newContext({ viewport: { width: 390, height: 844 } });
        await backend.install(contextPC);
        await backend.install(contextPhone);

        const pagePC = await contextPC.newPage();
        const pagePhone = await contextPhone.newPage();
        attachConsoleGuard(pagePC);
        attachConsoleGuard(pagePhone, { allowNetworkErrors: true, allowStatusCodes: [406, 503] });

        try {
            // Both devices sign in cleanly at rev 2
            await loginViaUI(pagePC, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });
            await loginViaUI(pagePhone, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });

            // PC commits an online expense (rev becomes 3 on server)
            await openTransactionForm(pagePC, 'expense');
            await pagePC.selectOption('#tx-wallet', 'Salary Account');
            await pagePC.fill('#tx-amount', '3000');
            await pagePC.fill('#tx-note', 'Online PC Tx');
            await pagePC.click('#tx-submit-btn');
            await expect.poll(() => backend.getCloudState()?.revision).toBe(3);

            // Phone loses network and records a genuine local unpushed transaction (rev becomes 3 locally)
            await contextPhone.route('**/*', route => route.request().url().startsWith('http://127.0.0.1') ? route.continue() : route.abort('internetdisconnected'));
            await openTransactionForm(pagePhone, 'expense');
            await pagePhone.selectOption('#tx-wallet', 'Cash');
            await pagePhone.fill('#tx-amount', '1200');
            await pagePhone.fill('#tx-note', 'Offline Phone Tx');
            await pagePhone.click('#tx-submit-btn');

            // Local mutation persisted immediately in Phone UI despite network failure
            await expect(pagePhone.locator('#recent-transactions-list')).toContainText('Offline Phone Tx');

            // Restore network on Phone and trigger re-sync via reload
            await contextPhone.unroute('**/*');
            await backend.install(contextPhone);
            await pagePhone.reload();

            // Genuine divergence (both Phone local rev 3 != remote rev 3 or diverged past confirmed rev 2):
            // Must surface Conflict Resolution Modal with both options and preserve local data safely
            const conflictModal = pagePhone.locator('#conflict-resolution-modal');
            await expect(conflictModal).toBeVisible({ timeout: 10000 });
            await expect(conflictModal).toHaveClass(/active/);
            await expect(pagePhone.locator('#conflict-summary-comparison')).toContainText('Revision #');
        } finally {
            await contextPC.close();
            await contextPhone.close();
        }
    });

    test('PROD-002: stale clean phone without lastConfirmedCloudRevision metadata adopts newer cloud state without false conflict popup', async ({ browser }, testInfo) => {
        markKnownBug(test, testInfo, 'PROD-002', 'Clean stale device with missing/lagging lastConfirmedCloudRevision triggers Case C/D false conflict popup when remote advances');

        const date = todayIsoDate();
        const rev5State = createStandardState({
            revision: 5,
            transactions: [
                { id: 'tx-sync-base', type: 'expense', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 1000, categoryId: 'jp-food', date, note: 'Coffee', timestamp: Date.now() - 10000 }
            ]
        });
        const backend = createMockSupabaseBackend({ initialCloudState: rev5State });

        const contextPhone = await browser.newContext({ viewport: { width: 390, height: 844 } });
        await backend.install(contextPhone);
        const pagePhone = await contextPhone.newPage();
        attachConsoleGuard(pagePhone);

        try {
            // 1. Phone signs in initially at rev 5
            await loginViaUI(pagePhone, 'qa-user@example.test', 'TestPassword123!', { expectDestination: 'app' });

            // 2. Simulate clean phone cache where confirmed revision metadata expired/cleared or lagged
            // while local state remains clean cached rev 5 (no user mutation on phone),
            // and another device committed rev 6 in the cloud.
            await pagePhone.evaluate((prefix) => {
                const confirmedKey = Object.keys(localStorage).find(k => k.startsWith(prefix) && k.includes('_sync_meta'));
                if (confirmedKey) localStorage.removeItem(confirmedKey);
            }, DEV_APP_STORAGE_PREFIX);

            const rev6State = createStandardState({
                revision: 6,
                transactions: [
                    { id: 'tx-sync-pc', type: 'expense', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 4500, categoryId: 'jp-food', date, note: 'PC Lunch Commit', timestamp: Date.now() },
                    ...rev5State.transactions
                ]
            });
            backend.setCloudState('11111111-1111-4111-8111-111111111111', rev6State);

            // Re-open phone -> should seamlessly adopt rev 6 without showing false conflict modal
            await pagePhone.reload();
            await expect(pagePhone.locator('#app-content')).toBeVisible();
            await expect(pagePhone.locator('#conflict-resolution-modal')).not.toHaveClass(/active/);
            await expect(pagePhone.locator('#recent-transactions-list')).toContainText('PC Lunch Commit');
        } finally {
            await contextPhone.close();
        }
    });
});
