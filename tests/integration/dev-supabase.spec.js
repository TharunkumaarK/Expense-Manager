import { test, expect } from '@playwright/test';
import { isDeepStrictEqual } from 'node:util';
import { DEV_AUTH_STORAGE_KEY, DEV_APP_STORAGE_PREFIX } from '../fixtures/env.js';
import { navigateToView, openTransactionForm } from '../fixtures/app-helpers.js';
import { LIVE_ORIGIN } from '../../scripts/live-integration-env.mjs';
import { liveScenarios } from './scenarios.mjs';
import {
    createLiveClient, discardAs, discardRequest, insertOwn, insertRequest, liveBrowserContext, loginBrowser,
    loginClient, makeCompleted, makeDraft, observe, ownerRow, readRequest, requireSafe, updateRequest, withDisposableAccounts
} from './live-fixtures.mjs';

function denied(result, info, operation) {
    const filtered = !result.error && (result.data === null || result.data?.length === 0);
    // Transport and schema errors do not prove an authorization decision.
    const explicitlyDenied = ['42501', 'PGRST301', 'PGRST302'].includes(result.error?.code);
    requireSafe(filtered || explicitlyDenied, 'A protected operation did not return an authorization outcome');
    observe(info, `${operation}-${filtered ? 'filtered' : 'denied'}`);
}

async function unchanged(account, original) {
    requireSafe(isDeepStrictEqual(await ownerRow(account), original), 'Protected data changed');
}

test(liveScenarios.rls, async ({}, info) => withDisposableAccounts(info, async ({ a, b, marker, remember }) => {
    const state = remember(makeCompleted(marker));
    const anon = createLiveClient();
    denied(await insertRequest(anon, a.id, state), info, 'anonymous-write');
    await unchanged(a, null);
    const originalA = await insertOwn(a, state);
    // Check insertion while B has no row so unique constraints cannot masquerade as RLS.
    denied(await insertRequest(a.client, b.id, state), info, 'cross-insert');
    await unchanged(b, null);
    const originalB = await insertOwn(b, state);

    await unchanged(a, originalA);
    await unchanged(b, originalB);
    observe(info, 'authenticated-reads-confirmed');
    for (const [reader, owner, original] of [[a, b, originalB], [b, a, originalA]]) {
        const changed = remember({ ...state, revision: state.revision + 1 });
        denied(await readRequest(reader.client, owner.id), info, 'cross-read');
        denied(await reader.client.from('app_state').update({ state: changed })
            .eq('user_id', owner.id).select('user_id'), info, 'cross-update');
        denied(await readRequest(anon, owner.id), info, 'anonymous-read');
        denied(await anon.from('app_state').update({ state: changed })
            .eq('user_id', owner.id).select('user_id'), info, 'anonymous-write');
        denied(await anon.from('app_state').delete().eq('user_id', owner.id)
            .select('user_id'), info, 'anonymous-write');
        denied(await reader.client.from('app_state').delete().eq('user_id', owner.id)
            .select('user_id'), info, 'direct-delete');
        denied(await owner.client.from('app_state').delete().eq('user_id', owner.id)
            .select('user_id'), info, 'direct-delete');
        await unchanged(owner, original);
    }
}));

test(liveScenarios.discard, async ({ browser }, info) => withDisposableAccounts(info, async ({ a, b, marker, remember }) => {
    await discardAs(a, 'absent', info);
    const eligible = remember(makeDraft(marker));
    const originalA = await insertOwn(a, eligible);
    let current = await insertOwn(b, eligible);
    const wrongOwner = await discardRequest(a.client, b.id);
    requireSafe(wrongOwner.error?.code === '42501', 'Mismatched RPC owner was not rejected');
    const anonymous = await discardRequest(createLiveClient(), b.id);
    requireSafe(['42501', 'PGRST202'].includes(anonymous.error?.code), 'Anonymous RPC caller was not denied');
    await unchanged(a, originalA);
    await unchanged(b, current);

    const history = { id: 'synthetic-tx', type: 'expense', walletId: 'Cash', amount: 1 };
    const protectedVariants = [
        { preferences: { ...eligible.preferences, onboardingCompleted: true } },
        { transactions: [history] },
        { closedMonths: { '2026-01': { monthKey: '2026-01' } } },
        { transactions: [{ ...history, isLoanPayment: true, subType: 'loan_emi', principalReduction: 1 }] },
        { loanConfig: { duesPaid: 1 } },
        { unknownHistory: [] },
        { transactions: null },
        { wallets: { Cash: 'malformed wallet' } }
    ];
    for (const variant of protectedVariants) {
        const state = remember({ ...eligible, ...variant, revision: current.state.revision + 1 });
        const result = await updateRequest(b, current, state);
        requireSafe(!result.error && result.data?.length === 1, 'Synthetic variant setup failed');
        current = result.data[0];
        await discardAs(b, 'protected', info);
        await unchanged(b, current);
    }

    await discardAs(a, 'deleted', info);
    await discardAs(a, 'absent', info);
    await unchanged(a, null);
    const context = await liveBrowserContext(browser);
    try {
        const page = await context.newPage();
        await loginBrowser(page, a);
        await expect(page.locator('#onboarding-step-title')).toHaveText('Select Countries');
    } finally {
        await context.close();
    }
}));

