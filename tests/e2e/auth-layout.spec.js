import { expect, test } from '@playwright/test';
import { createMockJwt, createMockSupabaseBackend } from '../fixtures/supabase-mock.js';

const email = 'qa-user@example.test';
const password = 'Synthetic123!';
const widths = [320, 360, 390, 399, 400, 401, 430, 766, 767, 768, 769, 1023, 1024, 1025, 1280, 1440];

async function expectFormLayout(form, message) {
    await form.locator('..').scrollIntoViewIfNeeded();
    const layout = await form.evaluate((element, errorId) => {
        const rect = node => {
            const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
            return { left, right, top, bottom, width, height };
        };
        const card = element.closest('.auth-form-card');
        const screen = card.closest('.auth-viewport');
        const message = errorId ? document.getElementById(errorId) : null;
        const measure = document.createElement('canvas').getContext('2d');
        const fields = [...element.querySelectorAll('.auth-field-group')].map(group => {
            const wrapper = group.querySelector('.auth-input-wrapper');
            const input = wrapper.querySelector('input');
            const toggle = wrapper.querySelector('.auth-pwd-toggle');
            const style = getComputedStyle(input);
            measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const sampleWidth = measure.measureText(input.type === 'email' && input.value ? input.value : input.placeholder).width;
            const { width, right } = input.getBoundingClientRect();
            const textWidth = width - [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth]
                .reduce((total, pixels) => total + parseFloat(pixels), 0);
            return {
                group: rect(group), label: rect(group.querySelector('label')), wrapper: rect(wrapper),
                input: rect(input), toggle: toggle ? rect(toggle) : null,
                textRight: right - parseFloat(style.paddingRight), sampleWidth, textWidth
            };
        });
        return {
            form: rect(element), card: rect(card), fields,
            submit: rect(element.querySelector('button[type="submit"]')),
            message: message ? rect(message) : null,
            viewportWidth: document.documentElement.clientWidth,
            viewportHeight: window.innerHeight,
            screenWidth: screen.clientWidth, scrollWidth: screen.scrollWidth
        };
    }, message ?? null);

    const { card, fields, submit } = layout;
    const tolerance = 1;
    expect(card.left).toBeGreaterThanOrEqual(0);
    expect(card.right).toBeLessThanOrEqual(layout.viewportWidth + tolerance);
    expect(card.top).toBeGreaterThanOrEqual(-tolerance);
    expect(card.bottom).toBeLessThanOrEqual(layout.viewportHeight + tolerance);
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.screenWidth + tolerance);

    const sameHorizontalBounds = (control, container) => {
        expect(Math.abs(control.left - container.left)).toBeLessThanOrEqual(tolerance);
        expect(Math.abs(control.right - container.right)).toBeLessThanOrEqual(tolerance);
    };
    expect(fields).toHaveLength(2);
    for (const field of fields) {
        sameHorizontalBounds(field.group, layout.form);
        sameHorizontalBounds(field.wrapper, layout.form);
        sameHorizontalBounds(field.input, field.wrapper);
        expect(field.input.height).toBeGreaterThanOrEqual(44);
        expect(field.sampleWidth).toBeLessThanOrEqual(field.textWidth + tolerance);
        expect(field.wrapper.top).toBeGreaterThan(field.label.bottom);
        if (field.toggle) {
            expect(field.toggle.left + tolerance).toBeGreaterThanOrEqual(field.textRight);
            expect(field.toggle.right).toBeLessThanOrEqual(field.input.right);
            expect(field.toggle.top).toBeGreaterThanOrEqual(field.input.top);
            expect(field.toggle.bottom).toBeLessThanOrEqual(field.input.bottom);
        }
    }
    sameHorizontalBounds(submit, layout.form);
    expect(fields[1].group.top).toBeGreaterThan(fields[0].group.bottom);
    expect(submit.top).toBeGreaterThan(fields[1].group.bottom);
    if (layout.message) {
        expect(layout.message.height).toBeGreaterThan(0);
        expect(layout.message.left).toBeGreaterThanOrEqual(card.left);
        expect(layout.message.right).toBeLessThanOrEqual(card.right);
        expect(layout.message.bottom).toBeLessThan(layout.form.top);
    }
    await expect(form.locator('button[type="submit"]')).toBeVisible();
}

async function expectPasswordToggle(input) {
    const toggle = input.locator('..').getByRole('button', { name: /toggle .*password visibility/i });
    await input.focus();
    await input.press('Tab');
    await expect(toggle).toBeFocused();
    await toggle.press('Enter');
    await expect(input).toHaveAttribute('type', 'text');
    await toggle.press('Enter');
    await expect(input).toHaveAttribute('type', 'password');
}

for (const width of widths) {
    const tags = width === 390 ? ['@mobile'] : width === 1280 ? ['@cross-browser'] : [];

    test(`authentication forms stack and fit at ${width}px`, { tag: tags }, async ({ context, page }) => {
        await page.setViewportSize({ width, height: width === 320 ? 667 : width < 768 ? 740 : 1024 });
        const backend = createMockSupabaseBackend({ email, password });
        await backend.install(context);
        await page.goto('/');
        const auth = page.locator('#auth-screen');
        const form = auth.locator('#auth-form');
        await expect(form).toBeVisible();
        await page.evaluate(() => document.fonts.ready);

        await test.step('Sign In and native validation', async () => {
            await expectFormLayout(form);
            await form.getByRole('button', { name: 'Sign In', exact: true }).click();
            expect(await form.locator('#auth-email').evaluate(input => input.validity.valueMissing)).toBe(true);
            await expectFormLayout(form);
        });

        await test.step('Create Account and registration error', async () => {
            await auth.getByRole('tab', { name: 'Create Account' }).click();
            await expect(form.getByRole('button', { name: 'Create Account' })).toBeVisible();
            await expectFormLayout(form);
            await form.getByLabel('Email', { exact: true }).fill(email);
            const passwordInput = form.getByLabel('Password', { exact: true });
            await passwordInput.fill(password);
            await expectPasswordToggle(passwordInput);
            await form.getByRole('button', { name: 'Create Account' }).click();
            await expect(auth.locator('#auth-error')).toContainText('Unable to complete registration');
            await expectFormLayout(form, 'auth-error');
        });

        await test.step('Return to Sign In and request a password reset', async () => {
            await auth.getByRole('tab', { name: 'Sign In' }).click();
            await expect(form.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible();
            await expectFormLayout(form);
            await form.getByRole('button', { name: 'Forgot password?' }).click();
            await expect(auth.locator('#auth-error')).toContainText('a password reset link will be sent');
            await expectFormLayout(form, 'auth-error');
        });

        await test.step('Reset Password and mismatched-password error', async () => {
            const token = createMockJwt({ email });
            await page.goto('about:blank');
            await page.goto(`/#access_token=${token}&expires_in=3600&refresh_token=r&token_type=bearer&type=recovery`);
            const reset = page.locator('#reset-password-form');
            await expect(reset).toBeVisible();
            await expectFormLayout(reset);
            const newPassword = reset.getByLabel('New password', { exact: true });
            const confirmPassword = reset.getByLabel('Confirm new password', { exact: true });
            await newPassword.fill(password);
            await confirmPassword.fill('Different123!');
            await expectPasswordToggle(newPassword);
            await expectPasswordToggle(confirmPassword);
            await reset.getByRole('button', { name: 'Update Password' }).click();
            await expect(page.locator('#reset-error-msg')).toContainText('Passwords do not match');
            await expectFormLayout(reset, 'reset-error-msg');
        });
    });
}
