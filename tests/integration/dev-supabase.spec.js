import { test, expect } from '@playwright/test';
import { DEV_AUTH_STORAGE_KEY, DEV_SUPABASE_URL, PROD_PROJECT_REF } from '../fixtures/env.js';
import { attachConsoleGuard, loginViaUI, navigateToView } from '../fixtures/app-helpers.js';

const testEmail = process.env.EM_DEV_TEST_EMAIL || '';
const testPassword = process.env.EM_DEV_TEST_PASSWORD || '';
const secondaryEmail = process.env.EM_DEV_TEST_EMAIL_SECONDARY || '';
const secondaryPassword = process.env.EM_DEV_TEST_PASSWORD_SECONDARY || '';

const hasPrimaryCreds = Boolean(testEmail && testPassword);
const hasSecondaryCreds = Boolean(secondaryEmail && secondaryPassword && secondaryEmail !== testEmail);

test.describe('Live Development Supabase Integration (Dev Project Only)', () => {
    test.beforeEach(async () => {
        if (!hasPrimaryCreds) {
            test.skip(true, 'BLOCKED: Set EM_DEV_TEST_EMAIL and EM_DEV_TEST_PASSWORD to execute against development Supabase (nyetklojxqnawdtrrhma).');
        }
    });

    test('authenticates confirmed test account against development project, restores session, and logs out safely', async ({ page }) => {
        const guard = attachConsoleGuard(page);
        await page.goto('/');

        const runtimeConfig = await page.evaluate(() => window.SUPABASE_CONFIG);
        expect(runtimeConfig.environment).toBe('development');
        expect(runtimeConfig.url).toBe(DEV_SUPABASE_URL);
        expect(runtimeConfig.projectRef).not.toBe(PROD_PROJECT_REF);

        await loginViaUI(page, testEmail, testPassword, { expectDestination: 'any' });
        await expect(page.locator('#app-content, #onboarding-screen')).toBeVisible({ timeout: 15000 });
        await expect(page.locator('#sync-error-screen')).toBeHidden();

        // Verify session reload persistence
        await page.reload();
        await expect(page.locator('#app-content, #onboarding-screen')).toBeVisible({ timeout: 15000 });

        // If on main app, verify Sign Out returns cleanly to #auth-screen and clears session token
        if (await page.locator('#app-content').isVisible()) {
            await navigateToView(page, 'settings-view');
            await page.locator('#settings-view button:has-text("Sign Out")').first().click();
            await expect(page.locator('#auth-screen')).toBeVisible({ timeout: 10000 });

            const tokenAfterLogout = await page.evaluate((k) => localStorage.getItem(k), DEV_AUTH_STORAGE_KEY);
            expect(tokenAfterLogout).toBeNull();
        }
        expect(guard.pageErrors).toEqual([]);
    });

    test('enforces live account storage isolation between two dedicated dev test accounts', async ({ page }) => {
        test.skip(!hasSecondaryCreds, 'BLOCKED: Set EM_DEV_TEST_EMAIL_SECONDARY and EM_DEV_TEST_PASSWORD_SECONDARY for live multi-account isolation testing.');

        await page.goto('/');
        await loginViaUI(page, testEmail, testPassword, { expectDestination: 'any' });
        await expect(page.locator('#app-content, #onboarding-screen')).toBeVisible({ timeout: 15000 });

        const primaryKeys = await page.evaluate(() =>
            Object.keys(localStorage).filter(k => k.startsWith('em_connected_v2_dev'))
        );
        expect(primaryKeys.length).toBeGreaterThan(0);

        if (await page.locator('#app-content').isVisible()) {
            await navigateToView(page, 'settings-view');
            await page.locator('#settings-view button:has-text("Sign Out")').first().click();
            await expect(page.locator('#auth-screen')).toBeVisible({ timeout: 10000 });
        }

        await loginViaUI(page, secondaryEmail, secondaryPassword, { expectDestination: 'any' });
        await expect(page.locator('#app-content, #onboarding-screen')).toBeVisible({ timeout: 15000 });

        const secondaryStateEmail = await page.locator('#desktop-account-email').textContent().catch(() => '');
        if (await page.locator('#app-content').isVisible()) {
            expect(secondaryStateEmail.trim().toLowerCase()).toBe(secondaryEmail.trim().toLowerCase());
        }
    });
});
