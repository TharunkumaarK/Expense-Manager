import { test, expect } from '@playwright/test';
import { DEV_APP_STORAGE_PREFIX } from '../fixtures/env.js';
import { createMockSupabaseBackend } from '../fixtures/supabase-mock.js';
import { createStandardState, todayIsoDate } from '../fixtures/state-factories.js';
import { attachConsoleGuard, loginViaUI, navigateToView, openTransactionForm, revealPrivacyValues } from '../fixtures/app-helpers.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const SECOND_USER_ID = '33333333-3333-4333-8333-333333333333';
const EMAIL = 'qa-user@example.test';
const PASSWORD = 'TestPassword123!';
const accountKey = `${DEV_APP_STORAGE_PREFIX}_${USER_ID}`;
const restRequests = (backend, method) => backend.requests.filter(request =>
    request.pathname === '/rest/v1/app_state' && request.method === method);

async function recordExpense(page, note, wallet = 'Cash', amount = '500') {
    await openTransactionForm(page, 'expense');
    await page.selectOption('#tx-wallet', wallet);
    await page.fill('#tx-amount', amount);
    await page.fill('#tx-note', note);
    await page.click('#tx-submit-btn');
    await expect(page.locator('#recent-transactions-list')).toContainText(note);
}

function expense(note) {
    return {
        id: note, note, type: 'expense', walletId: 'Cash', region: 'JP', currency: '¥',
        amount: 500, categoryId: 'jp-food', date: todayIsoDate(), timestamp: Date.now()
    };
}

