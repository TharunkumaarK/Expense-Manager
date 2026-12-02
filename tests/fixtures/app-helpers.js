import { expect } from '@playwright/test';

export function attachConsoleGuard(page, { allowNetworkErrors = false, allowStatusCodes = [] } = {}) {
    const pageErrors = [];
    const consoleErrors = [];

    page.on('pageerror', (err) => {
        pageErrors.push(err.message || String(err));
    });

    page.on('console', (msg) => {
        if (msg.type() === 'error') {
            const text = msg.text();
            if (allowNetworkErrors && /Failed to fetch|ERR_INTERNET_DISCONNECTED|status of 406|status of 503|net::/i.test(text)) {
                return;
            }
            if (allowStatusCodes.some(code => text.includes(String(code)))) {
                return;
            }
            consoleErrors.push(text);
        }
    });

    return { pageErrors, consoleErrors };
}

export async function loginViaUI(page, email, password, { expectDestination = 'app' } = {}) {
    await page.goto('/');
    await expect(page.locator('#auth-screen')).toBeVisible();
    await page.fill('#auth-email', email);
    await page.fill('#auth-password', password);
    await page.click('#auth-btn');

    if (expectDestination === 'app') {
        await expect(page.locator('#app-content')).toBeVisible({ timeout: 10000 });
    } else if (expectDestination === 'onboarding') {
        await expect(page.locator('#onboarding-screen')).toBeVisible({ timeout: 10000 });
    } else if (expectDestination === 'sync-error') {
        await expect(page.locator('#sync-error-screen')).toBeVisible({ timeout: 10000 });
    }
}

export async function revealPrivacyValues(page) {
    const revealBtn = page.locator('.global-privacy-btn:visible').first();
    await expect(revealBtn).toBeVisible();
    const isRevealed = await revealBtn.evaluate(el => el.classList.contains('revealed'));
    if (!isRevealed) {
        await revealBtn.click();
        await expect(revealBtn).toHaveClass(/revealed/);
    }
}

export async function navigateToView(page, viewId) {
    const isDesktop = await page.evaluate(() => window.innerWidth >= 1024);
    const desktopNavBtn = page.locator(`#desktop-sidebar .desktop-nav-item[data-target="${viewId}"]`);
    const mobileNavBtn = page.locator(`#bottom-nav .nav-item[data-target="${viewId}"]`);
    const toggle = page.locator('.mobile-menu-toggle');

    if (isDesktop && await desktopNavBtn.isVisible()) {
        // Click within the visible 64px collapsed icon rail so negative-margin overlap never intercepts
        await desktopNavBtn.click({ position: { x: 24, y: 18 } });
        // Move pointer off the hover-expanded sidebar rail so it collapses cleanly
        await page.mouse.move(700, 300);
    } else if (await mobileNavBtn.isVisible()) {
        await mobileNavBtn.click();
    } else if (await toggle.isVisible()) {
        await toggle.click();
        await expect(page.locator('#desktop-sidebar')).toHaveClass(/mobile-open/);
        await desktopNavBtn.click();
    } else {
        throw new Error(`No visible navigation control found for view "${viewId}".`);
    }

    await expect(page.locator(`#${viewId}`)).toHaveClass(/active/);
}

export async function openTransactionForm(page, type) {
    const headerBtn = page.locator('#header-add-transaction');
    const fab = page.locator('#main-fab');

    if (await headerBtn.isVisible()) {
        await headerBtn.click();
        await expect(page.locator('#tx-action-selector-modal')).toHaveClass(/active/);
        const cardMap = {
            expense: '#btn-select-tx-expense',
            income: '#btn-select-tx-income',
            transfer: '#btn-select-tx-transfer',
            remittance: '#btn-select-tx-remittance'
        };
        await page.locator(cardMap[type]).click();
        await expect(page.locator('#transaction-modal')).toHaveClass(/active/);
        return;
    }

    await fab.click();
    await expect(page.locator('#fab-menu')).toHaveClass(/active/);
    const fabActionMap = {
        expense: '.fab-action[data-action-accent="expense"]',
        income: '.fab-action[data-action-accent="income"]',
        transfer: '.fab-action:has-text("Transfer"):not(#fab-action-remittance)',
        remittance: '#fab-action-remittance'
    };
    await page.locator(fabActionMap[type]).click();
    await expect(page.locator('#transaction-modal')).toHaveClass(/active/);
}

export async function measureLayoutGeometry(page, { containerSelector = null } = {}) {
    return page.evaluate((sel) => {
        const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
        let containerReport = null;
        if (sel) {
            const el = document.querySelector(sel);
            if (el) {
                const rect = el.getBoundingClientRect();
                const style = getComputedStyle(el);
                containerReport = {
                    width: rect.width,
                    height: rect.height,
                    scrollWidth: el.scrollWidth,
                    clientWidth: el.clientWidth,
                    scrollHeight: el.scrollHeight,
                    clientHeight: el.clientHeight,
                    overflowX: el.scrollWidth - el.clientWidth,
                    overflowY: el.scrollHeight - el.clientHeight,
                    visibility: style.visibility,
                    display: style.display,
                    opacity: style.opacity,
                    clippedRight: rect.right > window.innerWidth + 1,
                    clippedLeft: rect.left < -1,
                    clippedBottom: rect.bottom > window.innerHeight + 1
                };
            }
        }
        return {
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            docScrollWidth: document.documentElement.scrollWidth,
            docOverflow,
            containerReport
        };
    }, containerSelector);
}