test(liveScenarios.existingRace, async ({}, info) => withDisposableAccounts(info, async ({ a, marker, remember }) => {
    const draft = remember(makeDraft(marker));
    const row = await insertOwn(a, draft);
    const completed = remember({ ...makeCompleted(marker), revision: draft.revision + 1 });
    const [launch, discard] = await Promise.all([updateRequest(a, row, completed), discardRequest(a.client, a.id)]);
    if (discard.error?.code === 'PGRST202') observe(info, 'rpc-unavailable');
    requireSafe(!launch.error && !discard.error, 'Race could not be measured');
    const after = await ownerRow(a);
    requireSafe((discard.data === 'protected' && launch.data?.length === 1 && isDeepStrictEqual(after?.state, completed)) ||
        (discard.data === 'deleted' && launch.data?.length === 0 && after === null), 'Discard and completion were not serialized');

    // Use a second blank account fixture for the lost response test if completion won.
    const target = after ? await loginClient({
        email: process.env.EM_DEV_TEST_EMAIL_SECONDARY.trim(), password: process.env.EM_DEV_TEST_PASSWORD_SECONDARY
    }) : a;
    await insertOwn(target, draft);
    const lossyClient = await loginClient(target.credentials, async (input, options) => {
        const response = await fetch(input, options);
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.pathname === '/rest/v1/rpc/discard_onboarding_draft' && response.ok) {
            requireSafe(await response.json() === 'deleted', 'Discard write was not acknowledged upstream');
            throw new TypeError('Injected loss of the discard response');
        }
        return response;
    });
    const lost = await discardRequest(lossyClient.client, target.id);
    requireSafe(Boolean(lost.error), 'The first discard acknowledgment was not lost');
    await discardAs(target, 'absent', info);
    await unchanged(target, null);
}));

function noteSet(row, notes) {
    if (!row) return false;
    const transactions = row.state.transactions;
    return notes.every(([note, amount]) => transactions.filter(tx =>
        tx.note === note && tx.amount === amount && tx.walletId === 'Cash' && typeof tx.id === 'string'
    ).length === 1) && new Set(transactions.map(tx => tx.id)).size === transactions.length &&
        row.state.wallets.Cash.balance === 100000 - notes.reduce((total, [, amount]) => total + amount, 0);
}

async function recordExpense(page, note, amount) {
    await openTransactionForm(page, 'expense');
    await page.locator('#tx-wallet').selectOption('Cash');
    await page.locator('#tx-amount').fill(String(amount));
    await page.locator('#tx-note').fill(note);
    await page.locator('#tx-submit-btn').click();
    await expect(page.locator('#recent-transactions-list')).toContainText(note);
}

async function readConfirmed(page, account, note, amount, balance) {
    await expect(page.locator('#recent-transactions-list')).toContainText(note);
    const stored = await page.evaluate(key => {
        const state = JSON.parse(localStorage.getItem(key));
        return { balance: state.wallets.Cash.balance, transactions: state.transactions };
    }, `${DEV_APP_STORAGE_PREFIX}_${account.id}`);
    const cloud = await ownerRow(account);
    const local = stored.transactions.find(tx => tx.note === note);
    const remote = cloud.state.transactions.find(tx => tx.note === note);
    requireSafe(local?.id === remote?.id && local?.amount === amount && stored.balance === balance,
        'Rendered snapshot did not match the confirmed transaction or balance');
}