test.describe('Cross-Device Synchronization (Independent Browser Contexts)', () => {
    test('loads authoritative cloud state on a fresh second context and syncs updates across contexts', async ({ browser }) => {
        const backend = createMockSupabaseBackend({
            initialCloudState: createStandardState({ revision: 1 }),
            realtime: true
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

            // Device B stays open and receives Device A's next commit through Realtime.
            await openTransactionForm(pageA, 'expense');
            await pageA.selectOption('#tx-wallet', 'Cash');
            await pageA.fill('#tx-amount', '2000');
            await pageA.fill('#tx-note', 'PC Second Entry');
            await pageA.click('#tx-submit-btn');
            await expect.poll(() => backend.getCloudState()?.transactions?.length || 0).toBe(2);

            await expect(pageB.locator('#app-content')).toBeVisible();
            await expect(pageB.locator('#conflict-resolution-modal')).not.toHaveClass(/active/);
            await expect(pageB.locator('#recent-transactions-list')).toContainText('PC Second Entry');

            const priorReads = restRequests(backend, 'GET').length;
            backend.emitRealtime(USER_ID, createStandardState({ revision: 1 }));
            backend.emitRealtime(USER_ID, backend.getCloudState());
            await expect.poll(() => restRequests(backend, 'GET').length).toBeGreaterThan(priorReads);
            await expect(pageB.locator('#recent-transactions-list')).toContainText('PC Second Entry');
            await expect(pageB.locator('#conflict-resolution-modal')).toBeHidden();

            await navigateToView(pageB, 'settings-view');
            await pageB.locator('#settings-view button:has-text("Sign Out")').first().click();
            await expect(pageB.locator('#auth-screen')).toBeVisible();
            await expect.poll(() => pageB.evaluate(() => ({
                channels: window.supabaseClient.client.getChannels().length,
                hasTimer: window.supabaseClient._syncWatchTimer !== null
            }))).toEqual({ channels: 0, hasTimer: false });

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

    test('PROD-002: stale clean phone without lastConfirmedCloudRevision metadata adopts newer cloud state without false conflict popup', async ({ browser }) => {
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
        const guard = attachConsoleGuard(pagePhone);

        try {
            const rev6State = createStandardState({
                revision: 6,
                transactions: [
                    { id: 'tx-sync-pc', type: 'expense', walletId: 'Salary Account', region: 'JP', currency: '¥', amount: 4500, categoryId: 'jp-food', date, note: 'PC Lunch Commit', timestamp: Date.now() },
                    ...rev5State.transactions
                ]
            });

            await loginViaUI(pagePhone, EMAIL, PASSWORD);
            await pagePhone.evaluate(key => localStorage.removeItem(`${key}_sync_meta`), accountKey);
            backend.setCloudState(USER_ID, rev6State);
            await pagePhone.reload();
            await expect(pagePhone.locator('#app-content')).toBeVisible();
            await expect(pagePhone.locator('#conflict-resolution-modal')).not.toHaveClass(/active/);
            await expect(pagePhone.locator('#recent-transactions-list')).toContainText('PC Lunch Commit');
            expect(guard.pageErrors).toEqual([]);
        } finally {
            await contextPhone.close();
        }
    });

    test('offline expense survives an offline reload and retries against its unchanged cloud base', async ({ context, page }) => {
        const backend = createMockSupabaseBackend({ initialCloudState: createStandardState({ revision: 4 }) });
        await backend.install(context);
        await loginViaUI(page, EMAIL, PASSWORD);

        backend.offline = true;
        await recordExpense(page, 'Saved before offline reload');
        await expect.poll(() => restRequests(backend, 'PATCH').length).toBe(1);
        expect(backend.getCloudState().revision).toBe(4);

        await page.reload();
        await expect(page.locator('#recent-transactions-list')).toContainText('Saved before offline reload');
        await expect(page.locator('#conflict-resolution-modal')).toBeHidden();

        backend.offline = false;
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect.poll(() => backend.getCloudState()?.transactions.map(tx => tx.note))
            .toEqual(['Saved before offline reload']);
        const write = restRequests(backend, 'PATCH').at(-1);
        expect(new URLSearchParams(write.search).get('state->>revision')).toBe('eq.4');
        expect(write.body.state._localSync).toBeUndefined();
    });

    test('lost write acknowledgment reconciles after reload without sending a duplicate mutation', async ({ context, page }) => {
        const backend = createMockSupabaseBackend({ initialCloudState: createStandardState({ revision: 8 }) });
        await backend.install(context);
        await loginViaUI(page, EMAIL, PASSWORD);

        const acknowledgment = Promise.withResolvers();
        backend.afterStateWrite = () => acknowledgment.promise;
        try {
            await recordExpense(page, 'Committed without acknowledgment');
            await expect.poll(() => backend.getCloudState()?.revision).toBe(9);
            await page.close();
            const reopened = await context.newPage();
            await reopened.goto('/');
            await expect(reopened.locator('#recent-transactions-list')).toContainText('Committed without acknowledgment');
            await expect(reopened.locator('#conflict-resolution-modal')).toBeHidden();
            expect(backend.getCloudState().transactions).toHaveLength(1);
            expect(restRequests(backend, 'PATCH')).toHaveLength(1);
        } finally {
            acknowledgment.resolve();
        }
    });

    test('an interrupted acknowledgment still allows a later pending mutation to use the committed base', async ({ context, page }) => {
        const backend = createMockSupabaseBackend({ initialCloudState: createStandardState({ revision: 8 }) });
        await backend.install(context);
        await loginViaUI(page, EMAIL, PASSWORD);

        const acknowledgment = Promise.withResolvers();
        backend.afterStateWrite = row => row.state.revision === 9 ? acknowledgment.promise : undefined;
        try {
            await recordExpense(page, 'First in-flight expense');
            await expect.poll(() => backend.getCloudState()?.revision).toBe(9);
            await recordExpense(page, 'Expense during write');
            expect(restRequests(backend, 'PATCH')).toHaveLength(1);
            await page.close();

            const reopened = await context.newPage();
            await reopened.goto('/');
            await expect(reopened.locator('#recent-transactions-list')).toContainText('Expense during write');
            await expect.poll(() => backend.getCloudState()?.revision).toBe(10);
            await expect(reopened.locator('#conflict-resolution-modal')).toBeHidden();
            expect(backend.getCloudState().transactions.map(tx => tx.note).sort())
                .toEqual(['Expense during write', 'First in-flight expense']);
            expect(restRequests(backend, 'PATCH').map(write => new URLSearchParams(write.search).get('state->>revision')))
                .toEqual(['eq.8', 'eq.9']);
        } finally {
            acknowledgment.resolve();
        }
    });

    test('foreground catch-up pulls a newer snapshot when Realtime is unavailable', async ({ context, page }) => {
        const backend = createMockSupabaseBackend({ initialCloudState: createStandardState({ revision: 2 }) });
        await backend.install(context);
        await loginViaUI(page, EMAIL, PASSWORD);

        backend.setCloudState(USER_ID, createStandardState({ revision: 3, transactions: [expense('While in background')] }));
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await expect(page.locator('#recent-transactions-list')).toContainText('While in background');
        await expect(page.locator('#conflict-resolution-modal')).toBeHidden();
    });

    test('missing snapshot provenance preserves ambiguity even with stale standalone metadata', async ({ context, page }) => {
        const backend = createMockSupabaseBackend({ initialCloudState: createStandardState({ revision: 4 }) });
        await backend.install(context);
        await loginViaUI(page, EMAIL, PASSWORD);
        backend.offline = true;
        await recordExpense(page, 'Unverified local entry');
        await expect.poll(() => restRequests(backend, 'PATCH').length).toBe(1);

        await page.evaluate(key => {
            const snapshot = JSON.parse(localStorage.getItem(key));
            const metadata = JSON.parse(localStorage.getItem(`${key}_sync_meta`));
            delete snapshot._localSync;
            metadata.lastConfirmedCloudRevision = 99;
            localStorage.setItem(key, JSON.stringify(snapshot));
            localStorage.setItem(`${key}_sync_meta`, JSON.stringify(metadata));
        }, accountKey);
        backend.offline = false;
        backend.setCloudState(USER_ID, createStandardState({ revision: 5, transactions: [expense('Different cloud entry')] }));
        await page.reload();
        await expect(page.locator('#conflict-resolution-modal')).toBeVisible();
        await page.getByRole('button', { name: 'Review Later' }).click();
        await expect(page.locator('#recent-transactions-list')).toContainText('Unverified local entry');
        expect(restRequests(backend, 'PATCH')).toHaveLength(1);
        expect(backend.getCloudState().transactions.map(tx => tx.note)).toEqual(['Different cloud entry']);
    });

    test('zero-row write retains local data, and failed conflict resolution can be followed by cloud acceptance', async ({ context, page }) => {
        const backend = createMockSupabaseBackend({ initialCloudState: createStandardState({ revision: 5 }) });
        await backend.install(context);
        await loginViaUI(page, EMAIL, PASSWORD);
        backend.setCloudState(USER_ID, createStandardState({ revision: 6, transactions: [expense('Concurrent cloud entry')] }));

        await recordExpense(page, 'Divergent local entry');
        const conflict = page.locator('#conflict-resolution-modal');
        await expect(conflict).toBeVisible();
        expect(new URLSearchParams(restRequests(backend, 'PATCH')[0].search).get('state->>revision')).toBe('eq.5');

        // The dialog's earlier decision cannot authorize overwriting a newer cloud version.
        backend.setCloudState(USER_ID, createStandardState({ revision: 7, transactions: [expense('Newer cloud entry')] }));
        page.on('dialog', dialog => dialog.accept());
        await conflict.getByText('Overwrite Cloud with Local Edits').click();
        await expect(conflict).toContainText('Revision #7');
        expect(restRequests(backend, 'PATCH')).toHaveLength(1);

        backend.conditionalWriteMismatch = true;
        await conflict.getByText('Overwrite Cloud with Local Edits').click();
        await expect.poll(() => restRequests(backend, 'PATCH').length).toBe(2);
        expect(new URLSearchParams(restRequests(backend, 'PATCH').at(-1).search).get('state->>revision')).toBe('eq.7');
        await expect(conflict).toBeVisible();
        expect(backend.getCloudState().revision).toBe(7);

        backend.conditionalWriteMismatch = false;
        await conflict.getByText('Accept Cloud & Download Local Backup').click();
        await expect(conflict).toBeHidden();
        await expect(page.locator('#recent-transactions-list')).toContainText('Newer cloud entry');
        const backups = await page.evaluate(key => Object.keys(localStorage)
            .filter(candidate => candidate.startsWith(`${key}_local_backup_`))
            .flatMap(candidate => JSON.parse(localStorage.getItem(candidate)).transactions), accountKey);
        expect(backups.map(tx => tx.note)).toContain('Divergent local entry');
    });

    test('a legacy cloud row with no JSON revision migrates on its first conditional write', async ({ context, page }) => {
        const legacy = createStandardState({ schemaVersion: 2, transactions: [expense('Legacy history')] });
        delete legacy.revision;
        const backend = createMockSupabaseBackend({ initialCloudState: legacy });
        await backend.install(context);

        await loginViaUI(page, EMAIL, PASSWORD);
        await expect(page.locator('#recent-transactions-list')).toContainText('Legacy history');
        await recordExpense(page, 'New ledger entry');
        await expect.poll(() => backend.getCloudState()?.schemaVersion).toBe(3);
        expect(backend.getCloudState().transactions.map(tx => tx.note))
            .toEqual(expect.arrayContaining(['Legacy history', 'New ledger entry']));
        const filter = new URLSearchParams(restRequests(backend, 'PATCH')[0].search);
        expect(filter.get('state->>revision')).toBe('is.null');
        expect(filter.get('updated_at')).toMatch(/^eq\./);
    });

    test('an invalid cloud row fails closed and cannot trigger initialization', async ({ context, page }) => {
        const backend = createMockSupabaseBackend({ initialCloudState: createStandardState({ revision: 4 }) });
        await backend.install(context);
        await loginViaUI(page, EMAIL, PASSWORD);

        backend.setCloudState(USER_ID, { revision: 5, wallets: [], transactions: [] });
        await page.reload();
        await expect(page.locator('#sync-error-screen')).toBeVisible();
        expect(restRequests(backend, 'POST')).toHaveLength(0);
        expect(restRequests(backend, 'PATCH')).toHaveLength(0);
        const snapshot = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), accountKey);
        expect(snapshot.revision).toBe(4);
        expect(snapshot.wallets.Cash.balance).toBe(25000);
    });

    test('duplicate auth events coalesce initialization and an old pull cannot affect the next account', async ({ context, page }) => {
        const backend = createMockSupabaseBackend({
            initialCloudState: createStandardState({ revision: 2, transactions: [expense('First account')] })
        });
        backend.addUser({
            id: SECOND_USER_ID, email: 'second@example.test', password: PASSWORD,
            cloudState: createStandardState({ revision: 3, transactions: [expense('Second account')] })
        });
        const firstRead = Promise.withResolvers();
        const oldAccountRead = Promise.withResolvers();
        await backend.install(context);
        try {
            backend.beforeStateRead = uid => uid === USER_ID ? firstRead.promise : undefined;
            await page.goto('/');
            await page.fill('#auth-email', EMAIL);
            await page.fill('#auth-password', PASSWORD);
            await page.click('#auth-btn');
            await expect.poll(() => restRequests(backend, 'GET').length).toBe(1);
            await page.evaluate(async () => {
                const client = window.supabaseClient;
                await Promise.all([
                    client.client.auth._notifyAllSubscribers('SIGNED_IN', client.session),
                    client.client.auth._notifyAllSubscribers('INITIAL_SESSION', client.session),
                    client.client.auth._notifyAllSubscribers('TOKEN_REFRESHED', client.session)
                ]);
            });
            expect(restRequests(backend, 'GET')).toHaveLength(1);
            firstRead.resolve();
            await expect(page.locator('#recent-transactions-list')).toContainText('First account');
            expect(restRequests(backend, 'GET')).toHaveLength(1);

            backend.beforeStateRead = uid => uid === USER_ID ? oldAccountRead.promise : undefined;
            await page.evaluate(() => window.dispatchEvent(new Event('online')));
            await expect.poll(() => restRequests(backend, 'GET').length).toBe(2);
            await navigateToView(page, 'settings-view');
            await page.locator('#settings-view button:has-text("Sign Out")').first().click();
            await expect(page.locator('#auth-screen')).toBeVisible();
            await page.fill('#auth-email', 'second@example.test');
            await page.fill('#auth-password', PASSWORD);
            await page.click('#auth-btn');
            await expect(page.locator('#recent-transactions-list')).toContainText('Second account');

            const oldResponse = page.waitForResponse(response => {
                const url = new URL(response.url());
                return url.pathname.endsWith('/app_state') && url.searchParams.get('user_id') === `eq.${USER_ID}`;
            });
            oldAccountRead.resolve();
            await oldResponse;
            await expect(page.locator('#recent-transactions-list')).toContainText('Second account');
            await expect(page.locator('#recent-transactions-list')).not.toContainText('First account');
            expect(restRequests(backend, 'PATCH')).toHaveLength(0);
        } finally {
            firstRead.resolve();
            oldAccountRead.resolve();
        }
    });
});
