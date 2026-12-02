import { test, expect } from '@playwright/test';
import { DEV_APP_STORAGE_PREFIX } from '../fixtures/env.js';
import { createMockSupabaseBackend } from '../fixtures/supabase-mock.js';
import { attachConsoleGuard, loginViaUI } from '../fixtures/app-helpers.js';

test.describe('Onboarding Wizard and Account Customization', () => {
    test('@smoke @cross-browser guides fresh user through country selection, budgets, balances, draft preservation, and launch', async ({ context, page }) => {
        const guard = attachConsoleGuard(page, { allowStatusCodes: [406] });
        const backend = createMockSupabaseBackend({
            email: 'onboard@example.test',
            password: 'Password123!',
            initialCloudState: null
        });
        await backend.install(context);

        await loginViaUI(page, 'onboard@example.test', 'Password123!', { expectDestination: 'onboarding' });

        // Step 1: Verify JP default & add India
        await expect(page.locator('#onboarding-step-title')).toHaveText('Select Countries');
        const inCard = page.locator('.onboarding-country-card', { hasText: 'India' });
        await inCard.click();
        await expect(inCard).toHaveClass(/selected/);

        // Primary country dropdown now offers JP & IN
        await page.selectOption('#onboarding-primary-select', 'IN');

        // Advance to Step 2
        await page.click('#onboarding-next-btn');
        await expect(page.locator('#onboarding-step-title')).toHaveText('Monthly Budgets');

        // Enable India budget and set values via UI
        const inBudgetCard = page.locator('.onboarding-budget-card', { hasText: 'India Monthly Budget' });
        await inBudgetCard.locator('.onboarding-toggle-switch').click();
        await inBudgetCard.locator('input[type="number"]').fill('45000');

        // Advance to Step 3
        await page.click('#onboarding-next-btn');
        await expect(page.locator('#onboarding-step-title')).toHaveText(/Wallets/i);

        // Set opening balance on Salary Account through input
        const salaryInput = page.locator('.onboarding-balance-input[data-wallet-id="Salary Account"]');
        await salaryInput.fill('250000');
        await expect(page.locator('#onboarding-live-showcase .auth-card-jp .auth-card-balance')).toContainText('250,000');

        // Verify draft is saved locally WITHOUT writing incomplete draft to Supabase
        const prematureWrites = backend.requests.filter(request => request.pathname === initializationPath ||
            (request.pathname === '/rest/v1/app_state' && ['POST', 'PATCH'].includes(request.method)));
        expect(prematureWrites).toHaveLength(0);

        // Reload mid-onboarding -> Step 3 and opening balance preserved
        await page.reload();
        await expect(page.locator('#onboarding-screen')).toBeVisible();
        await expect(page.locator('#onboarding-step-title')).toHaveText(/Wallets/i);
        await expect(page.locator('.onboarding-balance-input[data-wallet-id="Salary Account"]')).toHaveValue('250000');

        // Back button works cleanly to Step 2 and back to Step 3
        await page.click('#onboarding-back-btn');
        await expect(page.locator('#onboarding-step-title')).toHaveText('Monthly Budgets');
        await page.click('#onboarding-next-btn');

        // Test minimum-account delete guard on Japan (starter has 3 wallets: Salary Account, Cash, PayPay)
        await page.locator('.onboarding-wallet-delete-btn[data-wallet-id="PayPay"]').click();
        await page.locator('.onboarding-wallet-delete-btn[data-wallet-id="Cash"]').click();
        // Last remaining JP wallet must NOT render delete button
        await expect(page.locator('.onboarding-wallet-delete-btn[data-wallet-id="Salary Account"]')).toHaveCount(0);

        // Step 4: Review & Launch -> Confirm writes to Supabase and opens Dashboard
        await page.click('#onboarding-next-btn');
        await expect(page.locator('#onboarding-step-title')).toContainText(/Loan|Review|Summary/i);
        await page.click('#onboarding-next-btn');

        await expect(page.locator('#app-content')).toBeVisible({ timeout: 10000 });
        await expect(page.locator('#onboarding-screen')).toBeHidden();
        expect(backend.getCloudState()?.preferences?.onboardingCompleted).toBe(true);
        expect(backend.getCloudState()?.wallets?.['Salary Account']?.balance).toBe(250000);
        expect(guard.pageErrors).toEqual([]);
    });

    test('enforces blocking cloud sync gate and retry when Step 4 launch fails offline', async ({ context, page }) => {
        const guard = attachConsoleGuard(page, { allowNetworkErrors: true, allowStatusCodes: [406, 503] });
        const backend = createMockSupabaseBackend({
            email: 'retry-onboard@example.test',
            password: 'Password123!',
            initialCloudState: null
        });
        await backend.install(context);
        await loginViaUI(page, 'retry-onboard@example.test', 'Password123!', { expectDestination: 'onboarding' });

        await page.click('#onboarding-next-btn'); // -> Step 2
        await page.click('#onboarding-next-btn'); // -> Step 3
        await page.click('#onboarding-next-btn'); // -> Step 4

        // Simulate 503 outage right at launch confirmation
        backend.forceServerErrorStatus = 503;
        await page.click('#onboarding-next-btn');

        await expect(page.locator('#onboarding-error-banner')).toBeVisible();
        await expect(page.locator('#onboarding-next-text')).toHaveText(/Retry Cloud Sync/i);
        await expect(page.locator('#app-content')).toBeHidden();

        // Recover network and retry
        backend.forceServerErrorStatus = null;
        await page.click('#onboarding-next-btn');
        await expect(page.locator('#app-content')).toBeVisible({ timeout: 10000 });
        expect(guard.pageErrors).toEqual([]);
    });

    test('@mobile @cross-browser PROD-003: clicking Add Account in Step 3 opens visible customization modal with full lifecycle', async ({ context, page }) => {
        const guard = attachConsoleGuard(page);
        const backend = createMockSupabaseBackend({
            email: 'prod003@example.test',
            password: 'Password123!',
            initialCloudState: null
        });
        await backend.install(context);

        await loginViaUI(page, 'prod003@example.test', 'Password123!', { expectDestination: 'onboarding' });

        // Navigate Step 1 -> Step 2 -> Step 3 via real button clicks
        await page.click('#onboarding-next-btn');
        await page.click('#onboarding-next-btn');
        await expect(page.locator('#onboarding-step-3')).toBeVisible();

        // Click real Add Account button for Japan
        const addBtn = page.locator('.onboarding-btn-add-wallet[data-region="JP"]');
        await expect(addBtn).toBeVisible();
        await addBtn.click();

        const modal = page.locator('#onboarding-add-account-modal');
        // Real browser assertions: computed visibility, opacity after transition, box geometry
        await expect(modal).toBeVisible();
        await expect(modal).toHaveClass(/active/);
        await expect(modal).toHaveCSS('visibility', 'visible');
        await expect(modal).toHaveCSS('opacity', '1');
        const modalRect = await modal.evaluate(el => {
            const rect = el.getBoundingClientRect();
            return { width: rect.width, height: rect.height };
        });
        expect(modalRect.width).toBeGreaterThan(200);
        expect(modalRect.height).toBeGreaterThan(200);

        // Reject duplicate wallet name cleanly without closing modal
        await page.fill('#onboarding-modal-account-name', 'Cash');
        await page.click('#onboarding-add-modal-submit');
        await expect(page.locator('#onboarding-modal-account-error')).toBeVisible();
        await expect(modal).toBeVisible();

        // Create valid new wallet
        await page.fill('#onboarding-modal-account-name', 'Rakuten Bank');
        await page.selectOption('#onboarding-modal-account-type', 'bank');
        await page.locator('#onboarding-wallet-theme-picker .theme-picker-tile[data-theme-id="cyan-line"]').click();
        await page.click('#onboarding-add-modal-submit');

        await expect(modal).toBeHidden();
        await expect(page.locator('.onboarding-wallet-row[data-wallet-id="Rakuten Bank"]')).toBeVisible();

        // Set opening balance and verify it is preserved on rename + theme change
        const rakutenBal = page.locator('.onboarding-balance-input[data-wallet-id="Rakuten Bank"]');
        await rakutenBal.fill('85000');

        // Edit flow via real click on pencil button -> cancel leaves draft untouched
        await page.locator('.onboarding-wallet-edit-btn[data-wallet-id="Rakuten Bank"]').click();
        await expect(modal).toBeVisible();
        await page.fill('#onboarding-modal-account-name', 'Should Not Save');
        await page.click('#onboarding-add-modal-cancel');
        await expect(modal).toBeHidden();
        await expect(page.locator('.onboarding-wallet-row[data-wallet-id="Rakuten Bank"]')).toBeVisible();

        // Reopen edit and submit rename
        await page.locator('.onboarding-wallet-edit-btn[data-wallet-id="Rakuten Bank"]').click();
        await expect(modal).toBeVisible();
        await page.fill('#onboarding-modal-account-name', 'Rakuten Main');
        await page.locator('#onboarding-wallet-theme-picker .theme-picker-tile').nth(1).click();
        await page.click('#onboarding-add-modal-submit');
        await expect(page.locator('.onboarding-wallet-row[data-wallet-id="Rakuten Main"]')).toBeVisible();
        await expect(page.locator('.onboarding-balance-input[data-wallet-id="Rakuten Main"]')).toHaveValue('85000');

        // Reopen Add Account after submission/cancel -> clean reset form
        await addBtn.click();
        await expect(modal).toBeVisible();
        await expect(page.locator('#onboarding-modal-mode')).toHaveValue('add');
        await expect(page.locator('#onboarding-modal-account-name')).toHaveValue('Savings Account');
        await page.keyboard.press('Escape');
        await expect(modal).toBeHidden();

        // Verify localStorage draft updated properly and survives reload
        const rawDraft = await page.evaluate((prefix) => {
            const k = `${prefix}_11111111-1111-4111-8111-111111111111`;
            return localStorage.getItem(k) ? JSON.parse(localStorage.getItem(k)) : null;
        }, DEV_APP_STORAGE_PREFIX);
        expect(rawDraft?.wallets?.['Rakuten Main']).toBeTruthy();
        expect(rawDraft?.wallets?.['Rakuten Main']?.balance).toBe(85000);

        await page.reload();
        await expect(page.locator('#onboarding-screen')).toBeVisible();
        await expect(page.locator('.onboarding-wallet-row[data-wallet-id="Rakuten Main"]')).toBeVisible();
        await expect(page.locator('.onboarding-balance-input[data-wallet-id="Rakuten Main"]')).toHaveValue('85000');
        expect(guard.pageErrors).toEqual([]);
    });
});