test(liveScenarios.sync, async ({ browser }, info) => withDisposableAccounts(info, async ({ a, marker, remember, syntheticNotes }) => {
    await insertOwn(a, remember(makeCompleted(marker)));
    const contexts = [];
    async function device(options) {
        const context = await liveBrowserContext(browser, options);
        contexts.push(context);
        return { context, page: await context.newPage() };
    }
    const add = async (page, suffix, amount) => {
        const note = `${marker}-${suffix}`;
        syntheticNotes.set(note, amount);
        await recordExpense(page, note, amount);
        return [note, amount];
    };
    const confirmed = [];
    const waitForCloud = () => expect.poll(async () => noteSet(await ownerRow(a), confirmed)).toBe(true);
    try {
        const { page: first } = await device();
        await loginBrowser(first, a);
        await expect(first.locator('#app-content')).toBeVisible();
        confirmed.push(await add(first, 'one', 101));
        await waitForCloud();

        let realtimeJoins = 0;
        let rowNotifications = 0;
        const { page: second } = await device({
            noPoll: true,
            onRealtimeFrame(message) {
                if (typeof message !== 'string') return;
                let frame;
                try { frame = JSON.parse(message); } catch { return; }
                const event = Array.isArray(frame) ? frame[3] : frame.event;
                const body = Array.isArray(frame) ? frame[4] : frame.payload;
                if (event === 'phx_reply' && body?.status === 'ok' && body.response?.postgres_changes?.length) realtimeJoins++;
                if (event === 'postgres_changes' && message.includes(`${marker}-realtime`)) rowNotifications++;
            }
        });
        await loginBrowser(second, a);
        await readConfirmed(second, a, ...confirmed[0], 99899);
        await expect.poll(() => realtimeJoins).toBeGreaterThan(0);
        const before = rowNotifications;
        confirmed.push(await add(first, 'realtime', 102));
        await waitForCloud();
        await expect.poll(() => rowNotifications).toBeGreaterThan(before);
        await readConfirmed(second, a, ...confirmed[1], 99797);
        observe(info, 'realtime-confirmed');

        const polling = await device({ noRealtime: true, noFocusRefresh: true });
        await loginBrowser(polling.page, a);
        await readConfirmed(polling.page, a, ...confirmed[1], 99797);
        const pollingNote = await add(first, 'polling', 107);
        confirmed.push(pollingNote);
        await waitForCloud();
        await expect(polling.page.locator('#recent-transactions-list')).toContainText(pollingNote[0], { timeout: 22000 });
        await readConfirmed(polling.page, a, ...pollingNote, 99690);
        observe(info, 'polling-confirmed');

        const foreground = await device({ noRealtime: true, noPoll: true, simulatedConnectivity: true });
        let offline = false;
        await foreground.context.route(url => url.origin === LIVE_ORIGIN, route =>
            offline ? route.abort('internetdisconnected') : route.fallback());
        async function setOffline(value) {
            offline = value;
            await foreground.page.evaluate(isOffline => {
                sessionStorage.setItem('em-live-offline', isOffline ? '1' : '0');
                window.dispatchEvent(new Event(isOffline ? 'offline' : 'online'));
            }, value);
        }
        await loginBrowser(foreground.page, a);
        await readConfirmed(foreground.page, a, ...pollingNote, 99690);
        const foregroundNote = await add(first, 'foreground', 103);
        confirmed.push(foregroundNote);
        await waitForCloud();
        await expect(foreground.page.locator('#recent-transactions-list')).not.toContainText(foregroundNote[0]);
        await foreground.page.bringToFront();
        await foreground.page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await readConfirmed(foreground.page, a, ...foregroundNote, 99587);
        observe(info, 'foreground-confirmed');

        await setOffline(true);
        const offlineNote = await add(foreground.page, 'offline', 104);
        confirmed.push(offlineNote);
        const key = `${DEV_APP_STORAGE_PREFIX}_${a.id}`;
        const readPendingId = () => foreground.page.evaluate(({ key, note }) =>
            JSON.parse(localStorage.getItem(key))?.transactions.find(tx => tx.note === note)?.id,
        { key, note: offlineNote[0] });
        const pendingBeforeReload = await readPendingId();
        await foreground.page.reload();
        await expect(foreground.page.locator('#recent-transactions-list')).toContainText(offlineNote[0]);
        requireSafe(typeof pendingBeforeReload === 'string' && await readPendingId() === pendingBeforeReload,
            'Pending transaction identity changed across reload');
        await setOffline(false);
        await waitForCloud();
        await readConfirmed(foreground.page, a, ...offlineNote, 99483);

        await setOffline(true);
        const localOnly = await add(foreground.page, 'local-divergence', 105);
        await first.bringToFront();
        await first.evaluate(() => window.dispatchEvent(new Event('focus')));
        await readConfirmed(first, a, ...offlineNote, 99483);
        confirmed.push(await add(first, 'remote-divergence', 106));
        await waitForCloud();
        const cloudBeforeConflict = await ownerRow(a);
        await setOffline(false);
        await expect(foreground.page.locator('#conflict-resolution-modal')).toBeVisible();
        await unchanged(a, cloudBeforeConflict);
        requireSafe(await foreground.page.evaluate(({ key, localOnly: [note, amount] }) =>
            JSON.parse(localStorage.getItem(key))?.transactions.some(tx =>
                tx.note === note && tx.amount === amount && tx.walletId === 'Cash'
            ), { key, localOnly }), 'The divergent local expense was not retained');
    } finally {
        await Promise.all(contexts.map(context => context.close()));
    }
}));

