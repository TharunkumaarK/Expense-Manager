import { test, expect } from '@playwright/test';
import { DEV_SUPABASE_URL, PROD_PROJECT_REF } from '../fixtures/env.js';
import { createMockSupabaseBackend, createMockJwt } from '../fixtures/supabase-mock.js';
import { createStandardState } from '../fixtures/state-factories.js';
import { attachConsoleGuard, loginViaUI, navigateToView, openTransactionForm } from '../fixtures/app-helpers.js';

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

    test('shows clear error on wrong password in Sign In mode without silently calling signup', async ({ context, page }) => {
        const guard = attachConsoleGuard(page, { allowStatusCodes: [400] });
        const backend = createMockSupabaseBackend({
            email: 'existing@example.test',
            password: 'CorrectPassword123!',
            initialCloudState: createStandardState()
        });
        await backend.install(context);

        await page.goto('/');
        await expect(page.locator('#auth-mode-signin')).toHaveAttribute('aria-selected', 'true');
        await page.fill('#auth-email', 'existing@example.test');
        await page.fill('#auth-password', 'WrongPassword999');
        await page.click('#auth-btn');

        const errBanner = page.locator('#auth-error');
        await expect(errBanner).toBeVisible();
        await expect(errBanner).toContainText(/invalid email or password/i);
        await expect(page.locator('#app-content')).toBeHidden();
        expect(backend.requests.filter(r => r.pathname === '/auth/v1/signup')).toHaveLength(0);
        expect(guard.pageErrors).toEqual([]);
    });

    test('supports explicit Create Account flow, pending confirmation view, resend cooldown, 429 rate-limit, and back-to-signin', async ({ context, page }) => {
        const guard = attachConsoleGuard(page, { allowNetworkErrors: true, allowStatusCodes: [400, 429] });
        const backend = createMockSupabaseBackend({
            email: 'existing@example.test',
            password: 'CorrectPassword123!',
            requireEmailConfirmationOnSignup: true
        });
        await backend.install(context);

        await page.goto('/');
        await page.click('#auth-mode-signup');
        await expect(page.locator('#auth-mode-signup')).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#auth-btn-label')).toHaveText('Create Account');

        // Anti-enumeration on existing email during Create Account
        await page.fill('#auth-email', 'existing@example.test');
        await page.fill('#auth-password', 'AnyPassword123!');
        await page.click('#auth-btn');
        await expect(page.locator('#auth-error')).toBeVisible();
        await expect(page.locator('#auth-error')).toContainText(/unable to complete registration/i);

        // Fresh unconfirmed signup enters confirmation-pending screen
        await page.fill('#auth-email', 'brandnew@example.test');
        await page.fill('#auth-password', 'NewPassword123!');
        await page.click('#auth-btn');

        await expect(page.locator('#auth-confirmation-pending')).toBeVisible();
        await expect(page.locator('#auth-pending-email')).toHaveText('brandnew@example.test');
        await expect(page.locator('#auth-form')).toBeHidden();

        // Resend confirmation triggers /auth/v1/resend and enforces 60s cooldown
        await page.click('#auth-resend-btn');
        expect(backend.requests.filter(r => r.pathname === '/auth/v1/resend')).toHaveLength(1);
        await expect(page.locator('#auth-resend-status')).toContainText(/confirmation email sent/i);
        await expect(page.locator('#auth-resend-btn')).toBeDisabled();
        await expect(page.locator('#auth-resend-label')).toContainText(/resend available in \d+s/i);

        // Back to Sign In restores login form in Sign In mode
        await page.click('#auth-back-to-signin-btn');
        await expect(page.locator('#auth-confirmation-pending')).toBeHidden();
        await expect(page.locator('#auth-form')).toBeVisible();
        await expect(page.locator('#auth-mode-signin')).toHaveAttribute('aria-selected', 'true');

        // Unconfirmed user signing in gets inline resend CTA and handles 429 + network recovery cleanly
        await page.fill('#auth-email', 'brandnew@example.test');
        await page.fill('#auth-password', 'NewPassword123!');
        await page.click('#auth-btn');
        await expect(page.locator('#auth-error')).toContainText(/confirm your email/i);
        await expect(page.locator('#auth-resend-inline')).toBeVisible();

        // Clear client cooldown window for inline resend test and simulate 429 rate-limit response
        await page.evaluate(() => { window.supabaseClient._startResendCooldown(0); });
        backend.forceServerErrorStatus = 429;
        await page.click('#auth-inline-resend-btn');
        await expect(page.locator('#auth-error')).toContainText(/rate limit|please wait/i);

        // Reset error injection and verify cooldown expires cleanly + signup route on resend works offline->online
        backend.forceServerErrorStatus = null;
        await page.evaluate(() => { window.supabaseClient._startResendCooldown(0); });
        backend.offline = true;
        await page.click('#auth-inline-resend-btn');
        await expect(page.locator('#auth-error')).toContainText(/network|connection/i);

        backend.offline = false;
        await page.click('#auth-inline-resend-btn');
        expect(backend.requests.filter(r => r.pathname === '/auth/v1/resend').length).toBeGreaterThanOrEqual(2);
        expect(guard.pageErrors).toEqual([]);
    });

    test('handles forgot password, recovery hash vs email confirmation hash callback cleanly', async ({ context, page }) => {
        const guard = attachConsoleGuard(page);
        const backend = createMockSupabaseBackend({
            email: 'qa-user@example.test',
            password: 'StrongPassword123!',
            initialCloudState: null
        });
        await backend.install(context);

        await page.goto('/');
        await page.fill('#auth-email', 'qa-user@example.test');
        await page.click('#auth-forgot-link');

        await expect(page.locator('#auth-error')).toBeVisible();
        await expect(page.locator('#auth-error')).toContainText(/if an account exists.*password reset link/i);

        // Simulated recovery URL fragment with valid token triggers reset screen
        const token = createMockJwt({ email: 'qa-user@example.test' });
        await page.goto('about:blank');
        await page.goto(`/#access_token=${token}&expires_in=3600&refresh_token=r&token_type=bearer&type=recovery`);
        await expect(page.locator('#reset-password-screen')).toBeVisible();
        await expect(page.locator('#app-content')).toBeHidden();
        await page.evaluate(async () => {
            await window.supabaseClient.init();
            window.dispatchEvent(new Event('focus'));
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.getByText('Request a new recovery link').click();
        await expect(page.locator('#auth-screen')).toBeVisible();
        await expect(page.locator('#auth-error')).toContainText('request a new recovery link');
        expect(backend.requests.filter(request => request.pathname === '/rest/v1/app_state')).toHaveLength(0);

        // Simulated email confirmation URL fragment (type=signup) proceeds directly into onboarding (NOT password reset)
        await page.goto('about:blank');
        await page.goto(`/#access_token=${token}&expires_in=3600&refresh_token=r&token_type=bearer&type=signup`);
        await expect(page.locator('#reset-password-screen')).toBeHidden();
        await expect(page.locator('#onboarding-screen')).toBeVisible({ timeout: 10000 });

        // Expired confirmation/recovery hash displays descriptive error on auth screen after logout
        await page.evaluate(() => window.supabaseClient.handleLogout());
        await page.goto('about:blank');
        await page.goto('/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
        await expect(page.locator('#auth-screen')).toBeVisible();
        await expect(page.locator('#auth-error')).toBeVisible();
        await expect(page.locator('#auth-error')).toContainText(/invalid or has expired/i);
        expect(guard.pageErrors).toEqual([]);
    });

    test('PROD-008: initial fetch for genuinely new user avoids HTTP 406 (.maybeSingle instead of .single)', async ({ context, page }) => {
        const guard = attachConsoleGuard(page);
        const http406s = [];
        page.on('response', (res) => {
            if (res.status() === 406) http406s.push(res.url());
        });
        const backend = createMockSupabaseBackend({
            email: 'newbie@example.test',
            password: 'StrongPassword123!',
            initialCloudState: null
        });
        await backend.install(context);

        await loginViaUI(page, 'newbie@example.test', 'StrongPassword123!', { expectDestination: 'onboarding' });

        const appStateGets = backend.requests.filter(r => r.pathname === '/rest/v1/app_state' && r.method === 'GET');
        expect(appStateGets.length).toBeGreaterThan(0);
        // .maybeSingle() uses array Accept rather than vnd.pgrst.object+json and avoids HTTP 406 on 0 rows
        expect(appStateGets[0].accept).not.toContain('vnd.pgrst.object+json');
        expect(http406s).toHaveLength(0);
        expect(guard.pageErrors).toEqual([]);
    });

    test('Task F: sync-error screen Sign Out button cleanly signs out and returns to auth screen', async ({ context, page }) => {
        const guard = attachConsoleGuard(page, { allowNetworkErrors: true, allowStatusCodes: [503] });
        const backend = createMockSupabaseBackend({
            email: 'syncerr@example.test',
            password: 'StrongPassword123!',
            initialCloudState: createStandardState()
        });
        await backend.install(context);

        // Allow login POST /auth/v1/token, fail initial app_state REST read with 503
        backend.failRestWithStatus = 503;
        await loginViaUI(page, 'syncerr@example.test', 'StrongPassword123!', { expectDestination: 'sync-error' });

        await page.click('#sync-error-signout-btn');
        await expect(page.locator('#auth-screen')).toBeVisible({ timeout: 10000 });
        await expect(page.locator('#sync-error-screen')).toBeHidden();
        expect(guard.pageErrors).toEqual([]);
    });
});

const AUTH_EMAIL = 'qa-user@example.test';
const AUTH_PASSWORD = 'TestPassword123!';

async function signOutFromSettings(page) {
    await navigateToView(page, 'settings-view');
    await page.locator('#settings-view button:has-text("Sign Out")').first().click();
}

for (const throws of [false, true]) {
    test(`logout verifies persisted state after a ${throws ? 'thrown' : 'returned'} SDK error and retries safely`, async ({ context, page }) => {
        const backend = createMockSupabaseBackend({ initialCloudState: createStandardState() });
        await backend.install(context);
        await loginViaUI(page, AUTH_EMAIL, AUTH_PASSWORD);
        await page.evaluate(shouldThrow => {
            const controller = window.supabaseClient;
            const auth = controller.client.auth;
            const realSignOut = auth.signOut.bind(auth);
            auth.signOut = async () => {
                const first = controller.handleLogout();
                window.logoutCoalesced = first === controller.handleLogout();
                auth.signOut = realSignOut;
                if (shouldThrow) throw new Error('injected SDK exception');
                return { error: { code: 'SDK_FAILURE' } };
            };
        }, throws);
        await signOutFromSettings(page);
        await expect(page.locator('#logout-status')).toContainText('Sign-out could not be confirmed');
        expect(await page.evaluate(() => window.logoutCoalesced)).toBe(true);
        await expect(page.locator('#auth-screen')).toBeHidden();
        await page.getByRole('button', { name: 'Retry sign out' }).click();
        await expect(page.locator('#auth-screen')).toBeVisible();
        await expect(page.locator('#logout-dialog')).toBeHidden();
        expect(await page.evaluate(async () => (await window.supabaseClient.client.auth.getSession()).data.session)).toBeNull();
        const requests = backend.requests.filter(request => request.pathname === '/auth/v1/logout');
        expect(requests).toHaveLength(1);
        expect(new URLSearchParams(requests[0].search).get('scope')).toBe('local');
        await page.reload();
        await expect(page.locator('#auth-screen')).toBeVisible();
        await expect(page.locator('#app-content')).toBeHidden();
    });
}

test('local logout with failed server revocation preserves pending financial edits across reload', async ({ context, page }) => {
    const backend = createMockSupabaseBackend({ initialCloudState: createStandardState() });
    await backend.install(context);
    await loginViaUI(page, AUTH_EMAIL, AUTH_PASSWORD);
    backend.offline = true;
    await openTransactionForm(page, 'expense');
    await page.selectOption('#tx-wallet', 'Cash');
    await page.fill('#tx-amount', '500');
    await page.fill('#tx-note', 'Pending through logout');
    await page.click('#tx-submit-btn');
    await expect(page.locator('#recent-transactions-list')).toContainText('Pending through logout');
    await signOutFromSettings(page);
    await expect(page.locator('#auth-screen')).toBeVisible();
    await expect(page.locator('#auth-error')).toContainText('server could not confirm session revocation');
    expect(await page.evaluate(async () => (await window.supabaseClient.client.auth.getSession()).data.session)).toBeNull();
    await page.reload();
    await expect(page.locator('#auth-screen')).toBeVisible();
    backend.offline = false;
    await loginViaUI(page, AUTH_EMAIL, AUTH_PASSWORD);
    await expect(page.locator('#recent-transactions-list')).toContainText('Pending through logout');
    await expect.poll(() => backend.getCloudState().transactions.map(tx => tx.note)).toContain('Pending through logout');
});

test('recovery exceptions restore controls and a completed reset can sign in with the updated password', async ({ context, page }) => {
    const backend = createMockSupabaseBackend({ initialCloudState: createStandardState() });
    await backend.install(context);
    await page.goto('/');
    await page.fill('#auth-email', AUTH_EMAIL);
    await page.evaluate(() => {
        const auth = window.supabaseClient.client.auth;
        const recover = auth.resetPasswordForEmail.bind(auth);
        auth.resetPasswordForEmail = async () => {
            auth.resetPasswordForEmail = recover;
            throw new Error('injected recovery network exception');
        };
    });
    await page.click('#auth-forgot-link');
    await expect(page.locator('#auth-error')).toContainText('Could not request a recovery link');
    await expect(page.locator('#auth-btn')).toBeEnabled();
    await expect(page.locator('#auth-btn-label')).toHaveText('Sign In');
    await page.click('#auth-forgot-link');
    await expect(page.locator('#auth-error')).toContainText('If an account exists');

    const token = createMockJwt({ email: AUTH_EMAIL });
    await page.goto('about:blank');
    await page.goto(`/#access_token=${token}&expires_in=3600&refresh_token=r&token_type=bearer&type=recovery`);
    await expect(page.locator('#reset-password-screen')).toBeVisible();
    await page.fill('#reset-new-password', 'Replacement123!');
    await page.fill('#reset-confirm-password', 'Different123!');
    await page.locator('#reset-btn').click();
    await expect(page.locator('#reset-error-msg')).toContainText('Passwords do not match');
    await page.fill('#reset-confirm-password', 'Replacement123!');
    await page.evaluate(() => {
        const auth = window.supabaseClient.client.auth;
        const update = auth.updateUser.bind(auth);
        auth.updateUser = async () => {
            auth.updateUser = update;
            throw new Error('injected password update failure');
        };
    });
    await page.locator('#reset-btn').click();
    await expect(page.locator('#reset-error-msg')).toContainText('Please try again');
    await expect(page.locator('#reset-btn')).toBeEnabled();
    await page.locator('#reset-btn').click();
    await expect(page.locator('#reset-success-msg')).toBeVisible();
    await expect(page.locator('#app-content')).toBeVisible();
    await signOutFromSettings(page);
    await expect(page.locator('#auth-screen')).toBeVisible();
    await loginViaUI(page, AUTH_EMAIL, 'Replacement123!');
});