const SETUP_EMAIL = 'qa-user@example.test';
const SETUP_PASSWORD = 'TestPassword123!';
const SETUP_USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '33333333-3333-4333-8333-333333333333';
const draftKey = `${DEV_APP_STORAGE_PREFIX}_${SETUP_USER}`;
const rpcPath = '/rest/v1/rpc/discard_onboarding_draft';
const initializationPath = '/rest/v1/rpc/initialize_app_state';

async function openExit(page) {
    await page.getByRole('button', { name: 'Exit setup' }).click();
    await expect(page.getByRole('dialog', { name: 'Leave account setup?' })).toBeVisible();
}

async function confirmDiscard(page) {
    await openExit(page);
    await page.getByRole('button', { name: 'Discard & exit' }).click();
    await expect(page.getByRole('dialog', { name: 'Discard setup progress?' })).toBeVisible();
}

function cloudDraft() {
    return {
        schemaVersion: 3, revision: 4, currentMonthKey: '', closedMonths: {}, transactions: [],
        wallets: { Cash: { id: 'Cash', type: 'cash', region: 'JP', balance: 700, currency: '¥' } },
        preferences: { onboardingCompleted: false, onboardingStep: 2, draftSaved: true, activeCountries: ['JP'] }
    };
}

test('@mobile every setup step offers exit, cancellation preserves the draft, and save resumes only the same account', async ({ context, page }) => {
    const backend = createMockSupabaseBackend();
    backend.addUser({ id: OTHER_USER, email: 'other@example.test', password: SETUP_PASSWORD });
    await backend.install(context);
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    await page.setViewportSize({ width: 320, height: 650 });
    await page.locator('.onboarding-country-card', { hasText: 'India' }).click();
    for (let step = 1; step <= 4; step++) {
        if (step === 2) await page.locator('.onboarding-budget-card', { hasText: 'Japan Monthly Budget' }).locator('input[type="number"]').fill('71000');
        if (step === 3) await page.locator('.onboarding-balance-input[data-wallet-id="Salary Account"]').fill('654321');
        await openExit(page);
        const before = await page.evaluate(key => localStorage.getItem(key), draftKey);
        const box = await page.locator('#onboarding-exit-dialog').boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
        expect(box.y + box.height).toBeLessThanOrEqual(650);
        await page.getByRole('button', { name: 'Continue setup' }).click();
        await expect(page.locator('#onboarding-exit-dialog')).toBeHidden();
        expect(await page.evaluate(key => localStorage.getItem(key), draftKey)).toBe(before);
        if (step < 4) await page.locator('#onboarding-next-btn').click();
    }

    await confirmDiscard(page);
    for (const width of [320, 360, 390, 430, 768, 1280]) {
        await page.setViewportSize({ width, height: 650 });
        const confirmation = await page.getByRole('button', { name: 'Discard & sign out' }).boundingBox();
        expect(confirmation.x).toBeGreaterThanOrEqual(0);
        expect(confirmation.x + confirmation.width).toBeLessThanOrEqual(width);
        expect(confirmation.y + confirmation.height).toBeLessThanOrEqual(650);
    }
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Leave account setup?' })).toBeVisible();
    expect(backend.requests.filter(request => request.pathname === rpcPath)).toHaveLength(0);
    await page.getByRole('button', { name: 'Save & exit' }).click();
    await expect(page.locator('#auth-screen')).toBeVisible();
    await loginViaUI(page, 'other@example.test', SETUP_PASSWORD, { expectDestination: 'onboarding' });
    await expect(page.locator('#onboarding-step-title')).toHaveText('Select Countries');
    await expect(page.locator('.onboarding-country-card', { hasText: 'India' })).not.toHaveClass(/selected/);
    await openExit(page);
    await page.getByRole('button', { name: 'Save & exit' }).click();
    await expect(page.locator('#auth-screen')).toBeVisible();

    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    await expect(page.locator('#onboarding-step-title')).toContainText(/Loan|Review|Summary/i);
    await page.locator('#onboarding-back-btn').click();
    await expect(page.locator('.onboarding-balance-input[data-wallet-id="Salary Account"]')).toHaveValue('654321');
    await page.locator('#onboarding-back-btn').click();
    await expect(page.locator('.onboarding-budget-card', { hasText: 'Japan Monthly Budget' }).locator('input[type="number"]')).toHaveValue('71000');
    expect(backend.requests.filter(request => request.pathname === initializationPath ||
        (request.pathname === '/rest/v1/app_state' && request.method !== 'GET'))).toHaveLength(0);
});

