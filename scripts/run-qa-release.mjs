import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

function step(label, bin, args, env = {}) {
    console.log(`\n=== [Release Gate] ${label} ===`);
    const res = spawnSync(bin, args, {
        cwd: root,
        env: { ...process.env, ...env },
        stdio: 'inherit'
    });
    return res.status === 0;
}

function verifyStrictPlaywrightResults() {
    const resultsPath = join(root, 'test-results', 'results.json');
    let report;
    try {
        report = JSON.parse(readFileSync(resultsPath, 'utf8'));
    } catch (err) {
        console.error(`[Release Gate] Failed to read Playwright results JSON (${resultsPath}): ${err.message}`);
        return false;
    }

    let skippedCount = 0;
    let expectedFailCount = 0;
    let unexpectedFailCount = 0;
    let passedCount = 0;

    function walk(suite) {
        for (const spec of suite.specs || []) {
            for (const t of spec.tests || []) {
                const res = t.results[t.results.length - 1];
                if (!res) continue;
                if (res.status === 'skipped' || t.expectedStatus === 'skipped') skippedCount++;
                else if (t.expectedStatus === 'failed') expectedFailCount++;
                else if (res.status === 'passed') passedCount++;
                else unexpectedFailCount++;
            }
        }
        for (const child of suite.suites || []) walk(child);
    }

    for (const s of report.suites || []) walk(s);
    console.log(`[Release Gate] Browser Audit -> PASS=${passedCount}, EXPECTED_FAIL=${expectedFailCount}, SKIPPED=${skippedCount}, FAILED=${unexpectedFailCount}`);

    if (expectedFailCount > 0 || skippedCount > 0 || unexpectedFailCount > 0 || passedCount === 0) {
        console.error('[Release Gate] Strict verification failed: skipped tests, expected-failure exemptions, or failing tests are forbidden.');
        return false;
    }
    return true;
}

let ok = true;
ok = step('1/4 Verified Production-Equivalent Build (Without Live Prod Data)', 'bash', ['scripts/build.sh'], {
    CONTEXT: 'production',
    BRANCH: 'main'
}) && ok;

ok = step('2/4 Restore Development Build for E2E Target', 'bash', ['scripts/build.sh'], {
    CONTEXT: 'branch-deploy',
    BRANCH: 'test'
}) && ok;

ok = step('3/4 Financial Integrity, Mock Contract & Deployment Test Gate', 'node', ['scripts/run-financial-qa.mjs']) && ok;

// Force RELEASE_GATE=1 explicitly (cannot be suppressed by inherited env)
const pwOk = step('4/4 Strict Browser E2E Release Gate (Expected Failures & Skips Forbidden)', 'npx', ['playwright', 'test'], {
    RELEASE_GATE: '1',
    QA_SKIP_BUILD: '1'
});
const auditOk = verifyStrictPlaywrightResults();
ok = ok && pwOk && auditOk;

console.log('\n============================================================');
if (!process.env.EM_DEV_TEST_EMAIL || !process.env.EM_DEV_TEST_PASSWORD) {
    console.log('[Prerequisite Notice] Live dev Supabase integration tests (npm run test:integration) were NOT executed: EM_DEV_TEST_EMAIL / EM_DEV_TEST_PASSWORD not set.');
}
if (!ok) {
    console.error('RELEASE GATE FAILED — Unresolved blockers, skipped tests, or regression failures remain.');
    process.exit(1);
}
console.log('DETERMINISTIC RELEASE GATE PASSED — Live integration & physical-device checklist items still apply before owner merge approval.');
