import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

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

let ok = true;
ok = step('1/4 Verified Production-Equivalent Build (Without Live Prod Data)', 'bash', ['scripts/build.sh'], {
    CONTEXT: 'production',
    BRANCH: 'main'
}) && ok;

ok = step('2/4 Restore Development Build for E2E & Integration Targets', 'bash', ['scripts/build.sh'], {
    CONTEXT: 'branch-deploy',
    BRANCH: 'test'
}) && ok;

ok = step('3/4 Financial Integrity & Deployment Test Gate', 'node', ['scripts/run-financial-qa.mjs']) && ok;

ok = step('4/4 Strict Browser E2E Release Gate (Expected Failures Forbidden)', 'npx', ['playwright', 'test'], {
    RELEASE_GATE: '1',
    QA_SKIP_BUILD: '1'
}) && ok;

console.log('\n============================================================');
if (!process.env.EM_DEV_TEST_EMAIL || !process.env.EM_DEV_TEST_PASSWORD) {
    console.log('[Prerequisite Notice] Live dev Supabase integration tests (npm run test:integration) were NOT executed: EM_DEV_TEST_EMAIL / EM_DEV_TEST_PASSWORD not set.');
}
if (!ok) {
    console.error('RELEASE GATE FAILED — Unresolved blockers or test failures remain.');
    process.exit(1);
}
console.log('DETERMINISTIC RELEASE GATE PASSED — Proceed to live dev & manual device checklist before owner merge approval.');