for (const withCloudRow of [true, false]) {
    test(`discard removes only the verified setup and restarts at step 1 (${withCloudRow ? 'cloud draft' : 'no cloud row'})`, async ({ context, page }) => {
        const backend = createMockSupabaseBackend({ initialCloudState: withCloudRow ? cloudDraft() : null });
        backend.addUser({ id: OTHER_USER, email: 'other@example.test', password: SETUP_PASSWORD, cloudState: cloudDraft() });
        await backend.install(context);
        await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
        if (!withCloudRow) await page.locator('#onboarding-next-btn').click();
        await page.evaluate(key => {
            localStorage.setItem(`${key}_backup_manual`, 'keep');
            localStorage.setItem('other-key', 'keep');
        }, draftKey);
        await confirmDiscard(page);
        await page.getByRole('button', { name: 'Discard & sign out' }).click();
        await expect(page.locator('#auth-screen')).toBeVisible();
        expect(backend.getCloudState()).toBeNull();
        expect(backend.getCloudState(OTHER_USER)).toEqual(cloudDraft());
        expect(await page.evaluate(key => [
            localStorage.getItem(key), localStorage.getItem(`${key}_sync_meta`),
            localStorage.getItem(`${key}_backup_manual`), localStorage.getItem('other-key')
        ], draftKey)).toEqual([null, null, 'keep', 'keep']);
        await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
        await expect(page.locator('#onboarding-step-title')).toHaveText('Select Countries');
    });
}

