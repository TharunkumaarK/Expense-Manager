export const LIVE_PROJECT_REF = 'nyetklojxqnawdtrrhma';
export const LIVE_ORIGIN = `https://${LIVE_PROJECT_REF}.supabase.co`;

const credentials = [
    'EM_DEV_TEST_EMAIL', 'EM_DEV_TEST_PASSWORD',
    'EM_DEV_TEST_EMAIL_SECONDARY', 'EM_DEV_TEST_PASSWORD_SECONDARY'
];

export function livePrerequisite(env = process.env) {
    const missing = credentials.filter(name => !env[name]?.trim());
    if (missing.length) return `Missing required variables: ${missing.join(', ')}.`;
    if (env.EM_DEV_TEST_EMAIL.trim().toLowerCase() === env.EM_DEV_TEST_EMAIL_SECONDARY.trim().toLowerCase()) {
        return 'Two distinct disposable development accounts are required.';
    }
    if (env.EM_DEV_ALLOW_MUTATIONS !== '1') return 'Set EM_DEV_ALLOW_MUTATIONS=1 for two dedicated disposable accounts.';
    if (env.QA_SKIP_BUILD === '1') return 'Live integration requires a freshly compiled development build.';
    return null;
}
