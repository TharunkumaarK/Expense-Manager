export const DEV_SUPABASE_URL = 'https://nyetklojxqnawdtrrhma.supabase.co';
export const DEV_PROJECT_REF = 'nyetklojxqnawdtrrhma';
export const PROD_PROJECT_REF = 'xrovzkibilgbpawnunle';
export const DEV_AUTH_STORAGE_KEY = `sb-${DEV_PROJECT_REF}-auth-token`;
export const DEV_APP_STORAGE_PREFIX = 'em_connected_v2_dev';

/**
 * Explicitly annotates a test linked to an open production backlog bug.
 * In routine QA (`RELEASE_GATE !== '1'`), registers Playwright expected failure (`test.fail`)
 * so unresolved defects stay visible as EXPECTED FAILURE without hiding real regressions.
 * In strict release gate mode (`RELEASE_GATE=1`), throws/fails normally so release cannot pass with open blockers.
 */
export function markKnownBug(test, testInfo, issueId, description) {
    testInfo.annotations.push({
        type: 'known-issue',
        description: `${issueId}: ${description}`
    });

    if (process.env.RELEASE_GATE !== '1') {
        test.fail(true, `${issueId}: ${description}`);
    }
}
