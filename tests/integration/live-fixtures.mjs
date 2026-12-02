import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { runInNewContext } from 'node:vm';
import { LIVE_ORIGIN, LIVE_PROJECT_REF, livePrerequisite } from '../../scripts/live-integration-env.mjs';
import { createStandardState } from '../fixtures/state-factories.js';

const sandbox = { window: {} };
runInNewContext(readFileSync('js/supabase-config.dev.js', 'utf8'), sandbox, { timeout: 500 });
const config = sandbox.window.SUPABASE_CONFIG;
const fields = 'user_id,state,updated_at';

export function requireSafe(condition, reason) {
    if (!condition) throw new Error(reason);
}

export function observe(info, description) {
    info.annotations.push({ type: 'live-observation', description });
}

export function createLiveClient(fetchTransform = fetch) {
    requireSafe(!livePrerequisite() && config?.url === LIVE_ORIGIN && config?.projectRef === LIVE_PROJECT_REF &&
        config?.storageKey === 'em_connected_v2_dev' && config?.environment === 'development' &&
        /^sb_publishable_[A-Za-z0-9_-]+$/.test(config?.publishableKey), 'Development configuration check failed');
    return createClient(LIVE_ORIGIN, config.publishableKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: {
            async fetch(input, options) {
                const url = new URL(input instanceof Request ? input.url : input);
                requireSafe(url.origin === LIVE_ORIGIN, 'Blocked request outside development project');
                return fetchTransform(input, { ...options, redirect: 'error' });
            }
        }
    });
}

export async function loginClient(credentials, fetchTransform) {
    const client = createLiveClient(fetchTransform);
    const result = await client.auth.signInWithPassword(credentials);
    const user = result.data?.user;
    requireSafe(!result.error && /^[a-f0-9-]{36}$/i.test(user?.id || '') &&
        user.email?.toLowerCase() === credentials.email.toLowerCase() &&
        Boolean(user.email_confirmed_at || user.confirmed_at), 'Disposable development authentication failed');
    return { client, id: user.id, credentials };
}

export const readRequest = (client, id) => client.from('app_state').select(fields).eq('user_id', id).maybeSingle();

export async function ownerRow(account) {
    const { data, error } = await readRequest(account.client, account.id);
    requireSafe(!error && (!data || data.user_id === account.id), 'Owner row could not be verified');
    return data;
}

export function insertRequest(client, id, state) {
    return client.from('app_state').insert({ user_id: id, state, updated_at: new Date().toISOString() }).select(fields);
}

export async function insertOwn(account, state) {
    const { data, error } = await insertRequest(account.client, account.id, state);
    requireSafe(!error && data?.length === 1 && data[0].user_id === account.id, 'Synthetic fixture insert was not acknowledged');
    return data[0];
}

export function updateRequest(account, row, state) {
    return account.client.from('app_state')
        .update({ state, updated_at: new Date().toISOString() })
        .eq('user_id', account.id).eq('updated_at', row.updated_at)
        .eq('state->>revision', String(row.state.revision)).select(fields);
}

export function makeDraft(marker, revision = 1) {
    return {
        schemaVersion: 3, revision, currentMonthKey: '', transactions: [], closedMonths: {},
        reportSnapshots: {}, history: [],
        wallets: { Cash: { id: 'Cash', type: 'cash', region: 'JP', balance: 100000, currency: '¥' } },
        preferences: { activeCountries: ['JP'], defaultCountry: 'JP', onboardingCompleted: false, draftSaved: true, onboardingStep: 2 },
        userProfile: { displayName: marker }
    };
}

export function makeCompleted(marker) {
    const state = createStandardState({
        wallets: makeDraft(marker).wallets,
        preferences: { activeCountries: ['JP'], defaultCountry: 'JP' },
        userProfile: { displayName: marker }
    });
    return state;
}

export const discardRequest = (client, expected_user_id) => client.rpc('discard_onboarding_draft', { expected_user_id });

export async function discardAs(account, expected, info) {
    const { data, error } = await discardRequest(account.client, account.id);
    if (error?.code === 'PGRST202') observe(info, 'rpc-unavailable');
    requireSafe(!error && data === expected, 'Discard result did not match the expected contract');
}