test('discard preserves local data after RPC errors and protects a cloud row that completes during the request', async ({ context, page }) => {
    const backend = createMockSupabaseBackend();
    await backend.install(context);
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    await page.locator('#onboarding-next-btn').click();
    const before = await page.evaluate(key => localStorage.getItem(key), draftKey);
    await confirmDiscard(page);
    backend.failRestWithStatus = 403;
    const discard = page.getByRole('button', { name: 'Discard & sign out' });
    await discard.click();
    await expect(page.locator('#onboarding-exit-status')).toContainText('Your local draft was kept');
    expect(await page.evaluate(key => localStorage.getItem(key), draftKey)).toBe(before);
    await expect(page.locator('#auth-screen')).toBeHidden();

    backend.failRestWithStatus = null;
    backend.setCloudState(SETUP_USER, cloudDraft());
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    backend.beforeDiscard = () => { started.resolve(); return release.promise; };
    try {
        await discard.click();
        await started.promise;
        await expect(discard).toBeDisabled();
        const completed = cloudDraft();
        completed.preferences.onboardingCompleted = true;
        backend.setCloudState(SETUP_USER, completed);
        release.resolve();
        await expect(page.locator('#onboarding-exit-status')).toContainText('Online records are established');
        expect(backend.getCloudState()).toEqual(completed);
        expect(await page.evaluate(key => localStorage.getItem(key), draftKey)).toBe(before);
        expect(backend.requests.filter(request => request.pathname === rpcPath)).toHaveLength(2);
    } finally {
        release.resolve();
    }
});

