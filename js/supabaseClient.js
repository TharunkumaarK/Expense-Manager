const SUPABASE_CONFIG = window.SUPABASE_CONFIG;

// Whitelist of valid deployment environments and their strict security invariants
const ALLOWED_ENVIRONMENTS = Object.freeze({
    development: Object.freeze({
        projectRef: 'nyetklojxqnawdtrrhma',
        expectedHostname: 'nyetklojxqnawdtrrhma.supabase.co',
        keyPrefix: 'sb_publishable_',
        expectedStorageKey: 'em_connected_v2_dev'
    }),
    production: Object.freeze({
        projectRef: 'xrovzkibilgbpawnunle',
        expectedHostname: 'xrovzkibilgbpawnunle.supabase.co',
        keyPrefix: 'sb_publishable_',
        expectedStorageKey: 'em_connected_v2'
    })
});

// Fail-closed environment validation
if (!SUPABASE_CONFIG || typeof SUPABASE_CONFIG !== 'object') {
    throw new Error('[Supabase Security] SUPABASE_CONFIG is missing or invalid. Execution halted.');
}

const envDef = ALLOWED_ENVIRONMENTS[SUPABASE_CONFIG.environment];
if (!envDef) {
    throw new Error(`[Supabase Security] Unauthorized or unknown environment "${SUPABASE_CONFIG.environment}". Must be "development" or "production". Execution halted.`);
}

let parsedUrl;
try {
    parsedUrl = new URL(SUPABASE_CONFIG.url);
} catch {
    throw new Error(`[Supabase Security] Malformed Supabase URL: "${SUPABASE_CONFIG.url}". Execution halted.`);
}

if (
    SUPABASE_CONFIG.projectRef !== envDef.projectRef ||
    parsedUrl.hostname !== envDef.expectedHostname ||
    parsedUrl.protocol !== 'https:' ||
    typeof SUPABASE_CONFIG.publishableKey !== 'string' ||
    !SUPABASE_CONFIG.publishableKey.startsWith(envDef.keyPrefix) ||
    SUPABASE_CONFIG.storageKey !== envDef.expectedStorageKey
) {
    throw new Error(`[Supabase Security] Environment "${SUPABASE_CONFIG.environment}" configuration parameters do not match required security invariants. Execution halted.`);
}

// Security guard: detect and block any accidental inclusion of privileged service-role credentials
if (
    SUPABASE_CONFIG.publishableKey.includes('service_role') ||
    SUPABASE_CONFIG.secretKey ||
    SUPABASE_CONFIG.serviceRoleKey
) {
    throw new Error('[Supabase Security] Privileged secret or service-role keys detected in client configuration! Execution halted.');
}

const applicationBuildId = (() => {
    const id = document.querySelector('meta[name="expense-build-id"]')?.content;
    return typeof id === 'string' && /^[0-9a-f]{20}$/.test(id) ? id : 'unavailable';
})();

const appDiagnostics = (() => {
    const sources = new Set([
        'auth.getSession', 'auth.callback', 'auth.signin', 'auth.signup', 'auth.submit',
        'auth.resend', 'auth.signOut', 'auth.recover', 'syncFromSupabase'
    ]);
    const codes = new Set([
        'SESSION_READ_ERROR', 'CALLBACK_ERROR', 'IDENTITIES_EMPTY', 'AUTH_NETWORK_EXCEPTION',
        'NETWORK_ERROR', 'RESEND_EXCEPTION', 'SIGNOUT_ERROR', 'SYNC_FETCH_ERROR',
        'signin_error', 'signup_error', 'resend_error', 'recover_error', 'invalid_grant',
        'email_not_confirmed', 'invalid_credentials', 'over_email_send_rate_limit',
        'over_request_rate_limit', 'weak_password', 'user_already_exists', 'email_exists',
        'otp_expired', 'access_denied', 'session_not_found', 'refresh_token_not_found',
        'refresh_token_already_used', 'bad_jwt', 'unexpected_failure', '42501', '23505',
        'PGRST003', 'PGRST116', 'PGRST301', 'PGRST302'
    ]);
    const events = [];
    return Object.freeze({
        record(source, code) {
            events.push({
                source: sources.has(source) ? source : 'unknown_source',
                code: codes.has(code) ? code : 'UNKNOWN_ERROR'
            });
            if (events.length > 12) events.shift();
        },
        getEvents() {
            return events.map(event => ({ ...event }));
        },
        clear() {
            events.length = 0;
        }
    });
})();
window.appDiagnostics = appDiagnostics;