test(liveScenarios.auth, async ({ browser }, info) => withDisposableAccounts(info, async ({ a, marker, remember }) => {
    await insertOwn(a, remember(makeCompleted(marker)));
    const context = await liveBrowserContext(browser);
    const independent = await liveBrowserContext(browser);
    try {
        const page = await context.newPage();
        const otherDevice = await independent.newPage();
        await loginBrowser(page, a);
        await loginBrowser(otherDevice, a);
        await expect(otherDevice.locator('#app-content')).toBeVisible();
        await expect(page.locator('#app-content')).toBeVisible();
        await page.reload();
        await expect(page.locator('#app-content')).toBeVisible();
        const tab = await context.newPage();
        await tab.goto(page.url());
        await expect(tab.locator('#app-content')).toBeVisible();
        await navigateToView(page, 'settings-view');
        const logoutRoute = url => url.origin === LIVE_ORIGIN && url.pathname === '/auth/v1/logout';
        const interruptLogout = route => route.abort('internetdisconnected');
        await context.route(logoutRoute, interruptLogout);
        await page.locator('#settings-view button:has-text("Sign Out")').first().click();
        await expect(page.locator('#auth-error')).toContainText('server could not confirm session revocation');
        await expect(tab.locator('#auth-screen')).toBeVisible();
        requireSafe(await page.evaluate(key => localStorage.getItem(key) === null, DEV_AUTH_STORAGE_KEY),
            'SDK persisted session remained after local logout');
        await expect.poll(() => page.evaluate(() =>
            window.supabaseClient._syncWatchTimer === null && window.supabaseClient.client.getChannels().length === 0
        )).toBe(true);
        await page.reload();
        await expect(page.locator('#auth-screen')).toBeVisible();
        await otherDevice.reload();
        await expect(otherDevice.locator('#app-content')).toBeVisible();
        await context.unroute(logoutRoute, interruptLogout);
        await loginBrowser(page, a);
        await expect(page.locator('#app-content')).toBeVisible();
        await expect(tab.locator('#app-content')).toBeVisible();
        await navigateToView(page, 'settings-view');
        await page.locator('#settings-view button:has-text("Sign Out")').first().click();
        await expect(page.locator('#auth-screen')).toBeVisible();
        await expect(page.locator('#auth-error')).toBeHidden();
        await expect(tab.locator('#auth-screen')).toBeVisible();

        await otherDevice.evaluate(key => {
            const session = JSON.parse(localStorage.getItem(key));
            session.expires_at = 1;
            localStorage.setItem(key, JSON.stringify(session));
        }, DEV_AUTH_STORAGE_KEY);
        const refreshed = otherDevice.waitForResponse(response => {
            const url = new URL(response.url());
            return url.origin === LIVE_ORIGIN && url.pathname === '/auth/v1/token' &&
                url.searchParams.get('grant_type') === 'refresh_token' && response.ok();
        });
        await otherDevice.reload();
        await refreshed;
        await expect(otherDevice.locator('#app-content')).toBeVisible();
    } finally {
        await Promise.all([context.close(), independent.close()]);
    }
}));

test(liveScenarios.missingRace, async ({}, info) => withDisposableAccounts(info, async ({ a, marker, remember }) => {
    const committed = remember(makeCompleted(marker));
    const stagedDevice = await loginClient(a.credentials);
    // This independent device has already read absence and prepared its initial insert.
    await unchanged(stagedDevice, null);
    await discardAs(a, 'absent', info);
    const late = await insertRequest(stagedDevice.client, stagedDevice.id, committed);
    const after = await ownerRow(a);
    if (after) observe(info, 'stale-initialization-accepted');
    requireSafe(after === null && (late.error?.code === '42501' || (!late.error && late.data?.length === 0)),
        'A prepared initialization must be fenced by discard even when the row was absent');
}));