test('a stale wizard tab cannot save setup after another tab discards it', async ({ context, page }) => {
    const backend = createMockSupabaseBackend();
    await backend.install(context);
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    const stale = await context.newPage();
    await stale.goto('/');
    await expect(stale.locator('#onboarding-screen')).toBeVisible();

    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    backend.beforeDiscard = () => { started.resolve(); return release.promise; };
    try {
        await confirmDiscard(page);
        await page.getByRole('button', { name: 'Discard & sign out' }).click();
        await started.promise;
        await openExit(stale);
        await stale.getByRole('button', { name: 'Save & exit' }).click();
        release.resolve();
        await expect(page.locator('#auth-screen')).toBeVisible();
        await expect(stale.locator('#auth-screen')).toBeVisible();
        expect(await page.evaluate(key => localStorage.getItem(key), draftKey)).toBeNull();
        expect(backend.getCloudState()).toBeNull();
    } finally {
        release.resolve();
    }
});

test('offline discard keeps the draft and local cleanup and logout failures can be retried independently', async ({ context, page }) => {
    const backend = createMockSupabaseBackend({ initialCloudState: cloudDraft() });
    await backend.install(context);
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    await confirmDiscard(page);
    const discard = page.getByRole('button', { name: 'Discard & sign out' });
    const requests = () => backend.requests.filter(request => request.pathname === rpcPath);
    await context.setOffline(true);
    await discard.click();
    await expect(page.locator('#onboarding-exit-status')).toContainText('Connect to the internet');
    expect(requests()).toHaveLength(0);
    expect(backend.getCloudState()).toEqual(cloudDraft());

    await context.setOffline(false);
    await page.evaluate(key => {
        const remove = Storage.prototype.removeItem;
        Storage.prototype.removeItem = function (name) {
            if (name === key) {
                Storage.prototype.removeItem = remove;
                throw new Error('injected local cleanup failure');
            }
            return remove.call(this, name);
        };
    }, draftKey);
    await discard.click();
    await expect(page.locator('#onboarding-exit-status')).toContainText('Online setup was cleared, but local cleanup failed');
    expect(backend.getCloudState()).toBeNull();
    expect(await page.evaluate(key => localStorage.getItem(key), draftKey)).not.toBeNull();

    await page.evaluate(() => {
        const auth = window.supabaseClient.client.auth;
        const signOut = auth.signOut.bind(auth);
        auth.signOut = async () => {
            auth.signOut = signOut;
            return { error: { code: 'INJECTED_LOGOUT_ERROR' } };
        };
    });
    await discard.click();
    await expect(page.locator('#logout-status')).toContainText('Setup was discarded. Sign-out could not be confirmed');
    expect(await page.evaluate(key => localStorage.getItem(key), draftKey)).toBeNull();
    const beforeLogoutRetry = requests().length;
    await page.getByRole('button', { name: 'Retry sign out' }).click();
    await expect(page.locator('#auth-screen')).toBeVisible();
    expect(requests()).toHaveLength(beforeLogoutRetry);
    expect(backend.getCloudState()).toBeNull();
});

