import { test as assertTest } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { createMockJwt, createMockSupabaseBackend } from '../fixtures/supabase-mock.js';
import { DEV_SUPABASE_URL } from '../fixtures/env.js';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '33333333-3333-4333-8333-333333333333';

function makeAuthedClient(backend, { userId, email }) {
    const jwt = createMockJwt({ userId, email });
    return createClient(DEV_SUPABASE_URL, 'sb_publishable_mock_key', {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: {
            fetch: backend.createFetch(),
            headers: { Authorization: `Bearer ${jwt}` }
        }
    });
}

assertTest('Supabase mock contract: existing remote row, missing row, optional-single vs strict single', async () => {
    const backend = createMockSupabaseBackend({
        userId: USER_A,
        email: 'usera@example.test',
        password: 'Password123!',
        initialCloudState: { revision: 3, wallets: {}, transactions: [] }
    });
    backend.addUser({ id: USER_B, email: 'userb@example.test', password: 'Password123!', cloudState: null });

    const clientA = makeAuthedClient(backend, { userId: USER_A, email: 'usera@example.test' });
    const clientB = makeAuthedClient(backend, { userId: USER_B, email: 'userb@example.test' });

    // 1. Existing remote row (.maybeSingle & .single)
    const existingOpt = await clientA.from('app_state').select('state, updated_at').eq('user_id', USER_A).maybeSingle();
    assert.equal(existingOpt.error, null);
    assert.equal(existingOpt.data?.state?.revision, 3);

    const existingSingle = await clientA.from('app_state').select('state, updated_at').eq('user_id', USER_A).single();
    assert.equal(existingSingle.error, null);
    assert.equal(existingSingle.data?.state?.revision, 3);

    // 2. Missing remote row: maybeSingle returns { data: null, error: null } with HTTP 200; single returns PGRST116 (406)
    const missingOpt = await clientB.from('app_state').select('state, updated_at').eq('user_id', USER_B).maybeSingle();
    assert.equal(missingOpt.error, null);
    assert.equal(missingOpt.data, null);
    assert.equal(missingOpt.status, 200);

    const missingSingle = await clientB.from('app_state').select('state, updated_at').eq('user_id', USER_B).single();
    assert.equal(missingSingle.data, null);
    assert.equal(missingSingle.status, 406);
    assert.equal(missingSingle.error?.code, 'PGRST116');
});

assertTest('Supabase mock contract: conditional PATCH success, 0-row array response, and missing revision fidelity', async () => {
    const backend = createMockSupabaseBackend({
        userId: USER_A,
        email: 'usera@example.test',
        password: 'Password123!',
        // Legacy row WITHOUT revision metadata
        initialCloudState: { wallets: { Cash: { balance: 100 } }, transactions: [] }
    });
    const clientA = makeAuthedClient(backend, { userId: USER_A, email: 'usera@example.test' });

    // 3. Missing revision MUST NOT match revision=eq.1; PATCH + .select() returns HTTP 200 with []
    const zeroRowsMissingRev = await clientA
        .from('app_state')
        .update({ state: { revision: 2, wallets: {}, transactions: [] } })
        .eq('user_id', USER_A)
        .eq('state->>revision', '1')
        .select('user_id, state, updated_at');
    assert.equal(zeroRowsMissingRev.error, null);
    assert.equal(zeroRowsMissingRev.status, 200);
    assert.deepEqual(zeroRowsMissingRev.data, []);

    const legacy = backend.appStateRows.get(USER_A);
    const conditionalLegacyPatch = updatedAt => clientA.from('app_state')
        .update({ state: { revision: 2, wallets: {}, transactions: [] } })
        .eq('user_id', USER_A)
        .is('state->>revision', null)
        .eq('updated_at', updatedAt)
        .select('user_id, state, updated_at');

    const wrongLegacyBase = await conditionalLegacyPatch('2000-01-01T00:00:00.000Z');
    assert.equal(wrongLegacyBase.error, null);
    assert.deepEqual(wrongLegacyBase.data, []);
    const migratedLegacy = await conditionalLegacyPatch(legacy.updated_at);
    assert.equal(migratedLegacy.error, null);
    assert.equal(migratedLegacy.data[0].state.revision, 2);
    const staleLegacy = await conditionalLegacyPatch(legacy.updated_at);
    assert.deepEqual(staleLegacy.data, []);

    // Now set revision: 4 and verify mismatched revision returns [] while matching revision updates
    backend.setCloudState(USER_A, { revision: 4, wallets: {}, transactions: [] });
    const zeroRowsMismatch = await clientA
        .from('app_state')
        .update({ state: { revision: 5, wallets: {}, transactions: [] } })
        .eq('user_id', USER_A)
        .eq('state->>revision', '3')
        .select('user_id, state, updated_at');
    assert.equal(zeroRowsMismatch.error, null);
    assert.deepEqual(zeroRowsMismatch.data, []);

    const matchedPatch = await clientA
        .from('app_state')
        .update({ state: { revision: 5, wallets: {}, transactions: [] } })
        .eq('user_id', USER_A)
        .eq('state->>revision', '4')
        .select('user_id, state, updated_at');
    assert.equal(matchedPatch.error, null);
    assert.equal(matchedPatch.data.length, 1);
    assert.equal(matchedPatch.data[0].state.revision, 5);
});