export async function withDisposableAccounts(info, run) {
    const a = await loginClient({ email: process.env.EM_DEV_TEST_EMAIL.trim(), password: process.env.EM_DEV_TEST_PASSWORD });
    const b = await loginClient({
        email: process.env.EM_DEV_TEST_EMAIL_SECONDARY.trim(),
        password: process.env.EM_DEV_TEST_PASSWORD_SECONDARY
    });
    requireSafe(a.id !== b.id, 'Disposable accounts resolved to the same owner');
    const accounts = [a, b];
    const initial = await Promise.all(accounts.map(ownerRow));
    if (initial.some(Boolean)) {
        observe(info, 'preflight-account-not-empty');
        throw new Error('Disposable fixtures must start with two empty account namespaces');
    }
    const rpcProbe = await discardRequest(a.client, b.id);
    if (rpcProbe.error?.code === 'PGRST202') observe(info, 'rpc-unavailable');
    requireSafe(rpcProbe.error?.code === '42501', 'Discard RPC was not available with the expected ownership guard');
    const marker = `em-live-${randomUUID()}`;
    const syntheticNotes = new Map();
    const syntheticStates = [];
    function remember(state) {
        syntheticStates.push(JSON.stringify(state));
        return state;
    }

    try {
        await run({ a, b, marker, syntheticNotes, remember });
    } finally {
        const results = await Promise.allSettled(accounts.map(async account => {
            const row = await ownerRow(account);
            if (!row) return;
            const state = row.state;
            // Marker must be from this run. Refuse cleanup if another user action added unexpected data.
            const expectedWallets = Object.keys(state.wallets || {});
            const onlyUITestData = syntheticNotes.size > 0 && expectedWallets.length === 1 &&
                expectedWallets[0] === 'Cash' && Array.isArray(state.transactions) &&
                state.transactions.every(tx => tx.type === 'expense' && tx.walletId === 'Cash' &&
                    syntheticNotes.get(tx.note) === tx.amount) &&
                new Set(state.transactions.map(tx => tx.note)).size === state.transactions.length &&
                state.wallets.Cash.balance === 100000 - state.transactions.reduce((sum, tx) => sum + tx.amount, 0) &&
                Object.keys(state.closedMonths || {}).length === 0 &&
                Object.keys(state.reportSnapshots || {}).length === 0 &&
                !state.history?.length && !state.loanConfig?.duesPaid;
            const knownFixture = syntheticStates.some(item => isDeepStrictEqual(state, JSON.parse(item)));
            requireSafe(state?.userProfile?.displayName === marker && (knownFixture || onlyUITestData),
                'Fixture cleanup refused to touch unrecognized records');
            const draft = makeDraft(marker, Number(state.revision) + 1);
            const updated = await updateRequest(account, row, draft);
            requireSafe(!updated.error && updated.data?.length === 1 && updated.data[0].user_id === account.id,
                'Fixture cleanup found a concurrent change');
            await discardAs(account, 'deleted', info);
            requireSafe(!await ownerRow(account), 'Fixture cleanup was not confirmed');
        }));
        if (results.some(result => result.status === 'rejected')) {
            observe(info, 'fixture-cleanup-refused');
            throw new Error('An isolated development fixture requires owner cleanup');
        }
    }
}

export async function liveBrowserContext(browser, options = {}) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const app = new URL('http://127.0.0.1:4174');
    await context.route('**/*', route => {
        const url = new URL(route.request().url());
        return url.origin === app.origin || url.origin === LIVE_ORIGIN ? route.continue() : route.abort('blockedbyclient');
    });
    if (options.noRealtime) {
        await context.routeWebSocket('**/*', ws => ws.close());
    } else {
        await context.routeWebSocket('**/*', ws => {
            const url = new URL(ws.url());
            if (url.protocol !== 'wss:' || url.host !== new URL(LIVE_ORIGIN).host) {
                ws.close();
                return;
            }
            const server = ws.connectToServer();
            if (options.onRealtimeFrame) {
                server.onMessage(message => {
                    options.onRealtimeFrame(message);
                    ws.send(message);
                });
            }
        });
    }
    if (options.simulatedConnectivity) {
        await context.addInitScript(() => {
            Object.defineProperty(navigator, 'onLine', {
                get: () => sessionStorage.getItem('em-live-offline') !== '1'
            });
        });
    }
    if (options.noFocusRefresh) {
        await context.addInitScript(() => {
            const windowAdd = window.addEventListener.bind(window);
            const documentAdd = document.addEventListener.bind(document);
            window.addEventListener = (type, ...args) => {
                if (type !== 'focus') windowAdd(type, ...args);
            };
            document.addEventListener = (type, ...args) => {
                if (type !== 'visibilitychange') documentAdd(type, ...args);
            };
        });
    }
    if (options.noPoll) {
        await context.addInitScript(() => {
            const set = window.setInterval;
            window.setInterval = (callback, delay, ...args) => delay === 15000 ? 0 : set(callback, delay, ...args);
        });
    }
    return context;
}

export async function openDevApp(page) {
    await page.goto('http://127.0.0.1:4174/');
    const valid = await page.evaluate(expected => {
        const runtime = window.SUPABASE_CONFIG;
        return runtime?.environment === 'development' && runtime.projectRef === expected.ref &&
            runtime.url === expected.origin && runtime.storageKey === 'em_connected_v2_dev' &&
            /^[0-9a-f]{20}$/.test(document.querySelector('meta[name="expense-build-id"]')?.content || '');
    }, { ref: LIVE_PROJECT_REF, origin: LIVE_ORIGIN });
    requireSafe(valid, 'Browser development project could not be verified');
}

export async function loginBrowser(page, account) {
    await openDevApp(page);
    await page.locator('#auth-email').fill(account.credentials.email);
    await page.locator('#auth-password').fill(account.credentials.password);
    await page.locator('#auth-btn').click();
}