test('save and exit reports a local persistence failure and leaves setup open', async ({ context, page }) => {
    const backend = createMockSupabaseBackend();
    await backend.install(context);
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    await openExit(page);
    await page.evaluate(key => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (name, value) {
            if (name === key) {
                Storage.prototype.setItem = set;
                throw new Error('injected disk failure');
            }
            return set.call(this, name, value);
        };
    }, draftKey);
    await page.getByRole('button', { name: 'Save & exit' }).click();
    await expect(page.locator('#onboarding-exit-status')).toContainText('Setup could not be saved');
    await expect(page.locator('#auth-screen')).toBeHidden();
    expect(backend.requests.filter(request => request.pathname === '/auth/v1/logout')).toHaveLength(0);
    await page.getByRole('button', { name: 'Save & exit' }).click();
    await expect(page.locator('#auth-screen')).toBeVisible();
});

test('a saved local draft resumes when its verified incomplete cloud base is unchanged', async ({ context, page }) => {
    const backend = createMockSupabaseBackend({ initialCloudState: cloudDraft() });
    await backend.install(context);
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    await page.locator('#onboarding-next-btn').click();
    await page.locator('.onboarding-balance-input[data-wallet-id="Cash"]').fill('3210');
    await openExit(page);
    await page.getByRole('button', { name: 'Save & exit' }).click();
    await expect(page.locator('#auth-screen')).toBeVisible();
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    await expect(page.locator('.onboarding-balance-input[data-wallet-id="Cash"]')).toHaveValue('3210');
    expect(backend.getCloudState()).toEqual(cloudDraft());
});

test('an interrupted launch remains protected and its saved setup can sign out', async ({ context, page }) => {
    const backend = createMockSupabaseBackend();
    await backend.install(context);
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    const next = page.locator('#onboarding-next-btn');
    for (let step = 1; step <= 3; step++) await next.click();
    backend.failRestWithStatus = 503;
    await next.click();
    await expect(next).toHaveText(/Retry Cloud Sync/);
    const saved = await page.evaluate(key => localStorage.getItem(key), draftKey);
    expect(JSON.parse(saved).preferences.onboardingCompleted).toBe(true);

    await confirmDiscard(page);
    await page.getByRole('button', { name: 'Discard & sign out' }).click();
    await expect(page.locator('#onboarding-exit-status')).toContainText('Your data was preserved');
    expect(backend.requests.filter(request => request.pathname === rpcPath)).toHaveLength(0);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Save & exit' }).click();
    await expect(page.locator('#auth-screen')).toBeVisible();
    expect(await page.evaluate(key => localStorage.getItem(key), draftKey)).toBe(saved);
});

test('a browser without safe discard capabilities keeps Save & exit usable', async ({ context, page }) => {
    const backend = createMockSupabaseBackend();
    await backend.install(context);
    await context.addInitScript(() => {
        Object.defineProperty(navigator, 'locks', { value: undefined });
        Object.defineProperty(AbortSignal, 'timeout', { value: undefined });
        Object.defineProperty(AbortSignal, 'any', { value: undefined });
    });
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    await page.locator('#onboarding-next-btn').click();
    await confirmDiscard(page);
    await page.getByRole('button', { name: 'Discard & sign out' }).click();
    await expect(page.locator('#onboarding-exit-status')).toContainText('This browser cannot coordinate safe discard');
    expect(backend.requests.filter(request => request.pathname === rpcPath)).toHaveLength(0);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Save & exit' }).click();
    await expect(page.locator('#auth-screen')).toBeVisible();
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    await expect(page.locator('#onboarding-step-title')).toHaveText('Monthly Budgets');
});

test('a browser without native dialogs can still save setup and sign out', async ({ context, page }) => {
    const backend = createMockSupabaseBackend();
    await backend.install(context);
    await context.addInitScript(() => {
        Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: undefined });
        Object.defineProperty(HTMLDialogElement.prototype, 'close', { value: undefined });
    });
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    await page.locator('#onboarding-next-btn').click();
    page.once('dialog', async dialog => {
        expect(dialog.message()).toContain('Save your setup on this device');
        await dialog.accept();
    });
    await page.getByRole('button', { name: 'Exit setup' }).click();
    await expect(page.locator('#auth-screen')).toBeVisible();
    expect(backend.requests.filter(request => request.pathname === rpcPath)).toHaveLength(0);
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    await expect(page.locator('#onboarding-step-title')).toHaveText('Monthly Budgets');
});

