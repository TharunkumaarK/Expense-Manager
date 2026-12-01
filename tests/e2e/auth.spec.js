import { test, expect } from '@playwright/test';
import { DEV_SUPABASE_URL, PROD_PROJECT_REF, markKnownBug } from '../fixtures/env.js';
import { createMockSupabaseBackend, createMockJwt } from '../fixtures/supabase-mock.js';
import { createStandardState } from '../fixtures/state-factories.js';
import { attachConsoleGuard, loginViaUI, navigateToView } from '../fixtures/app-helpers.js';

test.describe('Authentication and Environment Isolation', () => {
    test('@smoke @cross-browser blocks unauthorized access and exposes dev config only', async ({ page }) => {
        const guard = attachConsoleGuard(page);
        await page.goto('/');

        await expect(page.locator('#auth-screen')).toBeVisible();
        await expect(page.locator('#app-content')).toBeHidden();
        await expect(page.locator('#bottom-nav')).toBeHidden();

        const runtimeConfig = await page.evaluate(() => window.SUPABASE_CONFIG);
        expect(runtimeConfig.environment).toBe('development');
        expect(runtimeConfig.url).toBe(DEV_SUPABASE_URL);
        expect(runtimeConfig.projectRef).not.toBe(PROD_PROJECT_REF);
        expect(runtimeConfig.storageKey).toBe('em_connected_v2_dev');
        expect(guard.pageErrors).toEqual([]);
    });

    test('@cross-browser validates required login inputs natively', async ({ page }) => {
        await page.goto('/');
        await page.click('#auth-btn');

        const emailValid = await page.locator('#auth-email').evaluate(el => el.checkValidity());
        expect(emailValid).toBe(false);
        await expect(page.locator('#auth-screen')).toBeVisible();
        await expect(page.locator('#app-content')).toBeHidden();
    });

    test('@smoke logs in existing user, persists across reload, and logs out cleanly', async ({ context, page }) => {
        const guard = attachConsoleGuard(page);
        const state = createStandardState();
        const backend = createMockSupabaseBackend({
            email: 'valid.user@example.test',
            password: 'StrongPassword123!',
            initialCloudState: state
        });
        await backend.install(context);

        await loginViaUI(page, 'valid.user@example.test', 'StrongPassword123!', { expectDestination: 'app' });

        await expect(page.locator('#home-view')).toHaveClass(/active/);
        await expect(page.locator('#desktop-account-email')).toContainText('valid.user@example.test');

        // Session restoration after reload
        await page.reload();
        await expect(page.locator('#app-content')).toBeVisible();
        await expect(page.locator('#home-view')).toHaveClass(/active/);

        // Sign out via Settings -> Account / Logout
        await navigateToView(page, 'settings-view');
        const signOutBtn = page.locator('#settings-view button:has-text("Sign Out")').first();
        await signOutBtn.click();

        await expect(page.locator('#auth-screen')).toBeVisible();
        await expect(page.locator('#app-content')).toBeHidden();
        expect(guard.pageErrors).toEqual([]);
    });

    test('shows clear error on wrong password for existing account', async ({ context, page }) => {
        const guard = attachConsoleGuard(page, { allowStatusCodes: [400] });
        const backend = createMockSupabaseBackend({
            email: 'existing@example.test',
            password: 'CorrectPassword123!',
            initialCloudState: createStandardState()
        });
        await backend.install(context);

        await page.goto('/');
        await page.fill('#auth-email', 'existing@example.test');
        await page.fill('#auth-password', 'WrongPassword999');
        await page.click('#auth-btn');

        const errBanner = page.locator('#auth-error');
        await expect(errBanner).toBeVisible();
        await expect(errBanner).toContainText(/already exists|invalid password/i);
        await expect(page.locator('#app-content')).toBeHidden();
        expect(guard.pageErrors).toEqual([]);
    });

    test('shows email confirmation prompt when signing up unconfirmed user', async ({ context, page }) => {
        const guard = attachConsoleGuard(page, { allowStatusCodes: [400] });
        const backend = createMockSupabaseBackend({
            email: 'existing@example.test',
            password: 'CorrectPassword123!',
            requireEmailConfirmationOnSignup: true
        });
        await backend.install(context);

        await page.goto('/');
        await page.fill('#auth-email', 'brandnew@example.test');
        await page.fill('#auth-password', 'NewPassword123!');
        await page.click('#auth-btn');

        const errBanner = page.locator('#auth-error');
        await expect(errBanner).toBeVisible();
        await expect(errBanner).toContainText(/check your email for a confirmation link/i);
        expect(guard.pageErrors).toEqual([]);
    });

    test('handles forgot password request and recovery link states', async ({ context, page }) => {
        const guard = attachConsoleGuard(page);
        const backend = createMockSupabaseBackend();
        await backend.install(context);

        await page.goto('/');
        await page.fill('#auth-email', 'qa-user@example.test');
        await page.click('button.auth-forgot-link');

        await expect(page.locator('#auth-error')).toBeVisible();
        await expect(page.locator('#auth-error')).toContainText(/password reset link sent/i);

        // Simulated recovery URL fragment with valid token triggers fresh document load -> reset screen
        const token = createMockJwt({ email: 'qa-user@example.test' });
        await page.goto('about:blank');
        await page.goto(`/#access_token=${token}&refresh_token=r&type=recovery`);
        await expect(page.locator('#reset-password-screen')).toBeVisible();
        await expect(page.locator('#app-content')).toBeHidden();

        // Expired recovery hash displays descriptive error on auth screen
        await page.goto('about:blank');
        await page.goto('/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
        await expect(page.locator('#auth-screen')).toBeVisible();
        await expect(page.locator('#auth-error')).toBeVisible();
        await expect(page.locator('#auth-error')).toContainText(/invalid or has expired/i);
        expect(guard.pageErrors).toEqual([]);
    });

    test('PROD-008: initial fetch for genuinely new user avoids HTTP 406 (.maybeSingle instead of .single)', async ({ context, page }, testInfo) => {
        markKnownBug(test, testInfo, 'PROD-008', 'Initial app_state fetch uses .single(), triggering PostgREST HTTP 406 PGRST116 on new users with 0 rows');
        const guard = attachConsoleGuard(page, { allowStatusCodes: [406] });
        const backend = createMockSupabaseBackend({
            email: 'newbie@example.test',
            password: 'StrongPassword123!',
            initialCloudState: null
        });
        await backend.install(context);

        await loginViaUI(page, 'newbie@example.test', 'StrongPassword123!', { expectDestination: 'onboarding' });

        const appStateGets = backend.requests.filter(r => r.pathname === '/rest/v1/app_state' && r.method === 'GET');
        expect(appStateGets.length).toBeGreaterThan(0);
        // .single() sends Accept: application/vnd.pgrst.object+json; .maybeSingle() does not require object+json 406
        expect(appStateGets[0].accept).not.toContain('vnd.pgrst.object+json');
        expect(guard.pageErrors).toEqual([]);
    });
});
