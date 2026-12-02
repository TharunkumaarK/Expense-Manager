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
        const prematureWrites = backend.requests.filter(r => r.pathname === '/rest/v1/app_state' && (r.method === 'POST' || r.method === 'PATCH'));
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
