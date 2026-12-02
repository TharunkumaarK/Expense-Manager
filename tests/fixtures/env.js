export const DEV_SUPABASE_URL = 'https://nyetklojxqnawdtrrhma.supabase.co';
export const DEV_PROJECT_REF = 'nyetklojxqnawdtrrhma';
export const PROD_PROJECT_REF = 'xrovzkibilgbpawnunle';
export const DEV_AUTH_STORAGE_KEY = `sb-${DEV_PROJECT_REF}-auth-token`;
export const DEV_APP_STORAGE_PREFIX = 'em_connected_v2_dev';

/**
 * Marks a narrowly isolated defect block ONLY after all test prerequisites have succeeded.
 * Prerequisite failures before this helper are never masked as expected failures.
 *
 * In routine QA (`RELEASE_GATE !== '1'`), registers Playwright expected failure (`test.fail`)
 * and attaches visible `[known-issue]` metadata before executing the targeted defect assertion.
 * In strict release gate mode (`RELEASE_GATE === '1'`), skips `test.fail` so unresolved
 * blockers fail the release gate strictly.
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

/**
 * Enforces structured two-phase execution for known production defects:
 * 1) `prereqFn()` runs WITHOUT expected-failure exemption; any prerequisite breakage
 *    causes an immediate unexpected regression failure.
 * 2) Only once prerequisites pass is `markKnownBug()` applied around `defectFn()`.
 */
export async function runWithKnownDefect(test, testInfo, issueId, description, prereqFn, defectFn) {
    await prereqFn();
    markKnownBug(test, testInfo, issueId, description);
    await defectFn();
}