test('an initialization already in flight cannot recreate onboarding discarded on another device', async ({ browser }) => {
    const backend = createMockSupabaseBackend();
    const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
    const [first, second] = await Promise.all(contexts.map(async context => {
        await backend.install(context);
        const page = await context.newPage();
        await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
        return page;
    }));
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    await first.route(url => ['/rest/v1/app_state', initializationPath].includes(url.pathname), async route => {
        if (route.request().method() === 'POST') {
            started.resolve();
            await release.promise;
        }
        await route.fallback();
    });
    const launch = async page => {
        for (let step = 1; step <= 4; step++) await page.locator('#onboarding-next-btn').click();
    };
    try {
        await launch(first);
        await started.promise;
        await confirmDiscard(second);
        await second.getByRole('button', { name: 'Discard & sign out' }).click();
        await expect(second.locator('#auth-screen')).toBeVisible();
        release.resolve();
        await expect(first.locator('#onboarding-error-banner')).toContainText('discarded on another device');
        expect(backend.getCloudState()).toBeNull();

        await first.locator('#onboarding-next-btn').click();
        await expect(first.locator('#onboarding-error-banner')).toContainText('discarded on another device');
        await first.reload();
        await expect(first.locator('#sync-error-details')).toContainText('discarded on another device');
        expect(backend.getCloudState()).toBeNull();

        await loginViaUI(second, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
        await launch(second);
        await expect(second.locator('#app-content')).toBeVisible();
        expect(backend.getCloudState()?.preferences.onboardingCompleted).toBe(true);
    } finally {
        release.resolve();
        await Promise.all(contexts.map(context => context.close()));
    }
});

test('retry recovers an initialization committed before the acknowledgment was lost', async ({ context, page }) => {
    const backend = createMockSupabaseBackend();
    await backend.install(context);
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    backend.afterStateWrite = () => {
        backend.afterStateWrite = null;
        return { abort: 'internetdisconnected' };
    };

    for (let step = 1; step <= 4; step++) await page.locator('#onboarding-next-btn').click();
    await expect(page.locator('#onboarding-next-text')).toHaveText(/Retry Cloud Sync/i);
    const committed = backend.getCloudState();
    expect(committed?.preferences.onboardingCompleted).toBe(true);
    await page.locator('#onboarding-next-btn').click();
    await expect(page.locator('#app-content')).toBeVisible();
    // Dashboard startup can advance the month and normalize configuration after the recovered ack.
    expect(backend.getCloudState().wallets).toEqual(committed.wallets);
    expect(backend.getCloudState().transactions).toEqual(committed.transactions);
    const writes = backend.requests.filter(request => request.pathname === initializationPath);
    expect(writes).toHaveLength(2);
    expect(writes[1].body.expected_generation).toBe(writes[0].body.expected_generation);
    expect(writes[1].body.initial_state).toEqual(writes[0].body.initial_state);
});

test('an existing cloud draft completes through a conditional update', async ({ context, page }) => {
    const backend = createMockSupabaseBackend({ initialCloudState: cloudDraft() });
    const timestamp = backend.appStateRows.get(SETUP_USER).updated_at;
    await backend.install(context);
    await loginViaUI(page, SETUP_EMAIL, SETUP_PASSWORD, { expectDestination: 'onboarding' });
    for (let step = 2; step <= 4; step++) await page.locator('#onboarding-next-btn').click();
    await expect(page.locator('#app-content')).toBeVisible();
    const write = backend.requests.find(request => request.method === 'PATCH' && request.pathname === '/rest/v1/app_state');
    const filters = new URLSearchParams(write.search);
    expect(filters.get('state->>revision')).toBe('eq.4');
    expect(filters.get('updated_at')).toBe(`eq.${timestamp}`);
    expect(backend.getCloudState().preferences.onboardingCompleted).toBe(true);
    expect(backend.requests.some(request => request.pathname === initializationPath)).toBe(false);
});