const supabaseClient = {
    client: window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.publishableKey, {
        global: {
            async fetch(input, options) {
                const url = new URL(input instanceof Request ? input.url : input);
                if (url.pathname !== '/auth/v1/logout') return fetch(input, options);
                const controller = new AbortController();
                const parent = options?.signal || (input instanceof Request ? input.signal : null);
                const abort = () => controller.abort();
                if (parent?.aborted) abort();
                else parent?.addEventListener('abort', abort, { once: true });
                const timer = setTimeout(abort, 12000);
                try {
                    return await fetch(input, { ...options, signal: controller.signal });
                } finally {
                    clearTimeout(timer);
                    parent?.removeEventListener('abort', abort);
                }
            }
        }
    }),
    session: null,
    isInitialized: false,
    realtimeChannel: null,
    isRecoveryMode: false,
    authMode: 'signin',
    pendingConfirmationEmail: '',
    resendCooldownSeconds: 0,
    _resendTimer: null,
    _isAuthSubmitting: false,
    _uiUpdatePromise: null,
    _lastInitializedUserId: null,
    _sessionGeneration: 0,
    _syncWatchTimer: null,
    _initPromise: null,
    _signingOutUserId: null,
    _logoutPromise: null,

    _getApprovedRedirectUrl() {
        return window.location.origin + window.location.pathname;
    },

    init() {
        this._initPromise ??= this._initialize();
        return this._initPromise;
    },

    _setSession(session, recoveryMode = this.isRecoveryMode) {
        const oldUserId = this.session?.user?.id;
        const newUserId = session?.user?.id;
        const transition = oldUserId !== newUserId || recoveryMode !== this.isRecoveryMode;
        this.session = session;
        this.isRecoveryMode = recoveryMode;
        if (!transition) return;

        this._sessionGeneration++;
        this._lastInitializedUserId = null;
        this._stopCloudWatch();
        for (const id of ['app-content', 'bottom-nav', 'main-fab', 'onboarding-screen', 'sync-error-screen',
            'reset-password-screen']) {
            const screen = document.getElementById(id);
            if (screen) screen.style.display = 'none';
        }
        for (const id of ['auth-email', 'auth-password', 'reset-new-password', 'reset-confirm-password']) {
            const input = document.getElementById(id);
            if (input) input.value = '';
        }
        this.pendingConfirmationEmail = '';
        if (typeof onboardingController !== 'undefined') onboardingController.resetForSession();
        if (typeof storage !== 'undefined') storage.onUserLogout();
        this._closeLogoutDialog();
        appDiagnostics.clear();
        if (typeof app !== 'undefined') {
            app._hasInit = false;
            app.clearViewsOnLogout?.();
        }
    },

    _stopCloudWatch() {
        clearInterval(this._syncWatchTimer);
        this._syncWatchTimer = null;
        const channel = this.realtimeChannel;
        this.realtimeChannel = null;
        // SDK calls from auth callbacks must run after the callback returns.
        if (channel) setTimeout(() => this.client.removeChannel(channel), 0);
    },

    _watchCloud(userId, generation) {
        if (this._syncWatchTimer !== null) return;
        const refresh = () => {
            if (generation === this._sessionGeneration && !this._logoutPromise && document.visibilityState === 'visible' &&
                navigator.onLine) void storage.refreshFromCloud();
        };
        // Catch up while foregrounded even when Realtime is unavailable for this project.
        this._syncWatchTimer = setInterval(refresh, 15000);
        const channel = this.client.channel(`app-state:${userId}:${generation}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'app_state', filter: `user_id=eq.${userId}` }, refresh);
        this.realtimeChannel = channel;
        channel.subscribe(status => {
            if (status === 'SUBSCRIBED') refresh();
        });
    },

    async _initialize() {
        // 1. Check for URL callback error fragments first (expired confirmation or recovery link).
        const callbackError = this._checkForAuthCallbackErrors();

        // 2. Synchronously detect password recovery URLs (never confuse signup/email confirmation links).
        if (this._isRecoveryUrl()) {
            this.isRecoveryMode = true;
            this.showResetPasswordScreen();
        } else if (this._isSignupConfirmationUrl()) {
            this.isRecoveryMode = false;
            history.replaceState(null, '', window.location.pathname + window.location.search);
        }

        // 3. Register onAuthStateChange BEFORE getSession() to avoid missed/out-of-order events.
        let authEventVersion = 0;
        this.client.auth.onAuthStateChange((event, session) => {
            if (this._logoutPromise && (!session || session.user?.id === this._signingOutUserId)) return;
            authEventVersion++;
            const previousGeneration = this._sessionGeneration;
            this._setSession(session, event !== 'SIGNED_OUT' && (event === 'PASSWORD_RECOVERY' || this.isRecoveryMode));
            const generation = this._sessionGeneration;
            if (!this.isInitialized) return;
            if (generation !== previousGeneration ||
                (!this.isRecoveryMode && ['SIGNED_IN', 'INITIAL_SESSION'].includes(event))) {
                // Supabase awaits its subscribers. Start UI and cloud work after this callback returns.
                setTimeout(() => {
                    if (generation !== this._sessionGeneration) return;
                    if (this.session && this._lastInitializedUserId === this.session.user.id) return;
                    void this.updateUI(true);
                }, 0);
            }
        });
        const refreshVisible = () => {
            if (document.visibilityState === 'visible' && navigator.onLine && !this.isRecoveryMode && !this._logoutPromise &&
                typeof storage !== 'undefined' && storage.currentUserId === this.session?.user?.id) {
                void storage.refreshFromCloud();
            }
        };
        window.addEventListener('focus', refreshVisible);
        document.addEventListener('visibilitychange', refreshVisible);

        const requestVersion = authEventVersion;
        try {
            const { data: { session } } = await this.client.auth.getSession();
            if (requestVersion === authEventVersion) this._setSession(session);
        } catch (err) {
            appDiagnostics.record('auth.getSession', err?.code || 'SESSION_READ_ERROR');
            if (requestVersion === authEventVersion) this._setSession(null);
        }
        this.isInitialized = true;

        await this.updateUI(false);
        if (callbackError && !this.session) this.showError(callbackError);
        if (this.isRecoveryMode && !this.session) {
            document.getElementById('reset-password-form').style.display = 'none';
            this._showResetError('This recovery link is invalid or has expired. Request a new link.');
        }
    },

    _isRecoveryUrl() {
        const hash = window.location.hash;
        const search = window.location.search;
        const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.substring(1) : hash);
        const searchParams = new URLSearchParams(search);

        return hashParams.get('type') === 'recovery' || searchParams.get('type') === 'recovery';
    },

    _isSignupConfirmationUrl() {
        const hash = window.location.hash;
        const search = window.location.search;
        const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.substring(1) : hash);
        const searchParams = new URLSearchParams(search);
        const hashType = hashParams.get('type');
        const queryType = searchParams.get('type');
        return ['signup', 'email', 'magiclink'].includes(hashType) || ['signup', 'email'].includes(queryType);
    },

    _checkForAuthCallbackErrors() {
        const hash = window.location.hash;
        const search = window.location.search;
        const hashParams = new URLSearchParams(hash && hash.startsWith('#') ? hash.substring(1) : (hash || ''));
        const searchParams = new URLSearchParams(search || '');
        const error = hashParams.get('error') || searchParams.get('error');
        const errorCode = hashParams.get('error_code') || searchParams.get('error_code');
        const errorDesc = hashParams.get('error_description') || searchParams.get('error_description');
        if (!error && !errorCode) return null;

        appDiagnostics.record('auth.callback', errorCode || error || 'CALLBACK_ERROR');
        history.replaceState(null, '', window.location.pathname);

        if (errorCode === 'otp_expired' || /expired/i.test(errorDesc || '')) {
            return 'This verification or recovery link is invalid or has expired. Please request a new one.';
        }
        return errorDesc ? errorDesc.replace(/\+/g, ' ') : 'Authentication link is invalid or has expired.';
    },

    setAuthMode(mode) {
        if (mode !== 'signin' && mode !== 'signup') return;
        this.authMode = mode;
        this.clearError();
        this._hideInlineResend();

        const signInTab = document.getElementById('auth-mode-signin');
        const signUpTab = document.getElementById('auth-mode-signup');
        const titleEl = document.getElementById('auth-title-text');
        const descEl = document.getElementById('auth-desc-text');
        const submitLabel = document.getElementById('auth-btn-label');
        const passwordInput = document.getElementById('auth-password');
        const forgotLink = document.getElementById('auth-forgot-link');
        const form = document.getElementById('auth-form');
        const pendingPanel = document.getElementById('auth-confirmation-pending');

        if (form) form.style.display = 'flex';
        if (pendingPanel) pendingPanel.style.display = 'none';

        if (signInTab) {
            signInTab.classList.toggle('active', mode === 'signin');
            signInTab.setAttribute('aria-selected', String(mode === 'signin'));
        }
        if (signUpTab) {
            signUpTab.classList.toggle('active', mode === 'signup');
            signUpTab.setAttribute('aria-selected', String(mode === 'signup'));
        }

        if (mode === 'signup') {
            if (titleEl) titleEl.textContent = 'Create account';
            if (descEl) descEl.textContent = 'Register with your email to initialize your ledger';
            if (submitLabel) submitLabel.textContent = 'Create Account';
            if (passwordInput) passwordInput.setAttribute('autocomplete', 'new-password');
            if (forgotLink) forgotLink.style.display = 'none';
        } else {
            if (titleEl) titleEl.textContent = 'Welcome!';
            if (descEl) descEl.textContent = 'Sign in to access your ledger';
            if (submitLabel) submitLabel.textContent = 'Sign In';
            if (passwordInput) passwordInput.setAttribute('autocomplete', 'current-password');
            if (forgotLink) forgotLink.style.display = '';
        }
    },

    showConfirmationPending(email) {
        this.pendingConfirmationEmail = String(email || '').trim();
        this.clearError();
        this._hideInlineResend();

        const form = document.getElementById('auth-form');
        const pendingPanel = document.getElementById('auth-confirmation-pending');
        const emailEl = document.getElementById('auth-pending-email');
        const titleEl = document.getElementById('auth-title-text');
        const descEl = document.getElementById('auth-desc-text');
        const resendStatus = document.getElementById('auth-resend-status');

        if (form) form.style.display = 'none';
        if (pendingPanel) pendingPanel.style.display = 'flex';
        if (emailEl) emailEl.textContent = this.pendingConfirmationEmail;
        if (titleEl) titleEl.textContent = 'Confirm your email';
        if (descEl) descEl.textContent = 'Verification required to activate your account';
        if (resendStatus) {
            resendStatus.style.display = 'none';
            resendStatus.textContent = '';
        }
        this._updateResendButtonsUI();
    },

    returnToSignIn() {
        const savedEmail = this.pendingConfirmationEmail || document.getElementById('auth-email')?.value || '';
        this.setAuthMode('signin');
        const emailInput = document.getElementById('auth-email');
        if (emailInput && savedEmail) {
            emailInput.value = savedEmail;
        }
        const passwordInput = document.getElementById('auth-password');
        if (passwordInput) passwordInput.value = '';
    },

    _showInlineResend(email) {
        this.pendingConfirmationEmail = String(email || '').trim();
        const inlineRow = document.getElementById('auth-resend-inline');
        if (inlineRow) inlineRow.style.display = 'flex';
        this._updateResendButtonsUI();
    },

    _hideInlineResend() {
        const inlineRow = document.getElementById('auth-resend-inline');
        if (inlineRow) inlineRow.style.display = 'none';
    },

    _startResendCooldown(seconds = 60) {
        if (this._resendTimer) {
            clearInterval(this._resendTimer);
            this._resendTimer = null;
        }
        this.resendCooldownSeconds = seconds;
        this._updateResendButtonsUI();
        this._resendTimer = setInterval(() => {
            this.resendCooldownSeconds = Math.max(0, this.resendCooldownSeconds - 1);
            this._updateResendButtonsUI();
            if (this.resendCooldownSeconds === 0) {
                clearInterval(this._resendTimer);
                this._resendTimer = null;
            }
        }, 1000);
    },

    _updateResendButtonsUI() {
        const btn = document.getElementById('auth-resend-btn');
        const label = document.getElementById('auth-resend-label');
        const inlineBtn = document.getElementById('auth-inline-resend-btn');
        const inCooldown = this.resendCooldownSeconds > 0;

        if (btn) btn.disabled = this._isAuthSubmitting || inCooldown;
        if (label) {
            label.textContent = inCooldown
                ? `Resend available in ${this.resendCooldownSeconds}s`
                : 'Resend Confirmation Email';
        }
        if (inlineBtn) {
            inlineBtn.disabled = this._isAuthSubmitting || inCooldown;
            inlineBtn.textContent = inCooldown
                ? `Wait ${this.resendCooldownSeconds}s`
                : 'Resend confirmation';
        }
    },

    _showResendStatus(msg, isError = true) {
        const statusEl = document.getElementById('auth-resend-status');
        const pendingVisible = document.getElementById('auth-confirmation-pending')?.style.display !== 'none';
        if (pendingVisible && statusEl) {
            statusEl.textContent = msg;
            statusEl.style.color = isError ? 'var(--red)' : '#10b981';
            statusEl.style.display = 'block';
        } else {
            this.showError(msg, isError);
        }
    },

    showError(msg, isError = true) {
        const errEl = document.getElementById('auth-error');
        if (errEl) {
            errEl.innerText = msg;
            errEl.style.color = isError ? 'var(--red)' : '#10b981';
            errEl.style.display = 'block';
        }
    },

    clearError() {
        const errEl = document.getElementById('auth-error');
        if (errEl) {
            errEl.innerText = '';
            errEl.style.display = 'none';
        }
    },

    async handleAuthSubmit() {
        return this.handleLogin();
    },

    _classifyAuthError(error, context = 'signin') {
        const code = String(error?.code || error?.error_code || error?.error || '').toLowerCase();
        const msg = String(error?.message || error?.error_description || '').toLowerCase();

        if (code === 'email_not_confirmed' || msg.includes('email not confirmed')) {
            return { kind: 'email_not_confirmed', code: code || 'email_not_confirmed' };
        }
        if (code === 'invalid_credentials' || code === 'invalid_grant' || msg.includes('invalid login credentials')) {
            return { kind: 'invalid_credentials', code: code || 'invalid_credentials' };
        }
        if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || error?.status === 429 || msg.includes('rate limit')) {
            return { kind: 'rate_limit', code: code || 'over_email_send_rate_limit' };
        }
        if (code === 'weak_password' || msg.includes('weak password') || msg.includes('at least 6')) {
            return { kind: 'weak_password', code: code || 'weak_password' };
        }
        if (code === 'user_already_exists' || code === 'email_exists') {
            return { kind: 'signup_ambiguous', code };
        }
        if (msg.includes('failed to fetch') || msg.includes('network') || error?.name === 'TypeError') {
            return { kind: 'network', code: code || 'NETWORK_ERROR' };
        }
        return { kind: 'other', code: code || `${context}_error` };
    },

    async handleLogin() {
        if (this._isAuthSubmitting) return;
        this.clearError();
        this._hideInlineResend();

        const emailInput = document.getElementById('auth-email');
        const passwordInput = document.getElementById('auth-password');
        const email = String(emailInput?.value || '').trim();
        const password = String(passwordInput?.value || '');
        const btn = document.getElementById('auth-btn');
        const label = document.getElementById('auth-btn-label');

        if (!email || !password) {
            this.showError('Please enter both your email address and password.');
            return;
        }

        const isSignUp = this.authMode === 'signup';
        this._isAuthSubmitting = true;
        if (label) label.textContent = isSignUp ? 'Creating Account...' : 'Signing In...';
        if (btn) btn.disabled = true;

        try {
            if (!isSignUp) {
                const { data, error } = await this.client.auth.signInWithPassword({ email, password });
                if (error) {
                    const classified = this._classifyAuthError(error, 'signin');
                    appDiagnostics.record('auth.signin', classified.code);
                    if (classified.kind === 'email_not_confirmed') {
                        this.showError('Please confirm your email address before signing in.');
                        this._showInlineResend(email);
                    } else if (classified.kind === 'invalid_credentials') {
                        this.showError('Invalid email or password. Please check your credentials and try again.');
                    } else if (classified.kind === 'rate_limit') {
                        this.showError('Too many authentication attempts. Please wait a few minutes and try again.');
                    } else if (classified.kind === 'network') {
                        this.showError('Unable to reach authentication service. Check your connection and try again.');
                    } else {
                        this.showError(error.message || 'Sign in failed. Please try again.');
                    }
                    return;
                }

                if (data?.session && this.session?.user?.id === data.session.user.id) {
                    await this.updateUI(true);
                }
            } else {
                const { data: signUpData, error: signUpError } = await this.client.auth.signUp({
                    email,
                    password,
                    options: { emailRedirectTo: this._getApprovedRedirectUrl() }
                });
                if (signUpError) {
                    const classified = this._classifyAuthError(signUpError, 'signup');
                    appDiagnostics.record('auth.signup', classified.code);
                    if (classified.kind === 'signup_ambiguous') {
                        // Preserve account-enumeration protections cleanly
                        this.showError('Unable to complete registration with that email. If you already have an account, switch to Sign In or reset your password.');
                    } else if (classified.kind === 'weak_password') {
                        this.showError('Password must be at least 6 characters long.');
                    } else if (classified.kind === 'rate_limit') {
                        this.showError('Confirmation email limit reached. Please wait a few minutes before retrying.');
                    } else if (classified.kind === 'network') {
                        this.showError('Network error while creating your account. Check your connection and retry.');
                    } else {
                        this.showError(signUpError.message || 'Registration could not be completed.');
                    }
                    return;
                }

                if (signUpData?.user && Array.isArray(signUpData.user.identities) && signUpData.user.identities.length === 0) {
                    // Supabase anti-enumeration response for an existing account
                    appDiagnostics.record('auth.signup', 'IDENTITIES_EMPTY');
                    this.showError('Unable to complete registration with that email. If you already have an account, switch to Sign In or reset your password.');
                    return;
                }

                if (signUpData?.session) {
                    if (this.session?.user?.id === signUpData.session.user.id) await this.updateUI(true);
                } else {
                    this.showConfirmationPending(email);
                }
            }
        } catch (err) {
            appDiagnostics.record('auth.submit', err?.code || 'AUTH_NETWORK_EXCEPTION');
            this.showError('Network error during authentication. Please check your connection and try again.');
        } finally {
            this._isAuthSubmitting = false;
            if (label) label.textContent = this.authMode === 'signup' ? 'Create Account' : 'Sign In';
            if (btn) btn.disabled = false;
            this._updateResendButtonsUI();
        }
    },

    async handleResendConfirmation() {
        if (this._isAuthSubmitting || this.resendCooldownSeconds > 0) return;

        const targetEmail = (this.pendingConfirmationEmail || document.getElementById('auth-email')?.value || '').trim();
        if (!targetEmail) {
            this._showResendStatus('Please enter your email address before resending confirmation.', true);
            return;
        }

        this._isAuthSubmitting = true;
        this._updateResendButtonsUI();

        try {
            const { error } = await this.client.auth.resend({
                type: 'signup',
                email: targetEmail,
                options: {
                    emailRedirectTo: this._getApprovedRedirectUrl()
                }
            });

            if (error) {
                const classified = this._classifyAuthError(error, 'resend');
                appDiagnostics.record('auth.resend', classified.code);
                if (classified.kind === 'rate_limit') {
                    this._startResendCooldown(60);
                    this._showResendStatus('Rate limit reached. Please wait before requesting another confirmation email.', true);
                } else if (classified.kind === 'network') {
                    this._showResendStatus('Network error while resending confirmation. Check your connection and retry.', true);
                } else {
                    this._showResendStatus(error.message || 'Could not resend confirmation email.', true);
                }
                return;
            }

            this._startResendCooldown(60);
            this._showResendStatus('Confirmation email sent. Please check your inbox and spam folder.', false);
        } catch (err) {
            appDiagnostics.record('auth.resend', err?.code || 'RESEND_EXCEPTION');
            this._showResendStatus('Network error while resending confirmation. Please retry shortly.', true);
        } finally {
            this._isAuthSubmitting = false;
            this._updateResendButtonsUI();
        }
    },

    _closeLogoutDialog() {
        const dialog = document.getElementById('logout-dialog');
        if (typeof dialog?.close === 'function') dialog.close();
        else dialog?.removeAttribute('open');
    },

    handleLogout({ afterDiscard = false } = {}) {
        if (this._logoutPromise) return this._logoutPromise;
        const dialog = document.getElementById('logout-dialog');
        const status = document.getElementById('logout-status');
        const retry = document.getElementById('logout-retry');
        this._signingOutUserId = this.session?.user?.id ?? null;
        this._stopCloudWatch();
        if (!dialog.open && !dialog.hasAttribute('open')) {
            if (typeof dialog.showModal === 'function') dialog.showModal();
            else {
                dialog.setAttribute('open', '');
                dialog.classList.add('logout-dialog-fallback');
            }
        }
        status.textContent = afterDiscard ? 'Setup discarded. Signing out…' : 'Signing out…';
        retry.disabled = true;
        retry.onclick = () => this.handleLogout({ afterDiscard });
        const generation = this._sessionGeneration;
        const task = Promise.resolve().then(async () => {
            let remoteError;
            try {
                ({ error: remoteError } = await this.client.auth.signOut({ scope: 'local' }));
            } catch (error) {
                remoteError = error;
            }
            if (remoteError) appDiagnostics.record('auth.signOut', remoteError.code || 'SIGNOUT_ERROR');

            let persisted;
            try {
                persisted = await this.client.auth.getSession();
            } catch (error) {
                appDiagnostics.record('auth.getSession', error?.code || 'SESSION_READ_ERROR');
            }
            if (generation !== this._sessionGeneration) return { signedOut: false };
            if (persisted?.error || persisted?.data?.session !== null) {
                status.textContent = (afterDiscard ? 'Setup was discarded. ' : '') +
                    'Sign-out could not be confirmed. Retry to end this device’s session.';
                retry.disabled = false;
                return { signedOut: false };
            }

            this._setSession(null, false);
            this._closeLogoutDialog();
            this.setAuthMode('signin');
            await this.updateUI(false);
            const remoteFailed = Boolean(remoteError);
            if (remoteFailed && !this.session) {
                this.showError('Signed out on this device. The server could not confirm session revocation.');
            }
            return { signedOut: true, remoteFailed };
        });
        this._logoutPromise = task.finally(() => {
            this._logoutPromise = null;
            this._signingOutUserId = null;
        });
        return this._logoutPromise;
    },

    updateUI(isAuthChange = false) {
        const generation = this._sessionGeneration;
        if (this._uiUpdatePromise?.generation === generation) return this._uiUpdatePromise.task;
        const task = Promise.resolve().then(() => {
            if (generation === this._sessionGeneration) return this._performUpdateUI(isAuthChange, generation);
        });
        const operation = { generation, task };
        this._uiUpdatePromise = operation;
        const release = () => {
            if (this._uiUpdatePromise === operation) this._uiUpdatePromise = null;
        };
        task.then(release, release);
        return task;
    },

    async _performUpdateUI(isAuthChange, generation) {
        const authScreen = document.getElementById('auth-screen');
        const appContent = document.getElementById('app-content');
        const bottomNav = document.getElementById('bottom-nav');
        const mainFab = document.getElementById('main-fab');
        const resetScreen = document.getElementById('reset-password-screen');
        const syncErrorScreen = document.getElementById('sync-error-screen');
        const onboardingScreen = document.getElementById('onboarding-screen');

        // Never show the dashboard while in recovery mode
        if (this.isRecoveryMode) {
            if (authScreen) authScreen.style.display = 'none';
            if (appContent) appContent.style.display = 'none';
            if (bottomNav) bottomNav.style.display = 'none';
            if (mainFab) mainFab.style.display = 'none';
            if (syncErrorScreen) syncErrorScreen.style.display = 'none';
            if (onboardingScreen) onboardingScreen.style.display = 'none';
            if (resetScreen && resetScreen.style.display !== 'flex') this.showResetPasswordScreen();
            return;
        }

        if (this.session) {
            if (authScreen) authScreen.style.display = 'none';
            if (resetScreen) resetScreen.style.display = 'none';

            const emailDisplay = document.getElementById('account-email-display');
            if (emailDisplay) emailDisplay.innerText = `Logged in as ${this.session.user.email}`;

            if (typeof app !== 'undefined' && typeof app.updateDesktopAccountInfo === 'function') {
                app.updateDesktopAccountInfo();
            }

            // Sync from Supabase — if remote is newer, fully re-initialize the app
            if (typeof storage !== 'undefined') {
                const userId = this.session.user.id;
                if (isAuthChange && this._lastInitializedUserId === userId && storage.initialSyncDone) return;
                const stateChanged = await storage.syncFromSupabase();
                if (generation !== this._sessionGeneration || this.session?.user?.id !== userId ||
                    storage.currentUserId !== userId) return;
                const accountStatus = storage.getAccountStatus();

                // 1. If initial sync failed (network error, HTTP 503, offline), block dashboard safely
                if (accountStatus === 'SYNC_FAILED') {
                    if (appContent) appContent.style.display = 'none';
                    if (bottomNav) bottomNav.style.display = 'none';
                    if (mainFab) mainFab.style.display = 'none';
                    if (onboardingScreen) onboardingScreen.style.display = 'none';

                    const errorDetails = document.getElementById('sync-error-details');
                    if (errorDetails) {
                        errorDetails.textContent = storage.syncError || 'Network connection failed or server is temporarily unavailable. Please verify your connection.';
                    }
                    if (syncErrorScreen) {
                        syncErrorScreen.style.display = 'flex';
                        if (typeof lucide !== 'undefined' && lucide.createIcons) lucide.createIcons();
                    }
                    return;
                }

                // If sync succeeded or resolved, hide any prior sync error screen
                if (syncErrorScreen) syncErrorScreen.style.display = 'none';

                // 2. If account requires onboarding (new user or incomplete setup), activate desktop onboarding
                const requiresOnboarding = storage.isNewUser() || accountStatus === 'ONBOARDING_INCOMPLETE';
                if (requiresOnboarding && typeof onboardingController !== 'undefined') {
                    this._lastInitializedUserId = userId;
                    this._watchCloud(userId, generation);
                    if (appContent) appContent.style.display = 'none';
                    if (bottomNav) bottomNav.style.display = 'none';
                    if (mainFab) mainFab.style.display = 'none';
                    onboardingController.init();
                    onboardingController.show();
                    return;
                }

                // 3. Existing account with confirmed cloud/local data: render dashboard
                if (onboardingScreen) onboardingScreen.style.display = 'none';
                if (appContent) appContent.style.display = 'block';
                if (bottomNav) bottomNav.style.display = 'flex';
                if (mainFab) mainFab.style.display = 'flex';

                this._lastInitializedUserId = userId;
                this._watchCloud(userId, generation);
                if (typeof app !== 'undefined') {
                    if (!app._hasInit) {
                        app._hasInit = true;
                        app.init();
                    } else if (stateChanged) {
                        app.init();
                    } else if (!isAuthChange && typeof app.renderAll === 'function') {
                        app.renderAll();
                    }
                }
            } else {
                if (appContent) appContent.style.display = 'block';
                if (bottomNav) bottomNav.style.display = 'flex';
                if (mainFab) mainFab.style.display = 'flex';
            }
        } else {
            if (authScreen) authScreen.style.display = 'flex';
            if (resetScreen) resetScreen.style.display = 'none';
            if (syncErrorScreen) syncErrorScreen.style.display = 'none';
            if (onboardingScreen) onboardingScreen.style.display = 'none';
            if (appContent) appContent.style.display = 'none';
            if (bottomNav) bottomNav.style.display = 'none';
            if (mainFab) mainFab.style.display = 'none';
        }
    },

    /**
     * Retry initial account synchronization following a network failure.
     */
    async retryInitialSync() {
        const retryBtn = document.getElementById('sync-retry-btn');
        if (retryBtn) {
            retryBtn.disabled = true;
            retryBtn.innerHTML = `<span>Connecting...</span>`;
        }
        try {
            await this.updateUI(false);
        } finally {
            if (retryBtn) {
                retryBtn.disabled = false;
                retryBtn.innerHTML = `<i data-lucide="refresh-cw"></i><span>Retry Connection</span>`;
                if (typeof lucide !== 'undefined' && lucide.createIcons) lucide.createIcons();
            }
        }
    },

    async handleForgotPassword() {
        if (this._isAuthSubmitting) return;
        this.clearError();
        const email = document.getElementById('auth-email').value.trim();
        if (!email) {
            this.showError('Please enter your email address first.');
            return;
        }

        const generation = this._sessionGeneration;
        const btn = document.getElementById('auth-btn');
        const label = document.getElementById('auth-btn-label');
        this._isAuthSubmitting = true;
        label.textContent = 'Sending link…';
        btn.disabled = true;
        try {
            const { error } = await this.client.auth.resetPasswordForEmail(email, {
                redirectTo: this._getApprovedRedirectUrl()
            });
            if (generation !== this._sessionGeneration) return;
            if (error) {
                const { kind, code } = this._classifyAuthError(error, 'recover');
                appDiagnostics.record('auth.recover', code);
                if (kind === 'rate_limit') {
                    this.showError('Too many recovery requests. Please wait a few minutes before requesting another link.');
                    return;
                }
                if (kind === 'network' || error.status >= 500) throw error;
            }
            this.showError('If an account exists for that address, a password reset link will be sent. Check your email.', false);
        } catch {
            if (generation === this._sessionGeneration) {
                this.showError('Could not request a recovery link. Check your connection and try again.');
            }
        } finally {
            this._isAuthSubmitting = false;
            label.textContent = this.authMode === 'signup' ? 'Create Account' : 'Sign In';
            btn.disabled = false;
        }
    },

    // ===== Reset Password Flow =====

    /**
     * Show the dedicated reset-password screen.
     * Hides the auth screen, app content, navigation, and FAB.
     */
    showResetPasswordScreen() {
        const authScreen = document.getElementById('auth-screen');
        const appContent = document.getElementById('app-content');
        const bottomNav = document.getElementById('bottom-nav');
        const mainFab = document.getElementById('main-fab');
        const resetScreen = document.getElementById('reset-password-screen');

        authScreen.style.display = 'none';
        appContent.style.display = 'none';
        if (bottomNav) bottomNav.style.display = 'none';
        if (mainFab) mainFab.style.display = 'none';

        // Clear any previous form state
        const newPwInput = document.getElementById('reset-new-password');
        const confirmPwInput = document.getElementById('reset-confirm-password');
        if (newPwInput) newPwInput.value = '';
        if (confirmPwInput) confirmPwInput.value = '';
        this._clearResetMessages();

        // Enable the form (in case it was disabled from a previous success)
        const resetForm = document.getElementById('reset-password-form');
        if (resetForm) resetForm.style.display = 'block';
        const resetButton = document.getElementById('reset-btn');
        if (resetButton) {
            resetButton.disabled = false;
            resetButton.innerText = 'Update Password';
        }
        const resendLink = document.querySelector('#reset-password-screen .resend-link');
        if (resendLink) resendLink.style.display = '';

        resetScreen.style.display = 'flex';
    },

    /**
     * Hide the reset-password screen and transition to the normal UI.
     */
    hideResetPasswordScreen() {
        const resetScreen = document.getElementById('reset-password-screen');
        if (resetScreen) resetScreen.style.display = 'none';
        this._setSession(this.session, false);
    },

    /**
     * Clear success and error messages on the reset screen.
     */
    _clearResetMessages() {
        const successEl = document.getElementById('reset-success-msg');
        const errorEl = document.getElementById('reset-error-msg');
        if (successEl) { successEl.style.display = 'none'; successEl.innerText = ''; }
        if (errorEl) { errorEl.style.display = 'none'; errorEl.innerText = ''; }
    },

    /**
     * Show an error on the reset password screen.
     */
    _showResetError(msg) {
        const errorEl = document.getElementById('reset-error-msg');
        if (errorEl) {
            errorEl.innerText = msg;
            errorEl.style.display = 'block';
        }
    },

    /**
     * Show a success message on the reset password screen.
     */
    _showResetSuccess(msg) {
        const successEl = document.getElementById('reset-success-msg');
        if (successEl) {
            successEl.innerText = msg;
            successEl.style.display = 'block';
        }
    },

    /**
     * Validate the new password.
     * Returns an error string, or null if valid.
     */
    _validatePassword(password, confirmPassword) {
        if (!password || password.length < 8) {
            return 'Password must be at least 8 characters long.';
        }
        if (password !== confirmPassword) {
            return 'Passwords do not match.';
        }
        return null;
    },

    /**
     * Handle the password reset form submission.
     * Validates the inputs and calls Supabase updateUser().
     */
    async handleResetPassword() {
        const generation = this._sessionGeneration;
        this._clearResetMessages();

        const newPassword = document.getElementById('reset-new-password').value;
        const confirmPassword = document.getElementById('reset-confirm-password').value;
        const btn = document.getElementById('reset-btn');
        if (!this.isRecoveryMode || !this.session || btn.disabled || this._logoutPromise) return;

        // Validate
        const validationError = this._validatePassword(newPassword, confirmPassword);
        if (validationError) {
            this._showResetError(validationError);
            return;
        }

        btn.innerText = 'Updating...';
        btn.disabled = true;

        try {
            const { error } = await this.client.auth.updateUser({ password: newPassword });
            if (generation !== this._sessionGeneration) return;

            if (error) {
                this._showResetError(error.message);
                btn.innerText = 'Update Password';
                btn.disabled = false;
                return;
            }

            // Success — password has been updated
            this._showResetSuccess('Password updated successfully! Redirecting to your dashboard...');

            // Hide the form to prevent re-submission
            const resetForm = document.getElementById('reset-password-form');
            if (resetForm) resetForm.style.display = 'none';

            // Hide the resend link
            const resendLink = document.querySelector('#reset-password-screen .resend-link');
            if (resendLink) resendLink.style.display = 'none';

            // Wait briefly so the user sees the success message, then proceed to dashboard
            setTimeout(() => {
                if (generation !== this._sessionGeneration || document.getElementById('logout-dialog')?.open) return;
                this.hideResetPasswordScreen();
                // Clean up URL hash
                history.replaceState(null, '', window.location.pathname + window.location.search);
                this.updateUI(true);
            }, 2000);

        } catch (err) {
            if (generation !== this._sessionGeneration) return;
            this._showResetError('An unexpected error occurred. Please try again.');
            console.error('[ResetPassword] Error:');
            btn.innerText = 'Update Password';
            btn.disabled = false;
        }
    },

    /**
     * Handle "Request a new recovery link" from the reset screen.
     * Transitions back to the auth screen so the user can enter their email
     * and trigger a new recovery email.
     */
    async handleRequestNewLink() {
        const result = await this.handleLogout();
        if (!result.signedOut || result.remoteFailed || this.session || this.isRecoveryMode) return;

        // Pre-populate a helpful message
        this.showError('Enter your email address and click "Forgot?" to request a new recovery link.', false);
        const errEl = document.getElementById('auth-error');
        if (errEl) errEl.style.color = 'var(--accent)';
    },

    // ===== Password Visibility Toggle =====

    /**
     * Toggle password visibility for a given input field.
     * Swaps between type="password" and type="text" and updates the icon.
     * @param {string} inputId - The ID of the password input.
     * @param {HTMLElement} toggleBtn - The toggle button element.
     */
    togglePasswordVisibility(inputId, toggleBtn) {
        const input = document.getElementById(inputId);
        if (!input) return;

        const isPassword = input.type === 'password';
        input.type = isPassword ? 'text' : 'password';

        // Swap the SVG icon: eye (visible) ↔ eye-off (hidden)
        if (isPassword) {
            // Now showing text — display eye-off icon
            toggleBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`;
        } else {
            // Now showing password — display eye icon
            toggleBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
        }
    }
};

window.supabaseClient = supabaseClient;

// Initialize after DOM load
document.addEventListener('DOMContentLoaded', () => {
    supabaseClient.init();
});
