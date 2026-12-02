import { DEV_SUPABASE_URL } from './env.js';

function base64UrlEncode(obj) {
    return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

function base64UrlDecode(segment) {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

export function createMockJwt({
    userId = '11111111-1111-4111-8111-111111111111',
    email = 'qa-user@example.test',
    expSeconds = 3600
} = {}) {
    const header = { alg: 'HS256', typ: 'JWT' };
    const now = Math.floor(Date.now() / 1000);
    const payload = {
        aud: 'authenticated',
        exp: now + expSeconds,
        iat: now,
        sub: userId,
        email,
        role: 'authenticated',
        aal: 'aal1',
        session_id: `mock-session-${userId}`
    };
    return `${base64UrlEncode(header)}.${base64UrlEncode(payload)}.mock-signature`;
}

function parseBearerUser(authHeader) {
    if (!authHeader || typeof authHeader !== 'string') return null;
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) return null;
    const token = match[1].trim();
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    try {
        const payload = base64UrlDecode(parts[1]);
        if (!payload || typeof payload !== 'object') return null;
        if (!payload.sub || payload.role !== 'authenticated') return null;
        if (typeof payload.exp === 'number' && payload.exp <= Math.floor(Date.now() / 1000)) {
            return { expired: true, userId: payload.sub, email: payload.email };
        }
        return { expired: false, userId: payload.sub, email: payload.email };
    } catch {
        return null;
    }
}

function hasEstablishedRecords(state) {
    const optionalEmpty = (value, empty) => value === undefined || JSON.stringify(value) === empty;
    return !(state?.preferences?.onboardingCompleted === false &&
        (state.currentMonthKey === undefined || state.currentMonthKey === '') &&
        JSON.stringify(state.transactions) === '[]' && JSON.stringify(state.closedMonths) === '{}' &&
        optionalEmpty(state.history, '[]') && optionalEmpty(state.reportSnapshots, '{}') &&
        (state.loanConfig?.duesPaid === undefined || state.loanConfig.duesPaid === 0));
}

export function createMockSupabaseBackend({
    email = 'qa-user@example.test',
    password = 'TestPassword123!',
    userId = '11111111-1111-4111-8111-111111111111',
    initialCloudState = null,
    requireEmailConfirmationOnSignup = true,
    realtime = false
} = {}) {
    const users = new Map();
    const refreshTokens = new Map();
    if (email && password) {
        users.set(email.toLowerCase(), {
            id: userId,
            email: email.toLowerCase(),
            password,
            confirmed: true
        });
    }

    const appStateRows = new Map();
    const initializationGenerations = new Map();
    const discardProtected = new Set();
    const protectEstablished = (id, state) => {
        if (hasEstablishedRecords(state)) discardProtected.add(id);
    };
    if (initialCloudState) {
        protectEstablished(userId, initialCloudState);
        appStateRows.set(userId, {
            user_id: userId,
            state: JSON.parse(JSON.stringify(initialCloudState)),
            updated_at: new Date().toISOString()
        });
    }

    const subscribers = new Set();
    let refreshCounter = 1;

    function issueSession(user) {
        const token = createMockJwt({ userId: user.id, email: user.email });
        const refreshToken = `mock-refresh-${user.id}-${refreshCounter++}`;
        refreshTokens.set(refreshToken, { id: user.id, email: user.email });
        return {
            access_token: token,
            token_type: 'bearer',
            expires_in: 3600,
            refresh_token: refreshToken,
            user: {
                id: user.id,
                aud: 'authenticated',
                role: 'authenticated',
                email: user.email,
                email_confirmed_at: new Date().toISOString()
            }
        };
    }

    const backend = {
        offline: false,
        forceServerErrorStatus: null,
        failRestWithStatus: null,
        conditionalWriteMismatch: false,
        resendRateLimited: false,
        signupRateLimited: false,
        requests: [],
        unexpectedExternalRequests: [],
        appStateRows,
        users,

        addUser({ id, email: userEmail, password: userPassword, confirmed = true, cloudState = null }) {
            const normEmail = userEmail.toLowerCase();
            users.set(normEmail, { id, email: normEmail, password: userPassword, confirmed });
            if (cloudState) {
                protectEstablished(id, cloudState);
                appStateRows.set(id, {
                    user_id: id,
                    state: JSON.parse(JSON.stringify(cloudState)),
                    updated_at: new Date().toISOString()
                });
            }
        },

        setCloudState(uid, state) {
            protectEstablished(uid, state);
            appStateRows.set(uid, {
                user_id: uid,
                state: JSON.parse(JSON.stringify(state)),
                updated_at: new Date().toISOString()
            });
        },

        emitRealtime(uid, state, type = 'UPDATE') {
            for (const { ws, topic, joinRef, filter, owner } of subscribers) {
                if (uid !== owner || filter !== `user_id=eq.${uid}`) continue;
                ws.send(JSON.stringify([joinRef, null, topic, 'postgres_changes', {
                    ids: [1],
                    data: {
                        type, schema: 'public', table: 'app_state', columns: [],
                        record: { user_id: uid, state }, commit_timestamp: new Date().toISOString()
                    }
                }]));
            }
        },

        getCloudState(uid = userId) {
            return appStateRows.get(uid)?.state || null;
        },

        async handleRequest({ method, url: rawUrl, headers = {}, postData = null }) {
            const url = new URL(rawUrl);
            const normHeaders = Object.fromEntries(
                Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
            );

            let body = null;
            if (postData !== null && postData !== undefined) {
                if (typeof postData === 'string' && postData.length > 0) {
                    try {
                        body = JSON.parse(postData);
                    } catch {
                        body = postData;
                    }
                } else if (typeof postData === 'object') {
                    body = postData;
                }
            }

            backend.requests.push({
                method,
                pathname: url.pathname,
                search: url.search,
                accept: normHeaders.accept || '',
                prefer: normHeaders.prefer || '',
                authorizationPresent: Boolean(normHeaders.authorization),
                body
            });

            if (backend.offline) {
                return { abort: 'internetdisconnected' };
            }

            if (backend.forceServerErrorStatus) {
                return {
                    status: backend.forceServerErrorStatus,
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        message: `Injected HTTP ${backend.forceServerErrorStatus}`,
                        code: `HTTP_${backend.forceServerErrorStatus}`
                    })
                };
            }

            if (backend.failRestWithStatus && url.pathname.startsWith('/rest/v1/')) {
                return {
                    status: backend.failRestWithStatus,
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        message: `Injected REST HTTP ${backend.failRestWithStatus}`,
                        code: `HTTP_${backend.failRestWithStatus}`
                    })
                };
            }

            // 1. Auth token login & refresh
            if (url.pathname === '/auth/v1/token' && method === 'POST') {
                const grantType = url.searchParams.get('grant_type');
                if (grantType === 'password') {
                    const reqEmail = String(body?.email || '').trim().toLowerCase();
                    const reqPass = String(body?.password || '');
                    const user = users.get(reqEmail);
                    if (!user || user.password !== reqPass) {
                        return {
                            status: 400,
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify({
                                code: 'invalid_credentials',
                                error: 'invalid_grant',
                                error_code: 'invalid_credentials',
                                msg: 'Invalid login credentials',
                                error_description: 'Invalid login credentials'
                            })
                        };
                    }
                    if (!user.confirmed) {
                        return {
                            status: 400,
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify({
                                code: 'email_not_confirmed',
                                error: 'email_not_confirmed',
                                error_code: 'email_not_confirmed',
                                msg: 'Email not confirmed',
                                error_description: 'Email not confirmed'
                            })
                        };
                    }
                    return {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify(issueSession(user))
                    };
                }

                if (grantType === 'refresh_token') {
                    const rt = String(body?.refresh_token || '');
                    const boundUser = refreshTokens.get(rt);
                    if (!boundUser) {
                        return {
                            status: 400,
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify({
                                code: 'refresh_token_not_found',
                                error_code: 'refresh_token_not_found',
                                msg: 'Invalid Refresh Token: Refresh Token Not Found'
                            })
                        };
                    }
                    return {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify(issueSession(boundUser))
                    };
                }
            }

            // 2. Auth signup
            if (url.pathname === '/auth/v1/signup' && method === 'POST') {
                if (backend.signupRateLimited) {
                    return {
                        status: 429,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            code: 'over_email_send_rate_limit',
                            error_code: 'over_email_send_rate_limit',
                            msg: 'Email rate limit exceeded'
                        })
                    };
                }
                const reqEmail = String(body?.email || '').trim().toLowerCase();
                const reqPass = String(body?.password || '');
                if (!reqPass || reqPass.length < 6) {
                    return {
                        status: 422,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            code: 'weak_password',
                            error_code: 'weak_password',
                            msg: 'Password should be at least 6 characters.'
                        })
                    };
                }
                const existing = users.get(reqEmail);
                if (existing) {
                    // Supabase preserves anti-enumeration via empty identities
                    return {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            id: existing.id,
                            aud: 'authenticated',
                            email: existing.email,
                            identities: []
                        })
                    };
                }
                const newId = `22222222-2222-4222-8222-${String(users.size + 1).padStart(12, '0')}`;
                const confirmed = !requireEmailConfirmationOnSignup;
                const newUser = { id: newId, email: reqEmail, password: reqPass, confirmed };
                users.set(reqEmail, newUser);
                if (confirmed) {
                    return {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify(issueSession(newUser))
                    };
                }
                return {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        user: { id: newId, email: reqEmail, role: 'authenticated', identities: [{ id: 'mock-ident' }] },
                        session: null
                    })
                };
            }

            // 3. Auth resend confirmation
            if (url.pathname === '/auth/v1/resend' && method === 'POST') {
                if (backend.resendRateLimited) {
                    return {
                        status: 429,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            code: 'over_email_send_rate_limit',
                            error_code: 'over_email_send_rate_limit',
                            msg: 'For security purposes, you can only request this after 60 seconds.'
                        })
                    };
                }
                return {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ message_id: `mock-msg-${Date.now()}` })
                };
            }

            // 4. Auth recover (forgot password)
            if (url.pathname === '/auth/v1/recover' && method === 'POST') {
                return {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({})
                };
            }

            // 5. Auth user & logout
            if (url.pathname === '/auth/v1/user') {
                const auth = parseBearerUser(normHeaders.authorization);
                if (!auth || auth.expired) {
                    return {
                        status: 401,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            code: 'bad_jwt',
                            error_code: 'bad_jwt',
                            msg: 'Invalid or expired JWT'
                        })
                    };
                }
                if (method === 'PUT' && body?.password) {
                    const u = users.get(String(auth.email || '').toLowerCase());
                    if (u) u.password = body.password;
                }
                return {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ id: auth.userId, email: auth.email, role: 'authenticated' })
                };
            }

            if (url.pathname === '/auth/v1/logout') {
                return { status: 204, headers: {}, body: '' };
            }

            const rpc = url.pathname.replace('/rest/v1/rpc/', '');
            if (method === 'POST' && url.pathname.startsWith('/rest/v1/rpc/') &&
                ['discard_onboarding_draft', 'get_app_state_initialization_generation', 'initialize_app_state'].includes(rpc)) {
                const auth = parseBearerUser(normHeaders.authorization);
                const response = (status, data) => ({
                    status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data)
                });
                if (!auth || auth.expired || auth.userId !== body?.expected_user_id) {
                    return response(403, { code: '42501', message: 'Account does not match the authenticated session' });
                }

                const id = auth.userId;
                const generation = () => initializationGenerations.get(id) ?? 0n;
                if (rpc === 'get_app_state_initialization_generation') {
                    return response(200, appStateRows.has(id) ? null : generation().toString());
                }
                if (rpc === 'initialize_app_state') {
                    if (body.expected_generation !== generation().toString()) {
                        return response(409, { code: 'PT409', message: 'Onboarding initialization was superseded by discard' });
                    }
                    if (!body.initial_state || typeof body.initial_state !== 'object' || Array.isArray(body.initial_state)) {
                        return response(400, { code: '22023', message: 'Initial app_state must be a JSON object' });
                    }
                    if (appStateRows.has(id)) {
                        return response(409, { code: '23505', message: 'app_state already exists' });
                    }
                    const saved = { user_id: id, state: body.initial_state, updated_at: new Date().toISOString() };
                    appStateRows.set(id, saved);
                    protectEstablished(id, saved.state);
                    backend.emitRealtime(id, saved.state, 'INSERT');
                    const override = await backend.afterStateWrite?.(saved);
                    return override?.abort ? override : response(200, [saved]);
                }

                // Race injection runs before the lock. The decision and generation change are atomic.
                await backend.beforeDiscard?.(id);
                const state = appStateRows.get(id)?.state;
                if (!state) {
                    initializationGenerations.set(id, generation() + 1n);
                    return response(200, 'absent');
                }
                if (discardProtected.has(id)) return response(200, 'protected');
                const draftFields = new Set([
                    'schemaVersion', 'revision', 'currentMonthKey', 'jpTotalBudget', 'inTotalBudget',
                    'preferences', 'budgets', 'wallets', 'categories', 'loanConfig', 'transactions',
                    'closedMonths', 'reportSnapshots', 'userProfile', 'regionalPreferences',
                    'privacyPreferences', 'history', '_updatedAt',
                    'jpBudgetRolloverEnabled', 'inBudgetRolloverEnabled'
                ]);
                const empty = (value, expected) => JSON.stringify(value) === expected;
                if (state.schemaVersion !== 3 || typeof state.revision !== 'number' || !/^[1-9][0-9]{0,14}$/.test(String(state.revision)) ||
                    (state.currentMonthKey !== undefined && state.currentMonthKey !== '') ||
                    state.preferences?.onboardingCompleted !== false || state.preferences.draftSaved !== true ||
                    !state.wallets || Array.isArray(state.wallets) || typeof state.wallets !== 'object' ||
                    !Object.keys(state.wallets).length || Object.entries(state.wallets).some(([id, wallet]) =>
                        !wallet || wallet.id !== id || typeof wallet.balance !== 'number' || wallet.balance < 0) ||
                    !empty(state.transactions, '[]') || !empty(state.closedMonths, '{}') ||
                    (state.history !== undefined && !empty(state.history, '[]')) ||
                    (state.reportSnapshots !== undefined && !empty(state.reportSnapshots, '{}')) ||
                    (state.loanConfig?.duesPaid !== undefined && state.loanConfig.duesPaid !== 0) ||
                    Object.keys(state).some(key => !draftFields.has(key))) {
                    return response(200, 'protected');
                }
                appStateRows.delete(id);
                initializationGenerations.set(id, generation() + 1n);
                return response(200, 'deleted');
            }

            // 6. PostgREST /rest/v1/app_state with strict ownership & PostgREST response fidelity
            if (url.pathname === '/rest/v1/app_state') {
                const auth = parseBearerUser(normHeaders.authorization);
                if (!auth || auth.expired) {
                    return {
                        status: 401,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                            code: 'PGRST301',
                            message: 'JWT expired or missing'
                        })
                    };
                }

                const actingUserId = auth.userId;
                const userFilter = url.searchParams.get('user_id');
                const requestedUid = userFilter?.startsWith('eq.') ? userFilter.slice(3) : null;
                const isSingle = (normHeaders.accept || '').includes('application/vnd.pgrst.object+json');
                const returnRep = (normHeaders.prefer || '').includes('return=representation');

                if (method === 'GET') {
                    await backend.beforeStateRead?.(actingUserId);
                    // Simulate RLS filter: only rows where row.user_id === actingUserId are visible
                    const matchingRows = [];
                    for (const row of appStateRows.values()) {
                        if (row.user_id !== actingUserId) continue;
                        if (requestedUid && row.user_id !== requestedUid) continue;
                        matchingRows.push(row);
                    }

                    if (isSingle) {
                        if (matchingRows.length !== 1) {
                            return {
                                status: 406,
                                headers: { 'content-type': 'application/json' },
                                body: JSON.stringify({
                                    code: 'PGRST116',
                                    details: `The result contains ${matchingRows.length} rows`,
                                    hint: null,
                                    message: 'JSON object requested, multiple (or no) rows returned'
                                })
                            };
                        }
                        return {
                            status: 200,
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify(matchingRows[0])
                        };
                    }

                    return {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify(matchingRows)
                    };
                }

                if (method === 'POST' || method === 'DELETE') {
                    return {
                        status: 403,
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ code: '42501', message: 'Use the account-state RPC' })
                    };
                }

                if (method === 'PATCH') {
                    const expectedRevFilter = url.searchParams.get('state->>revision');
                    const updatedAtFilter = url.searchParams.get('updated_at');
                    const matched = [];
                    for (const row of appStateRows.values()) {
                        // Ownership RLS enforcement
                        if (row.user_id !== actingUserId) continue;
                        if (requestedUid && row.user_id !== requestedUid) continue;
                        if (backend.conditionalWriteMismatch) continue;
                        const actualRev = row.state?.revision ?? null;
                        // PostgREST JSON text extraction returns SQL NULL for missing or null properties.
                        if (expectedRevFilter?.startsWith('eq.') &&
                            (actualRev === null || String(actualRev) !== expectedRevFilter.slice(3))) continue;
                        if (expectedRevFilter === 'is.null' && actualRev !== null) continue;
                        if (updatedAtFilter?.startsWith('eq.') && row.updated_at !== updatedAtFilter.slice(3)) continue;
                        matched.push(row);
                    }

                    if (matched.length === 0) {
                        if (isSingle) {
                            return {
                                status: 406,
                                headers: { 'content-type': 'application/json' },
                                body: JSON.stringify({
                                    code: 'PGRST116',
                                    details: 'The result contains 0 rows',
                                    hint: null,
                                    message: 'JSON object requested, multiple (or no) rows returned'
                                })
                            };
                        }
                        // Standard PostgREST PATCH + .select() returns 200 [] when 0 rows match
                        return {
                            status: 200,
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify([])
                        };
                    }

                    const existing = matched[0];
                    if (Object.hasOwn(body, 'user_id') && body.user_id !== existing.user_id) {
                        return { status: 403, headers: { 'content-type': 'application/json' },
                            body: JSON.stringify({ code: '42501', message: 'The account owning app_state cannot change' }) };
                    }
                    protectEstablished(existing.user_id, body.state);
                    const updated = {
                        user_id: existing.user_id,
                        state: body.state,
                        updated_at: body.updated_at || new Date().toISOString()
                    };
                    appStateRows.set(existing.user_id, updated);
                    backend.emitRealtime(existing.user_id, updated.state);
                    await backend.afterStateWrite?.(updated);

                    if (returnRep) {
                        return {
                            status: 200,
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify(isSingle ? updated : [updated])
                        };
                    }
                    return { status: 204, headers: {}, body: '' };
                }
            }

            return { status: 404, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'Not found in mock' }) };
        },

        createFetch() {
            return async (input, init = {}) => {
                const rawUrl = typeof input === 'string' ? input : input.url;
                const method = init.method || (typeof input === 'object' && input.method) || 'GET';
                const hdrs = {};
                const sourceHeaders = new Headers(init.headers || (typeof input === 'object' ? input.headers : undefined) || {});
                for (const [k, v] of sourceHeaders.entries()) {
                    hdrs[k] = v;
                }
                const postData = init.body !== undefined ? init.body : null;
                const res = await backend.handleRequest({ method, url: rawUrl, headers: hdrs, postData });
                if (res.abort) {
                    const err = new TypeError('Failed to fetch');
                    err.cause = { code: res.abort };
                    throw err;
                }
                return new Response(res.body ?? '', {
                    status: res.status,
                    headers: res.headers || {}
                });
            };
        },

        async install(target) {
            if (typeof target.routeWebSocket === 'function') {
                await target.routeWebSocket(`${DEV_SUPABASE_URL.replace(/^https:/, 'wss:')}/**`, ws => {
                    if (!realtime) {
                        ws.close();
                        return;
                    }
                    let subscription;
                    ws.onMessage(message => {
                        const [joinRef, ref, topic, event, payload] = JSON.parse(message);
                        const response = {};
                        if (event === 'phx_join') {
                            const binding = payload.config?.postgres_changes?.[0];
                            const auth = parseBearerUser(`Bearer ${payload.access_token}`);
                            if (binding && auth && !auth.expired) {
                                if (subscription) subscribers.delete(subscription);
                                subscription = { ws, owner: auth.userId, topic, joinRef, filter: binding.filter };
                                subscribers.add(subscription);
                                response.postgres_changes = [{ ...binding, id: 1 }];
                            }
                        } else if (event === 'phx_leave') {
                            subscribers.delete(subscription);
                        } else if (event !== 'heartbeat') {
                            return;
                        }
                        ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]));
                    });
                    ws.onClose(() => subscribers.delete(subscription));
                });
            }

            await target.route('**/*', async (route) => {
                const request = route.request();
                const rawUrl = request.url();

                if (rawUrl.startsWith(DEV_SUPABASE_URL)) {
                    const res = await backend.handleRequest({
                        method: request.method(),
                        url: rawUrl,
                        headers: request.headers(),
                        postData: request.postData()
                    });
                    if (res.abort) {
                        await route.abort(res.abort);
                        return;
                    }
                    await route.fulfill({
                        status: res.status,
                        headers: res.headers,
                        body: res.body
                    });
                    return;
                }

                if (
                    rawUrl.startsWith('http://127.0.0.1') ||
                    rawUrl.startsWith('http://localhost') ||
                    rawUrl.startsWith('data:') ||
                    rawUrl.startsWith('blob:') ||
                    rawUrl === 'about:blank'
                ) {
                    await route.continue();
                    return;
                }

                // Fail closed on unexpected external network calls during deterministic tests
                backend.unexpectedExternalRequests.push({ method: request.method(), url: rawUrl });
                await route.abort('failed');
            });
        }
    };

    return backend;
}
