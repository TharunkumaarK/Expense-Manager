import { DEV_SUPABASE_URL } from './env.js';

function base64UrlEncode(obj) {
    return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

export function createMockJwt({ userId = '11111111-1111-4111-8111-111111111111', email = 'qa-user@example.test', expSeconds = 3600 } = {}) {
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
        session_id: 'mock-session-id'
    };
    return `${base64UrlEncode(header)}.${base64UrlEncode(payload)}.mock-signature`;
}

export function createMockSupabaseBackend({
    email = 'qa-user@example.test',
    password = 'TestPassword123!',
    userId = '11111111-1111-4111-8111-111111111111',
    initialCloudState = null,
    requireEmailConfirmationOnSignup = true
} = {}) {
    const users = new Map();
    if (email && password) {
        users.set(email.toLowerCase(), {
            id: userId,
            email: email.toLowerCase(),
            password,
            confirmed: true
        });
    }

    const appStateRows = new Map();
    if (initialCloudState) {
        appStateRows.set(userId, {
            user_id: userId,
            state: JSON.parse(JSON.stringify(initialCloudState)),
            updated_at: new Date().toISOString()
        });
    }

    const backend = {
        offline: false,
        forceServerErrorStatus: null,
        conditionalWriteMismatch: false,
        requests: [],
        appStateRows,
        users,

        setCloudState(uid, state) {
            appStateRows.set(uid, {
                user_id: uid,
                state: JSON.parse(JSON.stringify(state)),
                updated_at: new Date().toISOString()
            });
        },

        getCloudState(uid = userId) {
            return appStateRows.get(uid)?.state || null;
        },

        async install(target) {
            // Supports both Playwright Page and BrowserContext
            await target.route(`${DEV_SUPABASE_URL}/**`, async (route) => {
                const request = route.request();
                const url = new URL(request.url());
                const method = request.method();
                const headers = request.headers();

                let body = null;
                try {
                    const postData = request.postData();
                    if (postData) body = JSON.parse(postData);
                } catch {
                    body = request.postData();
                }

                backend.requests.push({
                    method,
                    pathname: url.pathname,
                    search: url.search,
                    accept: headers.accept || '',
                    prefer: headers.prefer || '',
                    body
                });

                if (backend.offline) {
                    await route.abort('internetdisconnected');
                    return;
                }

                if (backend.forceServerErrorStatus) {
                    await route.fulfill({
                        status: backend.forceServerErrorStatus,
                        contentType: 'application/json',
                        body: JSON.stringify({ message: `Injected HTTP ${backend.forceServerErrorStatus}` })
                    });
                    return;
                }

                // 1. Auth token login
                if (url.pathname === '/auth/v1/token' && method === 'POST') {
                    const grantType = url.searchParams.get('grant_type');
                    if (grantType === 'password') {
                        const reqEmail = String(body?.email || '').trim().toLowerCase();
                        const reqPass = String(body?.password || '');
                        const user = users.get(reqEmail);
                        if (!user || user.password !== reqPass) {
                            await route.fulfill({
                                status: 400,
                                contentType: 'application/json',
                                body: JSON.stringify({
                                    error: 'invalid_grant',
                                    error_description: 'Invalid login credentials'
                                })
                            });
                            return;
                        }
                        if (!user.confirmed) {
                            await route.fulfill({
                                status: 400,
                                contentType: 'application/json',
                                body: JSON.stringify({
                                    error: 'email_not_confirmed',
                                    error_description: 'Email not confirmed'
                                })
                            });
                            return;
                        }
                        const token = createMockJwt({ userId: user.id, email: user.email });
                        await route.fulfill({
                            status: 200,
                            contentType: 'application/json',
                            body: JSON.stringify({
                                access_token: token,
                                token_type: 'bearer',
                                expires_in: 3600,
                                refresh_token: 'mock-refresh-token',
                                user: {
                                    id: user.id,
                                    aud: 'authenticated',
                                    role: 'authenticated',
                                    email: user.email,
                                    email_confirmed_at: new Date().toISOString()
                                }
                            })
                        });
                        return;
                    }

                    if (grantType === 'refresh_token') {
                        const token = createMockJwt({ userId, email });
                        await route.fulfill({
                            status: 200,
                            contentType: 'application/json',
                            body: JSON.stringify({
                                access_token: token,
                                token_type: 'bearer',
                                expires_in: 3600,
                                refresh_token: 'mock-refresh-token',
                                user: { id: userId, email, role: 'authenticated' }
                            })
                        });
                        return;
                    }
                }

                // 2. Auth signup
                if (url.pathname === '/auth/v1/signup' && method === 'POST') {
                    const reqEmail = String(body?.email || '').trim().toLowerCase();
                    const reqPass = String(body?.password || '');
                    const existing = users.get(reqEmail);
                    if (existing) {
                        // Supabase returns obfuscated empty identities for existing user signup
                        await route.fulfill({
                            status: 200,
                            contentType: 'application/json',
                            body: JSON.stringify({
                                id: existing.id,
                                aud: 'authenticated',
                                email: existing.email,
                                identities: []
                            })
                        });
                        return;
                    }
                    const newId = `22222222-2222-4222-8222-${String(users.size + 1).padStart(12, '0')}`;
                    const confirmed = !requireEmailConfirmationOnSignup;
                    users.set(reqEmail, { id: newId, email: reqEmail, password: reqPass, confirmed });
                    if (confirmed) {
                        const token = createMockJwt({ userId: newId, email: reqEmail });
                        await route.fulfill({
                            status: 200,
                            contentType: 'application/json',
                            body: JSON.stringify({
                                access_token: token,
                                token_type: 'bearer',
                                expires_in: 3600,
                                refresh_token: 'mock-refresh-token',
                                user: { id: newId, email: reqEmail, role: 'authenticated', identities: [{ id: 'mock-ident' }] }
                            })
                        });
                    } else {
                        await route.fulfill({
                            status: 200,
                            contentType: 'application/json',
                            body: JSON.stringify({
                                user: { id: newId, email: reqEmail, role: 'authenticated', identities: [{ id: 'mock-ident' }] },
                                session: null
                            })
                        });
                    }
                    return;
                }

                // 3. Auth recover (forgot password)
                if (url.pathname === '/auth/v1/recover' && method === 'POST') {
                    await route.fulfill({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({})
                    });
                    return;
                }

                // 4. Auth user & logout & password update
                if (url.pathname === '/auth/v1/user') {
                    if (method === 'PUT') {
                        await route.fulfill({
                            status: 200,
                            contentType: 'application/json',
                            body: JSON.stringify({ id: userId, email, role: 'authenticated' })
                        });
                        return;
                    }
                    await route.fulfill({
                        status: 200,
                        contentType: 'application/json',
                        body: JSON.stringify({ id: userId, email, role: 'authenticated' })
                    });
                    return;
                }

                if (url.pathname === '/auth/v1/logout') {
                    await route.fulfill({ status: 204, body: '' });
                    return;
                }

                // 5. PostgREST /rest/v1/app_state
                if (url.pathname === '/rest/v1/app_state') {
                    const userFilter = url.searchParams.get('user_id');
                    const targetUid = userFilter?.startsWith('eq.') ? userFilter.slice(3) : userId;

                    if (method === 'GET') {
                        const row = appStateRows.get(targetUid);
                        const isSingle = (headers.accept || '').includes('application/vnd.pgrst.object+json');
                        if (!row) {
                            if (isSingle) {
                                // Exact PostgREST PGRST116 / HTTP 406 behavior for .single()
                                await route.fulfill({
                                    status: 406,
                                    contentType: 'application/json',
                                    body: JSON.stringify({
                                        code: 'PGRST116',
                                        details: 'The result contains 0 rows',
                                        hint: null,
                                        message: 'JSON object requested, multiple (or no) rows returned'
                                    })
                                });
                            } else {
                                await route.fulfill({
                                    status: 200,
                                    contentType: 'application/json',
                                    body: JSON.stringify([])
                                });
                            }
                            return;
                        }
                        await route.fulfill({
                            status: 200,
                            contentType: 'application/json',
                            body: JSON.stringify(isSingle ? row : [row])
                        });
                        return;
                    }

                    if (method === 'POST') {
                        const row = Array.isArray(body) ? body[0] : body;
                        const uid = row?.user_id || targetUid;
                        if (appStateRows.has(uid) && !(headers.prefer || '').includes('resolution=merge-duplicates')) {
                            await route.fulfill({
                                status: 409,
                                contentType: 'application/json',
                                body: JSON.stringify({
                                    code: '23505',
                                    message: 'duplicate key value violates unique constraint'
                                })
                            });
                            return;
                        }
                        const saved = {
                            user_id: uid,
                            state: row.state,
                            updated_at: row.updated_at || new Date().toISOString()
                        };
                        appStateRows.set(uid, saved);
                        await route.fulfill({
                            status: 201,
                            contentType: 'application/json',
                            body: JSON.stringify((headers.prefer || '').includes('return=representation') ? [saved] : saved)
                        });
                        return;
                    }

                    if (method === 'PATCH') {
                        const existing = appStateRows.get(targetUid);
                        const expectedRevFilter = url.searchParams.get('state->>revision');
                        if (!existing) {
                            await route.fulfill({ status: 406, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST116' }) });
                            return;
                        }
                        if (expectedRevFilter?.startsWith('eq.')) {
                            const expectedRev = Number(expectedRevFilter.slice(3));
                            if (Number(existing.state?.revision || 1) !== expectedRev || backend.conditionalWriteMismatch) {
                                // Zero matching rows -> PostgREST .single() returns PGRST116
                                await route.fulfill({
                                    status: 406,
                                    contentType: 'application/json',
                                    body: JSON.stringify({ code: 'PGRST116', details: '0 rows matched conditional update' })
                                });
                                return;
                            }
                        }
                        const updated = {
                            user_id: targetUid,
                            state: body.state,
                            updated_at: body.updated_at || new Date().toISOString()
                        };
                        appStateRows.set(targetUid, updated);
                        await route.fulfill({
                            status: 200,
                            contentType: 'application/json',
                            body: JSON.stringify((headers.accept || '').includes('application/vnd.pgrst.object+json') ? updated : [updated])
                        });
                        return;
                    }
                }

                // Default fallback for unhandled mock endpoints
                await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
            });
        }
    };

    return backend;
}
