import { test, expect } from '@playwright/test';
import { DEV_SUPABASE_URL, PROD_PROJECT_REF } from '../fixtures/env.js';

const testEmail = process.env.EM_DEV_TEST_EMAIL || '';
const testPassword = process.env.EM_DEV_TEST_PASSWORD || '';
const hasCredentials = Boolean(testEmail && testPassword);

test.describe('Live Development Supabase Integration (Opt-In)', () => {
    test.skip(!hasCredentials, 'BLOCKED: Set EM_DEV_TEST_EMAIL and EM_DEV_TEST_PASSWORD to execute against development Supabase (nyetklojxqnawdtrrhma).');

    test('authenticates against development Supabase project only and loads read-only cloud state', async ({ page }) => {
        await page.goto('/');

        const runtimeConfig = await page.evaluate(() => window.SUPABASE_CONFIG);
        expect(runtimeConfig.environment).toBe('development');
        expect(runtimeConfig.url).toBe(DEV_SUPABASE_URL);
        expect(runtimeConfig.projectRef).not.toBe(PROD_PROJECT_REF);

        await page.fill('#auth-email', testEmail);
        await page.fill('#auth-password', testPassword);
        await page.click('#auth-btn');

        // Valid test user reaches either onboarding (if empty) or dashboard (never sync error screen)
        await expect(page.locator('#app-content, #onboarding-screen')).toBeVisible({ timeout: 15000 });
        await expect(page.locator('#sync-error-screen')).toBeHidden();
    });
});