assertTest('Supabase mock contract: account ownership isolation, auth failure, refresh binding, and network outage', async () => {
    const backend = createMockSupabaseBackend({
        userId: USER_A,
        email: 'usera@example.test',
        password: 'Password123!',
        initialCloudState: { revision: 1, wallets: {}, transactions: [] }
    });
    backend.addUser({
        id: USER_B,
        email: 'userb@example.test',
        password: 'PasswordB123!',
        cloudState: { revision: 9, wallets: { Secret: { balance: 999 } }, transactions: [] }
    });

    const clientA = makeAuthedClient(backend, { userId: USER_A, email: 'usera@example.test' });

    // Cross-account read blocked (returns null / empty) and cross-account write rejected (42501 / empty)
    const crossRead = await clientA.from('app_state').select('state').eq('user_id', USER_B).maybeSingle();
    assert.equal(crossRead.data, null);
    const crossInsert = await clientA.from('app_state').insert({ user_id: USER_B, state: { revision: 1 } });
    assert.equal(crossInsert.error?.code, '42501');
    assert.equal(backend.getCloudState(USER_B).revision, 9);

    // Wrong password rejected with invalid_credentials; refresh token stays bound to issuing user
    const anonClient = createClient(DEV_SUPABASE_URL, 'sb_publishable_mock_key', {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: backend.createFetch() }
    });
    const badLogin = await anonClient.auth.signInWithPassword({ email: 'userb@example.test', password: 'Wrong' });
    assert.equal(badLogin.error?.code, 'invalid_credentials');

    const goodLoginB = await anonClient.auth.signInWithPassword({ email: 'userb@example.test', password: 'PasswordB123!' });
    assert.equal(goodLoginB.data.user.id, USER_B);
    const refreshedB = await anonClient.auth.refreshSession({ refresh_token: goodLoginB.data.session.refresh_token });
    assert.equal(refreshedB.data.user.id, USER_B);

    // Offline outage fails cleanly
    backend.offline = true;
    const netFail = await clientA.from('app_state').select('state').eq('user_id', USER_A).maybeSingle();
    assert.ok(netFail.error);
});

assertTest('draft discard RPC matches authenticated owner and protects ambiguous or established data', async () => {
    const draft = {
        schemaVersion: 3, revision: 4, transactions: [], closedMonths: {}, wallets: { Cash: { id: 'Cash', balance: 0 } },
        preferences: { onboardingCompleted: false, draftSaved: true }
    };
    const backend = createMockSupabaseBackend({ userId: USER_A, initialCloudState: draft });
    backend.setCloudState(USER_B, draft);
    const client = makeAuthedClient(backend, { userId: USER_A, email: 'qa-user@example.test' });
    const discard = expected_user_id => client.rpc('discard_onboarding_draft', { expected_user_id });
    assert.equal((await discard(USER_B)).error.code, '42501');
    assert.deepEqual(backend.getCloudState(USER_B), draft);

    const withTransactions = { ...draft, transactions: [{ id: 'pending-financial-record' }] };
    backend.setCloudState(USER_A, { ...draft, unknownHistory: [] });
    assert.equal((await discard(USER_A)).data, 'protected');
    backend.setCloudState(USER_A, draft);
    assert.equal((await discard(USER_A)).data, 'deleted');
    assert.equal((await discard(USER_A)).data, 'absent');
    backend.setCloudState(USER_A, withTransactions);
    assert.equal((await discard(USER_A)).data, 'protected');
    assert.deepEqual(backend.getCloudState(USER_A), withTransactions);
    const updated = await client.from('app_state').update({ state: draft, onboarding_discard_protected: false })
        .eq('user_id', USER_A).select('state');
    assert.equal(updated.error, null);
    assert.deepEqual(updated.data[0].state, draft);
    assert.equal((await discard(USER_A)).data, 'protected');
    assert.deepEqual(backend.getCloudState(USER_A), draft);
    assert.deepEqual(backend.getCloudState(USER_B), draft);
});

assertTest('initialization fence rejects stale and cross-account writes and permits fresh account creation', async () => {
    const backend = createMockSupabaseBackend({ userId: USER_A });
    const a = makeAuthedClient(backend, { userId: USER_A, email: 'qa-user@example.test' });
    const b = makeAuthedClient(backend, { userId: USER_B, email: 'userb@example.test' });
    const snapshot = { revision: 2, preferences: { onboardingCompleted: true } };
    const observe = (client, expected_user_id = USER_A) =>
        client.rpc('get_app_state_initialization_generation', { expected_user_id });
    const initialize = (client, expected_generation, expected_user_id = USER_A) =>
        client.rpc('initialize_app_state', { expected_user_id, expected_generation, initial_state: snapshot });
    const discard = () => a.rpc('discard_onboarding_draft', { expected_user_id: USER_A });

    const { data: old } = await observe(a);
    assert.equal(old, '0');
    assert.equal((await discard()).data, 'absent');
    assert.equal((await discard()).data, 'absent');
    assert.equal((await initialize(a, old)).error.code, 'PT409');
    assert.equal((await observe(b)).error.code, '42501');
    assert.equal((await initialize(b, '2')).error.code, '42501');
    assert.equal((await a.from('app_state').insert({ user_id: USER_A, state: snapshot })).error.code, '42501');
    assert.equal(backend.getCloudState(USER_A), null);

    const { data: fresh } = await observe(a);
    assert.equal(fresh, '2');
    const accepted = await initialize(a, fresh);
    assert.equal(accepted.error, null);
    assert.deepEqual(accepted.data[0].state, snapshot);
    assert.equal((await initialize(a, fresh)).error.code, '23505');
    assert.equal((await observe(a)).data, null);
    assert.equal((await discard()).data, 'protected');
    assert.equal((await a.from('app_state').delete().eq('user_id', USER_A)).error.code, '42501');
    assert.equal((await a.from('app_state').update({ user_id: USER_B }).eq('user_id', USER_A)).error.code, '42501');
    assert.deepEqual(backend.getCloudState(USER_A), snapshot);
    assert.equal(backend.getCloudState(USER_B), null);
});
